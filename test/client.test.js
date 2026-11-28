import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FablunClient, FablunApiError, detectTaskKind, formatMicrosUsd } from '../src/client.js';

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

// 1x1 valid PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

test('detectTaskKind routes all 3 task prefixes correctly', () => {
  assert.equal(detectTaskKind('cgt-0123456789abcdef0123456789abcdef'), 'ark');
  assert.equal(detectTaskKind('gen_0123456789abcdef0123456789abcdef'), 'router');
  assert.equal(detectTaskKind('img_0123456789abcdef0123456789abcdef'), 'image');
  assert.throws(() => detectTaskKind('bad_123'), /Unrecognized task ID/);
});

test('formatMicrosUsd formats USD micros cleanly', () => {
  assert.equal(formatMicrosUsd(0), '$0.00');
  assert.equal(formatMicrosUsd(125_000), '$0.125');
  assert.equal(formatMicrosUsd(25_000), '$0.025');
  assert.equal(formatMicrosUsd(1_000_000), '$1.00');
});

test('swapVideo sends preserve_scene payload with Idempotency-Key and User-Agent', async () => {
  const calls = [];
  const client = new FablunClient({
    apiKey: 'test-key-123',
    baseUrl: 'https://fablun.com',
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return jsonResponse({ id: 'cgt-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    },
  });

  const res = await client.swapVideo({
    video: 'https://cdn.example.com/clip.mp4',
    refs: ['https://cdn.example.com/camera.png'],
    prompt: 'Replace the earbuds case with <Picture 1>',
    target: 'earbuds case',
    resolution: '480p',
    duration: 5,
    ratio: '16:9',
  });

  assert.equal(res.id, 'cgt-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://fablun.com/api/v3/contents/generations/tasks');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-key-123');
  assert.match(calls[0].init.headers['User-Agent'], /^fablun-cli\//);
  assert.match(calls[0].init.headers['Idempotency-Key'], /^cli-/);
  assert.equal(calls[0].body.model, 'h3-pro');
  assert.equal(calls[0].body.reference_mode, 'preserve_scene');
  assert.equal(calls[0].body.reference_target, 'earbuds case');
  assert.deepEqual(calls[0].body.content, [
    { type: 'text', text: 'Replace the earbuds case with <Picture 1>' },
    { type: 'video_url', video_url: { url: 'https://cdn.example.com/clip.mp4' }, role: 'reference_video' },
    { type: 'image_url', image_url: { url: 'https://cdn.example.com/camera.png' }, role: 'reference_image' },
  ]);
});

test('swapVideo rejects local file path with actionable HTTPS message', async () => {
  const client = new FablunClient({ apiKey: 'test-key' });
  await assert.rejects(
    () =>
      client.swapVideo({
        video: './clip.mp4',
        refs: ['https://cdn.example.com/camera.png'],
        prompt: 'Replace it',
      }),
    /public https:\/\/ URLs/,
  );
});

test('generate encodes local PNG to image_base64 for unified router models', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-test-'));
  const imgPath = path.join(tmpDir, 'frame.png');
  fs.writeFileSync(imgPath, TINY_PNG);

  const calls = [];
  const client = new FablunClient({
    apiKey: 'test-key-xyz',
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return jsonResponse({ id: 'gen_11111111111111111111111111111111', status: 'queued' }, { status: 202 });
    },
  });

  try {
    const res = await client.generate({
      model: 'magi-2',
      prompt: 'Smooth orbit',
      image: imgPath,
      resolution: '1080P',
      duration: 5,
      ratio: '16:9',
    });
    assert.equal(res.id, 'gen_11111111111111111111111111111111');
    assert.equal(calls[0].url, 'https://fablun.com/api/v3/generations');
    assert.equal(calls[0].body.model, 'magi-2');
    assert.equal(calls[0].body.aspect_ratio, '16:9');
    assert.ok(calls[0].body.image_base64.startsWith('data:image/png;base64,'));
    assert.equal(calls[0].body.image_url, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('generate routes h3-pro I2V to Ark endpoint with base64 data URI and h3-image to /api/v3/images/generations', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-test-'));
  const imgPath = path.join(tmpDir, 'ref.png');
  fs.writeFileSync(imgPath, TINY_PNG);

  const calls = [];
  const client = new FablunClient({
    apiKey: 'test-key',
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (url.includes('/images/')) return jsonResponse({ id: 'img_222', status: 'queued' }, { status: 202 });
      return jsonResponse({ id: 'cgt-333' });
    },
  });

  try {
    await client.generate({ model: 'h3-pro', prompt: 'Animate', image: imgPath, duration: 5 });
    assert.equal(calls[0].url, 'https://fablun.com/api/v3/contents/generations/tasks');
    assert.equal(calls[0].body.content[1].role, 'first_frame');
    assert.ok(calls[0].body.content[1].image_url.url.startsWith('data:image/png;base64,'));

    await client.generate({ model: 'h3-image', prompt: 'Studio shot', image: imgPath, size: '2k-square' });
    assert.equal(calls[1].url, 'https://fablun.com/api/v3/images/generations');
    assert.equal(calls[1].body.size, '2k-square');
    assert.ok(calls[1].body.reference_image.startsWith('data:image/png;base64,'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('downloadTaskMedia uses /api/v3/generations/{id}/media with Bearer auth for router tasks, and omits auth for external S3 URLs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-dl-'));
  const seen = [];

  const client = new FablunClient({
    apiKey: 'secret-bearer-token',
    baseUrl: 'https://fablun.com',
    fetchImpl: async (url, init) => {
      seen.push({ url, auth: init?.headers?.Authorization || null });
      if (url === 'https://fablun.com/api/v3/generations/gen_abc/media') {
        return new Response(Buffer.from('FAKE_MP4_DATA'), {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      }
      if (url === 'https://s3.ap-southeast-1.amazonaws.com/bucket/out.mp4?sig=1') {
        return new Response(Buffer.from('S3_MP4_DATA'), {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  try {
    const out1 = path.join(tmpDir, 'router.mp4');
    const r1 = await client.downloadTaskMedia('gen_abc', out1, {
      task: { id: 'gen_abc', status: 'succeeded', media_url: '/api/generations/gen_abc/media' },
    });
    assert.equal(r1.bytes, 13);
    assert.equal(seen[0].url, 'https://fablun.com/api/v3/generations/gen_abc/media');
    assert.equal(seen[0].auth, 'Bearer secret-bearer-token');

    const out2 = path.join(tmpDir, 'ark.mp4');
    const r2 = await client.downloadTaskMedia('cgt-def', out2, {
      task: {
        id: 'cgt-def',
        status: 'succeeded',
        content: { video_url: 'https://s3.ap-southeast-1.amazonaws.com/bucket/out.mp4?sig=1' },
      },
    });
    assert.equal(r2.bytes, 11);
    assert.equal(seen[1].auth, null, 'Must never leak Bearer token to third-party S3 origin');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('retries transient 503 with identical Idempotency-Key', async () => {
  const keys = [];
  let count = 0;
  const client = new FablunClient({
    apiKey: 'k',
    maxRetries: 1,
    fetchImpl: async (_url, init) => {
      keys.push(init.headers['Idempotency-Key']);
      count += 1;
      if (count === 1) {
        return jsonResponse({ error: { code: 'ServerOverloaded', message: 'busy' } }, { status: 503, headers: { 'retry-after': '0' } });
      }
      return jsonResponse({ id: 'gen_ok', status: 'queued' }, { status: 202 });
    },
  });

  const res = await client.generate({ model: 'magi-2', prompt: 'test' });
  assert.equal(res.id, 'gen_ok');
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test('surfaces structured FablunApiError on 402/422', async () => {
  const client = new FablunClient({
    apiKey: 'k',
    fetchImpl: async () =>
      jsonResponse(
        { error: { code: 'QuotaExceeded', message: 'Insufficient balance', request_id: 'req-999' } },
        { status: 402 },
      ),
  });

  await assert.rejects(
    () => client.generate({ model: 'magi-2', prompt: 'test' }),
    (err) =>
      err instanceof FablunApiError &&
      err.status === 402 &&
      err.code === 'QuotaExceeded' &&
      err.requestId === 'req-999',
  );
});
