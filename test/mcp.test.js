import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { FablunClient } from '../src/client.js';
import { MCP_TOOLS, processMcpMessage, runMcpServer } from '../src/mcp.js';

test('MCP initialize, tools/list, and tools/call work over JSON-RPC 2.0', async () => {
  const client = new FablunClient({
    apiKey: 'test-key',
    fetchImpl: async (url) => {
      if (url.includes('/api/v3/contents/generations/tasks')) {
        return new Response(JSON.stringify({ id: 'cgt-1234567890abcdef1234567890abcdef' }), {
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

  const init = await processMcpMessage(client, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } },
  });
  assert.equal(init.result.serverInfo.name, 'fablun-mcp');
  assert.equal(init.result.protocolVersion, '2025-03-26');

  // Notifications return null
  const notif = await processMcpMessage(client, {
    jsonrpc: '2.0',
    method: 'notifications/initialized',
  });
  assert.equal(notif, null);

  const list = await processMcpMessage(client, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(list.result.tools.length, MCP_TOOLS.length);
  assert.ok(list.result.tools.some((t) => t.name === 'fablun_swap_video'));

  const quote = await processMcpMessage(client, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'fablun_quote', arguments: { model: 'h3-pro', resolution: '480p', duration: 5 } },
  });
  assert.equal(quote.result.isError, false);
  const quoteData = JSON.parse(quote.result.content[0].text);
  assert.equal(quoteData.estimated_usd, 0.125);

  const swap = await processMcpMessage(client, {
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'fablun_swap_video',
      arguments: {
        video_url: 'https://cdn.example.com/in.mp4',
        ref_image_urls: ['https://cdn.example.com/ref.png'],
        prompt: 'Replace cup with <Picture 1>',
        wait: false,
      },
    },
  });
  assert.equal(swap.result.isError, false);
  assert.equal(JSON.parse(swap.result.content[0].text).id, 'cgt-1234567890abcdef1234567890abcdef');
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
