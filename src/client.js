import crypto from 'node:crypto';
import {
  H3_PRO_RATES_USD_PER_SEC,
  MIN_TOPUP_USD,
  PUBLIC_MODELS_SNAPSHOT,
  buildSwapComparison,
  estimateH3ProCost,
} from './catalog.js';
import { getCachedUpload, getUploadCachePath, saveCachedUpload } from './config.js';
import {
  MAX_H3_IMAGE_REF_BYTES,
  MAX_IMAGE_BYTES,
  detectUploadMedia,
  downloadMediaFile,
  isHttpUrl,
  isHttpsUrl,
  resolveImageInput,
} from './media.js';
import { DEFAULT_BASE_URL, USER_AGENT } from './version.js';

export const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled', 'expired']);
export const NATIVE_VIDEO_MODELS = new Set(['h3-pro', 'h3-standard']);
export const NATIVE_IMAGE_MODELS = new Set(['h3-image']);

const SWAP_MODE_ALIASES = {
  object: 'object_swap',
  object_swap: 'object_swap',
  character: 'character_swap',
  character_swap: 'character_swap',
  preserve_scene: 'preserve_scene',
};

export function normalizeSwapMode(mode) {
  if (!mode) return 'preserve_scene';
  const normalized = SWAP_MODE_ALIASES[String(mode).trim().toLowerCase()];
  if (!normalized) {
    throw new Error(
      `Unsupported swap mode "${mode}". Use object (object_swap), character (character_swap), or preserve_scene.`,
    );
  }
  return normalized;
}

export class FablunApiError extends Error {
  constructor(
    message,
    {
      status = 0,
      code = 'api_error',
      requestId = '',
      retryAfter = null,
      body = null,
      retryable = null,
      consoleUrl = null,
      topupUrl = null,
      minTopupUsd = null,
      nextAction = null,
      freeCreditScope = null,
    } = {},
  ) {
    super(message);
    this.name = 'FablunApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
    this.body = body;
    this.retryable = retryable !== null ? Boolean(retryable) : status === 429 || status === 502 || status === 503;
    this.consoleUrl = consoleUrl;
    this.topupUrl = topupUrl;
    this.minTopupUsd = minTopupUsd;
    this.nextAction = nextAction;
    this.freeCreditScope = freeCreditScope;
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

export function getTaskCostUsd(task) {
  const micros =
    task?.billing?.display_charged_micros ??
    task?.billing?.display_amount_micros ??
    task?.billing?.amount_micros;
  if (typeof micros === 'number' && Number.isFinite(micros)) {
    return Number((micros / 1_000_000).toFixed(4));
  }
  return null;
}

export function getTaskMediaUrl(task) {
  if (!task || typeof task !== 'object') return null;
  if (task?.content?.video_url) return task.content.video_url;
  if (task?.image_url && !String(task.id || '').startsWith('gen_')) return task.image_url;
  return null;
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
  constructor({
    apiKey = '',
    baseUrl = DEFAULT_BASE_URL,
    fetchImpl = fetch,
    maxRetries = 2,
    uploadCachePath = getUploadCachePath(),
  } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.baseUrl = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '').replace(/\/api\/v3$/, '');
    this.fetchImpl = fetchImpl;
    this.maxRetries = maxRetries;
    this.uploadCachePath = uploadCachePath;
  }

  get consoleKeysUrl() {
    return `${this.baseUrl}/console#keys`;
  }

  get billingUrl() {
    return `${this.baseUrl}/console#billing`;
  }

  requireKey() {
    if (!this.apiKey) {
      throw new FablunApiError(
        `Missing Fablun API key. Run \`fablun login\` (browser sign-in) or create a key at ${this.consoleKeysUrl} and set FABLUN_API_KEY.`,
        {
          status: 401,
          code: 'missing_api_key',
          retryable: false,
          consoleUrl: this.consoleKeysUrl,
          nextAction: `Run \`fablun login\` in a terminal or create an API key at ${this.consoleKeysUrl} and export FABLUN_API_KEY.`,
        },
      );
    }
  }

  buildHttpError(res, text, json) {
    const errObj = json?.error || json || {};
    let message =
      errObj.message ||
      errObj.detail ||
      (text ? text.slice(0, 300) : `HTTP ${res.status} ${res.statusText}`);
    const code = errObj.code || `http_${res.status}`;
    const requestId = errObj.request_id || res.headers?.get?.('x-request-id') || '';
    const retryAfterRaw = res.headers?.get?.('retry-after');
    const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : null;

    if (res.status === 401) {
      const nextAction = `Verify your API key at ${this.consoleKeysUrl} or re-authenticate with \`fablun login\`.`;
      return new FablunApiError(`${message} (${nextAction})`, {
        status: 401,
        code,
        requestId,
        retryAfter,
        body: json,
        retryable: false,
        consoleUrl: this.consoleKeysUrl,
        nextAction,
      });
    }

    if (res.status === 402) {
      const topupUrl = errObj.topup_url || this.billingUrl;
      const nextAction = `Stop retrying. Top up pay-as-you-go balance from $${MIN_TOPUP_USD} at ${topupUrl} (no subscription, never expires, 100% auto-refund on failed/cancelled jobs).`;
      if (!/console#billing|topup/i.test(message)) {
        message += ` (Top up pay-as-you-go from $${MIN_TOPUP_USD} at ${topupUrl}; no subscription, 100% auto-refund on failures.)`;
      }
      return new FablunApiError(message, {
        status: 402,
        code,
        requestId,
        retryAfter,
        body: json,
        retryable: false,
        consoleUrl: this.consoleKeysUrl,
        topupUrl,
        minTopupUsd: MIN_TOPUP_USD,
        nextAction,
      });
    }

    return new FablunApiError(message, {
      status: res.status,
      code,
      requestId,
      retryAfter,
      body: json,
      retryable: res.status === 429 || res.status === 502 || res.status === 503,
    });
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
    if (requireAuth && this.apiKey) reqHeaders.Authorization = `Bearer ${this.apiKey}`;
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
        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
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
        throw this.buildHttpError(res, text, json);
      }

      return json ?? {};
    }
  }

  // --- RFC 8628 CLI Device Authorization Flow ---

  async startCliAuth({ deviceName = '' } = {}) {
    const body = deviceName ? { device_name: String(deviceName).slice(0, 80) } : {};
    return this.request('POST', '/api/v3/cli-auth/start', { body, requireAuth: false });
  }

  async pollCliAuth(deviceCode) {
    return this.request('POST', '/api/v3/cli-auth/poll', {
      body: { device_code: String(deviceCode || '').trim() },
      requireAuth: false,
    });
  }

  // --- Decoupled Short-Lived Media Uploads (`POST /api/v3/uploads`) ---

  async uploadMedia(filePath, { expectedKind = null, useCache = true } = {}) {
    this.requireKey();
    const media = detectUploadMedia(filePath, { expectedKind });
    const keyFp = crypto.createHash('sha256').update(this.apiKey).digest('hex').slice(0, 12);
    const cacheKey = `${this.baseUrl}|${keyFp}|${media.sha256}`;

    if (useCache && this.uploadCachePath) {
      const cached = getCachedUpload(cacheKey, this.uploadCachePath);
      if (cached) {
        return { ...cached, cached: true };
      }
    }

    const url = `${this.baseUrl}/api/v3/uploads`;
    let attempt = 0;

    while (true) {
      const form = new FormData();
      form.append('file', new Blob([media.buffer], { type: media.mime }), media.filename);

      const res = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          'User-Agent': USER_AGENT,
        },
        body: form,
      });

      const retryAfterRaw = res.headers?.get?.('retry-after');
      const retryAfter = retryAfterRaw ? Number(retryAfterRaw) : null;

      if ((res.status === 429 || res.status === 502 || res.status === 503) && attempt < this.maxRetries) {
        attempt += 1;
        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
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
        throw this.buildHttpError(res, text, json);
      }

      if (useCache && this.uploadCachePath && json?.url && json?.expires_at) {
        saveCachedUpload(cacheKey, json, this.uploadCachePath);
      }
      return { ...json, cached: false };
    }
  }

  async deleteUpload(uploadId) {
    return this.request('DELETE', `/api/v3/uploads/${encodeURIComponent(String(uploadId || '').trim())}`);
  }

  /**
   * Resolve a media argument to an HTTPS URL: passes https:// URLs straight through,
   * and transparently uploads local MP4/PNG/JPEG/WebP files via POST /api/v3/uploads.
   */
  async resolveMediaUrl(input, { label = 'Media', expectedKind = null, useCache = true, onUpload = null } = {}) {
    const clean = String(input || '').trim();
    if (!clean) throw new Error(`${label} cannot be empty.`);
    if (isHttpsUrl(clean)) return clean;
    if (isHttpUrl(clean)) {
      throw new Error(`${label} must use https:// or a local file path (got http://).`);
    }
    const uploaded = await this.uploadMedia(clean, { expectedKind, useCache });
    if (onUpload) onUpload({ input: clean, label, ...uploaded });
    return uploaded.url;
  }

  async getLimits() {
    return this.request('GET', '/api/v3/limits');
  }

  async getBalance() {
    try {
      return await this.request('GET', '/api/v3/balance');
    } catch (err) {
      if (err instanceof FablunApiError && err.status === 404) {
        const lim = await this.getLimits();
        if (lim?.balance) return { object: 'balance', ...lim.balance };
      }
      throw err;
    }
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
              ? ['text-to-video', 'image-to-video', 'object-swap', 'character-swap', 'reference-to-video']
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

  quoteComparison({ duration = 5 } = {}) {
    return buildSwapComparison(duration);
  }

  async quote({ model, mode, resolution, duration, aspectRatio, prompt, image, lastImage }) {
    const slug = String(model || '').trim();
    if (!slug) throw new Error('Model is required for quote.');

    if (NATIVE_VIDEO_MODELS.has(slug)) {
      const est = estimateH3ProCost(resolution || '480p', duration ?? 5);
      return {
        model: slug,
        protocol: 'ark',
        mode: mode || 'object_swap',
        resolution: est.resolution,
        duration: est.duration,
        aspect_ratio: aspectRatio || '16:9',
        currency: 'USD',
        rate_per_second_usd: est.rate_per_second_usd,
        estimated_usd: est.estimated_usd,
        amount_micros: est.amount_micros,
        cost_per_100_clips_usd: Number((est.estimated_usd * 100).toFixed(2)),
        min_topup_usd: MIN_TOPUP_USD,
        auto_refund_on_failure: true,
        billing_url: this.billingUrl,
        source: 'published_rate',
        note: `Pay-as-you-go from $${MIN_TOPUP_USD} at ${this.billingUrl} · 12-18x cheaper than fal Recast · 100% auto-refund on failed/cancelled jobs.`,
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
   * H3 Pro Video Subject Swap (object_swap / character_swap / preserve_scene).
   * Accepts local MP4/image files (auto-uploaded via POST /api/v3/uploads) or public https:// URLs.
   * Prompt is optional for all swap modes (server applies tuned default templates when omitted).
   */
  async swapVideo({
    video,
    refs = [],
    prompt = '',
    mode,
    target,
    resolution = '480p',
    duration = 5,
    ratio = '16:9',
    generateAudio = true,
    seed = -1,
    idempotencyKey,
    useCache = true,
    onUpload = null,
  }) {
    const referenceMode = normalizeSwapMode(mode);
    const cleanPrompt = String(prompt || '').trim();
    if (!video) throw new Error('`--video <file-or-https-url>` is required for `swap`.');
    if (!Array.isArray(refs) || refs.length < 1 || refs.length > 4) {
      throw new Error('Provide 1 to 4 reference images (`--ref <file-or-https-url>`) for `swap`.');
    }

    const videoUrl = await this.resolveMediaUrl(video, {
      label: 'Source video (--video)',
      expectedKind: 'video',
      useCache,
      onUpload,
    });
    const refUrls = [];
    for (let i = 0; i < refs.length; i += 1) {
      refUrls.push(
        await this.resolveMediaUrl(refs[i], {
          label: `Reference image #${i + 1} (--ref)`,
          expectedKind: 'image',
          useCache,
          onUpload,
        }),
      );
    }

    const content = [];
    if (cleanPrompt) {
      content.push({ type: 'text', text: cleanPrompt });
    }
    content.push({ type: 'video_url', video_url: { url: videoUrl }, role: 'reference_video' });
    for (const url of refUrls) {
      content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' });
    }

    const body = {
      model: 'h3-pro',
      reference_mode: referenceMode,
      content,
      resolution: String(resolution).toLowerCase(),
      duration: Number(duration),
      ratio,
      generate_audio: Boolean(generateAudio),
      seed: Number(seed),
    };
    if (referenceMode !== 'character_swap' && target && String(target).trim()) {
      body.reference_target = String(target).trim().slice(0, 200);
    }

    return this.request('POST', '/api/v3/contents/generations/tasks', {
      body,
      idempotencyKey: makeIdempotencyKey(idempotencyKey),
    });
  }

  /**
   * H3 Pro Free Reference-to-Video (reference_mode="standard").
   * Accepts local MP4/image files (auto-uploaded via POST /api/v3/uploads) or public https:// URLs.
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
    useCache = true,
    onUpload = null,
  }) {
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) throw new Error('A prompt is required for `ref`.');
    if (videos.length > 2) throw new Error('At most 2 reference videos are allowed.');
    if (refs.length > 4) throw new Error('At most 4 reference images are allowed.');
    if (videos.length + refs.length < 1) {
      throw new Error('Provide at least 1 `--ref <file-or-https-url>` image or `--video <file-or-https-url>` video.');
    }

    const videoUrls = [];
    for (let i = 0; i < videos.length; i += 1) {
      videoUrls.push(
        await this.resolveMediaUrl(videos[i], {
          label: `Reference video #${i + 1} (--video)`,
          expectedKind: 'video',
          useCache,
          onUpload,
        }),
      );
    }
    const refUrls = [];
    for (let i = 0; i < refs.length; i += 1) {
      refUrls.push(
        await this.resolveMediaUrl(refs[i], {
          label: `Reference image #${i + 1} (--ref)`,
          expectedKind: 'image',
          useCache,
          onUpload,
        }),
      );
    }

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
   * Unified generation across H3 Pro, H3 Image, and all Router video/image models.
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

  async waitForTask(
    taskId,
    { pollIntervalMs = 3000, timeoutMs = 900_000, returnOnTimeout = false, onProgress } = {},
  ) {
    const start = Date.now();
    let pollCount = 0;

    while (true) {
      pollCount += 1;
      const task = await this.getTask(taskId);
      const elapsedSec = Math.round((Date.now() - start) / 1000);
      if (onProgress) onProgress({ task, pollCount, elapsedSec });

      if (TERMINAL_STATUSES.has(task.status)) {
        return returnOnTimeout ? { task, timedOut: false, done: true, elapsedSec, pollCount } : task;
      }

      const remainingMs = timeoutMs - (Date.now() - start);
      if (remainingMs <= 0) {
        if (returnOnTimeout) {
          return { task, timedOut: true, done: false, elapsedSec, pollCount };
        }
        throw new Error(
          `Timed out after ${elapsedSec}s waiting for task ${taskId} (last status: ${task.status}). Check later with \`fablun status ${taskId}\`.`,
        );
      }

      const requestedWaitMs = Math.max(
        1000,
        Number(task.poll_after_seconds ? task.poll_after_seconds * 1000 : pollIntervalMs),
      );
      await sleep(Math.min(requestedWaitMs, remainingMs));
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
