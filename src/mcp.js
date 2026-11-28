import readline from 'node:readline';
import { FablunApiError } from './client.js';
import { VERSION } from './version.js';

export const MCP_TOOLS = [
  {
    name: 'fablun_list_models',
    description:
      'List available Fablun AI video and image models (H3 Pro Object/Character Swap, MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1, FLUX 3, GPT Image 2, etc.) with supported modes, resolutions, durations, and USD starting rates.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['video', 'image'], description: 'Optional filter: video or image.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_quote',
    description:
      'Get a real-time USD cost estimate and balance check before submitting a generation task.',
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Model slug, e.g. h3-pro, magi-2, seedance-2.5, kling-4.0, flux-3.' },
        mode: { type: 'string', description: 'Optional mode: text-to-video, image-to-video, text-to-image.' },
        resolution: { type: 'string', description: 'Resolution such as 480p, 720p, 1080P, 1k, 2k.' },
        duration: { type: 'integer', description: 'Video duration in seconds.' },
        aspect_ratio: { type: 'string', description: 'Aspect ratio such as 16:9, 9:16, 1:1.' },
      },
      required: ['model'],
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_swap_video',
    description:
      'Run Fablun H3 Pro Video Subject Swap (object_swap / character_swap / preserve_scene, $0.025/s at 480p) or Free Reference-to-Video (standard). Accepts local file paths (auto-uploaded via /api/v3/uploads) OR public HTTPS URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Editing instruction (optional for object_swap/character_swap/preserve_scene; required for standard). May reference <Picture 1> and <Video 1>.',
        },
        reference_mode: {
          type: 'string',
          enum: ['object_swap', 'character_swap', 'preserve_scene', 'standard'],
          default: 'object_swap',
          description: 'object_swap/preserve_scene swaps an object while locking scene/lighting; character_swap swaps the main person keeping motion/scene; standard creates a new shot from references.',
        },
        video_url: {
          type: 'string',
          description: 'Local MP4 file path (<= 50 MiB, auto-uploaded) or public HTTPS MP4 URL of source video.',
        },
        ref_image_urls: {
          type: 'array',
          items: { type: 'string' },
          description: '1-4 local image paths (PNG/JPEG/WebP <= 12 MiB, auto-uploaded) or public HTTPS image URLs.',
        },
        reference_target: {
          type: 'string',
          description: 'Optional target object name to disambiguate object_swap/preserve_scene (max 200 chars).',
        },
        resolution: { type: 'string', enum: ['480p', '720p'], default: '480p' },
        duration: { type: 'integer', enum: [5, 10, 12], default: 5 },
        ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '3:4', '4:3'], default: '16:9' },
        generate_audio: { type: 'boolean', default: true },
        wait: { type: 'boolean', default: false, description: 'If true, wait for task completion (may take 30-180s).' },
        output_path: { type: 'string', description: 'Optional local file path to save MP4 when wait=true.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_generate',
    description:
      'Generate a video or image with any Fablun model (h3-pro, h3-image, magi-2, seedance-2.5, kling-4.0, veo-3.1, flux-3, gpt-image-2, nano-banana-2.1). Supports local file paths or HTTPS URLs for image inputs.',
    inputSchema: {
      type: 'object',
      properties: {
        model: { type: 'string', description: 'Model slug (e.g. h3-pro, magi-2, seedance-2.5, kling-4.0, flux-3).' },
        prompt: { type: 'string', description: 'Generation prompt.' },
        mode: { type: 'string', description: 'Optional mode: text-to-video, image-to-video, text-to-image.' },
        resolution: { type: 'string', description: 'Resolution (e.g. 480p, 720p, 1080P, 1k, 2k).' },
        duration: { type: 'integer', description: 'Video duration in seconds.' },
        aspect_ratio: { type: 'string', description: 'Aspect ratio (e.g. 16:9, 9:16, 1:1).' },
        size: { type: 'string', description: 'Image size preset for h3-image (e.g. 1k-square, 2k-landscape).' },
        image: { type: 'string', description: 'Optional local image path or public HTTPS URL (first frame or reference).' },
        last_image: { type: 'string', description: 'Optional local image path or public HTTPS URL for last frame.' },
        generate_audio: { type: 'boolean', default: true },
        wait: { type: 'boolean', default: false, description: 'If true, poll until completion.' },
        output_path: { type: 'string', description: 'Optional local path to save output media when wait=true.' },
      },
      required: ['model', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_get_task',
    description:
      'Check status of any Fablun task (cgt-*, gen_*, img_*), optionally wait for completion, and optionally download the finished video/image to a local file.',
    inputSchema: {
      type: 'object',
      properties: {
        task_id: { type: 'string', description: 'Task ID starting with cgt-, gen_, or img_.' },
        wait: { type: 'boolean', default: false },
        output_path: { type: 'string', description: 'Optional local file path to save output once succeeded.' },
      },
      required: ['task_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'fablun_cancel_task',
    description: 'Cancel a queued or running Fablun task for automatic 100% credit refund.',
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

export async function handleMcpToolCall(client, name, args = {}) {
  switch (name) {
    case 'fablun_list_models':
      return client.listModels({ kind: args.kind || null, live: true });

    case 'fablun_quote':
      return client.quote({
        model: args.model,
        mode: args.mode,
        resolution: args.resolution,
        duration: args.duration,
        aspectRatio: args.aspect_ratio,
      });

    case 'fablun_swap_video': {
      const mode = args.reference_mode || 'object_swap';
      const created =
        mode === 'standard'
          ? await client.referenceVideo({
              videos: args.video_url ? [args.video_url] : [],
              refs: args.ref_image_urls || [],
              prompt: args.prompt,
              resolution: args.resolution || '480p',
              duration: args.duration ?? 5,
              ratio: args.ratio || '16:9',
              generateAudio: args.generate_audio !== false,
            })
          : await client.swapVideo({
              video: args.video_url,
              refs: args.ref_image_urls || [],
              prompt: args.prompt || '',
              mode,
              target: args.reference_target,
              resolution: args.resolution || '480p',
              duration: args.duration ?? 5,
              ratio: args.ratio || '16:9',
              generateAudio: args.generate_audio !== false,
            });
      if (!args.wait) return created;
      const task = await client.waitForTask(created.id);
      const downloaded =
        task.status === 'succeeded' && args.output_path
          ? await client.downloadTaskMedia(task.id, args.output_path, { task })
          : null;
      return { task, downloaded };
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
      if (!args.wait) return created;
      const task = await client.waitForTask(created.id);
      const downloaded =
        task.status === 'succeeded' && args.output_path
          ? await client.downloadTaskMedia(task.id, args.output_path, { task })
          : null;
      return { task, downloaded };
    }

    case 'fablun_get_task': {
      const task = args.wait ? await client.waitForTask(args.task_id) : await client.getTask(args.task_id);
      const downloaded =
        task.status === 'succeeded' && args.output_path
          ? await client.downloadTaskMedia(args.task_id, args.output_path, { task })
          : null;
      return downloaded ? { task, downloaded } : task;
    }

    case 'fablun_cancel_task':
      return { cancelled: true, task_id: args.task_id, response: await client.cancelTask(args.task_id) };

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function processMcpMessage(client, msg) {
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
    try {
      const data = await handleMcpToolCall(client, toolName, toolArgs);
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
              ...(err.topupUrl ? { topup_url: err.topupUrl } : {}),
              ...(err.freeCreditScope ? { free_credit_scope: err.freeCreditScope } : {}),
            }
          : { error: 'tool_error', message: err.message };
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
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let response;
    try {
      const msg = JSON.parse(trimmed);
      response = await processMcpMessage(client, msg);
    } catch {
      response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    if (response) {
      output.write(`${JSON.stringify(response)}\n`);
    }
  }
}
