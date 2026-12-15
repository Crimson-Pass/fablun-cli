import { MIN_TOPUP_USD } from './catalog.js';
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

export function formatBalanceSummary(bal, { baseUrl = 'https://fablun.com' } = {}) {
  const currency = bal?.currency || 'USD';
  const fmt = (micros) => {
    const val = formatMicrosUsd(Number(micros || 0)) || '$0.00';
    return currency === 'USD' ? val : `${(Number(micros || 0) / 1_000_000).toFixed(2)} ${currency}`;
  };
  const generalMicros =
    typeof bal?.general_available_micros === 'number'
      ? bal.general_available_micros
      : Number(bal?.cash_available_micros || 0) + Number(bal?.plan_available_micros || 0);
  const h3SandboxMicros = Number(bal?.h3_pro_trial_available_micros || 0);
  const reservedMicros = Number(bal?.reserved_micros || 0);
  const lines = [
    `Balance (USD):      ${fmt(generalMicros)} (usable across all 19 video & image models)`,
  ];
  if (h3SandboxMicros > 0) {
    const expStr = bal?.h3_pro_trial_expires_at
      ? ` · expires ${new Date(Number(bal.h3_pro_trial_expires_at) * 1000).toISOString().slice(0, 10)}`
      : '';
    lines.push(`H3 Pro Credit:      ${fmt(h3SandboxMicros)} (h3-pro & swap only${expStr})`);
  }
  if (reservedMicros > 0) {
    lines.push(`Reserved (active):  ${fmt(reservedMicros)}`);
  }
  const billingUrl = bal?.topup_url || `${baseUrl}/console#billing`;
  lines.push(`Top Up ($${MIN_TOPUP_USD}+ PAYG):  ${billingUrl}`);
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
  if (typeof quote.cost_per_100_clips_usd === 'number') {
    lines.push(`100 Clips:  $${quote.cost_per_100_clips_usd.toFixed(2)} USD`);
  }
  if (typeof quote.available_micros === 'number') {
    lines.push(`Balance:    ${formatMicrosUsd(quote.available_micros)} (${quote.sufficient_balance ? 'sufficient' : 'insufficient'})`);
  }
  if (quote.note) lines.push(`Note:       ${quote.note}`);
  return lines.join('\n');
}

export function formatComparisonTable(comparison) {
  const dur = comparison.duration;
  const rows = comparison.entries.map((e) => [
    e.provider,
    e.rate_per_sec,
    typeof e.per_clip_usd === 'number' ? `$${e.per_clip_usd}` : `$${e.per_clip_usd}`,
    typeof e.per_100_clips_usd === 'number' ? `$${e.per_100_clips_usd.toFixed(2)}` : `$${e.per_100_clips_usd}`,
    e.savings_vs_fal,
  ]);
  return [
    `Video Swap Price Comparison (${dur}s clip · Pay-as-you-go from $${comparison.min_topup_usd}, 100% auto-refund on failures)`,
    '',
    renderTable(['PROVIDER', 'RATE', `PER ${dur}s`, '100 CLIPS', 'COMPARISON'], rows),
    '',
    'Console & API keys: https://fablun.com/console#keys · Billing ($10+): https://fablun.com/console#billing',
  ].join('\n');
}

export function formatBatchPlanSummary(plan) {
  const rows = plan.jobs.map((j) => [
    `#${j.index}`,
    j.sku,
    j.mode,
    `${j.resolution} ${j.duration}s ${j.ratio}`,
    `$${j.estimated_usd.toFixed(3)}`,
    j.outputPath,
  ]);
  return [
    `Batch Swap Dry Run (${plan.count} jobs · ${plan.unique_local_videos} unique local source video(s) — uploaded once & SHA256-cached)`,
    '',
    renderTable(['ROW', 'SKU', 'MODE', 'SPEC', 'EST. USD', 'OUTPUT'], rows),
    '',
    `Total Estimated Cost: $${plan.total_estimated_usd.toFixed(3)} USD (vs ~$${plan.fal_recast_reference_usd.low}-$${plan.fal_recast_reference_usd.high} on fal Recast)`,
    'All local files validated. Remove --dry-run to execute (100% auto-refund on any failed job).',
  ].join('\n');
}

export function formatBatchResultSummary(summary) {
  const rows = summary.results.map((r) => [
    `#${r.index}`,
    r.sku,
    r.task_id || '-',
    r.status,
    r.elapsed_seconds !== undefined ? `${r.elapsed_seconds}s` : '-',
    typeof r.cost_usd === 'number' ? `$${r.cost_usd.toFixed(3)}` : '-',
    r.output_path || r.error || '-',
  ]);
  const lines = [
    `Batch Swap Complete: ${summary.succeeded}/${summary.total} succeeded, ${summary.submitted} submitted, ${summary.failed} failed (${summary.elapsed_seconds}s · $${summary.total_cost_usd.toFixed(3)} USD)`,
    '',
    renderTable(['ROW', 'SKU', 'TASK ID', 'STATUS', 'TIME', 'COST', 'OUTPUT / NOTE'], rows),
  ];
  if (summary.manifest_path) {
    lines.push('', `Manifest: ${summary.manifest_path}`);
  }
  if (summary.fatal_error) {
    lines.push(`Aborted (${summary.fatal_error.status}): ${summary.fatal_error.message}`);
  }
  return lines.join('\n');
}

export function formatMcpConfig(target = 'all') {
  const t = String(target || 'all').trim().toLowerCase();
  const blocks = {
    claude: [
      '# Claude Code (1-line CLI install)',
      'claude mcp add fablun -- npx -y fablun mcp',
    ].join('\n'),
    cursor: [
      '# Cursor (.cursor/mcp.json)',
      JSON.stringify({ mcpServers: { fablun: { command: 'npx', args: ['-y', 'fablun', 'mcp'] } } }, null, 2),
    ].join('\n'),
    opencode: [
      '# OpenCode (opencode.json)',
      JSON.stringify(
        {
          mcp: {
            fablun: {
              type: 'local',
              command: ['npx', '-y', 'fablun', 'mcp'],
              enabled: true,
            },
          },
        },
        null,
        2,
      ),
    ].join('\n'),
    windsurf: [
      '# Windsurf (~/.codeium/windsurf/mcp_config.json)',
      JSON.stringify({ mcpServers: { fablun: { command: 'npx', args: ['-y', 'fablun', 'mcp'] } } }, null, 2),
    ].join('\n'),
    codex: [
      '# OpenAI Codex CLI (~/.codex/config.toml)',
      '[mcp_servers.fablun]',
      'command = "npx"',
      'args = ["-y", "fablun", "mcp"]',
    ].join('\n'),
  };
  if (t !== 'all' && blocks[t]) return blocks[t];
  return [
    '# Authenticate once with `fablun login` (or pass FABLUN_API_KEY from https://fablun.com/console#keys):',
    '',
    blocks.claude,
    '',
    blocks.cursor,
    '',
    blocks.opencode,
    '',
    blocks.windsurf,
    '',
    blocks.codex,
  ].join('\n');
}

export function formatHelp() {
  return `fablun v${VERSION} — Production Video Object/Character Swap & Multi-Model Video CLI + MCP
$0.025/s ($0.125/5s) · 12-18x cheaper than fal Recast · 14k jobs/day proven
Console & Keys: https://fablun.com/console#keys · Pay-as-you-go ($10+): https://fablun.com/console#billing

USAGE:
  fablun <command> [options]

COMMANDS:
  init [--no-skill]           One-step setup: browser login + install Fablun Agent Skill
  login [--no-browser] [--key <key>]
                              Sign in via browser (Google/GitHub) or save an API key
  whoami [--live]             Show active auth status (and live balance with --live)
  doctor                      Verify Node.js, auth, live API connectivity, balance & limits
  logout                      Remove saved API key

  balance                     Show live USD balance & billing link
  models [--kind video|image] List 19 live video/image models, modes & USD rates
  quote <model> [options]     Estimate exact USD cost (--compare for market savings table)
  limits                      Show account RPM, concurrency limits & balance

  upload <file>               Upload local MP4 (<=50MB) or image (<=12MB) for a 2h HTTPS URL
  upload delete <upload_id>   Delete a temporary upload immediately

  swap [options]              H3 Pro Video Object/Character Swap ($0.025/s · auto-uploads local files)
                              --mode object|character|preserve_scene  (--batch <csv|json> for bulk)
  batch-swap [file.csv|json]  Bulk multi-SKU video swap with --dry-run cost preview, SHA256 dedup & manifest
  ref [options]               H3 Pro Reference-to-Video (standard · local files auto-uploaded)
  generate <model> [options]  Generate video or image across 19 models (alias: gen)

  status <task_id> [--wait]   Check status of any cgt- / gen_ / img_ task
  download <task_id> -o FILE  Download finished video/image to disk
  list [--source all|h3|router] [--limit 20]
                              List recent tasks
  cancel <task_id>            Cancel a queued/running task (100% auto-refund)

  mcp [--print-config [client]]
                              Start anti-timeout stdio MCP server (7 tools) or print client config

KEY EXAMPLES:
  # 1. Authenticate once (shared by CLI and MCP)
  npx -y fablun login

  # 2. H3 Pro Object Swap from local files ($0.025/s = $0.125 per 5s clip)
  fablun swap --mode object \\
    --video ./clip.mp4 \\
    --ref ./new-product.png \\
    --target "coffee mug" \\
    -o swapped.mp4

  # 3. Bulk e-commerce multi-SKU swap (preview cost first with --dry-run)
  fablun batch-swap ./skus.csv --video ./base.mp4 --out-dir ./swaps --dry-run
  fablun batch-swap ./skus.csv --video ./base.mp4 --out-dir ./swaps --concurrency 2

  # 4. Compare swap pricing & inspect live models
  fablun quote --compare --duration 5
  fablun generate magi-2 --prompt "Rainy Tokyo alley at dusk" --resolution 1080P --duration 5 -o out.mp4

  # 5. Add to Claude Code / Cursor / OpenCode / Windsurf
  claude mcp add fablun -- npx -y fablun mcp
  fablun mcp --print-config

GLOBAL FLAGS:
  --api-key <key>             Override FABLUN_API_KEY
  --base-url <url>            Override API base URL (default: https://fablun.com)
  --json                      Output machine-readable JSON
  -h, --help                  Show help
  -v, --version               Show version`;
}
