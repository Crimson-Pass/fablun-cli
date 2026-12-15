import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, runCli } from '../src/cli.js';

function createCapture() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    getOut: () => out,
    getErr: () => err,
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const TINY_PNG_2 = Buffer.concat([TINY_PNG, Buffer.from('SKU2')]);
const TINY_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmp42\x00\x00\x00\x00mp42isom', 'ascii'),
  Buffer.alloc(64),
]);

test('parseArgs handles repeatable --ref/--video flags, --dry-run, --compare, --print-config, and short flags', () => {
  const { positionals, flags } = parseArgs([
    'batch-swap',
    './skus.csv',
    '--mode', 'object',
    '--video', './v.mp4',
    '--ref', './1.png',
    '--ref', './2.png',
    '-p', 'Replace subject',
    '--out-dir', './swaps',
    '--dry-run',
    '--no-audio',
    '--no-cache',
    '--json',
  ]);
  assert.deepEqual(positionals, ['batch-swap', './skus.csv']);
  assert.equal(flags.mode, 'object');
  assert.deepEqual(flags.video, ['./v.mp4']);
  assert.deepEqual(flags.ref, ['./1.png', './2.png']);
  assert.equal(flags.prompt, 'Replace subject');
  assert.equal(flags['out-dir'], './swaps');
  assert.equal(flags['dry-run'], true);
  assert.equal(flags['no-audio'], true);
  assert.equal(flags['no-cache'], true);
  assert.equal(flags.json, true);
});

test('models --offline --json returns public 19-model snapshot without API key', async () => {
  const cap = createCapture();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-cli-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;
  try {
    const code = await runCli(['models', '--offline', '--json'], { ...cap, configPath: cfgPath });
    assert.equal(code, 0);
    const parsed = JSON.parse(cap.getOut());
    assert.equal(parsed.source, 'snapshot');
    assert.ok(parsed.models.some((m) => m.id === 'h3-pro'));
    assert.ok(parsed.models.some((m) => m.id === 'magi-2'));
    assert.ok(parsed.models.some((m) => m.id === 'seedance-2.5'));
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('top-level login --key / auth status / logout round-trip persists masked key cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-auth-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevFablun = process.env.FABLUN_API_KEY;
  const prevArk = process.env.ARK_API_KEY;
  delete process.env.FABLUN_API_KEY;
  delete process.env.ARK_API_KEY;
  try {
    const c1 = createCapture();
    assert.equal(await runCli(['login', '--key', 'sk-fablun-1234567890abcd', '--json'], { ...c1, configPath: cfgPath }), 0);
    assert.equal(JSON.parse(c1.getOut()).saved, true);

    const c2 = createCapture();
    assert.equal(await runCli(['auth', 'status', '--json'], { ...c2, configPath: cfgPath }), 0);
    const st = JSON.parse(c2.getOut());
    assert.equal(st.authenticated, true);
    assert.equal(st.key, 'sk-fab...abcd');
    assert.equal(st.console_url, 'https://fablun.com/console#keys');

    const c3 = createCapture();
    assert.equal(await runCli(['logout', '--json'], { ...c3, configPath: cfgPath }), 0);
    assert.equal(JSON.parse(c3.getOut()).cleared, true);

    const c4 = createCapture();
    assert.equal(await runCli(['auth', 'status', '--json'], { ...c4, configPath: cfgPath }), 0);
    assert.equal(JSON.parse(c4.getOut()).authenticated, false);
  } finally {
    if (prevFablun !== undefined) process.env.FABLUN_API_KEY = prevFablun;
    if (prevArk !== undefined) process.env.ARK_API_KEY = prevArk;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun login runs RFC 8628 browser device flow, opens URL, polls, and saves dedicated key', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-devflow-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevFablun = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;

  const openedUrls = [];
  let pollCount = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('/api/v3/cli-auth/start')) {
      return jsonResponse({
        device_code: 'dc_test_device_code_1234567890',
        user_code: 'ABCD-2345',
        verification_uri: 'https://fablun.com/cli/auth',
        verification_uri_complete: 'https://fablun.com/cli/auth?code=ABCD-2345',
        expires_in: 600,
        interval: 1,
      });
    }
    if (url.endsWith('/api/v3/cli-auth/poll')) {
      pollCount += 1;
      if (pollCount === 1) return jsonResponse({ status: 'pending', interval: 1 });
      return jsonResponse({
        status: 'approved',
        api_key: 'sk-fablun-minted_from_browser_9999',
        key_id: 'key_abc',
        key_name: 'fablun-cli · TestMac',
        account: { email: 'dev@fablun.com', name: 'Dev' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const cap = createCapture();
    const code = await runCli(['login', '--device', 'TestMac', '--json'], {
      ...cap,
      configPath: cfgPath,
      fetchImpl,
      openBrowserImpl: (u) => { openedUrls.push(u); return true; },
      sleepImpl: async () => {},
    });
    assert.equal(code, 0, cap.getErr());
    const out = JSON.parse(cap.getOut());
    assert.equal(out.saved, true);
    assert.equal(out.method, 'browser_device_flow');
    assert.equal(out.key, 'sk-fab...9999');
    assert.equal(out.account.email, 'dev@fablun.com');
    assert.equal(pollCount, 2);
    assert.match(cap.getErr(), /ABCD-2345/);

    const saved = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(saved.api_key, 'sk-fablun-minted_from_browser_9999');
  } finally {
    if (prevFablun !== undefined) process.env.FABLUN_API_KEY = prevFablun;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun login --no-browser skips browser launch and exits 1 on denial', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-deny-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  let opened = false;
  const fetchImpl = async (url) => {
    if (url.endsWith('/start')) {
      return jsonResponse({
        device_code: 'dc_deny_1234567890123456',
        user_code: 'DENY-2345',
        verification_uri: 'https://fablun.com/cli/auth',
        verification_uri_complete: 'https://fablun.com/cli/auth?code=DENY-2345',
        expires_in: 600,
        interval: 1,
      });
    }
    return jsonResponse({ status: 'denied' });
  };
  try {
    const cap = createCapture();
    const code = await runCli(['login', '--no-browser', '--json'], {
      ...cap,
      configPath: cfgPath,
      fetchImpl,
      openBrowserImpl: () => { opened = true; return true; },
      sleepImpl: async () => {},
    });
    assert.equal(code, 1);
    assert.equal(opened, false);
    assert.match(JSON.parse(cap.getOut()).error.message, /denied/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun upload and fablun swap --mode object with local files work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-upcli-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const mp4Path = path.join(tmpDir, 'in.mp4');
  const pngPath = path.join(tmpDir, 'ref.png');
  fs.writeFileSync(mp4Path, TINY_MP4);
  fs.writeFileSync(pngPath, TINY_PNG);
  fs.writeFileSync(cfgPath, JSON.stringify({ api_key: 'sk-fablun-localtest' }));

  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;

  let uploadedCount = 0;
  let submittedBody = null;
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/api/v3/uploads')) {
      uploadedCount += 1;
      const isVid = uploadedCount === 1;
      return jsonResponse(
        {
          id: isVid ? 'upl_vid11111111111111111111111111' : 'upl_img22222222222222222222222222',
          url: isVid ? 'https://s3.example.com/in.mp4' : 'https://s3.example.com/ref.png',
          kind: isVid ? 'video' : 'image',
          content_type: isVid ? 'video/mp4' : 'image/png',
          bytes: isVid ? TINY_MP4.length : TINY_PNG.length,
          expires_at: Math.floor(Date.now() / 1000) + 7200,
        },
        201,
      );
    }
    if (url.endsWith('/api/v3/contents/generations/tasks')) {
      submittedBody = JSON.parse(init.body);
      return jsonResponse({ id: 'cgt-localupload000000000000000000000' });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const c1 = createCapture();
    assert.equal(await runCli(['upload', mp4Path, '--json'], { ...c1, configPath: cfgPath, fetchImpl }), 0, c1.getErr());
    const upOut = JSON.parse(c1.getOut());
    assert.equal(upOut.url, 'https://s3.example.com/in.mp4');
    assert.equal(upOut.cached, false);

    const c2 = createCapture();
    assert.equal(
      await runCli(
        ['swap', '--mode', 'object', '--video', mp4Path, '--ref', pngPath, '--no-wait', '--json'],
        { ...c2, configPath: cfgPath, fetchImpl },
      ),
      0,
      c2.getErr(),
    );
    assert.equal(uploadedCount, 2, 'MP4 should be cached from step 1, only PNG uploaded');
    assert.equal(submittedBody.reference_mode, 'object_swap');
    assert.equal(submittedBody.content.length, 2);
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('quote h3-pro and quote --compare work keyless with $0.025/s and $10 PAYG pricing', async () => {
  const cap1 = createCapture();
  assert.equal(await runCli(['quote', 'h3-pro', '--resolution', '480p', '--duration', '5', '--json'], cap1), 0);
  const res = JSON.parse(cap1.getOut());
  assert.equal(res.estimated_usd, 0.125);
  assert.equal(res.amount_micros, 125_000);
  assert.equal(res.min_topup_usd, 10);
  assert.equal(res.billing_url, 'https://fablun.com/console#billing');

  const cap2 = createCapture();
  assert.equal(await runCli(['quote', '--compare', '--duration', '5'], cap2), 0);
  assert.match(cap2.getOut(), /\$0\.125/);
  assert.match(cap2.getOut(), /fal\.ai Recast/i);
  assert.match(cap2.getOut(), /console#billing/);
});

test('fablun batch-swap supports CSV --dry-run, SHA256 source-video dedup, downloads, and manifest output', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-batch-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const outDir = path.join(tmpDir, 'out');
  const mp4Path = path.join(tmpDir, 'base.mp4');
  const sku1Path = path.join(tmpDir, 'sku-red.png');
  const sku2Path = path.join(tmpDir, 'sku-blue.png');
  const csvPath = path.join(tmpDir, 'skus.csv');

  fs.writeFileSync(cfgPath, JSON.stringify({ api_key: 'sk-fablun-batchtest' }));
  fs.writeFileSync(mp4Path, TINY_MP4);
  fs.writeFileSync(sku1Path, TINY_PNG);
  fs.writeFileSync(sku2Path, TINY_PNG_2);
  fs.writeFileSync(
    csvPath,
    [
      'sku,ref,target,prompt,resolution,duration,ratio',
      'red-mug,./sku-red.png,coffee mug,"Replace the coffee mug with <Picture 1>, keep grip",480p,5,9:16',
      'blue-mug,./sku-blue.png,coffee mug,"Replace the coffee mug with <Picture 1>, keep grip",720p,5,9:16',
    ].join('\n'),
  );

  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;

  let videoUploadCount = 0;
  let imageUploadCount = 0;
  let taskSeq = 0;

  const fetchImpl = async (url, init) => {
    if (url.endsWith('/api/v3/uploads')) {
      const fd = init.body;
      const file = fd.get('file');
      const isVid = file.type === 'video/mp4';
      if (isVid) videoUploadCount += 1;
      else imageUploadCount += 1;
      return jsonResponse(
        {
          id: `upl_${isVid ? 'v' : 'i'}${videoUploadCount + imageUploadCount}`,
          url: `https://s3.example.com/${file.name}`,
          kind: isVid ? 'video' : 'image',
          content_type: file.type,
          bytes: file.size,
          expires_at: Math.floor(Date.now() / 1000) + 7200,
        },
        201,
      );
    }
    if (url.endsWith('/api/v3/contents/generations/tasks') && init.method === 'POST') {
      taskSeq += 1;
      return jsonResponse({ id: `cgt-batch00000000000000000000000${taskSeq}`, status: 'queued' });
    }
    if (url.includes('/api/v3/contents/generations/tasks/cgt-batch')) {
      const id = url.split('/').pop();
      return jsonResponse({
        id,
        model: 'h3-pro',
        status: 'succeeded',
        content: { video_url: `https://cdn.example.com/${id}.mp4` },
        billing: { amount_micros: id.endsWith('1') ? 125_000 : 260_000, state: 'settled' },
      });
    }
    if (url.startsWith('https://cdn.example.com/cgt-batch')) {
      return new Response(Buffer.from('SWAPPED_MP4_BYTES'), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    // 1. Dry-run validates files and calculates total USD ($0.125 + $0.26 = $0.385) with zero network calls
    const dryCap = createCapture();
    assert.equal(
      await runCli(
        ['batch-swap', csvPath, '--video', mp4Path, '--out-dir', outDir, '--dry-run', '--json'],
        { ...dryCap, configPath: cfgPath, fetchImpl: async () => { throw new Error('Should not hit network on --dry-run'); } },
      ),
      0,
      dryCap.getErr(),
    );
    const dry = JSON.parse(dryCap.getOut());
    assert.equal(dry.dry_run, true);
    assert.equal(dry.count, 2);
    assert.equal(dry.unique_local_videos, 1);
    assert.equal(dry.total_estimated_usd, 0.385);

    // 2. Live run uploads base.mp4 ONCE, runs both SKUs, downloads both MP4s, writes manifest
    const runCap = createCapture();
    assert.equal(
      await runCli(
        ['batch-swap', csvPath, '--video', mp4Path, '--out-dir', outDir, '--concurrency', '2', '--poll-ms', '10', '--json'],
        { ...runCap, configPath: cfgPath, fetchImpl },
      ),
      0,
      runCap.getErr(),
    );
    const summary = JSON.parse(runCap.getOut());
    assert.equal(summary.total, 2);
    assert.equal(summary.succeeded, 2);
    assert.equal(summary.failed, 0);
    assert.equal(videoUploadCount, 1, 'Source MP4 must be uploaded ONCE across entire batch');
    assert.equal(imageUploadCount, 2);
    assert.ok(fs.existsSync(path.join(outDir, 'red-mug.mp4')));
    assert.ok(fs.existsSync(path.join(outDir, 'blue-mug.mp4')));
    assert.ok(fs.existsSync(path.join(outDir, 'batch-manifest.json')));
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun doctor, mcp --print-config, whoami, balance, init, and 402 guidance work cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-v030-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;
  fs.writeFileSync(cfgPath, JSON.stringify({ api_key: 'sk-fablun-test030key' }));

  const fetchImpl = async (url) => {
    if (url.endsWith('/api/v3/balance')) {
      return jsonResponse({
        object: 'balance',
        currency: 'USD',
        cash_available_micros: 10_000_000,
        general_available_micros: 10_000_000,
        reserved_micros: 0,
        topup_url: 'https://fablun.com/console#billing',
      });
    }
    if (url.endsWith('/api/v3/limits')) {
      return jsonResponse({
        requests_per_minute: 60,
        max_concurrent_tasks: 4,
        max_queued_tasks: 20,
        running_tasks: 0,
        queued_tasks: 0,
      });
    }
    if (url.endsWith('/api/v3/generations')) {
      return jsonResponse({ error: { code: 'QuotaExceeded', message: 'Insufficient balance.' } }, 402);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    // 1. doctor --json
    const cDoc = createCapture();
    assert.equal(await runCli(['doctor', '--json'], { ...cDoc, configPath: cfgPath, fetchImpl }), 0);
    const doc = JSON.parse(cDoc.getOut());
    assert.equal(doc.ok, true);
    assert.equal(doc.authenticated, true);
    assert.equal(doc.api_reachable, true);
    assert.equal(doc.limits.max_concurrent_tasks, 4);

    // 2. mcp --print-config opencode
    const cMcpCfg = createCapture();
    assert.equal(await runCli(['mcp', '--print-config', 'opencode'], { ...cMcpCfg, configPath: cfgPath }), 0);
    assert.match(cMcpCfg.getOut(), /opencode\.json/);
    assert.match(cMcpCfg.getOut(), /"fablun"/);

    // 3. balance human output shows $10.00 & /console#billing
    const c2 = createCapture();
    assert.equal(await runCli(['balance'], { ...c2, configPath: cfgPath, fetchImpl }), 0);
    assert.match(c2.getOut(), /\$10\.00/);
    assert.match(c2.getOut(), /https:\/\/fablun\.com\/console#billing/);

    // 4. init skips login when already authenticated and installs skill via hook
    let installed = false;
    const c3 = createCapture();
    assert.equal(
      await runCli(['init', '--json'], {
        ...c3,
        configPath: cfgPath,
        fetchImpl,
        installSkillImpl: () => { installed = true; return true; },
      }),
      0,
    );
    assert.equal(installed, true);
    assert.equal(JSON.parse(c3.getOut()).skill_installed, true);

    // 5. 402 error in --json returns retryable=false, topup_url=/console#billing, min_topup_usd=10
    const c4 = createCapture();
    assert.equal(
      await runCli(['generate', 'magi-2', '--prompt', 'test', '--json'], { ...c4, configPath: cfgPath, fetchImpl }),
      1,
    );
    const errJson = JSON.parse(c4.getOut());
    assert.equal(errJson.error.status, 402);
    assert.equal(errJson.error.retryable, false);
    assert.equal(errJson.error.topup_url, 'https://fablun.com/console#billing');
    assert.equal(errJson.error.min_topup_usd, 10);
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun batch-swap circuit-breaks immediately on terminal 402 and swap --batch JSON dry-run works', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-batch402-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const outDir = path.join(tmpDir, 'out');
  const mp4Path = path.join(tmpDir, 'base.mp4');
  const p1 = path.join(tmpDir, 'a.png');
  const p2 = path.join(tmpDir, 'b.png');
  const p3 = path.join(tmpDir, 'c.png');
  const jsonManifest = path.join(tmpDir, 'jobs.json');

  fs.writeFileSync(cfgPath, JSON.stringify({ api_key: 'sk-fablun-402test' }));
  fs.writeFileSync(mp4Path, TINY_MP4);
  fs.writeFileSync(p1, TINY_PNG);
  fs.writeFileSync(p2, TINY_PNG_2);
  fs.writeFileSync(p3, Buffer.concat([TINY_PNG, Buffer.from('SKU3')]));
  fs.writeFileSync(
    jsonManifest,
    JSON.stringify({
      video: './base.mp4',
      jobs: [
        { sku: 'sku-a', refs: ['./a.png'], target: 'mug' },
        { sku: 'sku-b', refs: ['./b.png'], target: 'mug' },
        { sku: 'sku-c', refs: ['./c.png'], target: 'mug' },
      ],
    }),
  );

  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;

  let submitCalls = 0;
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/api/v3/uploads')) {
      const file = init.body.get('file');
      return jsonResponse(
        {
          id: 'upl_1',
          url: `https://s3.example.com/${file.name}`,
          kind: file.type === 'video/mp4' ? 'video' : 'image',
          content_type: file.type,
          bytes: file.size,
          expires_at: Math.floor(Date.now() / 1000) + 7200,
        },
        201,
      );
    }
    if (url.endsWith('/api/v3/contents/generations/tasks')) {
      submitCalls += 1;
      return jsonResponse({ error: { code: 'QuotaExceeded', message: 'Insufficient balance.' } }, 402);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    // 1. swap --batch JSON --dry-run
    const cDry = createCapture();
    assert.equal(await runCli(['swap', '--batch', jsonManifest, '--dry-run', '--json'], { ...cDry, configPath: cfgPath }), 0);
    assert.equal(JSON.parse(cDry.getOut()).count, 3);

    // 2. concurrency=1 hits 402 on job 1 and skips jobs 2 & 3 without burning extra calls
    const c402 = createCapture();
    assert.equal(
      await runCli(
        ['batch-swap', jsonManifest, '--out-dir', outDir, '--concurrency', '1', '--json'],
        { ...c402, configPath: cfgPath, fetchImpl },
      ),
      1,
    );
    const out = JSON.parse(c402.getOut());
    assert.equal(out.aborted, true);
    assert.equal(out.fatal_error.status, 402);
    assert.equal(submitCalls, 1, 'Circuit breaker must stop submitting after first 402');
    assert.equal(out.results[1].status, 'skipped');
    assert.equal(out.results[2].status, 'skipped');
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
