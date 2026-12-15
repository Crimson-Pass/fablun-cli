---
name: fablun
description: >-
  Production AI video object swap, e-commerce multi-SKU product swap, character
  swap, reference-to-video, and multi-model video/image generation via Fablun
  CLI (`fablun`) or MCP (`fablun mcp`). Activate when the user asks to swap a
  product, prop, outfit, or person inside a video ($0.025/s H3 Pro · 12-18x
  cheaper than fal Recast), batch-swap SKUs from CSV/images, estimate video API
  costs, or generate videos and images with H3 Pro, MAGI-2, Seedance 2.5,
  Kling 4.0, Veo 3.1, FLUX 3, GPT Image 2, or Nano Banana.
license: MIT
allowed-tools:
  - Bash(fablun *)
  - Bash(npx fablun *)
  - Bash(npx -y fablun *)
compatibility: >-
  Requires Node.js >= 18.17. Uses `fablun` if installed globally, otherwise
  `npx -y fablun`. Transparent pay-as-you-go billing from $10 at
  https://fablun.com/console#billing with 100% auto-refund on failed jobs.
metadata:
  author: Fablun (Crimson Pass Technologies, Inc.)
  version: "0.3.0"
  homepage: https://fablun.com
  console: https://fablun.com/console
  docs: https://fablun.com/docs
---

# Fablun Production Video Swap & Multi-Model Skill

Use this skill to execute production video object/character swaps, bulk e-commerce SKU swaps, and multi-model video/image generation reliably on the first try.

Prefer `fablun` if installed on `PATH`; otherwise run `npx -y fablun`. Always pass `--json` in CLI mode for clean machine-readable output. If Fablun MCP tools (`fablun_*`) are mounted in your environment, prefer the MCP tools and follow **Rule 4 (Async Anti-Timeout Protocol)** below.

---

## 1. Preflight & Authentication (Run First)

Verify auth, live balance, and concurrency limits in one call:

```bash
fablun doctor --json || npx -y fablun doctor --json
```

- Credentials resolve automatically in order: `--api-key` > `FABLUN_API_KEY` > `ARK_API_KEY` > `~/.config/fablun/config.json`.
- **Security rule**: Never write raw API keys into source files, logs, or chat replies.

### If `authenticated` is `false`

1. **Interactive desktop / local terminal**: Start `npx -y fablun login` in the background (RFC 8628 browser OAuth — no stdin needed). Read the `Authorize URL` and `Verification code` from `stderr`, share them with the user to approve in their browser, and wait for exit code `0`. Credentials save to `~/.config/fablun/config.json` (`0600`) and work for both CLI and MCP.
2. **Headless / SSH / CI**: Pass `--no-browser` (`fablun login --no-browser`) or instruct the user to mint an API key at `https://fablun.com/console#keys` and set `FABLUN_API_KEY`.

---

## 2. Terminal `401` / `402` & Billing Guardrails (Never Loop!)

- **`401` (Auth error) and `402` (Insufficient balance) are strictly terminal — NEVER retry or loop.**
- **Billing model**: Transparent pay-as-you-go starting from **`$10`** at `https://fablun.com/console#billing` — no monthly subscription, credits never expire, and **100% automatic credit refund** on failed, cancelled, or expired jobs.
- **When `402` occurs**:
  1. Stop immediately (do not resubmit or loop).
  2. Tell the user the estimated job cost and provide the direct billing link: `https://fablun.com/console#billing`.
  3. Pause until the user confirms they topped up, then re-run once.

---

## 3. Resolution, Model & Cost Selection Rules

Always quote before running `720p`, `1080P`, or multi-clip batches so the user knows exact spend upfront:

```bash
fablun quote h3-pro --resolution 480p --duration 5 --json
fablun quote --compare --duration 5 --json
fablun quote magi-2 --resolution 1080P --duration 5 --ratio 16:9 --json
```

| Scenario | Recommended Spec | Cost | Why |
| :--- | :--- | :--- | :--- |
| Rapid prompt iteration, TikTok/Reels UGC, bulk e-commerce SKU testing | `h3-pro` · `480p` · `5s` | **`$0.125` / clip** (`$0.025/s`) | 12–18× cheaper than fal Recast; fastest render (~25–60s) |
| Hero product ads, crisp packaging text/labels, 16:9 desktop masters | `h3-pro` · `720p` · `5s` | **`$0.260` / clip** (`$0.052/s`) | Higher fine-texture fidelity after validating prompt at 480p |
| Multi-SKU catalog swaps (1 base video × N products) | `fablun batch-swap` (`480p` first, then `720p` winners) | `$0.125 × N` | Base MP4 uploaded once (SHA256 cache), `--dry-run` validates all files & total USD first |
| 1080p cinematic video with native audio / specific frontier model | `magi-2`, `seedance-2.5`, `kling-4.0`, `veo-3.1` | Live quote (`fablun quote <slug>`) | Unified pay-as-you-go balance across 19 live models |
| High-res keyframes / product cutouts / studio stills | `flux-3`, `gpt-image-2`, `nano-banana-pro`, `h3-image` | Live quote (`fablun quote <slug>`) | Generate clean reference frames before I2V or swap |

**Golden cost-saving rule**: For any new source video, run **1 test swap at `480p` (`$0.125`)** to verify prompt + target lock before scaling to `720p` or a 20-SKU batch.

---

## 4. Async Anti-Timeout Protocol (Critical for Coding Agents!)

Video swaps and generations take **25–90 seconds** (sometimes up to 120s for 1080p router models). Most MCP clients enforce a **60-second tool-call timeout**.

### When using MCP tools (`fablun_*`)
1. **Submit async-first**: Call `fablun_swap_video` or `fablun_generate` with `wait: false` (default). Record the returned `task_id`.
2. **Poll in safe 25-second chunks**: Call `fablun_get_task(task_id="...", wait_seconds=25, output_path="./out.mp4")`.
3. **Never resubmit on chunk return**: If `fablun_get_task` returns `done: false` and `timed_out_chunk: true`, the render is still healthy and running — **do NOT call `fablun_swap_video` / `fablun_generate` again**! Simply call `fablun_get_task` with the same `task_id` and `wait_seconds=25` until `done: true`.
4. **Never hang > 45s**: `wait_seconds` is capped at `45` server-side so MCP clients never disconnect.

### When using CLI (`fablun`)
- Single job (shell timeout >= 180s): `fablun swap ... -o swapped.mp4 --json` (auto-waits and downloads).
- Short shell timeouts or parallel jobs: Pass `--no-wait --json` to get `id` immediately, then poll with `fablun status <id> --wait --timeout-s 45 -o out.mp4 --json` or use `fablun batch-swap`.

---

## 5. Command Recipes (Copy-Paste Patterns)

### A. Single Object / Product Swap (Local MP4 + PNG auto-uploaded & SHA256-cached)

```bash
fablun swap --mode object \
  --video ./source-5s.mp4 \
  --ref ./new-sku.png \
  --target "earbuds case" \
  --prompt "Replace the earbuds case with <Picture 1>, keeping exact hand grip, camera motion, lighting, and shadows" \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o swapped.mp4 --json
```

### B. Character / Creator Swap (Omit `--prompt` to let H3 Pro lock motion & camera)

```bash
fablun swap --mode character \
  --video ./dance-clip.mp4 \
  --ref ./creator-portrait.png \
  --resolution 480p --duration 5 --ratio 9:16 \
  -o character-swapped.mp4 --json
```

### C. Bulk E-Commerce Multi-SKU Swap (Always Dry-Run First!)

```bash
# 1. Validate every local file & print exact total USD before spending
fablun batch-swap ./skus.csv --video ./base-hook.mp4 --out-dir ./swaps --dry-run --json

# 2. Execute with bounded concurrency (uploads base-hook.mp4 once via SHA256 cache)
fablun batch-swap ./skus.csv --video ./base-hook.mp4 --out-dir ./swaps --concurrency 2 --json
```

Or pass inline refs without a CSV:

```bash
fablun batch-swap --video ./base-hook.mp4 \
  --ref ./sku-red.png --ref ./sku-blue.png --ref ./sku-gold.png \
  --target "water bottle" --out-dir ./swaps --dry-run
```

### D. Multi-Model Video & Image Generation (19 Live Models)

```bash
# 1080p video with native audio
fablun generate magi-2 \
  --prompt "Rain-slicked Tokyo alley at dusk, slow dolly forward, neon reflections" \
  --resolution 1080P --duration 5 --ratio 16:9 \
  -o tokyo.mp4 --json

# Image-to-video from a local keyframe
fablun generate h3-pro \
  --image ./keyframe.png \
  --prompt "Smooth macro orbit around the ceramic cup, morning sunlight" \
  --resolution 480p --duration 5 -o orbit.mp4 --json

# Generate a clean product reference image
fablun generate flux-3 \
  --prompt "Matte titanium travel mug centered on pure white seamless backdrop, crisp studio lighting" \
  --ratio 1:1 -o mug-ref.png --json
```

### E. Cancel for 100% Auto-Refund

```bash
fablun cancel <task_id> --json
```

---

## 6. Operational Guardrails & Progressive References

- **Local file limits**: MP4 (H.264) `<= 50 MiB`; PNG/JPEG/WebP `<= 12 MiB`. If the user provides a `.mov`, `.webm`, or oversized clip, convert with `ffmpeg -i in.mov -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart out.mp4` before calling `fablun`.
- **Download promptly**: Signed output URLs expire ~1 hour after completion — always pass `-o <file>` (CLI) or `output_path` (MCP) so deliverables are saved locally.
- **Upload privacy**: Temporary local uploads expire automatically in 2 hours (or delete immediately via `fablun upload delete <upload_id>`).
- **Idempotency**: Every submission attaches a fresh `Idempotency-Key` and safely retries transient `429`/`502`/`503` without double-billing.

### On-Demand References (Read When Needed)
- Read `references/swap-prompting-guide.md` for **e-commerce product swap prompting formulas, hand/occlusion locking, multi-angle `--ref` tips, character swap tuning, and multi-shot last-frame relay workflows**.
- Read `references/models-and-api.md` for **the complete 19-model catalog, exact REST v3 endpoints, CSV manifest schema, and HTTP error codes**.
