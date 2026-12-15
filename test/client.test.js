import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FablunClient, FablunApiError, detectTaskKind, formatMicrosUsd } from '../src/client.js';
import { detectUploadMedia } from '../src/media.js';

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

// Valid minimal ISO BMFF MP4 header
const TINY_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmp42\x00\x00\x00\x00mp42isom', 'ascii'),
  Buffer.alloc(64),
]);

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

test('detectUploadMedia prints actionable ffmpeg hint for .mov video files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-mov-'));
  const movPath = path.join(tmpDir, 'raw-clip.mov');
  fs.writeFileSync(movPath, Buffer.from('NOT_AN_MP4_CONTAINER_HEADER_BYTES'));
  try {
    assert.throws(
      () => detectUploadMedia(movPath, { expectedKind: 'video' }),
      /ffmpeg -i .*raw-clip\.mov.*libx264/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('swapVideo sends preserve_scene payload with Idempotency-Key and User-Agent', async () => {
  const calls = [];
  const client = new FablunClient({
    apiKey: 'test-key-123',
    baseUrl: 'https://fablun.com',
    uploadCachePath: null,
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

test('swapVideo auto-uploads local MP4 and PNG via /api/v3/uploads, caches by SHA256, and supports character_swap without prompt', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-upload-'));
  const mp4Path = path.join(tmpDir, 'clip.mp4');
  const pngPath = path.join(tmpDir, 'char.png');
  const cachePath = path.join(tmpDir, 'upload-cache.json');
  fs.writeFileSync(mp4Path, TINY_MP4);
  fs.writeFileSync(pngPath, TINY_PNG);

  let uploadCalls = 0;
  const taskBodies = [];
  const client = new FablunClient({
    apiKey: 'test-key-upload',
    baseUrl: 'https://fablun.com',
    uploadCachePath: cachePath,
    fetchImpl: async (url, init) => {
      if (url === 'https://fablun.com/api/v3/uploads') {
        uploadCalls += 1;
        assert.equal(init.method, 'POST');
        assert.equal(init.headers.Authorization, 'Bearer test-key-upload');
        const isFirst = uploadCalls === 1;
        return jsonResponse(
          {
            id: isFirst ? 'upl_11111111111111111111111111111111' : 'upl_22222222222222222222222222222222',
            url: isFirst ? 'https://s3.example.com/api-uploads/clip.mp4' : 'https://s3.example.com/api-uploads/char.png',
            kind: isFirst ? 'video' : 'image',
            content_type: isFirst ? 'video/mp4' : 'image/png',
            bytes: isFirst ? TINY_MP4.length : TINY_PNG.length,
            expires_at: Math.floor(Date.now() / 1000) + 7200,
            expires_in: 7200,
          },
          { status: 201 },
        );
      }
      if (url === 'https://fablun.com/api/v3/contents/generations/tasks') {
        taskBodies.push(JSON.parse(init.body));
        return jsonResponse({ id: 'cgt-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  try {
    const r1 = await client.swapVideo({
      mode: 'character',
      video: mp4Path,
      refs: [pngPath],
      target: 'ignored in character_swap',
    });
    assert.equal(r1.id, 'cgt-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    assert.equal(uploadCalls, 2);
    assert.equal(taskBodies[0].reference_mode, 'character_swap');
    assert.equal(taskBodies[0].reference_target, undefined);
    assert.deepEqual(taskBodies[0].content, [
      { type: 'video_url', video_url: { url: 'https://s3.example.com/api-uploads/clip.mp4' }, role: 'reference_video' },
      { type: 'image_url', image_url: { url: 'https://s3.example.com/api-uploads/char.png' }, role: 'reference_image' },
    ]);

    const uploadedEvents = [];
    await client.swapVideo({
      mode: 'object',
      video: mp4Path,
      refs: [pngPath],
      target: 'coffee cup',
      onUpload: (ev) => uploadedEvents.push(ev),
    });
    assert.equal(uploadCalls, 2, 'Should reuse SHA256 cache on repeat swap');
    assert.equal(uploadedEvents.every((e) => e.cached === true), true);
    assert.equal(taskBodies[1].reference_mode, 'object_swap');
    assert.equal(taskBodies[1].reference_target, 'coffee cup');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('startCliAuth and pollCliAuth omit Authorization header', async () => {
  const seen = [];
  const client = new FablunClient({
    apiKey: 'should-not-be-sent',
    baseUrl: 'https://fablun.com',
    fetchImpl: async (url, init) => {
      seen.push({ url, auth: init.headers.Authorization || null, body: JSON.parse(init.body) });
      if (url.endsWith('/start')) {
        return jsonResponse({ device_code: 'dc_1234567890123456', user_code: 'ABCD-2345', interval: 2, expires_in: 600 });
      }
      return jsonResponse({ status: 'pending', interval: 2 });
    },
  });

  const s = await client.startCliAuth({ deviceName: 'DevBox' });
  assert.equal(s.user_code, 'ABCD-2345');
  const p = await client.pollCliAuth(s.device_code);
  assert.equal(p.status, 'pending');
  assert.equal(seen[0].auth, null);
  assert.equal(seen[1].auth, null);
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

test('surfaces structured FablunApiError with retryable=false, console#billing topupUrl, and $10 min on 402', async () => {
  const client = new FablunClient({
    apiKey: 'k',
    baseUrl: 'https://fablun.com',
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
      err.requestId === 'req-999' &&
      err.retryable === false &&
      err.topupUrl === 'https://fablun.com/console#billing' &&
      err.minTopupUsd === 10 &&
      /\$10/.test(err.message) &&
      !/\$1\.00 free/i.test(err.message),
  );
});

test('surfaces structured FablunApiError with console#keys guidance on 401 and missing key', async () => {
  const noKeyClient = new FablunClient({ apiKey: '', baseUrl: 'https://fablun.com' });
  await assert.rejects(
    () => noKeyClient.getBalance(),
    (err) =>
      err instanceof FablunApiError &&
      err.status === 401 &&
      err.code === 'missing_api_key' &&
      err.consoleUrl === 'https://fablun.com/console#keys' &&
      err.retryable === false,
  );

  const badKeyClient = new FablunClient({
    apiKey: 'bad-key',
    baseUrl: 'https://fablun.com',
    fetchImpl: async () => jsonResponse({ error: { code: 'InvalidKey', message: 'Unauthorized' } }, { status: 401 }),
  });
  await assert.rejects(
    () => badKeyClient.getBalance(),
    (err) =>
      err instanceof FablunApiError &&
      err.status === 401 &&
      err.consoleUrl === 'https://fablun.com/console#keys' &&
      err.retryable === false,
  );
});

test('waitForTask supports non-throwing bounded returnOnTimeout for anti-timeout polling', async () => {
  const client = new FablunClient({
    apiKey: 'k',
    fetchImpl: async () => jsonResponse({ id: 'cgt-running', status: 'running' }),
  });
  const res = await client.waitForTask('cgt-running', {
    pollIntervalMs: 10,
    timeoutMs: 25,
    returnOnTimeout: true,
  });
  assert.equal(res.done, false);
  assert.equal(res.timedOut, true);
  assert.equal(res.task.status, 'running');
});

test('quoteComparison returns H3 Pro 480p/720p and fal Recast savings benchmarks', () => {
  const client = new FablunClient();
  const cmp = client.quoteComparison({ duration: 5 });
  assert.equal(cmp.duration, 5);
  assert.equal(cmp.min_topup_usd, 10);
  assert.equal(cmp.entries[0].per_clip_usd, 0.125);
  assert.equal(cmp.entries[0].per_100_clips_usd, 12.5);
  assert.equal(cmp.entries[1].per_clip_usd, 0.26);
  assert.ok(cmp.entries.some((e) => /fal\.ai Recast/i.test(e.provider)));
});

test('getBalance reads /api/v3/balance directly', async () => {
  const client = new FablunClient({
    apiKey: 'k',
    baseUrl: 'https://fablun.com',
    fetchImpl: async (url) => {
      assert.equal(url, 'https://fablun.com/api/v3/balance');
      return jsonResponse({
        object: 'balance',
        currency: 'USD',
        cash_available_micros: 15_000_000,
        general_available_micros: 15_000_000,
        topup_url: 'https://fablun.com/console#billing',
      });
    },
  });
  const bal = await client.getBalance();
  assert.equal(bal.general_available_micros, 15_000_000);
  assert.equal(bal.topup_url, 'https://fablun.com/console#billing');
});
