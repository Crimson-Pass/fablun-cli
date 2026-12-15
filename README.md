# fablun

**Production Video Object/Character Swap & Multi-Model Video CLI + Anti-Timeout MCP + Agent Skill**

**`$0.025/s` (`$0.125 / 5s`) · 12–18× cheaper than fal Recast · 14k+ jobs/day proven · Zero runtime dependencies · Pay-as-you-go from `$10` · 100% auto-refund on failures**

[![npm version](https://img.shields.io/npm/v/fablun?color=111827&label=npm)](https://www.npmjs.com/package/fablun)
[![Glama MCP Score](https://glama.ai/mcp/servers/Crimson-Pass/fablun-cli/badges/score.svg)](https://glama.ai/mcp/servers/Crimson-Pass/fablun-cli)
[![Node.js >= 18.17](https://img.shields.io/badge/node-%3E%3D18.17-16a34a)](https://nodejs.org)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-2563eb)](#)
[![License: MIT](https://img.shields.io/badge/license-MIT-6b7280)](LICENSE)

Swap any **product, prop, outfit, or character** inside a real video while locking hands, camera motion, lighting, and background — plus generate video & images across **19 live models** (H3 Pro, MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1, FLUX 3, GPT Image 2, Nano Banana) from one API key and one shared USD balance at [fablun.com/console](https://fablun.com/console?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli).

```bash
# 1. Authenticate once (browser OAuth or API key from https://fablun.com/console#keys)
npx -y fablun login

# 2. Swap a product inside any local MP4 ($0.125 per 5s clip · local files auto-uploaded & SHA256-cached)
npx -y fablun swap --mode object --video ./base.mp4 --ref ./new-sku.png --target "coffee mug" -o swapped.mp4

# 3. Or mount into Claude Code / Cursor / OpenCode in 1 line
claude mcp add fablun -- npx -y fablun mcp
```

---

## Live Showcase: Production Object, Multi-SKU & Character Swap

Explore real Before/After H3 Pro video swaps (handheld grip preservation, studio lighting/reflection lock, and 1-video-to-N-SKU e-commerce catalogs) live at [fablun.com/models/h3-pro](https://fablun.com/models/h3-pro?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli) and [fablun.com/use-cases/ai-video-object-swap](https://fablun.com/use-cases/ai-video-object-swap?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli):

- **Handheld Product Swap (`--mode object`)** — Swap mugs, bottles, earbuds, cosmetics, or sneakers while locking finger grip, occlusion, shadows, and camera movement (`$0.125 / 5s @ 480p`).
- **1 Video → Multi-SKU Batch (`fablun batch-swap`)** — Feed 1 proven hook video + a CSV of 20 product cutouts; the source clip uploads once (SHA256 cache) and renders all 20 variations for **`$2.50` total**.
- **Character / Creator Swap (`--mode character`)** — Replace the lead subject in dance, POV, or UGC clips while keeping original motion, framing, background, and synced audio.

---

## Why Developers & Coding Agents Switch to Fablun

| Provider / Capability | Rate | 5s Swap Cost | 100-SKU Batch | Render Time | Local File Auto-Upload | Failed-Job Refund |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Fablun H3 Pro (`480p`)** | **`$0.025/s`** | **`$0.125`** | **`$12.50`** | **25–60s** | Built-in + SHA256 cache | **100% automatic** |
| **Fablun H3 Pro (`720p`)** | **`$0.052/s`** | **`$0.260`** | **`$26.00`** | **45–90s** | Built-in + SHA256 cache | **100% automatic** |
| Kling Ref-to-Video *(typical)* | `$0.056–$0.168/s` | `$0.28–$0.84` | `$28–$84` | 60–180s | Manual S3/CDN | Varies by gateway |
| Runway Gen-4 / Act-One *(typical)* | `$0.10–$0.24/s` | `$0.50–$1.20` | `$50–$120` | 45–120s | Manual / Tiered | Subscription/tier rules |
| fal.ai Recast *(typical)* | `$0.30–$0.45/s` | **`$1.50–$2.25`** | **`$150–$225`** | 60–180s | Separate upload call | Varies by endpoint |

Check live pricing & savings anytime without even signing in:

```bash
npx -y fablun quote --compare --duration 5
```

- **14,000+ daily production jobs proven** on dedicated GPU infrastructure.
- **Transparent pay-as-you-go from `$10`** at [fablun.com/console#billing](https://fablun.com/console?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli#billing) — no monthly subscription, credits never expire.
- **Zero runtime dependencies** — instant cold start on Node.js 18.17+, pure standard-library ESM.
- **Anti-timeout MCP architecture** — video renders take 25–90s, so MCP tools are async-first with bounded `wait_seconds` (capped at 45s) + `notifications/progress` streaming so Claude Code, Cursor, OpenCode, and Windsurf **never hit 60s MCP timeouts or accidentally double-submit**.

---

## 1. Install in Your Coding Agent (MCP + Agent Skill)

First authenticate once (shared automatically across CLI & MCP):

```bash
npx -y fablun login
# Or export FABLUN_API_KEY="sk-fablun-..." from https://fablun.com/console#keys
```

### Agent Skill (`skills.sh` — Claude Code · Cursor · Codex · OpenCode · Antigravity)

```bash
npx skills add Crimson-Pass/fablun-cli
```

Includes `SKILL.md` + modular prompting & API references (`references/swap-prompting-guide.md`, `references/models-and-api.md`) teaching your agent 480p vs 720p selection, e-commerce swap prompting, bulk dry-run checks, and anti-timeout polling.

### MCP Server — 1-Click Install per Client

Run `npx -y fablun mcp --print-config` to print copy-paste configs anytime, or copy your client below:

<details open>
<summary><strong>Claude Code</strong> (1-line CLI)</summary>

```bash
claude mcp add fablun -- npx -y fablun mcp
```

</details>

<details>
<summary><strong>Cursor</strong> (<code>.cursor/mcp.json</code>)</summary>

```json
{
  "mcpServers": {
    "fablun": {
      "command": "npx",
      "args": ["-y", "fablun", "mcp"]
    }
  }
}
```

</details>

<details>
<summary><strong>OpenCode</strong> (<code>opencode.json</code>)</summary>

```json
{
  "mcp": {
    "fablun": {
      "type": "local",
      "command": ["npx", "-y", "fablun", "mcp"],
      "enabled": true
    }
  }
}
```

</details>

<details>
<summary><strong>Windsurf</strong> (<code>~/.codeium/windsurf/mcp_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "fablun": {
      "command": "npx",
      "args": ["-y", "fablun", "mcp"]
    }
  }
}
```

</details>

<details>
<summary><strong>OpenAI Codex CLI</strong> (<code>~/.codex/config.toml</code>)</summary>

```toml
[mcp_servers.fablun]
command = "npx"
args = ["-y", "fablun", "mcp"]
```

</details>

<details>
<summary><strong>Claude Desktop</strong> (<code>claude_desktop_config.json</code>)</summary>

```json
{
  "mcpServers": {
    "fablun": {
      "command": "npx",
      "args": ["-y", "fablun", "mcp"],
      "env": {
        "FABLUN_API_KEY": "sk-fablun-..."
      }
    }
  }
}
```

</details>

Once connected, prompt your agent naturally:
> *"Dry-run a batch swap of `./skus.csv` into `./base-hook.mp4` at 480p, show me the total USD cost, then render all SKUs into `./swaps/`."*

---

## 2. Anti-Timeout MCP Server (7 Focused Tools · ~1.7K Tokens)

Every read-only tool carries official MCP `annotations` (`readOnlyHint: true`) so clients can auto-approve discovery, quoting, balance checks, and polling without nagging prompts.

| Tool | Read-Only | Purpose |
| :--- | :---: | :--- |
| `fablun_list_models` | Yes | Live 19-model catalog with modes, specs, and USD rates (works keyless) |
| `fablun_balance` | Yes | Check auth status, live USD balance, concurrency/RPM limits & billing URL |
| `fablun_quote` | Yes | Real-time USD estimate or `compare: true` market savings table (keyless for `h3-pro`) |
| `fablun_swap_video` | — | Submit H3 Pro `object_swap` / `character_swap` / `preserve_scene` / `standard` (auto-uploads local MP4/PNG) |
| `fablun_generate` | — | Submit video or image generation across all 19 live models |
| `fablun_get_task` | Yes | Safe chunked polling (`wait_seconds` capped at `45s` + `notifications/progress`) & local download (`output_path`) |
| `fablun_cancel_task` | — | Cancel a queued/running task for automatic 100% credit refund |

### How Anti-Timeout Polling Works
1. `fablun_swap_video` / `fablun_generate` default to `wait: false` and return `task_id`, `estimated_usd`, `estimated_duration_seconds`, and `next_action` immediately.
2. Poll with `fablun_get_task(task_id="cgt-...", wait_seconds=25, output_path="./swapped.mp4")`.
3. If the render is still running after 25s, `fablun_get_task` returns **`isError: false`**, **`done: false`**, and **`timed_out_chunk: true`** with explicit instructions to keep polling the same `task_id` — eliminating 60s MCP client timeouts and duplicate submissions.

Browse schemas & test online with [Glama MCP Inspector](https://glama.ai/mcp/servers/Crimson-Pass/fablun-cli).

---

## 3. Production CLI Recipes

Install globally (`npm i -g fablun`) or run zero-install via `npx -y fablun`.

### Recipe A: E-Commerce Bulk Multi-SKU Video Swap (`1 Video × 20 SKUs = $2.50`)

Create `skus.csv`:

```csv
sku,ref,target,prompt,resolution,duration,ratio
bottle-obsidian,./skus/obsidian.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",480p,5,9:16
bottle-sage,./skus/sage.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",480p,5,9:16
bottle-coral,./skus/coral-front.png;./skus/coral-side.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",720p,5,9:16
```

Validate every file and preview exact USD spend with `--dry-run`, then execute:

```bash
# Step 1: Zero-cost pre-flight validation + total USD estimate
fablun batch-swap ./skus.csv --video ./base-hook.mp4 --out-dir ./swaps --dry-run

# Step 2: Execute (base-hook.mp4 uploads ONCE via SHA256 cache; writes ./swaps/batch-manifest.json)
fablun batch-swap ./skus.csv --video ./base-hook.mp4 --out-dir ./swaps --concurrency 2
```

Or pass multiple product images inline without a CSV:

```bash
fablun batch-swap --video ./base-hook.mp4 \
  --ref ./sku-1.png --ref ./sku-2.png --ref ./sku-3.png \
  --target "earbuds case" --out-dir ./swaps --dry-run
```

### Recipe B: Single Object or Character Swap

```bash
# Object / product swap — locks hand grip, camera motion, lighting & background
fablun swap --mode object \
  --video ./source-clip.mp4 \
  --ref ./new-product.png \
  --target "earbuds case" \
  --prompt "Replace the earbuds case with <Picture 1>, keeping exact camera motion and lighting" \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o swapped.mp4

# Character swap — omit --prompt to apply H3 Pro's motion-locking character template
fablun swap --mode character \
  --video ./dance-clip.mp4 \
  --ref ./character.png \
  --resolution 480p --duration 5 --ratio 9:16 \
  -o character-swapped.mp4
```

### Recipe C: Multi-Shot Storyboard Relay (Last-Frame Chaining)

```bash
# Shot 1: 1080p opening shot with native audio
fablun generate magi-2 \
  --prompt "Overhead dolly across warm oak desk toward matte black espresso cup, morning sunbeams" \
  --resolution 1080P --duration 5 --ratio 16:9 -o shot1.mp4

# Extract final frame -> feed as Shot 2 first frame
ffmpeg -sseof -0.1 -i shot1.mp4 -frames:v 1 -q:v 2 shot1-last.png

# Shot 2: Seamless continuation on H3 Pro
fablun generate h3-pro \
  --image ./shot1-last.png \
  --prompt "Barista hand lifts the espresso cup cleanly, subtle steam rising in golden light" \
  --resolution 720p --duration 5 --ratio 16:9 -o shot2.mp4
```

### Recipe D: Health Check, Diagnostics & Async Scripting (`--json`)

```bash
# Verify Node.js, auth, live API latency, balance & concurrency limits in 1s
fablun doctor

# Every command supports --json for CI/CD and agents
fablun generate seedance-2.5 --prompt "..." --no-wait --json
fablun status gen_0123456789abcdef --wait -o out.mp4 --json
fablun cancel gen_0123456789abcdef --json
```

> **Migrating from Volcengine Ark / Seedance?** `fablun` automatically recognizes `ARK_API_KEY` as a fallback if `FABLUN_API_KEY` is unset, and H3 Pro uses an Ark-compatible task schema.

---

## Supported Models (19 Live Models · One Shared USD Balance)

| Category | Models |
| :--- | :--- |
| **Fablun Native** | `h3-pro` (Object Swap, Character Swap, Reference-to-Video, I2V, T2V · `$0.025/s` @ 480p · `$0.052/s` @ 720p), `h3-image` |
| **Unified Video Router** | `magi-2`, `seedance-2.5`, `seedance-2.5-flash`, `seedance-2.0`, `seedance-2.0-fast`, `kling-4.0`, `kling-3-pro`, `veo-3.1`, `veo-3.1-fast`, `veo-3.1-lite`, `gemini-omni-1.2-flash` |
| **Unified Image Router** | `flux-3`, `gpt-image-2`, `nano-banana-2.1`, `nano-banana-pro`, `kling-image-4.0`, `seedream-5.5` |

Run `fablun models` for live capabilities & rates, or inspect [fablun.com/docs](https://fablun.com/docs?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli).

---

## Billing, Security & Reliability

- **Pay-as-you-go from `$10`**: Top up at [fablun.com/console#billing](https://fablun.com/console?utm_source=github&utm_medium=mcp&utm_campaign=fablun_cli#billing) — zero monthly subscriptions, credits never expire.
- **100% auto-refund**: Failed, cancelled, or expired tasks automatically refund reserved USD balance.
- **Safe local credentials**: Saved at `~/.config/fablun/config.json` with `0600` permissions; Bearer tokens are never sent to third-party S3/CDN download origins.
- **Short-lived uploads**: Local MP4 (`<= 50 MiB`) and image (`<= 12 MiB`) uploads expire automatically after 2 hours (or delete immediately via `fablun upload delete <upload_id>`).

---

## License

MIT © Crimson Pass Technologies, Inc.
