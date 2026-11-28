import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { FablunApiError, FablunClient } from './client.js';
import {
  clearConfigKey,
  getConfigPath,
  getUploadCachePath,
  maskApiKey,
  resolveApiKey,
  resolveBaseUrl,
  saveConfigFile,
} from './config.js';
import {
  formatBalanceSummary,
  formatHelp,
  formatModelsTable,
  formatQuoteSummary,
  formatTaskSummary,
  renderTable,
} from './format.js';
import { canAutoOpenBrowser, openBrowser } from './media.js';
import { runMcpServer } from './mcp.js';
import { VERSION } from './version.js';

const BOOLEAN_FLAGS = new Set([
  'json',
  'help',
  'h',
  'version',
  'v',
  'wait',
  'no-wait',
  'no-audio',
  'audio',
  'offline',
  'browser',
  'no-browser',
  'no-cache',
  'live',
  'force',
  'no-skill',
]);

const MULTI_FLAGS = new Set(['ref', 'video']);

export function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      let key;
      let val;
      if (eq !== -1) {
        key = token.slice(2, eq);
        val = token.slice(eq + 1);
      } else {
        key = token.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          val = true;
        } else {
          if (i + 1 >= argv.length) throw new Error(`Flag --${key} requires a value.`);
          val = argv[++i];
        }
      }
      if (MULTI_FLAGS.has(key)) {
        if (!Array.isArray(flags[key])) flags[key] = [];
        flags[key].push(val);
      } else {
        flags[key] = val;
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const short = token.slice(1);
      if (short === 'h') flags.help = true;
      else if (short === 'v') flags.version = true;
      else if (short === 'o') {
        if (i + 1 >= argv.length) throw new Error('Flag -o requires an output file path.');
        flags.output = argv[++i];
      } else if (short === 'p') {
        if (i + 1 >= argv.length) throw new Error('Flag -p requires a prompt.');
        flags.prompt = argv[++i];
      } else if (short === 'm') {
        if (i + 1 >= argv.length) throw new Error('Flag -m requires a model.');
        flags.model = argv[++i];
      } else {
        throw new Error(`Unknown short flag: -${short}`);
      }
    } else {
      positionals.push(token);
    }
  }

  return { positionals, flags };
}

function makeClient(flags, configPath, fetchImpl) {
  const { apiKey } = resolveApiKey(flags['api-key'], configPath);
  const baseUrl = resolveBaseUrl(flags['base-url'], configPath);
  return new FablunClient({
    apiKey,
    baseUrl,
    fetchImpl,
    uploadCachePath: getUploadCachePath(configPath),
  });
}

function defaultOutFile(task, outputFlag) {
  if (outputFlag) return outputFlag;
  return null;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultInstallSkill() {
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const res = spawnSync(npxBin, ['-y', 'skills', 'add', 'Crimson-Pass/fablun-cli'], {
    stdio: 'inherit',
  });
  return res.status === 0;
}

async function fetchBalanceBestEffort(apiKey, baseUrl, fetchImpl) {
  if (!apiKey) return null;
  try {
    const c = new FablunClient({ apiKey, baseUrl, fetchImpl, maxRetries: 0 });
    return await c.getBalance();
  } catch {
    return null;
  }
}

async function handleLogin({
  flags,
  positionalKey,
  asJson,
  configPath,
  fetchImpl,
  writeOut,
  writeErr,
  openBrowserImpl,
  sleepImpl,
}) {
  const baseUrl = resolveBaseUrl(flags['base-url'], configPath);
  const directKey = String(flags.key || flags['api-key'] || positionalKey || '').trim();
  if (directKey) {
    const updates = { api_key: directKey };
    if (flags['base-url']) updates.base_url = flags['base-url'];
    saveConfigFile(updates, configPath);
    const result = { saved: true, method: 'api_key', config_path: configPath, key: maskApiKey(directKey) };
    writeOut(asJson ? JSON.stringify(result, null, 2) : `Saved API key (${result.key}) to ${configPath}`);
    return 0;
  }

  // RFC 8628 Browser Device Authorization Flow (no stdin input required)
  const client = new FablunClient({ apiKey: '', baseUrl, fetchImpl });
  const deviceName = String(flags.device || os.hostname() || 'CLI').trim().slice(0, 48);
  const started = await client.startCliAuth({ deviceName });

  const url = started.verification_uri_complete || `${started.verification_uri}?code=${started.user_code}`;
  const shouldOpen = !flags['no-browser'] && canAutoOpenBrowser();
  const opened = shouldOpen ? openBrowserImpl(url) : false;

  writeErr('');
  writeErr('  Fablun CLI Login (new Google/GitHub sign-ins include $1.00 free H3 Pro credit)');
  writeErr(`  Verification code:  ${started.user_code}`);
  writeErr(`  Authorize URL:      ${url}`);
  writeErr(
    opened
      ? '  Opening your browser... approve the request to finish logging in.'
      : '  Open the URL above in any browser and approve the request.',
  );
  writeErr('');

  const intervalMs = Math.max(1000, Number(started.interval || 2) * 1000);
  const deadline = Date.now() + Math.max(30, Number(started.expires_in || 600)) * 1000;

  while (Date.now() < deadline) {
    await sleepImpl(intervalMs);
    const polled = await client.pollCliAuth(started.device_code);

    if (polled.status === 'pending') {
      continue;
    }
    if (polled.status === 'approved' && polled.api_key) {
      const updates = { api_key: polled.api_key };
      if (flags['base-url']) updates.base_url = flags['base-url'];
      saveConfigFile(updates, configPath);
      const balance = await fetchBalanceBestEffort(polled.api_key, baseUrl, fetchImpl);
      const result = {
        saved: true,
        method: 'browser_device_flow',
        config_path: configPath,
        key: maskApiKey(polled.api_key),
        key_id: polled.key_id || null,
        key_name: polled.key_name || null,
        account: polled.account || null,
        balance,
      };
      if (asJson) {
        writeOut(JSON.stringify(result, null, 2));
      } else {
        const who = polled.account?.email || polled.account?.name || 'Fablun account';
        writeOut(`Signed in as ${who}`);
        writeOut(`Saved dedicated CLI key (${polled.key_name || result.key}) to ${configPath}`);
        if (balance) {
          writeOut('');
          writeOut(formatBalanceSummary(balance));
        }
        writeOut('Both `fablun` CLI and `fablun mcp` now use this credential automatically.');
      }
      return 0;
    }
    if (polled.status === 'denied') {
      throw new Error('CLI login request was denied in the browser.');
    }
    if (polled.status === 'expired' || polled.status === 'consumed') {
      throw new Error('CLI login code expired. Run `fablun login` again.');
    }
  }

  throw new Error('Timed out waiting for browser approval. Run `fablun login` again.');
}

async function handleWhoami({ flags, asJson, configPath, fetchImpl, writeOut }) {
  const { apiKey, source } = resolveApiKey(flags['api-key'], configPath);
  const baseUrl = resolveBaseUrl(flags['base-url'], configPath);
  const balance = flags.live && apiKey ? await fetchBalanceBestEffort(apiKey, baseUrl, fetchImpl) : null;
  const result = {
    authenticated: Boolean(apiKey),
    key: maskApiKey(apiKey),
    source,
    base_url: baseUrl,
    config_path: configPath,
    ...(balance ? { balance } : {}),
  };
  if (asJson) {
    writeOut(JSON.stringify(result, null, 2));
  } else {
    const lines = [
      `Authenticated: ${result.authenticated ? 'yes' : 'no'}`,
      `API Key:       ${result.key} (${result.source})`,
      `Base URL:      ${result.base_url}`,
      `Config File:   ${result.config_path}`,
    ];
    if (balance) {
      lines.push('', formatBalanceSummary(balance));
    }
    writeOut(lines.join('\n'));
  }
  return 0;
}

export async function runCli(
  argv,
  {
    stdout = process.stdout,
    stderr = process.stderr,
    configPath = getConfigPath(),
    fetchImpl = fetch,
    openBrowserImpl = openBrowser,
    sleepImpl = defaultSleep,
    installSkillImpl = defaultInstallSkill,
  } = {},
) {
  const writeOut = (text) => stdout.write(`${text}\n`);
  const writeErr = (text) => stderr.write(`${text}\n`);

  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    writeErr(`Error: ${err.message}`);
    return 2;
  }

  const { positionals, flags } = parsed;
  const cmd = positionals[0];
  const asJson = Boolean(flags.json);

  if (flags.version || cmd === 'version') {
    writeOut(asJson ? JSON.stringify({ version: VERSION }) : `fablun/${VERSION}`);
    return 0;
  }

  if (!cmd || cmd === 'help' || flags.help) {
    writeOut(formatHelp());
    return 0;
  }

  try {
    if (cmd === 'mcp') {
      const client = makeClient(flags, configPath, fetchImpl);
      await runMcpServer({ client });
      return 0;
    }

    if (cmd === 'init') {
      const { apiKey } = resolveApiKey(flags['api-key'], configPath);
      let loggedIn = Boolean(apiKey);
      if (!loggedIn || flags.force) {
        const loginCode = await handleLogin({
          flags,
          positionalKey: '',
          asJson: false,
          configPath,
          fetchImpl,
          writeOut: (t) => (asJson ? writeErr(t) : writeOut(t)),
          writeErr,
          openBrowserImpl,
          sleepImpl,
        });
        if (loginCode !== 0) return loginCode;
        loggedIn = true;
      } else if (!asJson) {
        writeOut(`Already authenticated (${maskApiKey(apiKey)}). Pass --force to re-authenticate.`);
      }

      let skillInstalled = false;
      if (!flags['no-skill']) {
        if (!asJson) writeErr('Installing Fablun Agent Skill via `npx -y skills add Crimson-Pass/fablun-cli`...');
        skillInstalled = Boolean(installSkillImpl());
        if (!skillInstalled && !asJson) {
          writeErr('Could not auto-install skill. Run manually: npx skills add Crimson-Pass/fablun-cli');
        }
      }

      const summary = {
        initialized: true,
        authenticated: loggedIn,
        skill_installed: skillInstalled,
        config_path: configPath,
      };
      if (asJson) {
        writeOut(JSON.stringify(summary, null, 2));
      } else {
        writeOut('');
        writeOut('Fablun is ready! Try: fablun swap --mode object --video ./clip.mp4 --ref ./product.png -o swapped.mp4');
      }
      return 0;
    }

    if (cmd === 'login') {
      return await handleLogin({
        flags,
        positionalKey: positionals[1] || '',
        asJson,
        configPath,
        fetchImpl,
        writeOut,
        writeErr,
        openBrowserImpl,
        sleepImpl,
      });
    }

    if (cmd === 'whoami') {
      return await handleWhoami({ flags, asJson, configPath, fetchImpl, writeOut });
    }

    if (cmd === 'logout') {
      clearConfigKey('api_key', configPath);
      const result = { cleared: true, config_path: configPath };
      writeOut(asJson ? JSON.stringify(result, null, 2) : `Removed saved API key from ${configPath}`);
      return 0;
    }

    if (cmd === 'auth') {
      const sub = positionals[1] || 'status';
      if (sub === 'login') {
        return await handleLogin({
          flags,
          positionalKey: positionals[2] || '',
          asJson,
          configPath,
          fetchImpl,
          writeOut,
          writeErr,
          openBrowserImpl,
          sleepImpl,
        });
      }
      if (sub === 'logout') {
        clearConfigKey('api_key', configPath);
        const result = { cleared: true, config_path: configPath };
        writeOut(asJson ? JSON.stringify(result, null, 2) : `Removed saved API key from ${configPath}`);
        return 0;
      }
      if (sub === 'status' || sub === 'whoami') {
        return await handleWhoami({ flags, asJson, configPath, fetchImpl, writeOut });
      }
      throw new Error(`Unknown auth subcommand "${sub}". Use login, status, whoami, or logout.`);
    }

    const client = makeClient(flags, configPath, fetchImpl);

    if (cmd === 'balance') {
      const bal = await client.getBalance();
      writeOut(asJson ? JSON.stringify(bal, null, 2) : formatBalanceSummary(bal));
      return 0;
    }

    if (cmd === 'upload') {
      if (positionals[1] === 'delete' || positionals[1] === 'rm') {
        const uploadId = positionals[2];
        if (!uploadId) throw new Error('Usage: fablun upload delete <upload_id>');
        const res = await client.deleteUpload(uploadId);
        writeOut(asJson ? JSON.stringify(res, null, 2) : `Deleted upload ${uploadId}`);
        return 0;
      }
      const filePath = positionals[1];
      if (!filePath) throw new Error('Usage: fablun upload <file> [--no-cache] [--json]');
      const res = await client.uploadMedia(filePath, { useCache: !flags['no-cache'] });
      if (asJson) {
        writeOut(JSON.stringify(res, null, 2));
      } else {
        writeOut(
          [
            `Upload ID: ${res.id}${res.cached ? ' (cached)' : ''}`,
            `Kind:      ${res.kind} (${res.content_type}, ${(res.bytes / (1024 * 1024)).toFixed(2)} MiB)`,
            `Expires:   ${Math.max(1, Math.round(((res.expires_at || 0) * 1000 - Date.now()) / 60000))} min`,
            `URL:       ${res.url}`,
          ].join('\n'),
        );
      }
      return 0;
    }

    if (cmd === 'models') {
      const res = await client.listModels({
        kind: flags.kind || null,
        live: !flags.offline,
      });
      writeOut(asJson ? JSON.stringify(res, null, 2) : formatModelsTable(res));
      return 0;
    }

    if (cmd === 'limits') {
      const res = await client.getLimits();
      if (asJson) {
        writeOut(JSON.stringify(res, null, 2));
      } else {
        const lines = [
          `RPM Limit:       ${res.requests_per_minute}`,
          `Max Concurrent:  ${res.max_concurrent_tasks}`,
          `Max Queued:      ${res.max_queued_tasks}`,
          `Running / Queue: ${res.running_tasks} / ${res.queued_tasks}`,
        ];
        if (res.balance) {
          lines.push('', formatBalanceSummary(res.balance));
        }
        writeOut(lines.join('\n'));
      }
      return 0;
    }

    if (cmd === 'quote') {
      const model = positionals[1] || flags.model;
      if (!model) throw new Error('Usage: fablun quote <model> [--resolution ...] [--duration ...] [--ratio ...]');
      const res = await client.quote({
        model,
        mode: flags.mode,
        resolution: flags.resolution,
        duration: flags.duration !== undefined ? Number(flags.duration) : undefined,
        aspectRatio: flags['aspect-ratio'] || flags.ratio,
        prompt: flags.prompt,
        image: flags.image,
        lastImage: flags['last-image'],
      });
      writeOut(asJson ? JSON.stringify(res, null, 2) : formatQuoteSummary(res));
      return 0;
    }

    if (cmd === 'swap' || cmd === 'ref') {
      const videos = Array.isArray(flags.video) ? flags.video : flags.video ? [flags.video] : [];
      const refs = Array.isArray(flags.ref) ? flags.ref : flags.ref ? [flags.ref] : [];
      const prompt = flags.prompt || positionals.slice(1).join(' ');
      const shouldWait = !flags['no-wait'];
      const output = defaultOutFile(null, flags.output);
      const useCache = !flags['no-cache'];
      const onUpload = ({ input, bytes, cached }) => {
        if (!asJson) {
          const mb = (bytes / (1024 * 1024)).toFixed(2);
          writeErr(cached ? `Reused cached upload for ${input} (${mb} MiB)` : `Uploaded ${input} (${mb} MiB)`);
        }
      };

      const created =
        cmd === 'swap'
          ? await client.swapVideo({
              video: videos[0],
              refs,
              prompt,
              mode: flags.mode,
              target: flags.target,
              resolution: flags.resolution || '480p',
              duration: flags.duration !== undefined ? Number(flags.duration) : 5,
              ratio: flags.ratio || flags['aspect-ratio'] || '16:9',
              generateAudio: !flags['no-audio'],
              seed: flags.seed !== undefined ? Number(flags.seed) : -1,
              idempotencyKey: flags['idempotency-key'],
              useCache,
              onUpload,
            })
          : await client.referenceVideo({
              videos,
              refs,
              prompt,
              resolution: flags.resolution || '480p',
              duration: flags.duration !== undefined ? Number(flags.duration) : 5,
              ratio: flags.ratio || flags['aspect-ratio'] || '16:9',
              generateAudio: !flags['no-audio'],
              seed: flags.seed !== undefined ? Number(flags.seed) : -1,
              idempotencyKey: flags['idempotency-key'],
              useCache,
              onUpload,
            });

      if (!shouldWait) {
        writeOut(asJson ? JSON.stringify(created, null, 2) : `Submitted ${created.id}. Poll with \`fablun status ${created.id} --wait\`.`);
        return 0;
      }

      if (!asJson) writeErr(`Submitted ${created.id} — waiting for H3 Pro...`);
      const finalTask = await client.waitForTask(created.id, {
        pollIntervalMs: flags['poll-ms'] ? Number(flags['poll-ms']) : 3000,
        timeoutMs: flags['timeout-s'] ? Number(flags['timeout-s']) * 1000 : 900_000,
        onProgress: ({ task, elapsedSec }) => {
          if (!asJson) writeErr(`  [${elapsedSec}s] ${task.id}: ${task.status}`);
        },
      });

      let downloaded = null;
      if (finalTask.status === 'succeeded' && output) {
        downloaded = await client.downloadTaskMedia(finalTask.id, output, { task: finalTask });
      }

      if (asJson) {
        writeOut(JSON.stringify({ task: finalTask, downloaded }, null, 2));
      } else {
        writeOut(formatTaskSummary(finalTask));
        if (downloaded) writeOut(`Saved:   ${downloaded.path} (${downloaded.bytes} bytes)`);
      }
      return finalTask.status === 'succeeded' ? 0 : 1;
    }

    if (cmd === 'generate' || cmd === 'gen') {
      const model = flags.model || positionals[1];
      const prompt = flags.prompt || (flags.model ? positionals.slice(1).join(' ') : positionals.slice(2).join(' '));
      if (!model) throw new Error('Usage: fablun generate <model> --prompt "..." [options]');
      const shouldWait = !flags['no-wait'];
      const output = defaultOutFile(null, flags.output);

      const created = await client.generate({
        model,
        prompt,
        mode: flags.mode,
        resolution: flags.resolution,
        duration: flags.duration !== undefined ? Number(flags.duration) : undefined,
        ratio: flags.ratio,
        aspectRatio: flags['aspect-ratio'],
        size: flags.size,
        image: flags.image,
        lastImage: flags['last-image'],
        generateAudio: !flags['no-audio'],
        seed: flags.seed !== undefined ? Number(flags.seed) : undefined,
        idempotencyKey: flags['idempotency-key'],
      });

      if (!shouldWait) {
        writeOut(asJson ? JSON.stringify(created, null, 2) : `Submitted ${created.id}. Poll with \`fablun status ${created.id} --wait\`.`);
        return 0;
      }

      if (!asJson) writeErr(`Submitted ${created.id} (${model}) — waiting...`);
      const finalTask = await client.waitForTask(created.id, {
        pollIntervalMs: flags['poll-ms'] ? Number(flags['poll-ms']) : 3000,
        timeoutMs: flags['timeout-s'] ? Number(flags['timeout-s']) * 1000 : 900_000,
        onProgress: ({ task, elapsedSec }) => {
          if (!asJson) writeErr(`  [${elapsedSec}s] ${task.id}: ${task.status}`);
        },
      });

      let downloaded = null;
      if (finalTask.status === 'succeeded' && output) {
        downloaded = await client.downloadTaskMedia(finalTask.id, output, { task: finalTask });
      }

      if (asJson) {
        writeOut(JSON.stringify({ task: finalTask, downloaded }, null, 2));
      } else {
        writeOut(formatTaskSummary(finalTask));
        if (downloaded) writeOut(`Saved:   ${downloaded.path} (${downloaded.bytes} bytes)`);
      }
      return finalTask.status === 'succeeded' ? 0 : 1;
    }

    if (cmd === 'status') {
      const taskId = positionals[1];
      if (!taskId) throw new Error('Usage: fablun status <task_id> [--wait] [-o out.mp4]');
      const task = flags.wait
        ? await client.waitForTask(taskId, {
            pollIntervalMs: flags['poll-ms'] ? Number(flags['poll-ms']) : 3000,
            timeoutMs: flags['timeout-s'] ? Number(flags['timeout-s']) * 1000 : 900_000,
            onProgress: ({ task: t, elapsedSec }) => {
              if (!asJson) writeErr(`  [${elapsedSec}s] ${t.id}: ${t.status}`);
            },
          })
        : await client.getTask(taskId);

      let downloaded = null;
      if (task.status === 'succeeded' && flags.output) {
        downloaded = await client.downloadTaskMedia(taskId, flags.output, { task });
      }
      if (asJson) {
        writeOut(JSON.stringify(downloaded ? { task, downloaded } : task, null, 2));
      } else {
        writeOut(formatTaskSummary(task));
        if (downloaded) writeOut(`Saved:   ${downloaded.path} (${downloaded.bytes} bytes)`);
      }
      return 0;
    }

    if (cmd === 'download') {
      const taskId = positionals[1];
      const output = flags.output || positionals[2];
      if (!taskId || !output) throw new Error('Usage: fablun download <task_id> -o <output-file>');
      const res = await client.downloadTaskMedia(taskId, output);
      writeOut(asJson ? JSON.stringify(res, null, 2) : `Saved ${res.path} (${res.bytes} bytes, ${res.content_type})`);
      return 0;
    }

    if (cmd === 'list') {
      const res = await client.listTasks({
        source: flags.source || 'all',
        limit: flags.limit ? Number(flags.limit) : 20,
        model: flags.model || null,
        status: flags.status || null,
      });
      if (asJson) {
        writeOut(JSON.stringify(res, null, 2));
      } else if (res.tasks.length === 0) {
        writeOut('No tasks found.');
      } else {
        const rows = res.tasks.map((t) => [
          t.id,
          t.model || '-',
          t.status || '-',
          t.resolution || t.size || '-',
          t.created_at ? new Date(Number(t.created_at) * 1000).toISOString().slice(0, 19).replace('T', ' ') : '-',
        ]);
        writeOut(renderTable(['TASK ID', 'MODEL', 'STATUS', 'SPEC', 'CREATED (UTC)'], rows));
      }
      return 0;
    }

    if (cmd === 'cancel') {
      const taskId = positionals[1];
      if (!taskId) throw new Error('Usage: fablun cancel <task_id>');
      const res = await client.cancelTask(taskId);
      writeOut(asJson ? JSON.stringify({ cancelled: true, task_id: taskId, response: res }, null, 2) : `Cancelled ${taskId} (reserved credits auto-refunded).`);
      return 0;
    }

    throw new Error(`Unknown command "${cmd}". Run \`fablun --help\` for usage.`);
  } catch (err) {
    if (asJson) {
      const payload =
        err instanceof FablunApiError
          ? {
              error: {
                code: err.code,
                message: err.message,
                status: err.status,
                request_id: err.requestId,
                retryable: err.retryable,
                ...(err.topupUrl ? { topup_url: err.topupUrl } : {}),
                ...(err.freeCreditScope ? { free_credit_scope: err.freeCreditScope } : {}),
              },
            }
          : { error: { code: 'cli_error', message: err.message } };
      writeOut(JSON.stringify(payload, null, 2));
    } else if (err instanceof FablunApiError) {
      writeErr(`Error (${err.status || err.code}): ${err.message}${err.requestId ? ` [request_id=${err.requestId}]` : ''}`);
      if (err.status === 402 && err.topupUrl) {
        writeErr(`Top up ($5+, no subscription): ${err.topupUrl}`);
        writeErr('Check remaining balance anytime with `fablun balance`.');
      }
    } else {
      writeErr(`Error: ${err.message}`);
    }
    return 1;
  }
}
