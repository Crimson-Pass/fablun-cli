import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './version.js';

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const CONVERTIBLE_VIDEO_EXTS = new Set(['.mov', '.webm', '.mkv', '.avi', '.m4v', '.flv', '.wmv', '.gif']);

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
export const MAX_H3_IMAGE_REF_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_UPLOAD_IMAGE_BYTES = 12 * 1024 * 1024;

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

export function isMp4Buffer(buffer) {
  return buffer.length > 16 && buffer.subarray(0, 64).includes(Buffer.from('ftyp', 'ascii'));
}

function buildUnsupportedFormatMessage(clean, expectedKind) {
  const ext = path.extname(clean).toLowerCase();
  const baseOut = clean.replace(/\.[^.]+$/, '') + '.mp4';
  if (expectedKind === 'video' || CONVERTIBLE_VIDEO_EXTS.has(ext)) {
    const extNote = ext ? ` (${ext})` : '';
    return (
      `Unsupported video format${extNote} for ${clean}. Fablun requires an MP4 (H.264) file <= 50 MiB. ` +
      `Convert with: ffmpeg -i "${clean}" -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart "${baseOut}"`
    );
  }
  if (expectedKind === 'image') {
    return (
      `Unsupported image format${ext ? ` (${ext})` : ''} for ${clean}. ` +
      `Supported reference image formats: PNG, JPEG, or WebP (<= 12 MiB).`
    );
  }
  return (
    `Unsupported media format for ${clean}. Supported formats for upload: MP4 video (<= 50 MiB) and PNG, JPEG, or WebP image (<= 12 MiB).`
  );
}

/**
 * Read and validate a local MP4 video (<= 50 MiB) or PNG/JPEG/WebP image (<= 12 MiB)
 * before uploading to POST /api/v3/uploads.
 */
export function detectUploadMedia(filePath, { expectedKind = null } = {}) {
  const clean = String(filePath || '').trim();
  if (!clean) throw new Error('File path cannot be empty.');
  const abs = path.resolve(clean);
  if (!fs.existsSync(abs)) {
    throw new Error(`Media file not found: ${clean}`);
  }
  const stat = fs.statSync(abs);
  if (!stat.isFile()) {
    throw new Error(`Media path is not a regular file: ${clean}`);
  }
  if (stat.size <= 0) {
    throw new Error(`Media file is empty: ${clean}`);
  }
  if (stat.size > MAX_UPLOAD_VIDEO_BYTES) {
    const mb = (stat.size / (1024 * 1024)).toFixed(1);
    const baseOut = clean.replace(/\.[^.]+$/, '') + '-compressed.mp4';
    throw new Error(
      `File ${clean} (${mb} MiB) exceeds the 50 MiB upload limit. ` +
        `Trim/compress with: ffmpeg -i "${clean}" -t 12 -vf "scale=-2:720" -c:v libx264 -crf 23 -c:a aac "${baseOut}"`,
    );
  }

  const buffer = fs.readFileSync(abs);
  let kind = null;
  let mime = null;

  const imgMime = detectImageMime(buffer, '');
  if (imgMime) {
    if (buffer.length > MAX_UPLOAD_IMAGE_BYTES) {
      throw new Error(
        `Image ${clean} (${(buffer.length / (1024 * 1024)).toFixed(1)} MiB) exceeds the 12 MiB upload limit. Resize or compress to PNG/JPEG/WebP <= 12 MiB.`,
      );
    }
    kind = 'image';
    mime = imgMime;
  } else if (isMp4Buffer(buffer)) {
    kind = 'video';
    mime = 'video/mp4';
  } else {
    throw new Error(buildUnsupportedFormatMessage(clean, expectedKind));
  }

  if (expectedKind && kind !== expectedKind) {
    throw new Error(`Expected a ${expectedKind} file for ${clean}, but detected ${kind} (${mime}).`);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    absPath: abs,
    filename: path.basename(abs),
    buffer,
    mime,
    kind,
    bytes: buffer.length,
    sha256,
  };
}

/**
 * Validate either a public https:// URL or a local MP4/image file without making network calls.
 * Useful for dry-run cost estimation and batch pre-flight checks.
 */
export function validateMediaInput(input, { label = 'Media', expectedKind = null } = {}) {
  const clean = String(input || '').trim();
  if (!clean) throw new Error(`${label} cannot be empty.`);
  if (isHttpsUrl(clean)) {
    return { source: 'url', url: clean, kind: expectedKind || 'remote', bytes: null };
  }
  if (isHttpUrl(clean)) {
    throw new Error(`${label} must use https:// or a local file path (got http://).`);
  }
  const media = detectUploadMedia(clean, { expectedKind });
  return {
    source: 'local',
    absPath: media.absPath,
    filename: media.filename,
    kind: media.kind,
    mime: media.mime,
    bytes: media.bytes,
    sha256: media.sha256,
  };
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
 * Validate a public HTTPS media URL (backward-compatible helper).
 */
export function requirePublicHttpsMedia(input, label = 'media') {
  const clean = String(input || '').trim();
  if (!clean) throw new Error(`${label} cannot be empty.`);
  if (isHttpsUrl(clean)) return clean;
  if (isHttpUrl(clean)) {
    throw new Error(`${label} must use a public https:// URL (got http://).`);
  }
  throw new Error(`${label} "${clean}" must be a public https:// URL or a local file path.`);
}

/**
 * Check whether the current shell environment can likely open a local browser window.
 */
export function canAutoOpenBrowser() {
  if (process.env.CI || process.env.SSH_CLIENT || process.env.SSH_TTY || process.env.SSH_CONNECTION) {
    return false;
  }
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return false;
  }
  return true;
}

/**
 * Best-effort open a URL in the user's default browser without blocking or throwing.
 */
export function openBrowser(url) {
  try {
    let cmd;
    let args;
    if (process.platform === 'darwin') {
      cmd = 'open';
      args = [url];
    } else if (process.platform === 'win32') {
      cmd = 'cmd';
      args = ['/c', 'start', '', url];
    } else {
      cmd = 'xdg-open';
      args = [url];
    }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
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
