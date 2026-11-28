import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_BASE_URL } from './version.js';

export function getConfigDir() {
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  if (xdg) return path.join(xdg, 'fablun');
  return path.join(os.homedir(), '.config', 'fablun');
}

export function getConfigPath() {
  return path.join(getConfigDir(), 'config.json');
}

export function getUploadCachePath(configPath = getConfigPath()) {
  return path.join(path.dirname(configPath), 'upload-cache.json');
}

export function loadConfigFile(configPath = getConfigPath()) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveConfigFile(updates, configPath = getConfigPath()) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const existing = loadConfigFile(configPath);
  const next = { ...existing, ...updates };
  for (const [k, v] of Object.entries(next)) {
    if (v === undefined || v === null || v === '') delete next[k];
  }
  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, configPath);
  try {
    fs.chmodSync(configPath, 0o600);
  } catch {
    // Ignore on platforms that don't support POSIX chmod
  }
  return next;
}

export function clearConfigKey(key, configPath = getConfigPath()) {
  return saveConfigFile({ [key]: undefined }, configPath);
}

export function getCachedUpload(cacheKey, cachePath = getUploadCachePath()) {
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    const entry = parsed?.[cacheKey];
    if (!entry || typeof entry !== 'object') return null;
    const nowSec = Math.floor(Date.now() / 1000);
    // Require at least 5 minutes remaining on the 2-hour signed URL
    if (typeof entry.expires_at === 'number' && entry.expires_at > nowSec + 300 && entry.url) {
      return entry;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedUpload(cacheKey, entry, cachePath = getUploadCachePath()) {
  try {
    const dir = path.dirname(cachePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let data = {};
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      if (parsed && typeof parsed === 'object') data = parsed;
    } catch {
      data = {};
    }
    const nowSec = Math.floor(Date.now() / 1000);
    // Prune expired entries
    for (const [k, v] of Object.entries(data)) {
      if (!v || typeof v.expires_at !== 'number' || v.expires_at <= nowSec + 60) {
        delete data[k];
      }
    }
    data[cacheKey] = entry;
    const tmpPath = `${cachePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, cachePath);
    try {
      fs.chmodSync(cachePath, 0o600);
    } catch {
      // Ignore on platforms without POSIX chmod
    }
  } catch {
    // Upload cache is best-effort; never fail an API call due to cache I/O
  }
}

export function resolveBaseUrl(override, configPath = getConfigPath()) {
  const saved = loadConfigFile(configPath);
  const raw = (override || process.env.FABLUN_BASE_URL || saved.base_url || DEFAULT_BASE_URL).trim();
  return raw.replace(/\/+$/, '').replace(/\/api\/v3$/, '');
}

export function resolveApiKey(override, configPath = getConfigPath()) {
  if (override?.trim()) return { apiKey: override.trim(), source: 'flag' };
  if (process.env.FABLUN_API_KEY?.trim()) {
    return { apiKey: process.env.FABLUN_API_KEY.trim(), source: 'env:FABLUN_API_KEY' };
  }
  if (process.env.ARK_API_KEY?.trim()) {
    return { apiKey: process.env.ARK_API_KEY.trim(), source: 'env:ARK_API_KEY' };
  }
  const saved = loadConfigFile(configPath);
  if (typeof saved.api_key === 'string' && saved.api_key.trim()) {
    return { apiKey: saved.api_key.trim(), source: `config:${configPath}` };
  }
  return { apiKey: '', source: 'none' };
}

export function maskApiKey(key) {
  if (!key) return '(not set)';
  if (key.length <= 10) return `${key.slice(0, 3)}***`;
  return `${key.slice(0, 6)}...${key.slice(-4)}`;
}
