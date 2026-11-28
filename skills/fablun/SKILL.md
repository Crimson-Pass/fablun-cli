---
name: fablun
description: >-
  Generate AI videos and images or perform scene-preserving video object and
  character swaps via the Fablun API and CLI (`fablun`). Use when the user asks
  to swap an object, product, outfit, or character in a local or remote video
  (H3 Pro Object/Character Swap, $0.025/s), run reference-to-video, or generate
  videos and images with H3 Pro, MAGI-2, Seedance 2.5, Kling 4.0, Veo 3.1,
  FLUX 3, GPT Image 2, or Nano Banana using a single API key and shared USD balance.
license: MIT
compatibility: >-
  Requires Node.js 18+ (`npx fablun` or `npm i -g fablun`). Sign in with
  `fablun login` (browser Google/GitHub sign-in, includes $1.00 free H3 Pro
  credit) or set `FABLUN_API_KEY`.
metadata:
  author: Fablun (Crimson Pass Technologies, Inc.)
  homepage: https://fablun.com
  docs: https://fablun.com/docs
---

# Fablun AI Video & Image Skill

Use the `fablun` CLI (`npx -y fablun` if not globally installed) with `--json` for structured output.

## 1. Check Authentication First

```bash
fablun auth status --json
```

If `authenticated` is `false`, ask the user to run `fablun login` (opens browser for Google/GitHub sign-in and automatically saves a dedicated revocable CLI key to `~/.config/fablun/config.json`) or set `FABLUN_API_KEY`.
New Google/GitHub signups include **$1.00 free H3 Pro credit** (no card required, ~8x 5s 480p swaps).

## 2. Choose the Right Command

| User goal | Command | Model / Mode | Input support |
| :--- | :--- | :--- | :--- |
| Swap an object, product, or prop inside a video while locking camera & lighting | `fablun swap --mode object` | `h3-pro` (`object_swap`, `$0.025/s` @ 480p) | **Local MP4/image files** (auto-uploaded) or `https://` URLs; prompt optional |
| Swap the main person/character inside a video while keeping motion & scene | `fablun swap --mode character` | `h3-pro` (`character_swap`, `$0.025/s` @ 480p) | **Local MP4/image files** (auto-uploaded) or `https://` URLs; prompt optional |
| Synthesize a new video guided by reference images/videos | `fablun ref` | `h3-pro` (`standard`) | 0–2 local/HTTPS MP4 + 0–4 local/HTTPS images (min 1) |
| Upload a local MP4 (≤ 50 MiB) or image (≤ 12 MiB) for a 2h signed HTTPS URL | `fablun upload <file>` | `POST /api/v3/uploads` | Local MP4 / PNG / JPEG / WebP (SHA256-cached locally) |
| Fast, low-cost text-to-video or image-to-video | `fablun generate h3-pro` | `h3-pro` (`$0.025/s` @ 480p, `$0.052/s` @ 720p) | Local image path or `https://` URL |
| Frontier 1080p video with native audio / specific model | `fablun generate <slug>` | `magi-2`, `seedance-2.5`, `kling-4.0`, `veo-3.1`, `gemini-omni-1.2-flash` | Local image path or `https://` URL (`--image`, `--last-image`) |
| Image generation or reference editing | `fablun generate <slug>` | `flux-3`, `gpt-image-2`, `nano-banana-2.1`, `nano-banana-pro`, `seedream-5.5`, `h3-image` | Local image path or `https://` URL (for `h3-image`) |

## 3. Core Workflow

### Step A — Discover Live Models & Estimate Cost Before Spending

Always quote non-trivial or high-resolution jobs before submitting so the user knows the USD cost:

```bash
fablun models --json
fablun quote magi-2 --mode text-to-video --resolution 1080P --duration 5 --ratio 16:9 --json
fablun quote h3-pro --resolution 480p --duration 5 --json
```

### Step B — Run H3 Pro Object Swap or Character Swap (Local Files Supported Directly)

Local MP4 videos (≤ 50 MiB) and PNG/JPEG/WebP images (≤ 12 MiB) are automatically uploaded via `POST /api/v3/uploads` and cached by SHA256 for 2 hours so prompt iterations don't re-upload large clips:

```bash
# Object / product swap (locks camera motion, lighting & background)
fablun swap --mode object \
  --video ./source-5s.mp4 \
  --ref ./replacement.png \
  --target "earbuds case" \
  --prompt "Replace the earbuds case with <Picture 1>, keeping exact camera motion and lighting" \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o swapped.mp4 --json

# Character swap (prompt is optional — server applies tuned scene-preserving character swap template)
fablun swap --mode character \
  --video ./source-5s.mp4 \
  --ref ./new-actor.png \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o character-swapped.mp4 --json
```

### Step C — Generate Video or Image Across 19 Live Models

Local image paths passed to `--image` / `--last-image` are automatically base64-encoded for `h3-pro`, `h3-image`, and all unified router models:

```bash
# MAGI-2 1080p with native audio
fablun generate magi-2 \
  --prompt "Rain-slicked Tokyo alley at dusk, slow dolly forward, neon reflections" \
  --resolution 1080P --duration 5 --ratio 16:9 \
  -o tokyo.mp4 --json

# Image-to-video from a local PNG
fablun generate h3-pro \
  --image ./keyframe.png \
  --prompt "Gentle handheld orbit around the product, soft studio rim light" \
  --resolution 480p --duration 5 -o product.mp4 --json

# Image generation
fablun generate flux-3 \
  --prompt "Minimalist matte black headphones on concrete plinth, editorial lighting" \
  --ratio 1:1 -o headphones.png --json
```

### Step D — Async Batch Jobs, Polling, Download & Cancel

For multiple parallel jobs, pass `--no-wait` to submit immediately, then poll or download by task ID (`cgt-*` for H3, `gen_*` for router, `img_*` for H3 Image):

```bash
fablun generate seedance-2.5 --prompt "..." --no-wait --json
fablun status gen_0123456789abcdef --wait -o out.mp4 --json
fablun cancel gen_0123456789abcdef --json
```

## 4. Operational Guardrails

- **Auto-refund guarantee**: Failed, cancelled, or expired tasks refund 100% of reserved credits automatically.
- **Idempotency**: The CLI attaches a fresh `Idempotency-Key` per submission and retries `429`/`502`/`503` safely without double-billing. On network timeout, poll the returned task ID rather than blindly re-submitting.
- **Temporary upload privacy**: Uploaded local media expires automatically in 2 hours (or delete early with `fablun upload delete <upload_id>`).
- **Download expiry**: Signed output URLs expire ~1 hour after completion — pass `-o <file>` or download promptly with `fablun download <task_id> -o <file>`.
- **Full model specs & raw REST schema**: Read `references/models-and-api.md` when you need exact resolution/duration options or raw HTTP payloads.
