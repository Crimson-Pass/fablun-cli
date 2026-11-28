import { formatMicrosUsd } from './client.js';
import { VERSION } from './version.js';

export function padRight(str, len) {
  const s = String(str ?? '');
  return s.length >= len ? s : s + ' '.repeat(len - s.length);
}

export function renderTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(String(h).length, ...rows.map((r) => String(r[i] ?? '').length)),
  );
  const line = (cols) => cols.map((c, i) => padRight(c, widths[i])).join('  ');
  return [
    line(headers),
    widths.map((w) => '-'.repeat(w)).join('  '),
    ...rows.map((r) => line(r)),
  ].join('\n');
}

export function formatModelsTable({ source, models }) {
  const headerNote =
    source === 'live'
      ? `Fablun Live Models (${models.length})`
      : `Fablun Public Models (${models.length} · offline snapshot — run \`fablun login\` for live pricing)`;
  const rows = models.map((m) => [
    m.id,
    m.kind,
    (m.modes || []).join(','),
    (m.resolutions || []).join('/') || '-',
    m.rate_label || '-',
  ]);
  return `${headerNote}\n\n${renderTable(['MODEL', 'KIND', 'MODES', 'RESOLUTIONS', 'RATE'], rows)}`;
}

export function formatBalanceSummary(bal) {
  const currency = bal?.currency || 'USD';
  const fmt = (micros) => {
    const val = formatMicrosUsd(Number(micros || 0)) || '$0.00';
    return currency === 'USD' ? val : `${(Number(micros || 0) / 1_000_000).toFixed(2)} ${currency}`;
  };
  const generalMicros =
    typeof bal?.general_available_micros === 'number'
      ? bal.general_available_micros
      : Number(bal?.cash_available_micros || 0) + Number(bal?.plan_available_micros || 0);
  const h3TrialMicros = Number(bal?.h3_pro_trial_available_micros || 0);
  const reservedMicros = Number(bal?.reserved_micros || 0);
  const lines = [
    `General Balance: ${fmt(generalMicros)} (usable across all 19 video & image models)`,
  ];
  if (h3TrialMicros > 0) {
    const expStr = bal?.h3_pro_trial_expires_at
      ? ` · expires ${new Date(Number(bal.h3_pro_trial_expires_at) * 1000).toISOString().slice(0, 10)}`
      : '';
    lines.push(`H3 Pro Free Credit: ${fmt(h3TrialMicros)} (h3-pro & swap only${expStr})`);
  } else {
    lines.push(`H3 Pro Free Credit: ${fmt(0)}`);
  }
  if (reservedMicros > 0) {
    lines.push(`Reserved (active):  ${fmt(reservedMicros)}`);
  }
  if (bal?.is_free_tier) {
    lines.push(`Tier:            Free starter tier (T3 · 1 concurrent; first top-up unlocks all 19 models & T2)`);
  }
  lines.push(`Top Up ($5+):    ${bal?.topup_url || 'https://fablun.com/topup'}`);
  return lines.join('\n');
}

export function formatTaskSummary(task) {
  const lines = [
    `Task:    ${task.id}`,
    `Model:   ${task.model || '-'}${task.reference_mode ? ` (${task.reference_mode})` : ''}`,
    `Status:  ${task.status}${task.phase && task.phase !== task.status ? ` (${task.phase})` : ''}`,
  ];
  if (task.resolution || task.duration || task.ratio || task.aspect_ratio) {
    const spec = [
      task.resolution,
      task.duration ? `${task.duration}s` : null,
      task.ratio || task.aspect_ratio,
    ]
      .filter(Boolean)
      .join(' · ');
    lines.push(`Spec:    ${spec}`);
  }
  const usdMicros = task?.billing?.display_charged_micros ?? task?.billing?.display_amount_micros ?? task?.billing?.amount_micros;
  if (typeof usdMicros === 'number') {
    lines.push(`Cost:    ${formatMicrosUsd(usdMicros)} (${task.billing.state || 'settled'})`);
  }
  if (task?.content?.video_url) lines.push(`Video:   ${task.content.video_url}`);
  if (task?.image_url && !task?.id?.startsWith('gen_')) lines.push(`Image:   ${task.image_url}`);
  if (task?.id?.startsWith('gen_') && task.status === 'succeeded') {
    lines.push(`Media:   use \`fablun download ${task.id} -o output.${task.output_kind === 'image' ? 'png' : 'mp4'}\``);
  }
  if (task?.error) {
    lines.push(`Error:   [${task.error.code || 'error'}] ${task.error.message || 'Unknown error'}`);
  }
  return lines.join('\n');
}

export function formatQuoteSummary(quote) {
  const lines = [
    `Model:      ${quote.model}${quote.mode ? ` (${quote.mode})` : ''}`,
  ];
  if (quote.resolution) lines.push(`Resolution: ${quote.resolution}`);
  if (quote.duration) lines.push(`Duration:   ${quote.duration}s`);
  if (quote.aspect_ratio) lines.push(`Ratio:      ${quote.aspect_ratio}`);
  const micros = quote.display_amount_micros ?? quote.amount_micros;
  if (typeof micros === 'number') {
    lines.push(`Estimate:   ${formatMicrosUsd(micros)} USD`);
  } else if (typeof quote.estimated_usd === 'number') {
    lines.push(`Estimate:   $${quote.estimated_usd} USD`);
  }
  if (typeof quote.available_micros === 'number') {
    lines.push(`Balance:    ${formatMicrosUsd(quote.available_micros)} (${quote.sufficient_balance ? 'sufficient' : 'insufficient'})`);
  }
  if (quote.note) lines.push(`Note:       ${quote.note}`);
  return lines.join('\n');
}

export function formatHelp() {
  return `fablun v${VERSION} — CLI & MCP server for Fablun AI Video & Image API
https://fablun.com · Run \`fablun login\` for $1.00 free H3 Pro credit

USAGE:
  fablun <command> [options]

COMMANDS:
  init [--no-skill]           One-step setup: browser login + install Fablun Agent Skill
  login [--no-browser] [--key <key>]
                              Sign in via browser (Google/GitHub) or save an API key
  whoami [--live]             Show active auth status (and live balance with --live)
  logout                      Remove saved API key

  balance                     Show live USD cash balance & H3 Pro free credit
  models [--kind video|image] List available models, modes, and USD rates
  quote <model> [options]     Estimate USD cost before generating
  limits                      Show account RPM, concurrency limits, and balance

  upload <file>               Upload local MP4 (<=50MB) or image (<=12MB) for a 2h HTTPS URL
  upload delete <upload_id>   Delete a temporary upload immediately

  swap [options]              H3 Pro Video Subject Swap ($0.025/s · local files auto-uploaded)
                              --mode object|character|preserve_scene
  ref [options]               H3 Pro Free Reference-to-Video (standard · local files auto-uploaded)
  generate <model> [options]  Generate video or image (alias: gen)

  status <task_id> [--wait]   Check status of any cgt- / gen_ / img_ task
  download <task_id> -o FILE  Download finished video/image to disk
  list [--source all|h3|router] [--limit 20]
                              List recent tasks
  cancel <task_id>            Cancel a queued/running task (100% auto-refund)

  mcp                         Start lightweight stdio MCP server (6 tools)

KEY EXAMPLES:
  # 1. One-step onboarding (login + Agent Skill)
  npx -y fablun init

  # 2. H3 Pro Object Swap from local files ($0.025/s, ~$0.125 per 5s clip)
  fablun swap --mode object \\
    --video ./clip.mp4 \\
    --ref ./new-product.png \\
    --target "coffee mug" \\
    -o swapped.mp4

  # 3. H3 Pro Character Swap from local files (prompt optional)
  fablun swap --mode character \\
    --video ./clip.mp4 \\
    --ref ./character.png \\
    -o character-swapped.mp4

  # 4. Unified video & image generation (MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1, FLUX 3)
  fablun generate magi-2 --prompt "Rainy Tokyo alley at dusk" --resolution 1080P --duration 5 -o out.mp4
  fablun generate flux-3 --prompt "Ceramic espresso cup on oak desk" --ratio 1:1 -o cup.png

  # 5. Run as MCP server for Claude Code / Cursor / Codex
  fablun mcp

GLOBAL FLAGS:
  --api-key <key>             Override FABLUN_API_KEY
  --base-url <url>            Override API base URL (default: https://fablun.com)
  --json                      Output machine-readable JSON
  -h, --help                  Show help
  -v, --version               Show version`;
}
