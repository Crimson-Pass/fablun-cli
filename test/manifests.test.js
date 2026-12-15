import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../src/version.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('package.json, server.json, glama.json, smithery.yaml, and SKILL.md obey all registry schemas & version sync', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const server = JSON.parse(fs.readFileSync(path.join(ROOT, 'server.json'), 'utf8'));
  const glama = JSON.parse(fs.readFileSync(path.join(ROOT, 'glama.json'), 'utf8'));
  const smithery = fs.readFileSync(path.join(ROOT, 'smithery.yaml'), 'utf8');
  const skill = fs.readFileSync(path.join(ROOT, 'skills/fablun/SKILL.md'), 'utf8');

  // Zero runtime dependencies
  assert.equal(pkg.dependencies, undefined, 'fablun must keep zero runtime dependencies');

  // Strict version alignment
  assert.equal(pkg.version, VERSION);
  assert.equal(server.version, VERSION);
  assert.equal(server.packages[0].version, VERSION);
  assert.match(skill, new RegExp(`version:\\s*"${VERSION.replace(/\./g, '\\.')}"`));

  // Official MCP Registry (2025-12-11) constraints
  assert.equal(server.$schema, 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json');
  assert.equal(server.name, pkg.mcpName);
  assert.ok(server.title.length >= 1 && server.title.length <= 100, `server.json title length ${server.title.length} > 100`);
  assert.ok(
    server.description.length >= 1 && server.description.length <= 100,
    `server.json description length ${server.description.length} > 100`,
  );
  assert.equal(server.packages[0].identifier, 'fablun');
  assert.equal(server.packages[0].runtimeHint, 'npx');
  assert.equal(server.packages[0].transport.type, 'stdio');
  assert.match(server.packages[0].environmentVariables[0].description, /https:\/\/fablun\.com\/console#keys/);

  // Developer search-intent keywords present
  for (const kw of ['video-object-swap', 'ai-video-mcp', 'ecommerce-product-swap', 'claude-code-video', 'cursor-mcp', 'kling-veo-seedance-mcp']) {
    assert.ok(pkg.keywords.includes(kw), `Missing high-intent keyword "${kw}" in package.json`);
  }

  // Glama & Smithery checks
  assert.equal(glama.$schema, 'https://glama.ai/mcp/schemas/server.json');
  assert.ok(Array.isArray(glama.maintainers) && glama.maintainers.length > 0);
  assert.match(smithery, /https:\/\/fablun\.com\/console#keys/);

  // skills.sh SKILL.md frontmatter constraints
  const fmMatch = skill.match(/^---\n([\s\S]*?)\n---/);
  assert.ok(fmMatch, 'SKILL.md missing YAML frontmatter');
  const fm = fmMatch[1];
  assert.match(fm, /^name:\s*fablun$/m);
  const descMatch = fm.match(/description:\s*>-\n((?:  .+\n)+)/);
  assert.ok(descMatch, 'SKILL.md missing description');
  const descText = descMatch[1].replace(/^  /gm, '').replace(/\n/g, ' ').trim();
  assert.ok(descText.length > 80 && descText.length <= 1024, `SKILL.md description length ${descText.length} out of range`);

  // Progressive reference files exist
  assert.ok(fs.existsSync(path.join(ROOT, 'skills/fablun/references/models-and-api.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'skills/fablun/references/swap-prompting-guide.md')));
});

test('repository has zero legacy /dashboard links, zero $1.00 free credit hawking, and zero $5 top-up copy', () => {
  const filesToScan = [
    'package.json',
    'server.json',
    'smithery.yaml',
    'glama.json',
    'README.md',
    'skills/fablun/SKILL.md',
    'skills/fablun/references/models-and-api.md',
    'skills/fablun/references/swap-prompting-guide.md',
    'src/catalog.js',
    'src/client.js',
    'src/format.js',
    'src/cli.js',
    'src/mcp.js',
    'src/batch.js',
    'src/media.js',
  ];

  const forbidden = [
    /fablun\.com\/dashboard/i,
    /fablun\.com\/console#[A-Za-z0-9/_-]+\?/i,
    /\$1\.00\s+free/i,
    /no card required/i,
    /from\s+`?\$5`?/i,
    /\(\$5\+/i,
    /Demo Media Slot/i,
    /before tagging release/i,
    /output\/twitter-launch-ready/i,
    /fablun-app\/marketing/i,
    /\/Users\//,
  ];

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(content, pattern, `Forbidden legacy phrase ${pattern} found in ${rel}`);
    }
  }
});

test('real subprocess CLI & MCP stdio smoke tests succeed end-to-end', () => {
  const binPath = path.join(ROOT, 'bin/fablun.js');

  const verOut = execFileSync(process.execPath, [binPath, '--version'], { encoding: 'utf8' }).trim();
  assert.equal(verOut, `fablun/${VERSION}`);

  const modelsOut = execFileSync(process.execPath, [binPath, 'models', '--offline', '--json'], { encoding: 'utf8' });
  const modelsJson = JSON.parse(modelsOut);
  assert.equal(modelsJson.count, 19);

  const cmpOut = execFileSync(process.execPath, [binPath, 'quote', '--compare', '--json'], { encoding: 'utf8' });
  const cmpJson = JSON.parse(cmpOut);
  assert.equal(cmpJson.entries[0].per_clip_usd, 0.125);

  const mcpInput = [
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'smoke', version: '1.0' } } }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'fablun_quote', arguments: { model: 'h3-pro', resolution: '480p', duration: 5 } } }),
  ].join('\n') + '\n';

  const res = spawnSync(process.execPath, [binPath, 'mcp'], {
    input: mcpInput,
    encoding: 'utf8',
    env: { ...process.env, FABLUN_API_KEY: '' },
  });
  assert.equal(res.status, 0, res.stderr);
  const responses = res.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(responses.length, 3);
  assert.equal(responses[0].result.serverInfo.version, VERSION);
  assert.equal(responses[1].result.tools.length, 7);
  assert.equal(JSON.parse(responses[2].result.content[0].text).estimated_usd, 0.125);
});
