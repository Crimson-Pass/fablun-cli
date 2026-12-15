import readline from 'node:readline';
import { estimateH3ProCost, MIN_TOPUP_USD } from './catalog.js';
import { FablunApiError, formatMicrosUsd, getTaskCostUsd, getTaskMediaUrl, TERMINAL_STATUSES } from './client.js';
import { VERSION } from './version.js';

export const MAX_MCP_WAIT_SECONDS = 45;
export const DEFAULT_MCP_WAIT_SECONDS = 30;

export const MCP_TOOLS = [
  {
    name: 'fablun_list_models',
    description:
      'List Fablun live AI video and image models (H3 Pro Object/Character Swap at $0.025/s, MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1, FLUX 3, GPT Image 2) with supported modes, resolutions, durations, and USD rates. Works keyless.',
    annotations: {
      title: 'List Fablun Models',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['video', 'image'], description: 'Optional filter: video or image.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_balance',
    description:
      'Check Fablun authentication status, live USD balance, concurrency/RPM limits, and billing link (https://fablun.com/console#billing). Call before submitting multi-clip batches.',
    annotations: {
      title: 'Check Fablun Account Balance & Limits',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        include_limits: {
          type: 'boolean',
          default: true,
          description: 'Include account RPM and concurrency limits alongside live USD balance.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_quote',
    description:
      'Estimate exact USD cost before generating, or set compare=true for a side-by-side price comparison (H3 Pro $0.125/5s vs fal Recast, Kling, Runway). Works keyless for h3-pro and compare=true.',
    annotations: {
      title: 'Quote Fablun Generation Cost',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        model: {
          type: 'string',
          description: 'Model slug (e.g. h3-pro, magi-2, seedance-2.5, kling-4.0, veo-3.1, flux-3). Optional when compare=true.',
        },
        mode: { type: 'string', description: 'Optional mode: object_swap, character_swap, text-to-video, image-to-video, text-to-image.' },
        resolution: { type: 'string', description: 'Resolution such as 480p, 720p, 1080P, 1k, 2k.' },
        duration: { type: 'integer', description: 'Video duration in seconds (e.g. 5, 10, 12 for h3-pro).' },
        aspect_ratio: { type: 'string', description: 'Aspect ratio such as 16:9, 9:16, 1:1.' },
        compare: {
          type: 'boolean',
          default: false,
          description: 'If true, return a side-by-side swap pricing table comparing Fablun H3 Pro vs market baselines.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_swap_video',
    description:
      'Submit a Fablun H3 Pro Video Object/Character Swap ($0.025/s @ 480p = $0.125/5s, 12-18x cheaper than fal Recast, 14k jobs/day proven) or Reference-to-Video job. Accepts local MP4/image paths (auto-uploaded & SHA256-cached) or public HTTPS URLs. Async-first by default to avoid 60s MCP timeouts; poll with fablun_get_task.',
    annotations: {
      title: 'Submit H3 Pro Video Object/Character Swap',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Editing instruction (optional for object_swap/character_swap/preserve_scene; required for standard). Reference images as <Picture 1>.',
        },
        reference_mode: {
          type: 'string',
          enum: ['object_swap', 'character_swap', 'preserve_scene', 'standard'],
          default: 'object_swap',
          description: 'object_swap/preserve_scene swaps a product/object keeping camera & lighting; character_swap swaps the main person keeping motion; standard generates from references.',
        },
        video_url: {
          type: 'string',
          description: 'Local MP4 file path (<= 50 MiB, auto-uploaded) or public HTTPS MP4 URL of source video.',
        },
        ref_image_urls: {
          type: 'array',
          items: { type: 'string' },
          description: '1-4 local PNG/JPEG/WebP image paths (<= 12 MiB, auto-uploaded) or public HTTPS image URLs.',
        },
        reference_target: {
          type: 'string',
          description: 'Target object name to replace in object_swap/preserve_scene (e.g. "coffee mug", "earbuds case", max 200 chars).',
        },
        resolution: {
          type: 'string',
          enum: ['480p', '720p'],
          default: '480p',
          description: '480p ($0.025/s, fast iteration & mobile/UGC) or 720p ($0.052/s, hero shots & fine label detail).',
        },
        duration: { type: 'integer', enum: [5, 10, 12], default: 5 },
        ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '3:4', '4:3'], default: '16:9' },
        generate_audio: { type: 'boolean', default: true },
        wait: {
          type: 'boolean',
          default: false,
          description: 'If true, wait up to wait_seconds (capped at 45s to prevent MCP client timeout). Recommended: leave false and poll with fablun_get_task.',
        },
        wait_seconds: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_MCP_WAIT_SECONDS,
          description: 'Bounded wait time in seconds (0-45). Never exceeds 45s per MCP turn; returns non-error status if still rendering.',
        },
        output_path: { type: 'string', description: 'Optional local file path to save finished MP4 if task finishes within wait_seconds.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_generate',
    description:
      'Submit a video or image generation task across 19 live models (h3-pro, h3-image, magi-2, seedance-2.5, kling-4.0, veo-3.1, flux-3, gpt-image-2, nano-banana-2.1). Supports local image paths or HTTPS URLs. Async-first by default to avoid 60s MCP timeouts.',
    annotations: {
      title: 'Submit Video or Image Generation',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Model slug (e.g. h3-pro, magi-2, seedance-2.5, kling-4.0, veo-3.1, flux-3).' },
        prompt: { type: 'string', description: 'Generation prompt.' },
        mode: { type: 'string', description: 'Optional mode: text-to-video, image-to-video, text-to-image.' },
        resolution: { type: 'string', description: 'Resolution (e.g. 480p, 720p, 1080P, 1k, 2k).' },
        duration: { type: 'integer', description: 'Video duration in seconds.' },
        aspect_ratio: { type: 'string', description: 'Aspect ratio (e.g. 16:9, 9:16, 1:1).' },
        size: { type: 'string', description: 'Image size preset for h3-image (e.g. 1k-square, 2k-landscape).' },
        image: { type: 'string', description: 'Optional local image path or public HTTPS URL (first frame or reference).' },
        last_image: { type: 'string', description: 'Optional local image path or public HTTPS URL for last frame.' },
        generate_audio: { type: 'boolean', default: true },
        wait: {
          type: 'boolean',
          default: false,
          description: 'If true, wait up to wait_seconds (capped at 45s to avoid MCP timeouts).',
        },
        wait_seconds: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_MCP_WAIT_SECONDS,
          description: 'Bounded wait time in seconds (0-45). If still rendering after wait_seconds, returns done=false cleanly.',
        },
        output_path: { type: 'string', description: 'Optional local path to save output media if task finishes during this call.' },
      },
      required: ['model', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_get_task',
    description:
      'Poll status of any Fablun task (cgt-*, gen_*, img_*), optionally wait in safe bounded chunks (up to 45s) without triggering MCP client timeouts, and automatically download completed media to output_path.',
    annotations: {
      title: 'Poll or Download Fablun Task',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'Task ID starting with cgt-, gen_, or img_.' },
        wait: {
          type: 'boolean',
          default: false,
          description: 'If true, wait up to wait_seconds (defaults to 30s, max 45s) before returning current status.',
        },
        wait_seconds: {
          type: 'integer',
          minimum: 0,
          maximum: MAX_MCP_WAIT_SECONDS,
          description: 'Bounded wait window in seconds (0-45). Recommended: 25 for video tasks to avoid 60s MCP client timeouts.',
        },
        output_path: { type: 'string', description: 'Optional local file path to download completed media once status is succeeded.' },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_cancel_task',
    description: 'Cancel a queued or running Fablun task for automatic 100% credit refund.',
    annotations: {
      title: 'Cancel Fablun Task (100% Refund)',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'Task ID starting with cgt-, gen_, or img_.' },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
  },
];

function resolveBoundedWaitSec(args = {}) {
  if (args.wait_seconds !== undefined && args.wait_seconds !== null) {
    const n = Number(args.wait_seconds);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.round(n), MAX_MCP_WAIT_SECONDS);
  }
  if (args.wait) return DEFAULT_MCP_WAIT_SECONDS;
  return 0;
}

function buildSubmittedEnvelope(created, { model, mode = null, estimatedUsd = null, etaSeconds = '25-60' } = {}) {
  const taskId = created.id;
  const pollAfter = Number(created.poll_after_seconds || 8);
  return {
    ...created,
    task_id: taskId,
    model: created.model || model,
    ...(mode ? { reference_mode: created.reference_mode || mode } : {}),
    status: created.status || 'queued',
    done: TERMINAL_STATUSES.has(created.status),
    ...(estimatedUsd !== null ? { estimated_usd: estimatedUsd } : {}),
    estimated_duration_seconds: etaSeconds,
    poll_after_seconds: pollAfter,
    auto_refund_on_failure: true,
    next_action: `Task submitted (expected ${etaSeconds}s). Call fablun_get_task(task_id="${taskId}", wait_seconds=25) to wait in safe non-blocking chunks without hitting 60s MCP timeouts.`,
  };
}

function buildTaskResultEnvelope(task, { elapsedSec = 0, timedOutChunk = false, downloaded = null } = {}) {
  const taskId = task.id;
  const done = TERMINAL_STATUSES.has(task.status);
  const costUsd = getTaskCostUsd(task);
  const resultUrl = getTaskMediaUrl(task);
  const pollAfter = Number(task.poll_after_seconds || 5);

  let nextAction;
  if (!done) {
    nextAction =
      `Task ${taskId} is still ${task.status} (${elapsedSec}s elapsed in this check; NOT failed — do NOT resubmit). ` +
      `Call fablun_get_task(task_id="${taskId}", wait_seconds=25) to continue waiting.`;
  } else if (task.status === 'succeeded') {
    if (downloaded) {
      nextAction = `Completed and saved to ${downloaded.path} (${downloaded.bytes} bytes).`;
    } else if (String(taskId).startsWith('gen_')) {
      nextAction = `Completed. Call fablun_get_task(task_id="${taskId}", output_path="./output.mp4") to download via authenticated media endpoint.`;
    } else {
      nextAction = `Completed. Download promptly (signed URLs expire ~1h after completion) or call fablun_get_task(task_id="${taskId}", output_path="./output.mp4").`;
    }
  } else {
    nextAction = `Task ${task.status}. 100% of reserved credits are automatically refunded. Inspect task.error before deciding whether to adjust inputs.`;
  }

  return {
    task_id: taskId,
    id: taskId,
    model: task.model || null,
    status: task.status,
    done,
    timed_out_chunk: timedOutChunk,
    elapsed_seconds: elapsedSec,
    ...(costUsd !== null ? { cost_usd: costUsd } : {}),
    ...(resultUrl ? { result_url: resultUrl } : {}),
    ...(!done ? { poll_after_seconds: pollAfter } : {}),
    ...(downloaded ? { downloaded } : {}),
    ...(task.status === 'succeeded' && !downloaded
      ? { output_expires_notice: 'Signed output URLs expire ~1h after completion; pass output_path to save locally.' }
      : {}),
    next_action: nextAction,
    task,
  };
}

async function waitChunkedForMcp(client, taskId, waitSec, { outputPath = null, progressToken = null, onNotify = null } = {}) {
  const emitProgress = (elapsedSec, status) => {
    if (progressToken !== null && progressToken !== undefined && typeof onNotify === 'function') {
      onNotify({
        jsonrpc: '2.0',
        method: 'notifications/progress',
        params: {
          progressToken,
          progress: Math.min(elapsedSec, waitSec),
          total: waitSec,
          message: `${taskId}: ${status} (${elapsedSec}s / ${waitSec}s chunk)`,
        },
      });
    }
  };

  const waitRes = await client.waitForTask(taskId, {
    timeoutMs: waitSec * 1000,
    returnOnTimeout: true,
    onProgress: ({ task, elapsedSec }) => emitProgress(elapsedSec, task.status),
  });

  const downloaded =
    waitRes.task.status === 'succeeded' && outputPath
      ? await client.downloadTaskMedia(taskId, outputPath, { task: waitRes.task })
      : null;

  return buildTaskResultEnvelope(waitRes.task, {
    elapsedSec: waitRes.elapsedSec,
    timedOutChunk: waitRes.timedOut,
    downloaded,
  });
}

export async function handleMcpToolCall(client, name, args = {}, { progressToken = null, onNotify = null } = {}) {
  switch (name) {
    case 'fablun_list_models':
      return client.listModels({ kind: args.kind || null, live: true });

    case 'fablun_balance': {
      if (!client.apiKey) {
        return {
          authenticated: false,
          console_url: client.consoleKeysUrl,
          billing_url: client.billingUrl,
          min_topup_usd: MIN_TOPUP_USD,
          next_action: `Not authenticated. Run \`fablun login\` in a terminal or create an API key at ${client.consoleKeysUrl} and set FABLUN_API_KEY.`,
        };
      }
      const includeLimits = args.include_limits !== false;
      const [balRes, limRes] = await Promise.allSettled([
        client.getBalance(),
        includeLimits ? client.getLimits() : Promise.resolve(null),
      ]);
      if (balRes.status === 'rejected') throw balRes.reason;
      const bal = balRes.value;
      const limits = limRes.status === 'fulfilled' ? limRes.value : null;
      const generalMicros =
        typeof bal?.general_available_micros === 'number'
          ? bal.general_available_micros
          : Number(bal?.cash_available_micros || 0) + Number(bal?.plan_available_micros || 0);
      const h3SandboxMicros = Number(bal?.h3_pro_trial_available_micros || 0);
      const totalMicros = generalMicros + h3SandboxMicros;
      return {
        authenticated: true,
        currency: bal?.currency || 'USD',
        general_balance_usd: Number((generalMicros / 1_000_000).toFixed(4)),
        general_balance_formatted: formatMicrosUsd(generalMicros) || '$0.00',
        ...(h3SandboxMicros > 0
          ? {
              h3_pro_sandbox_usd: Number((h3SandboxMicros / 1_000_000).toFixed(4)),
              h3_pro_sandbox_formatted: formatMicrosUsd(h3SandboxMicros),
            }
          : {}),
        reserved_usd: Number((Number(bal?.reserved_micros || 0) / 1_000_000).toFixed(4)),
        billing_url: bal?.topup_url || client.billingUrl,
        min_topup_usd: MIN_TOPUP_USD,
        ...(limits
          ? {
              limits: {
                requests_per_minute: limits.requests_per_minute,
                max_concurrent_tasks: limits.max_concurrent_tasks,
                max_queued_tasks: limits.max_queued_tasks,
                running_tasks: limits.running_tasks,
                queued_tasks: limits.queued_tasks,
              },
            }
          : {}),
        next_action:
          totalMicros <= 0
            ? `Balance is $0.00. Top up pay-as-you-go from $${MIN_TOPUP_USD} at ${client.billingUrl} (no subscription, never expires).`
            : `Ready to run jobs (~${Math.floor(totalMicros / 125_000)} five-second 480p H3 Pro swaps available).`,
        raw: bal,
      };
    }

    case 'fablun_quote': {
      if (args.compare && !args.model) {
        return client.quoteComparison({ duration: args.duration ?? 5 });
      }
      if (!args.model) {
        throw new Error('Provide `model` (e.g. "h3-pro", "magi-2") or set `compare: true`.');
      }
      const quote = await client.quote({
        model: args.model,
        mode: args.mode,
        resolution: args.resolution,
        duration: args.duration,
        aspectRatio: args.aspect_ratio,
      });
      if (args.compare) {
        return { quote, comparison: client.quoteComparison({ duration: args.duration ?? 5 }) };
      }
      return quote;
    }

    case 'fablun_swap_video': {
      const mode = args.reference_mode || 'object_swap';
      const resolution = args.resolution || '480p';
      const duration = args.duration ?? 5;
      let estimatedUsd = null;
      try {
        estimatedUsd = estimateH3ProCost(resolution, duration).estimated_usd;
      } catch {
        estimatedUsd = null;
      }

      const created =
        mode === 'standard'
          ? await client.referenceVideo({
              videos: args.video_url ? [args.video_url] : [],
              refs: args.ref_image_urls || [],
              prompt: args.prompt,
              resolution,
              duration,
              ratio: args.ratio || '16:9',
              generateAudio: args.generate_audio !== false,
            })
          : await client.swapVideo({
              video: args.video_url,
              refs: args.ref_image_urls || [],
              prompt: args.prompt || '',
              mode,
              target: args.reference_target,
              resolution,
              duration,
              ratio: args.ratio || '16:9',
              generateAudio: args.generate_audio !== false,
            });

      const waitSec = resolveBoundedWaitSec(args);
      if (waitSec <= 0) {
        return buildSubmittedEnvelope(created, {
          model: 'h3-pro',
          mode,
          estimatedUsd,
          etaSeconds: resolution === '720p' ? '45-90' : '25-60',
        });
      }
      return waitChunkedForMcp(client, created.id, waitSec, {
        outputPath: args.output_path || null,
        progressToken,
        onNotify,
      });
    }

    case 'fablun_generate': {
      const created = await client.generate({
        model: args.model,
        prompt: args.prompt,
        mode: args.mode,
        resolution: args.resolution,
        duration: args.duration,
        aspectRatio: args.aspect_ratio,
        size: args.size,
        image: args.image,
        lastImage: args.last_image,
        generateAudio: args.generate_audio !== false,
      });

      const waitSec = resolveBoundedWaitSec(args);
      if (waitSec <= 0) {
        const isImage = String(created.id || '').startsWith('img_') || /image|flux|banana|seedream/i.test(args.model);
        return buildSubmittedEnvelope(created, {
          model: args.model,
          etaSeconds: isImage ? '5-20' : '30-90',
        });
      }
      return waitChunkedForMcp(client, created.id, waitSec, {
        outputPath: args.output_path || null,
        progressToken,
        onNotify,
      });
    }

    case 'fablun_get_task': {
      const waitSec = resolveBoundedWaitSec(args);
      if (waitSec > 0) {
        return waitChunkedForMcp(client, args.task_id, waitSec, {
          outputPath: args.output_path || null,
          progressToken,
          onNotify,
        });
      }
      const task = await client.getTask(args.task_id);
      const downloaded =
        task.status === 'succeeded' && args.output_path
          ? await client.downloadTaskMedia(args.task_id, args.output_path, { task })
          : null;
      return buildTaskResultEnvelope(task, { elapsedSec: 0, timedOutChunk: false, downloaded });
    }

    case 'fablun_cancel_task':
      return {
        cancelled: true,
        task_id: args.task_id,
        auto_refund: true,
        message: 'Task cancellation requested. 100% of reserved credits are automatically refunded.',
        response: await client.cancelTask(args.task_id),
      };

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function processMcpMessage(client, msg, { onNotify = null } = {}) {
  if (!msg || typeof msg !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = msg;

  // Notifications have no id and expect no response
  if (id === undefined || id === null) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion = params?.protocolVersion || '2025-03-26';
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'fablun-mcp', version: VERSION },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    const progressToken = params?._meta?.progressToken ?? null;
    try {
      const data = await handleMcpToolCall(client, toolName, toolArgs, { progressToken, onNotify });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      };
    } catch (err) {
      const detail =
        err instanceof FablunApiError
          ? {
              error: err.code,
              message: err.message,
              status: err.status,
              request_id: err.requestId,
              retryable: err.retryable,
              ...(err.consoleUrl ? { console_url: err.consoleUrl } : {}),
              ...(err.topupUrl ? { topup_url: err.topupUrl } : {}),
              ...(err.minTopupUsd ? { min_topup_usd: err.minTopupUsd } : {}),
              ...(err.nextAction ? { next_action: err.nextAction } : {}),
            }
          : { error: 'tool_error', message: err.message, retryable: false };
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(detail, null, 2) }],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export async function runMcpServer({ client, input = process.stdin, output = process.stdout } = {}) {
  const send = (payload) => {
    if (payload) output.write(`${JSON.stringify(payload)}\n`);
  };
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let response;
    try {
      const msg = JSON.parse(trimmed);
      response = await processMcpMessage(client, msg, { onNotify: send });
    } catch {
      response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    send(response);
  }
}
