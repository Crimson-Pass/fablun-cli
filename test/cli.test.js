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

test('parseArgs handles repeatable --ref/--video flags and short flags', () => {
  const { positionals, flags } = parseArgs([
    'swap',
    '--video', 'https://a.com/v.mp4',
    '--ref', 'https://a.com/1.png',
    '--ref', 'https://a.com/2.png',
    '-p', 'Replace subject',
    '-o', 'out.mp4',
    '--no-audio',
    '--json',
  ]);
  assert.deepEqual(positionals, ['swap']);
  assert.deepEqual(flags.video, ['https://a.com/v.mp4']);
  assert.deepEqual(flags.ref, ['https://a.com/1.png', 'https://a.com/2.png']);
  assert.equal(flags.prompt, 'Replace subject');
  assert.equal(flags.output, 'out.mp4');
  assert.equal(flags['no-audio'], true);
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

test('auth login / status / logout round-trip persists masked key cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-auth-'));
  const cfgPath = path.join(tmpDir, 'config.json');
  const prevFablun = process.env.FABLUN_API_KEY;
  const prevArk = process.env.ARK_API_KEY;
  delete process.env.FABLUN_API_KEY;
  delete process.env.ARK_API_KEY;
  try {
    const c1 = createCapture();
    assert.equal(await runCli(['auth', 'login', '--key', 'fab_live_1234567890abcd', '--json'], { ...c1, configPath: cfgPath }), 0);
    assert.equal(JSON.parse(c1.getOut()).saved, true);

    const c2 = createCapture();
    assert.equal(await runCli(['auth', 'status', '--json'], { ...c2, configPath: cfgPath }), 0);
    const st = JSON.parse(c2.getOut());
    assert.equal(st.authenticated, true);
    assert.equal(st.key, 'fab_li...abcd');

    const c3 = createCapture();
    assert.equal(await runCli(['auth', 'logout', '--json'], { ...c3, configPath: cfgPath }), 0);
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

test('quote h3-pro returns exact $0.025/s estimate without network call', async () => {
  const cap = createCapture();
  const code = await runCli(['quote', 'h3-pro', '--resolution', '480p', '--duration', '5', '--json'], cap);
  assert.equal(code, 0);
  const res = JSON.parse(cap.getOut());
  assert.equal(res.estimated_usd, 0.125);
  assert.equal(res.amount_micros, 125_000);
});
