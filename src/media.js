import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './version.js';

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_H3_IMAGE_REF_BYTES = 8 * 1024 * 1024;

export function isHttpUrl(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

export function isHttpsUrl(value) {
  return typeof value === 'string' && /^https:\/\//i.test(value.trim());
}

export function isDataUri(value) {
  return typeof value === 'string' && /^data:[^;]+;base64,/i.test(value.trim());
}

export function detectImageMime(buffer, filePath = '') {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  const ext = path.extname(filePath).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] || null;
}

/**
 * Convert a local image file path into a base64 data URI, or return an existing HTTPS URL / data URI.
 */
export function resolveImageInput(input, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  const clean = String(input || '').trim();
  if (!clean) throw new Error('Image input cannot be empty.');
  if (isHttpsUrl(clean)) return { kind: 'url', value: clean };
  if (isHttpUrl(clean)) {
    throw new Error(`Image URL must use https:// (got ${clean}).`);
  }
  if (isDataUri(clean)) return { kind: 'base64', value: clean };

  const abs = path.resolve(clean);
  if (!fs.existsSync(abs)) {
    throw new Error(`Image file not found: ${clean}`);
  }
  const stat = fs.statSync(abs);
  if (!stat.isFile()) {
    throw new Error(`Image path is not a file: ${clean}`);
  }
  if (stat.size <= 0 || stat.size > maxBytes) {
    throw new Error(
      `Image file ${clean} (${stat.size} bytes) exceeds size limit (${Math.round(maxBytes / (1024 * 1024))} MB).`,
    );
  }
  const raw = fs.readFileSync(abs);
  const mime = detectImageMime(raw, abs);
  if (!mime) {
    throw new Error(`Unsupported image format for ${clean}. Supported formats: PNG, JPEG, WebP.`);
  }
  return {
    kind: 'base64',
    value: `data:${mime};base64,${raw.toString('base64')}`,
    mime,
    bytes: raw.length,
  };
}

/**
 * Validate a public HTTPS media URL for H3 Pro Reference / Precise Swap API.
 */
export function requirePublicHttpsMedia(input, label = 'media') {
  const clean = String(input || '').trim();
  if (!clean) throw new Error(`${label} cannot be empty.`);
  if (isHttpsUrl(clean)) return clean;
  if (isHttpUrl(clean)) {
    throw new Error(`${label} must use a public https:// URL (got http://).`);
  }
  throw new Error(
    `${label} "${clean}" looks like a local file. Fablun's H3 Pro Reference/Swap API (/api/v3/contents/generations/tasks) currently requires public https:// URLs for reference videos and images. Upload the file to an HTTPS URL (e.g. R2/S3/CDN) or use the web console at https://fablun.com/models/h3-pro?mode=precise-swap for direct browser uploads.`,
  );
}

/**
 * Safely download a URL to disk. Only attaches Authorization header when the download URL
 * has the exact same origin as baseUrl, preventing Bearer token leakage to external S3/CDN hosts.
 */
export async function downloadMediaFile(url, outputPath, { baseUrl, apiKey, fetchImpl = fetch } = {}) {
  const targetUrl = url.startsWith('/') ? `${baseUrl}${url}` : url;
  const headers = { 'User-Agent': USER_AGENT };
  if (apiKey && baseUrl) {
    try {
      const targetOrigin = new URL(targetUrl).origin;
      const baseOrigin = new URL(baseUrl).origin;
      if (targetOrigin === baseOrigin) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
    } catch {
      // Fall back to no auth header on malformed URL
    }
  }

  const res = await fetchImpl(targetUrl, { method: 'GET', headers });
  if (!res.ok) {
    const snippet = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`Failed to download media (HTTP ${res.status}): ${snippet || res.statusText}`);
  }

  const arr = new Uint8Array(await res.arrayBuffer());
  const abs = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, arr);
  fs.renameSync(tmp, abs);
  return {
    path: abs,
    bytes: arr.byteLength,
    content_type: res.headers.get('content-type') || 'application/octet-stream',
  };
}
