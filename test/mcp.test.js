import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { FablunClient } from '../src/client.js';
import { MAX_MCP_WAIT_SECONDS, MCP_TOOLS, processMcpMessage, runMcpServer } from '../src/mcp.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const TINY_MP4 = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmp42\x00\x00\x00\x00mp42isom', 'ascii'),
  Buffer.alloc(64),
]);

test('MCP initialize, tools/list (7 annotated tools), quote, and async-first swap_video work over JSON-RPC 2.0', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fablun-mcp-'));
  const mp4Path = path.join(tmpDir, 'clip.mp4');
  const pngPath = path.join(tmpDir, 'actor.png');
  fs.writeFileSync(mp4Path, TINY_MP4);
  fs.writeFileSync(pngPath, TINY_PNG);

  let uploadCalls = 0;
  let lastSwapBody = null;
  const client = new FablunClient({
    apiKey: 'test-key',
    uploadCachePath: path.join(tmpDir, 'cache.json'),
    fetchImpl: async (url, init) => {
      if (url.endsWith('/api/v3/uploads')) {
        uploadCalls += 1;
        return new Response(
          JSON.stringify({
            id: `upl_${uploadCalls}`,
            url: uploadCalls === 1 ? 'https://s3.example.com/clip.mp4' : 'https://s3.example.com/actor.png',
            kind: uploadCalls === 1 ? 'video' : 'image',
            content_type: uploadCalls === 1 ? 'video/mp4' : 'image/png',
            bytes: 100,
            expires_at: Math.floor(Date.now() / 1000) + 7200,
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('/api/v3/contents/generations/tasks')) {
        lastSwapBody = JSON.parse(init.body);
        return new Response(JSON.stringify({ id: 'cgt-1234567890abcdef1234567890abcdef', status: 'queued' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  try {
    const init = await processMcpMessage(client, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } },
    });
    assert.equal(init.result.serverInfo.name, 'fablun-mcp');
    assert.equal(init.result.protocolVersion, '2025-03-26');

    const notif = await processMcpMessage(client, {
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    assert.equal(notif, null);

    const list = await processMcpMessage(client, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(list.result.tools.length, 7);
    assert.equal(list.result.tools.length, MCP_TOOLS.length);
    for (const tool of list.result.tools) {
      assert.ok(tool.annotations && typeof tool.annotations.readOnlyHint === 'boolean', `${tool.name} missing annotations`);
    }
    assert.equal(list.result.tools.find((t) => t.name === 'fablun_balance').annotations.readOnlyHint, true);
    assert.equal(list.result.tools.find((t) => t.name === 'fablun_get_task').annotations.readOnlyHint, true);

    const quote = await processMcpMessage(client, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'fablun_quote', arguments: { model: 'h3-pro', resolution: '480p', duration: 5 } },
    });
    assert.equal(quote.result.isError, false);
    assert.equal(JSON.parse(quote.result.content[0].text).estimated_usd, 0.125);

    const compare = await processMcpMessage(client, {
      jsonrpc: '2.0',
      id: 31,
      method: 'tools/call',
      params: { name: 'fablun_quote', arguments: { compare: true, duration: 5 } },
    });
    assert.equal(compare.result.isError, false);
    assert.equal(JSON.parse(compare.result.content[0].text).entries[0].per_clip_usd, 0.125);

    const swap = await processMcpMessage(client, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'fablun_swap_video',
        arguments: {
          reference_mode: 'character_swap',
          video_url: mp4Path,
          ref_image_urls: [pngPath],
          wait: false,
        },
      },
    });
    assert.equal(swap.result.isError, false, swap.result.content[0].text);
    assert.equal(uploadCalls, 2);
    assert.equal(lastSwapBody.reference_mode, 'character_swap');
    const swapOut = JSON.parse(swap.result.content[0].text);
    assert.equal(swapOut.id, 'cgt-1234567890abcdef1234567890abcdef');
    assert.equal(swapOut.task_id, 'cgt-1234567890abcdef1234567890abcdef');
    assert.equal(swapOut.estimated_usd, 0.125);
    assert.equal(swapOut.done, false);
    assert.match(swapOut.next_action, /fablun_get_task.*wait_seconds=25/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fablun_balance returns actionable unauthenticated guidance without crashing and live USD balance when authenticated', async () => {
  const keyless = new FablunClient({ apiKey: '', baseUrl: 'https://fablun.com' });
  const r1 = await processMcpMessage(keyless, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'fablun_balance', arguments: {} },
  });
  assert.equal(r1.result.isError, false);
  const d1 = JSON.parse(r1.result.content[0].text);
  assert.equal(d1.authenticated, false);
  assert.equal(d1.console_url, 'https://fablun.com/console#keys');

  const authed = new FablunClient({
    apiKey: 'sk-fablun-live',
    baseUrl: 'https://fablun.com',
    fetchImpl: async (url) => {
      if (url.endsWith('/api/v3/balance')) {
        return new Response(
          JSON.stringify({
            currency: 'USD',
            general_available_micros: 12_500_000,
            reserved_micros: 0,
            topup_url: 'https://fablun.com/console#billing',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v3/limits')) {
        return new Response(
          JSON.stringify({
            requests_per_minute: 60,
            max_concurrent_tasks: 4,
            max_queued_tasks: 20,
            running_tasks: 0,
            queued_tasks: 0,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  const r2 = await processMcpMessage(authed, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'fablun_balance', arguments: {} },
  });
  assert.equal(r2.result.isError, false);
  const d2 = JSON.parse(r2.result.content[0].text);
  assert.equal(d2.authenticated, true);
  assert.equal(d2.general_balance_usd, 12.5);
  assert.equal(d2.limits.max_concurrent_tasks, 4);
  assert.match(d2.next_action, /100 five-second 480p H3 Pro swaps/);
});

test('fablun_get_task bounded wait returns non-error timed_out_chunk=true and emits notifications/progress', async () => {
  const client = new FablunClient({
    apiKey: 'sk-test',
    fetchImpl: async () =>
      new Response(JSON.stringify({ id: 'cgt-slowtask', model: 'h3-pro', status: 'running', poll_after_seconds: 1 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });

  const notifications = [];
  const res = await processMcpMessage(
    client,
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'fablun_get_task',
        arguments: { task_id: 'cgt-slowtask', wait_seconds: 1 },
        _meta: { progressToken: 'prog-1' },
      },
    },
    { onNotify: (n) => notifications.push(n) },
  );

  assert.equal(res.result.isError, false);
  const body = JSON.parse(res.result.content[0].text);
  assert.equal(body.task_id, 'cgt-slowtask');
  assert.equal(body.done, false);
  assert.equal(body.timed_out_chunk, true);
  assert.match(body.next_action, /do NOT resubmit/i);
  assert.ok(notifications.length >= 1, 'Expected at least one notifications/progress event');
  assert.equal(notifications[0].method, 'notifications/progress');
  assert.equal(notifications[0].params.progressToken, 'prog-1');
  assert.equal(MAX_MCP_WAIT_SECONDS, 45);
});

test('runMcpServer processes newline-delimited stdio stream cleanly', async () => {
  const client = new FablunClient({ apiKey: '' });
  const input = Readable.from([
    `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`,
    `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'fablun_list_models', arguments: { kind: 'video' } } })}\n`,
  ]);
  const lines = [];
  const output = { write: (s) => lines.push(JSON.parse(s.trim())) };

  await runMcpServer({ client, input, output });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], { jsonrpc: '2.0', id: 1, result: {} });
  const parsed = JSON.parse(lines[1].result.content[0].text);
  assert.ok(parsed.models.every((m) => m.kind === 'video'));
});

test('MCP tools return structured console#billing topup_url, min_topup_usd=10, and retryable=false on 402', async () => {
  const client = new FablunClient({
    apiKey: 'test-key',
    baseUrl: 'https://fablun.com',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { code: 'QuotaExceeded', message: 'Insufficient balance.' } }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
  });
  const res = await processMcpMessage(client, {
    jsonrpc: '2.0',
    id: 9,
    method: 'tools/call',
    params: { name: 'fablun_generate', arguments: { model: 'magi-2', prompt: 'test' } },
  });
  assert.equal(res.result.isError, true);
  const detail = JSON.parse(res.result.content[0].text);
  assert.equal(detail.status, 402);
  assert.equal(detail.retryable, false);
  assert.equal(detail.topup_url, 'https://fablun.com/console#billing');
  assert.equal(detail.min_topup_usd, 10);
  assert.match(detail.next_action, /Stop retrying/i);
});
