import crypto from 'node:crypto';
import { H3_PRO_RATES_USD_PER_SEC, PUBLIC_MODELS_SNAPSHOT } from './catalog.js';
import {
  MAX_H3_IMAGE_REF_BYTES,
  MAX_IMAGE_BYTES,
  downloadMediaFile,
  requirePublicHttpsMedia,
  resolveImageInput,
} from './media.js';
import { DEFAULT_BASE_URL, USER_AGENT } from './version.js';

export const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled', 'expired']);
export const NATIVE_VIDEO_MODELS = new Set(['h3-pro', 'h3-standard']);
export const NATIVE_IMAGE_MODELS = new Set(['h3-image']);

export class FablunApiError extends Error {
  constructor(message, { status = 0, code = 'api_error', requestId = '', retryAfter = null, body = null } = {}) {
    super(message);
    this.name = 'FablunApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

export function detectTaskKind(taskId) {
  const id = String(taskId || '').trim();
  if (id.startsWith('cgt-')) return 'ark';
  if (id.startsWith('gen_')) return 'router';
  if (id.startsWith('img_')) return 'image';
  throw new Error(
    `Unrecognized task ID "${id}". Expected prefix cgt- (H3 video/swap), gen_ (unified router), or img_ (H3 image).`,
  );
}

export function formatMicrosUsd(micros) {
  if (typeof micros !== 'number' || !Number.isFinite(micros)) return null;
  const usd = micros / 1_000_000;
  if (usd === 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
  if (usd < 1) return `$${usd.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `$${usd.toFixed(2)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeIdempotencyKey(provided) {
  if (provided) {
    const clean = String(provided).trim();
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(clean)) {
      throw new Error('Idempotency-Key must be 1-128 chars matching [A-Za-z0-9_.:-].');
    }
    return clean;
  }
  return `cli-${crypto.randomUUID()}`;
}

export class FablunClient {
  constructor({ apiKey = '', baseUrl = DEFAULT_BASE_URL, fetchImpl = fetch, maxRetries = 2 } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.baseUrl = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '').replace(/\/api\/v3$/, '');
    this.fetchImpl = fetchImpl;
    this.maxRetries = maxRetries;
  }

  requireKey() {
    if (!this.apiKey) {
      throw new FablunApiError(
        'Missing Fablun API key. Set FABLUN_API_KEY or run `fablun auth login`. Get a free $1.00 H3 Pro trial key at https://fablun.com/console',
        { status: 401, code: 'missing_api_key' },
      );
    }
  }

  async request(method, apiPath, { body, headers = {}, idempotencyKey, query, requireAuth = true } = {}) {
    if (requireAuth) this.requireKey();

    let url = `${this.baseUrl}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
    if (query) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
      const str = qs.toString();
      if (str) url += (url.includes('?') ? '&' : '?') + str;
    }

    const reqHeaders = {
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
      ...headers,
    };
    if (this.apiKey) reqHeaders.Authorization = `Bearer ${this.apiKey}`;
    if (body !== undefined) reqHeaders['Content-Type'] = 'application/json';
    if (idempotencyKey) reqHeaders['Idempotency-Key'] = idempotencyKey;

    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    let attempt = 0;

    while (true) {
      const res = await this.fetchImpl(url, {
        method,
        headers: reqHeaders,
        body: payload,
      });

      const retryAfterRaw = res.headers?.get?.('retry-after');
      const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : null;

      if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < this.maxRetries) {
        attempt += 1;
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 10_000)
          : Math.min(1000 * 2 ** (attempt - 1), 8000);
        await sleep(delayMs);
        continue;
      }

      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = null;
      }

      if (!res.ok) {
        const errObj = json?.error || json || {};
        const message =
          errObj.message ||
          errObj.detail ||
          (text ? text.slice(0, 300) : `HTTP ${res.status} ${res.statusText}`);
        const code = errObj.code || `http_${res.status}`;
        const requestId = errObj.request_id || res.headers?.get?.('x-request-id') || '';
        throw new FablunApiError(message, {
          status: res.status,
          code,
          requestId,
          retryAfter,
          body: json,
        });
      }

      return json ?? {};
    }
  }

  async getLimits() {
    return this.request('GET', '/api/v3/limits');
  }

  async listModels({ kind = null, live = true } = {}) {
    let models = [];
    let source = 'snapshot';

    if (live && this.apiKey) {
      const [routerRes, h3Res, imgRes] = await Promise.allSettled([
        this.request('GET', '/api/v3/catalog/models', { query: { display_currency: 'USD' } }),
        this.request('GET', '/api/v3/models'),
        this.request('GET', '/api/v3/images/models'),
      ]);

      const merged = [];
      if (h3Res.status === 'fulfilled') {
        const h3List = Array.isArray(h3Res.value?.data) ? h3Res.value.data : Array.isArray(h3Res.value) ? h3Res.value : [];
        for (const item of h3List) {
          const id = item.id || item.model;
          if (!id) continue;
          const isPro = id === 'h3-pro';
          merged.push({
            id,
            name: item.name || (isPro ? 'Fablun H3 Pro' : id),
            brand: 'Fablun',
            kind: 'video',
            protocol: 'ark',
            modes: isPro
              ? ['text-to-video', 'image-to-video', 'reference-to-video', 'precise-swap']
              : ['text-to-video', 'image-to-video'],
            resolutions: item.resolutions || ['480p', '720p'],
            durations: item.durations || [5, 10, 12],
            aspect_ratios: item.aspect_ratios || ['16:9', '9:16', '1:1', '3:4', '4:3'],
            available: item.available ?? true,
            rate_label: isPro ? '$0.025/s (480p) · $0.052/s (720p)' : 'Native H3 rate',
          });
        }
      }

      if (imgRes.status === 'fulfilled') {
        const imgList = Array.isArray(imgRes.value?.data) ? imgRes.value.data : [];
        for (const item of imgList) {
          if (!item?.id) continue;
          merged.push({
            id: item.id,
            name: item.name || 'Fablun H3 Image',
            brand: 'Fablun',
            kind: 'image',
            protocol: 'image-v1',
            modes: ['text-to-image', 'image-edit'],
            resolutions: ['1k', '1.5k', '2k', '3k', '4k'],
            durations: [],
            aspect_ratios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
            available: item.available ?? true,
            rate_label: 'Per-image tiered USD',
          });
        }
      }

      if (routerRes.status === 'fulfilled') {
        const routerList = Array.isArray(routerRes.value?.data) ? routerRes.value.data : [];
        for (const item of routerList) {
          const unitPrice = formatMicrosUsd(item.starting_unit_price_micros);
          const startPrice = formatMicrosUsd(item.starting_price_micros);
          let rateLabel = 'Live quote';
          if (item.starting_price_unit === 'second' && unitPrice) {
            rateLabel = `${unitPrice}/s` + (startPrice && item.starting_price_duration ? ` (${startPrice}/${item.starting_price_duration}s)` : '');
          } else if (startPrice) {
            rateLabel = `${startPrice}/${item.kind === 'image' ? 'img' : 'video'}`;
          }
          merged.push({
            id: item.id,
            name: item.name || item.id,
            brand: item.brand || 'Fablun',
            kind: item.kind || 'video',
            protocol: 'router-v1',
            modes: item.modes || [item.mode || 'text-to-video'],
            resolutions: item.resolutions || [],
            durations: item.durations || [],
            aspect_ratios: item.aspect_ratios || [],
            default_resolution: item.default_resolution,
            default_duration: item.default_duration,
            default_aspect_ratio: item.default_aspect_ratio,
            supports_last_frame: Boolean(item.supports_last_frame),
            available: Boolean(item.available),
            rate_label: rateLabel,
            starting_price_micros: item.starting_price_micros,
            starting_unit_price_micros: item.starting_unit_price_micros,
          });
        }
      }

      if (merged.length > 0) {
        models = merged;
        source = 'live';
      } else if (routerRes.status === 'rejected') {
        throw routerRes.reason;
      }
    }

    if (models.length === 0) {
      models = PUBLIC_MODELS_SNAPSHOT.map((m) => ({ ...m }));
      source = 'snapshot';
    }

    if (kind) {
      const k = String(kind).toLowerCase();
      models = models.filter((m) => m.kind === k);
    }

    return { source, count: models.length, models };
  }

  async quote({ model, mode, resolution, duration, aspectRatio, prompt, image, lastImage }) {
    const slug = String(model || '').trim();
    if (!slug) throw new Error('Model is required for quote.');

    if (NATIVE_VIDEO_MODELS.has(slug)) {
      const res = (resolution || '480p').toLowerCase();
      const dur = Number(duration ?? 5);
      const rate = H3_PRO_RATES_USD_PER_SEC[res];
      if (!rate) throw new Error(`Unsupported resolution "${resolution}" for ${slug}. Use 480p or 720p.`);
      if (![5, 10, 12].includes(dur)) {
        throw new Error(`Unsupported duration "${dur}" for ${slug}. Use 5, 10, or 12.`);
      }
      const total = Number((rate * dur).toFixed(4));
      return {
        model: slug,
        protocol: 'ark',
        mode: mode || 'text-to-video',
        resolution: res,
        duration: dur,
        aspect_ratio: aspectRatio || '16:9',
        currency: 'USD',
        rate_per_second_usd: rate,
        estimated_usd: total,
        amount_micros: Math.round(total * 1_000_000),
        source: 'published_rate',
        note: 'New Google/GitHub signups include $1.00 free H3 Pro credit (~8x 5s 480p swaps).',
      };
    }

    if (NATIVE_IMAGE_MODELS.has(slug)) {
      const info = await this.request('GET', '/api/v3/images/models');
      return {
        model: slug,
        protocol: 'image-v1',
        source: 'live',
        catalog: info?.data?.[0] || info,
      };
    }

    if (image || lastImage || prompt) {
      const body = {
        model: slug,
        prompt: (prompt || 'estimate').trim(),
      };
      if (mode) body.mode = mode;
      if (resolution) body.resolution = resolution;
      if (duration !== undefined && duration !== null) body.duration = Number(duration);
      if (aspectRatio) body.aspect_ratio = aspectRatio;
      if (image) {
        const resolved = resolveImageInput(image, { maxBytes: MAX_IMAGE_BYTES });
        if (resolved.kind === 'url') body.image_url = resolved.value;
        else body.image_base64 = resolved.value;
      }
      if (lastImage) {
        const resolved = resolveImageInput(lastImage, { maxBytes: MAX_IMAGE_BYTES });
        if (resolved.kind === 'url') body.last_image_url = resolved.value;
        else body.last_image_base64 = resolved.value;
      }
      return this.request('POST', '/api/v3/generations/quote', { body });
    }

    return this.request('GET', '/api/v3/generations/quote', {
      query: {
        model: slug,
        mode,
        resolution,
        duration,
        aspect_ratio: aspectRatio,
      },
    });
  }

  /**
   * H3 Pro Precise Subject Swap (reference_mode="preserve_scene").
   * Locks source video camera motion, lighting & background while replacing foreground subject.
   */
  async swapVideo({
    video,
    refs = [],
    prompt,
    target,
    resolution = '480p',
    duration = 5,
    ratio = '16:9',
    generateAudio = true,
    seed = -1,
    idempotencyKey,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('A prompt is required for `swap`.');
    if (!video) throw new Error('`--video <https-url>` is required for `swap` (preserve_scene mode).');
    if (!Array.isArray(refs) || refs.length < 1 || refs.length > 4) {
      throw new Error('Provide 1 to 4 reference images (`--ref <https-url>`) for `swap`.');
    }

    const videoUrl = requirePublicHttpsMedia(video, 'Source video (--video)');
    const refUrls = refs.map((r, i) => requirePublicHttpsMedia(r, `Reference image #${i + 1} (--ref)`));

    const content = [
      { type: 'text', text: cleanPrompt },
      { type: 'video_url', video_url: { url: videoUrl }, role: 'reference_video' },
      ...refUrls.map((url) => ({ type: 'image_url', image_url: { url }, role: 'reference_image' })),
    ];

    const body = {
      model: 'h3-pro',
      reference_mode: 'preserve_scene',
      content,
      resolution: String(resolution).toLowerCase(),
      duration: Number(duration),
      ratio,
      generate_audio: Boolean(generateAudio),
      seed: Number(seed),
    };
    if (target && String(target).trim()) {
      body.reference_target = String(target).trim().slice(0, 200);
    }

    return this.request('POST', '/api/v3/contents/generations/tasks', {
      body,
      idempotencyKey: makeIdempotencyKey(idempotencyKey),
    });
  }

  /**
   * H3 Pro Free Reference-to-Video (reference_mode="standard").
   */
  async referenceVideo({
    videos = [],
    refs = [],
    prompt,
    resolution = '480p',
    duration = 5,
    ratio = '16:9',
    generateAudio = true,
    seed = -1,
    idempotencyKey,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('A prompt is required for `ref`.');
    if (videos.length > 2) throw new Error('At most 2 reference videos are allowed.');
    if (refs.length > 4) throw new Error('At most 4 reference images are allowed.');
    if (videos.length + refs.length < 1) {
      throw new Error('Provide at least 1 `--ref <https-url>` image or `--video <https-url>` video.');
    }

    const videoUrls = videos.map((v, i) => requirePublicHttpsMedia(v, `Reference video #${i + 1} (--video)`));
    const refUrls = refs.map((r, i) => requirePublicHttpsMedia(r, `Reference image #${i + 1} (--ref)`));

    const content = [
      { type: 'text', text: cleanPrompt },
      ...videoUrls.map((url) => ({ type: 'video_url', video_url: { url }, role: 'reference_video' })),
      ...refUrls.map((url) => ({ type: 'image_url', image_url: { url }, role: 'reference_image' })),
    ];

    const body = {
      model: 'h3-pro',
      reference_mode: 'standard',
      content,
      resolution: String(resolution).toLowerCase(),
      duration: Number(duration),
      ratio,
      generate_audio: Boolean(generateAudio),
      seed: Number(seed),
    };

    return this.request('POST', '/api/v3/contents/generations/tasks', {
      body,
      idempotencyKey: makeIdempotencyKey(idempotencyKey),
    });
  }

  /**
   * Unified generation across H3 Pro, H3 Image, and all 20 Router video/image models.
   * Local image paths are automatically encoded to base64 data URIs.
   */
  async generate({
    model,
    prompt,
    mode,
    resolution,
    duration,
    ratio,
    aspectRatio,
    size,
    image,
    lastImage,
    generateAudio = true,
    seed,
    idempotencyKey,
  }) {
    const slug = String(model || '').trim();
    const cleanPrompt = String(prompt || '').trim();
    if (!slug) throw new Error('Model is required (e.g. h3-pro, magi-2, seedance-2.5, kling-4.0, flux-3).');
    if (!cleanPrompt) throw new Error('Prompt is required.');

    const idem = makeIdempotencyKey(idempotencyKey);

    // 1. Native H3 Video (h3-pro / h3-standard)
    if (NATIVE_VIDEO_MODELS.has(slug)) {
      const content = [{ type: 'text', text: cleanPrompt }];
      if (image) {
        const resolved = resolveImageInput(image, { maxBytes: MAX_IMAGE_BYTES });
        content.push({ type: 'image_url', image_url: { url: resolved.value }, role: 'first_frame' });
      }
      if (lastImage) {
        const resolved = resolveImageInput(lastImage, { maxBytes: MAX_IMAGE_BYTES });
        content.push({ type: 'image_url', image_url: { url: resolved.value }, role: 'last_frame' });
      }
      const body = {
        model: slug,
        content,
        resolution: (resolution || '480p').toLowerCase(),
        duration: Number(duration ?? 5),
        ratio: ratio || aspectRatio || '16:9',
        generate_audio: Boolean(generateAudio),
        seed: seed !== undefined && seed !== null ? Number(seed) : -1,
      };
      return this.request('POST', '/api/v3/contents/generations/tasks', { body, idempotencyKey: idem });
    }

    // 2. Native H3 Image (h3-image)
    if (NATIVE_IMAGE_MODELS.has(slug)) {
      const body = {
        model: 'h3-image',
        prompt: cleanPrompt,
        size: size || '1k-square',
        output_format: 'png',
      };
      if (seed !== undefined && seed !== null) body.seed = Number(seed);
      if (image) {
        const resolved = resolveImageInput(image, { maxBytes: MAX_H3_IMAGE_REF_BYTES });
        body.reference_image = resolved.value;
      }
      return this.request('POST', '/api/v3/images/generations', { body, idempotencyKey: idem });
    }

    // 3. Unified Router models (MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1, FLUX 3, GPT Image 2, etc.)
    const body = {
      model: slug,
      prompt: cleanPrompt,
    };
    if (mode) body.mode = mode;
    if (resolution) body.resolution = resolution;
    if (duration !== undefined && duration !== null) body.duration = Number(duration);
    const ar = aspectRatio || ratio;
    if (ar) body.aspect_ratio = ar;
    if (image) {
      const resolved = resolveImageInput(image, { maxBytes: MAX_IMAGE_BYTES });
      if (resolved.kind === 'url') body.image_url = resolved.value;
      else body.image_base64 = resolved.value;
    }
    if (lastImage) {
      const resolved = resolveImageInput(lastImage, { maxBytes: MAX_IMAGE_BYTES });
      if (resolved.kind === 'url') body.last_image_url = resolved.value;
      else body.last_image_base64 = resolved.value;
    }

    return this.request('POST', '/api/v3/generations', { body, idempotencyKey: idem });
  }

  async getTask(taskId) {
    const kind = detectTaskKind(taskId);
    if (kind === 'ark') {
      return this.request('GET', `/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`);
    }
    if (kind === 'router') {
      return this.request('GET', `/api/v3/generations/${encodeURIComponent(taskId)}`);
    }
    return this.request('GET', `/api/v3/images/tasks/${encodeURIComponent(taskId)}`);
  }

  async listTasks({ source = 'all', limit = 20, model = null, status = null } = {}) {
    const wantH3 = source === 'all' || source === 'h3';
    const wantRouter = source === 'all' || source === 'router';
    const tasks = [];

    const jobs = [];
    if (wantH3) {
      const query = { page_num: 1, page_size: limit };
      if (model) query['filter.model'] = model;
      if (status) query['filter.status'] = status;
      jobs.push(
        this.request('GET', '/api/v3/contents/generations/tasks', { query }).then((res) => {
          for (const item of res?.items || []) tasks.push({ ...item, _source: 'ark' });
        }),
      );
    }
    if (wantRouter) {
      const query = { limit };
      if (model) query.model = model;
      jobs.push(
        this.request('GET', '/api/v3/generations', { query }).then((res) => {
          for (const item of res?.data || []) {
            if (!status || item.status === status) tasks.push({ ...item, _source: 'router' });
          }
        }),
      );
    }

    await Promise.all(jobs);
    tasks.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
    return { count: tasks.length, tasks: tasks.slice(0, limit) };
  }

  async cancelTask(taskId) {
    const kind = detectTaskKind(taskId);
    if (kind === 'ark') {
      return this.request('DELETE', `/api/v3/contents/generations/tasks/${encodeURIComponent(taskId)}`);
    }
    if (kind === 'router') {
      return this.request('POST', `/api/v3/generations/${encodeURIComponent(taskId)}/cancel`);
    }
    return this.request('POST', `/api/v3/images/tasks/${encodeURIComponent(taskId)}/cancel`);
  }

  async waitForTask(taskId, { pollIntervalMs = 3000, timeoutMs = 900_000, onProgress } = {}) {
    const start = Date.now();
    let pollCount = 0;

    while (true) {
      pollCount += 1;
      const task = await this.getTask(taskId);
      const elapsedSec = Math.round((Date.now() - start) / 1000);
      if (onProgress) onProgress({ task, pollCount, elapsedSec });

      if (TERMINAL_STATUSES.has(task.status)) {
        return task;
      }

      if (Date.now() - start >= timeoutMs) {
        throw new Error(
          `Timed out after ${elapsedSec}s waiting for task ${taskId} (last status: ${task.status}). Check later with \`fablun status ${taskId}\`.`,
        );
      }

      const waitMs = Math.max(1000, Number(task.poll_after_seconds ? task.poll_after_seconds * 1000 : pollIntervalMs));
      await sleep(waitMs);
    }
  }

  /**
   * Resolve the authenticated API download URL for a completed task.
   * For router tasks (`gen_*`), always uses `/api/v3/generations/{id}/media` (Bearer auth)
   * rather than the browser-session `/api/generations/{id}/media` path.
   */
  resolveDownloadUrl(taskId, task) {
    const kind = detectTaskKind(taskId);
    if (kind === 'router') {
      return `${this.baseUrl}/api/v3/generations/${encodeURIComponent(taskId)}/media`;
    }
    if (kind === 'ark') {
      return task?.content?.video_url || null;
    }
    return task?.image_url || null;
  }

  async downloadTaskMedia(taskId, outputPath, { task: existingTask } = {}) {
    this.requireKey();
    const task = existingTask || (await this.getTask(taskId));
    if (task.status !== 'succeeded') {
      throw new Error(`Task ${taskId} is not succeeded (status: ${task.status}).`);
    }
    const mediaUrl = this.resolveDownloadUrl(taskId, task);
    if (!mediaUrl) {
      throw new Error(`No downloadable media URL found for task ${taskId} (output may have expired).`);
    }
    return downloadMediaFile(mediaUrl, outputPath, {
      baseUrl: this.baseUrl,
      apiKey: this.apiKey,
      fetchImpl: this.fetchImpl,
    });
  }
}
