import fs from 'node:fs';
import path from 'node:path';
import { estimateH3ProCost } from './catalog.js';
import { FablunApiError, getTaskCostUsd, getTaskMediaUrl, normalizeSwapMode } from './client.js';
import { isHttpUrl, isHttpsUrl, validateMediaInput } from './media.js';

/**
 * Zero-dependency RFC 4180 CSV parser.
 * Supports quoted fields, escaped quotes (""), CRLF/LF, and UTF-8 BOM.
 */
export function parseCsv(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) {
    rows.push(row);
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const records = [];
  for (let r = 1; r < rows.length; r += 1) {
    const values = rows[r];
    if (values[0]?.startsWith('#')) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) obj[headers[c]] = values[c] ?? '';
    }
    records.push(obj);
  }
  return records;
}

function resolveMaybeRelative(mediaValue, baseDir) {
  const clean = String(mediaValue || '').trim();
  if (!clean) return '';
  if (isHttpsUrl(clean) || isHttpUrl(clean) || path.isAbsolute(clean) || !baseDir) {
    return clean;
  }
  return path.resolve(baseDir, clean);
}

function sanitizeSlug(raw, fallback) {
  const s = String(raw || '')
    .trim()
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || fallback;
}

function splitRefs(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
  const str = String(value || '').trim();
  if (!str) return [];
  return str
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Load batch swap jobs from a CSV file, JSON file, or inline --ref list.
 */
export function loadBatchSwapJobs({
  manifestPath = null,
  defaultVideo = '',
  inlineRefs = [],
  defaults = {},
  outDir = './fablun-swaps',
} = {}) {
  const baseDefaults = {
    mode: defaults.mode || 'object',
    target: defaults.target || '',
    prompt: defaults.prompt || '',
    resolution: defaults.resolution || '480p',
    duration: defaults.duration !== undefined ? Number(defaults.duration) : 5,
    ratio: defaults.ratio || '16:9',
    generateAudio: defaults.generateAudio !== false,
  };

  let rawJobs = [];
  let manifestDir = null;

  if (manifestPath) {
    const absManifest = path.resolve(manifestPath);
    if (!fs.existsSync(absManifest)) {
      throw new Error(`Batch manifest file not found: ${manifestPath}`);
    }
    manifestDir = path.dirname(absManifest);
    const content = fs.readFileSync(absManifest, 'utf8');
    const ext = path.extname(absManifest).toLowerCase();

    if (ext === '.json') {
      const parsed = JSON.parse(content);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.jobs) ? parsed.jobs : null;
      if (!list) {
        throw new Error('JSON batch manifest must be an array of job objects or { "video": "...", "jobs": [...] }.');
      }
      if (!defaultVideo && parsed?.video) {
        defaultVideo = resolveMaybeRelative(parsed.video, manifestDir);
      }
      rawJobs = list;
    } else {
      rawJobs = parseCsv(content);
    }
  } else if (Array.isArray(inlineRefs) && inlineRefs.length > 0) {
    rawJobs = inlineRefs.map((ref, idx) => ({
      sku: sanitizeSlug(path.basename(ref), `item-${idx + 1}`),
      ref,
    }));
  } else {
    throw new Error(
      'Provide a CSV/JSON manifest (`fablun batch-swap ./skus.csv`) or multiple `--ref` images with `--video <clip.mp4>`.',
    );
  }

  if (rawJobs.length === 0) {
    throw new Error('Batch manifest contains zero swap jobs.');
  }

  const usedOutputPaths = new Set();
  const absOutDir = path.resolve(outDir);

  return rawJobs.map((row, idx) => {
    const rowNum = idx + 1;
    const rawRefs = splitRefs(row.refs ?? row.ref ?? row.image ?? row.ref_image ?? row.product_image);
    const refs = rawRefs.map((r) => resolveMaybeRelative(r, manifestDir));
    const videoRaw = row.video || row.source_video || defaultVideo;
    const video = row.video || row.source_video ? resolveMaybeRelative(videoRaw, manifestDir) : videoRaw;

    const mode = normalizeSwapMode(row.mode || row.reference_mode || baseDefaults.mode);
    const resolution = String(row.resolution || baseDefaults.resolution).toLowerCase();
    const duration = row.duration !== undefined && row.duration !== '' ? Number(row.duration) : baseDefaults.duration;
    const ratio = row.ratio || row.aspect_ratio || baseDefaults.ratio;
    const target = row.target ?? row.reference_target ?? baseDefaults.target;
    const prompt = row.prompt ?? baseDefaults.prompt;
    const generateAudio =
      row.generate_audio !== undefined && row.generate_audio !== ''
        ? !['false', '0', 'no'].includes(String(row.generate_audio).toLowerCase())
        : baseDefaults.generateAudio;

    const firstRefBase = refs[0] ? path.basename(refs[0].split('?')[0]) : `sku-${rowNum}`;
    const sku = sanitizeSlug(row.sku || row.id || row.name || firstRefBase, `sku-${rowNum}`);

    let outputPath;
    if (row.output || row.output_path) {
      outputPath = resolveMaybeRelative(row.output || row.output_path, manifestDir || process.cwd());
    } else {
      let candidate = path.join(absOutDir, `${sku}.mp4`);
      if (usedOutputPaths.has(candidate)) {
        candidate = path.join(absOutDir, `${sku}-${rowNum}.mp4`);
      }
      outputPath = candidate;
    }
    usedOutputPaths.add(outputPath);

    return {
      index: rowNum,
      sku,
      mode,
      video,
      refs,
      target: String(target || '').trim(),
      prompt: String(prompt || '').trim(),
      resolution,
      duration,
      ratio,
      generateAudio,
      outputPath,
    };
  });
}

/**
 * Validate every job's specs and local files upfront and calculate exact USD cost before spending.
 */
export function planBatchSwap(jobs) {
  let totalUsd = 0;
  const uniqueLocalVideos = new Set();
  const planned = [];

  for (const job of jobs) {
    if (!job.video) {
      throw new Error(`Row #${job.index} (${job.sku}): missing source video (set "video" column or --video flag).`);
    }
    if (!Array.isArray(job.refs) || job.refs.length < 1 || job.refs.length > 4) {
      throw new Error(`Row #${job.index} (${job.sku}): requires 1 to 4 reference images (got ${job.refs?.length || 0}).`);
    }

    const videoMeta = validateMediaInput(job.video, {
      label: `Row #${job.index} (${job.sku}) video`,
      expectedKind: 'video',
    });
    if (videoMeta.source === 'local') uniqueLocalVideos.add(videoMeta.absPath);

    const refMetas = job.refs.map((ref, i) =>
      validateMediaInput(ref, {
        label: `Row #${job.index} (${job.sku}) ref #${i + 1}`,
        expectedKind: 'image',
      }),
    );

    const cost = estimateH3ProCost(job.resolution, job.duration);
    totalUsd = Number((totalUsd + cost.estimated_usd).toFixed(4));

    planned.push({
      ...job,
      estimated_usd: cost.estimated_usd,
      video_meta: videoMeta,
      ref_metas: refMetas,
    });
  }

  return {
    count: planned.length,
    unique_local_videos: uniqueLocalVideos.size,
    total_estimated_usd: totalUsd,
    fal_recast_reference_usd: {
      low: Number((planned.reduce((acc, j) => acc + (j.duration / 5) * 1.5, 0)).toFixed(2)),
      high: Number((planned.reduce((acc, j) => acc + (j.duration / 5) * 2.25, 0)).toFixed(2)),
    },
    jobs: planned,
  };
}

/**
 * Execute a validated batch swap plan with bounded concurrency, SHA256 source-video dedup,
 * terminal 401/402 circuit breaking, and manifest persistence.
 */
export async function executeBatchSwap(
  client,
  plan,
  {
    concurrency = 2,
    wait = true,
    pollIntervalMs = 3000,
    timeoutMs = 900_000,
    useCache = true,
    outDir = './fablun-swaps',
    writeManifest = true,
    onEvent = null,
  } = {},
) {
  const maxWorkers = Math.max(1, Math.min(10, Number(concurrency) || 2));
  const results = new Array(plan.jobs.length);
  let nextIdx = 0;
  let fatalError = null;
  const startedAll = Date.now();

  // Pre-upload unique local source videos sequentially once so concurrent workers hit SHA256 cache.
  const preUploadedVideos = new Set();
  for (const job of plan.jobs) {
    if (job.video_meta?.source === 'local' && !preUploadedVideos.has(job.video_meta.absPath)) {
      preUploadedVideos.add(job.video_meta.absPath);
      try {
        const up = await client.uploadMedia(job.video, { expectedKind: 'video', useCache });
        if (onEvent) {
          onEvent({ type: 'upload', input: job.video, cached: up.cached, bytes: up.bytes });
        }
      } catch (err) {
        if (err instanceof FablunApiError && (err.status === 401 || err.status === 402)) {
          throw err;
        }
        throw err;
      }
    }
  }

  async function runOne(job, slotIndex) {
    if (fatalError) {
      results[slotIndex] = {
        index: job.index,
        sku: job.sku,
        status: 'skipped',
        error: `Skipped after fatal ${fatalError.status} error: ${fatalError.message}`,
      };
      return;
    }

    const jobStart = Date.now();
    try {
      const created = await client.swapVideo({
        video: job.video,
        refs: job.refs,
        prompt: job.prompt,
        mode: job.mode,
        target: job.target,
        resolution: job.resolution,
        duration: job.duration,
        ratio: job.ratio,
        generateAudio: job.generateAudio,
        useCache,
        onUpload: (ev) => {
          if (onEvent) onEvent({ type: 'upload', sku: job.sku, ...ev });
        },
      });

      if (onEvent) {
        onEvent({ type: 'submitted', index: job.index, sku: job.sku, task_id: created.id, estimated_usd: job.estimated_usd });
      }

      if (!wait) {
        results[slotIndex] = {
          index: job.index,
          sku: job.sku,
          task_id: created.id,
          status: created.status || 'queued',
          estimated_usd: job.estimated_usd,
          output_path: job.outputPath,
        };
        return;
      }

      const finalTask = await client.waitForTask(created.id, {
        pollIntervalMs,
        timeoutMs,
      });

      let downloaded = null;
      if (finalTask.status === 'succeeded' && job.outputPath) {
        downloaded = await client.downloadTaskMedia(finalTask.id, job.outputPath, { task: finalTask });
      }

      const elapsedSec = Math.round((Date.now() - jobStart) / 1000);
      const costUsd = getTaskCostUsd(finalTask) ?? (finalTask.status === 'succeeded' ? job.estimated_usd : 0);
      const entry = {
        index: job.index,
        sku: job.sku,
        task_id: finalTask.id,
        status: finalTask.status,
        elapsed_seconds: elapsedSec,
        cost_usd: costUsd,
        result_url: getTaskMediaUrl(finalTask),
        output_path: downloaded?.path || null,
        bytes: downloaded?.bytes || null,
        error: finalTask.error?.message || null,
      };
      results[slotIndex] = entry;
      if (onEvent) onEvent({ type: 'completed', ...entry });
    } catch (err) {
      if (err instanceof FablunApiError && (err.status === 401 || err.status === 402)) {
        fatalError = err;
      }
      const entry = {
        index: job.index,
        sku: job.sku,
        task_id: null,
        status: 'error',
        elapsed_seconds: Math.round((Date.now() - jobStart) / 1000),
        cost_usd: 0,
        error: err.message,
        ...(err instanceof FablunApiError ? { http_status: err.status, code: err.code } : {}),
      };
      results[slotIndex] = entry;
      if (onEvent) onEvent({ type: 'error', ...entry });
    }
  }

  async function worker() {
    while (true) {
      const i = nextIdx;
      nextIdx += 1;
      if (i >= plan.jobs.length) break;
      await runOne(plan.jobs[i], i);
    }
  }

  const workers = Array.from({ length: Math.min(maxWorkers, plan.jobs.length) }, () => worker());
  await Promise.all(workers);

  const succeeded = results.filter((r) => r?.status === 'succeeded').length;
  const submitted = results.filter((r) => r?.status === 'queued' || r?.status === 'running').length;
  const failed = results.filter((r) => r && !['succeeded', 'queued', 'running'].includes(r.status)).length;
  const totalCostUsd = Number(
    results.reduce((acc, r) => acc + (typeof r?.cost_usd === 'number' ? r.cost_usd : 0), 0).toFixed(4),
  );

  const summary = {
    total: plan.jobs.length,
    succeeded,
    submitted,
    failed,
    total_estimated_usd: plan.total_estimated_usd,
    total_cost_usd: totalCostUsd,
    elapsed_seconds: Math.round((Date.now() - startedAll) / 1000),
    manifest_path: null,
    results,
    ...(fatalError
      ? {
          aborted: true,
          fatal_error: {
            status: fatalError.status,
            code: fatalError.code,
            message: fatalError.message,
            ...(fatalError.topupUrl ? { topup_url: fatalError.topupUrl } : {}),
            ...(fatalError.consoleUrl ? { console_url: fatalError.consoleUrl } : {}),
          },
        }
      : {}),
  };

  if (writeManifest) {
    const absDir = path.resolve(outDir);
    fs.mkdirSync(absDir, { recursive: true });
    const manifestOut = path.join(absDir, 'batch-manifest.json');
    const tmp = `${manifestOut}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, `${JSON.stringify({ ...summary, manifest_path: manifestOut }, null, 2)}\n`);
    fs.renameSync(tmp, manifestOut);
    summary.manifest_path = manifestOut;
  }

  return summary;
}
