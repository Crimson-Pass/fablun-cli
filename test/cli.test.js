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
const TINY_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmp42\x00\x00\x00\x00mp42isom', 'ascii'),
  Buffer.alloc(64),
]);

test('parseArgs handles repeatable --ref/--video flags, --no-browser, --no-cache, and short flags', () => {
  const { positionals, flags } = parseArgs([
    'swap',
    '--mode', 'object',
    '--video', './v.mp4',
    '--ref', './1.png',
    '--ref', './2.png',
    '-p', 'Replace subject',
    '-o', 'out.mp4',
    '--no-audio',
    '--no-cache',
    '--json',
  ]);
  assert.deepEqual(positionals, ['swap']);
  assert.equal(flags.mode, 'object');
  assert.deepEqual(flags.video, ['./v.mp4']);
  assert.deepEqual(flags.ref, ['./1.png', './2.png']);
  assert.equal(flags.prompt, 'Replace subject');
  assert.equal(flags.output, 'out.mp4');
  assert.equal(flags['no-audio'], true);
  assert.equal(flags['no-cache'], true);
  assert.equal(flags.json, true);
});

test('models --offline --json returns public 19+ model snapshot without API key', async () => {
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

    // Verify saved config file actually holds the new key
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
    // 1. Standalone upload
    const c1 = createCapture();
    assert.equal(await runCli(['upload', mp4Path, '--json'], { ...c1, configPath: cfgPath, fetchImpl }), 0, c1.getErr());
    const upOut = JSON.parse(c1.getOut());
    assert.equal(upOut.url, 'https://s3.example.com/in.mp4');
    assert.equal(upOut.cached, false);

    // 2. Swap reuses cached mp4 and uploads only ref.png, with optional prompt omitted!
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

test('quote h3-pro returns exact $0.025/s estimate without network call', async () => {
  const cap = createCapture();
  const code = await runCli(['quote', 'h3-pro', '--resolution', '480p', '--duration', '5', '--json'], cap);
  assert.equal(code, 0);
  const res = JSON.parse(cap.getOut());
  assert.equal(res.estimated_usd, 0.125);
  assert.equal(res.amount_micros, 125_000);
});

test('whoami, balance, init, and 402 JSON/text topup guidance work cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-v021-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevKey = process.env.FABLUN_API_KEY;
  delete process.env.FABLUN_API_KEY;
  fs.writeFileSync(cfgPath, JSON.stringify({ api_key: 'sk-fablun-test021key' }));

  const fetchImpl = async (url) => {
    if (url.endsWith('/api/v3/balance')) {
      return jsonResponse({
        object: 'balance',
        currency: 'USD',
        cash_available_micros: 0,
        general_available_micros: 0,
        h3_pro_trial_available_micros: 1_000_000,
        h3_pro_trial_expires_at: 1893456000,
        reserved_micros: 0,
        is_free_tier: true,
        topup_url: 'https://fablun.com/topup',
      });
    }
    if (url.endsWith('/api/v3/generations')) {
      return jsonResponse({ error: { code: 'QuotaExceeded', message: 'Insufficient balance.' } }, 402);
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    // 1. whoami --live --json
    const c1 = createCapture();
    assert.equal(await runCli(['whoami', '--live', '--json'], { ...c1, configPath: cfgPath, fetchImpl }), 0);
    const w = JSON.parse(c1.getOut());
    assert.equal(w.authenticated, true);
    assert.equal(w.balance.h3_pro_trial_available_micros, 1_000_000);

    // 2. balance human output shows $1.00 H3 Pro credit & topup URL
    const c2 = createCapture();
    assert.equal(await runCli(['balance'], { ...c2, configPath: cfgPath, fetchImpl }), 0);
    assert.match(c2.getOut(), /\$1\.00/);
    assert.match(c2.getOut(), /https:\/\/fablun\.com\/topup/);

    // 3. init skips login when already authenticated and installs skill via hook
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

    // 4. 402 error in --json returns retryable=false, topup_url, free_credit_scope
    const c4 = createCapture();
    assert.equal(
      await runCli(['generate', 'magi-2', '--prompt', 'test', '--json'], { ...c4, configPath: cfgPath, fetchImpl }),
      1,
    );
    const errJson = JSON.parse(c4.getOut());
    assert.equal(errJson.error.status, 402);
    assert.equal(errJson.error.retryable, false);
    assert.equal(errJson.error.topup_url, 'https://fablun.com/topup');
    assert.equal(errJson.error.free_credit_scope, 'h3-pro');
  } finally {
    if (prevKey !== undefined) process.env.FABLUN_API_KEY = prevKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
