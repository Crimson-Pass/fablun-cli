---
name: fablun
description: >-
  Generate AI videos and images or perform scene-preserving video object and
  character swaps via the Fablun CLI (`fablun`). Use when the user asks to swap
  an object, product, outfit, or character in a local or remote video (H3 Pro
  Object/Character Swap, $0.025/s), run reference-to-video, check balance, or
  generate videos and images with H3 Pro, MAGI-2, Seedance 2.5, Kling 4.0,
  Veo 3.1, FLUX 3, GPT Image 2, or Nano Banana.
license: MIT
allowed-tools:
  - Bash(fablun *)
  - Bash(npx fablun *)
  - Bash(npx -y fablun *)
compatibility: >-
  Requires Node.js 18+. Uses `fablun` if installed globally, otherwise
  `npx -y fablun`. New Google/GitHub sign-ins include $1.00 free H3 Pro credit.
metadata:
  author: Fablun (Crimson Pass Technologies, Inc.)
  homepage: https://fablun.com
  docs: https://fablun.com/docs
---

# Fablun AI Video & Image Skill

Prefer `fablun` if installed on `PATH`; otherwise run `npx -y fablun`. Always pass `--json` for structured output.

## 1. Check CLI & Authentication First

```bash
fablun whoami --json || npx -y fablun whoami --json
```

- Credentials resolve automatically in order: `--api-key` > `FABLUN_API_KEY` env > `~/.config/fablun/config.json`.
- **Never** write literal API keys into files or print them back into chat.

### If `authenticated` is `false` (Browser Auth — No Terminal Input Required)

Do **not** ask the user to manually find an API key unless they are in a headless CI environment. Trigger the standard browser login flow directly:

1. Start `npx -y fablun login` (or `fablun login`) **in the background** (it requires no stdin input, automatically opens the browser on desktop, and waits up to 10 minutes for approval).
2. Read the **Authorize URL** (`https://fablun.com/cli/auth?code=XXXX-XXXX`) and **8-character code** printed to `stderr`, and share them with the user so they can sign in with Google or GitHub and click **Approve CLI Login** (new Google/GitHub accounts automatically receive **$1.00 free H3 Pro credit**, no card required).
3. Once `fablun login` exits `0`, credentials are saved to `~/.config/fablun/config.json` (`0600`) — proceed directly with the user's original request.
4. On remote/SSH machines without a local browser, pass `--no-browser` so the CLI prints the URL/code for the user to approve from any device.

## 2. Free `$1.00` Credit & `402` Insufficient Balance Rules (Terminal)

Check real-time balance anytime with:

```bash
fablun balance --json
```

- **`$1.00` free signup credit scope**: Automatically granted on Google/GitHub sign-in (14-day validity, ~8x 5s 480p swaps), **strictly scoped to `h3-pro` only** (`swap`, `ref`, `generate h3-pro`). It cannot be spent on external Router models (`magi-2`, `seedance-2.5`, `kling-4.0`, `veo-3.1`, `flux-3`, `gpt-image-2`) or `h3-image`.
- **Paid cash balance (`$5`+ at `https://fablun.com/topup`)**: Unlocks all 19 video & image models with pay-as-you-go pricing (no monthly subscription) and upgrades queue priority from free tier (T3) to standard (T2).
- **`401` and `402` errors are strictly terminal — NEVER retry or loop.**
- When a command fails with **`402` (`QuotaExceeded` / `balance_insufficient`)**:
  1. Stop retrying immediately.
  2. Run `fablun balance --json` if needed to see whether `h3_pro_trial_available_micros > 0` while `general_available_micros == 0`.
  3. If the user tried a non-`h3-pro` model with `$0` cash balance and still has free H3 Pro credit, explain clearly: they can either **try `h3-pro` right now for free** OR **top up from `$5` at `https://fablun.com/topup`** to unlock all 19 models.
  4. Otherwise, give the user the direct top-up link `https://fablun.com/topup` and **pause until the user confirms they completed payment** before re-running the task.

## 3. Choose the Right Command

| User goal | Command | Model / Mode | Input support |
| :--- | :--- | :--- | :--- |
| Swap an object, product, or prop inside a video while locking camera & lighting | `fablun swap --mode object` | `h3-pro` (`object_swap`, `$0.025/s` @ 480p, free credit eligible) | **Local MP4/image files** (auto-uploaded) or `https://` URLs; prompt optional |
| Swap the main person/character inside a video while keeping motion & scene | `fablun swap --mode character` | `h3-pro` (`character_swap`, `$0.025/s` @ 480p, free credit eligible) | **Local MP4/image files** (auto-uploaded) or `https://` URLs; prompt optional |
| Synthesize a new video guided by reference images/videos | `fablun ref` | `h3-pro` (`standard`, free credit eligible) | 0–2 local/HTTPS MP4 + 0–4 local/HTTPS images (min 1) |
| Upload a local MP4 (≤ 50 MiB) or image (≤ 12 MiB) for a 2h signed HTTPS URL | `fablun upload <file>` | `POST /api/v3/uploads` | Local MP4 / PNG / JPEG / WebP (SHA256-cached locally) |
| Fast, low-cost text-to-video or image-to-video | `fablun generate h3-pro` | `h3-pro` (`$0.025/s` @ 480p, `$0.052/s` @ 720p, free credit eligible) | Local image path or `https://` URL |
| Frontier 1080p video with native audio / specific model | `fablun generate <slug>` | `magi-2`, `seedance-2.5`, `kling-4.0`, `veo-3.1`, `gemini-omni-1.2-flash` | Local image path or `https://` URL (`--image`, `--last-image`); requires cash balance |
| Image generation or reference editing | `fablun generate <slug>` | `flux-3`, `gpt-image-2`, `nano-banana-2.1`, `nano-banana-pro`, `seedream-5.5`, `h3-image` | Local image path or `https://` URL; requires cash balance |

## 4. Core Workflow

### Step A — Discover Live Models & Estimate Cost Before Spending

Quote non-trivial, high-resolution, or multi-clip jobs before submitting so the user knows the exact USD cost:

```bash
fablun models --json
fablun quote magi-2 --mode text-to-video --resolution 1080P --duration 5 --ratio 16:9 --json
fablun quote h3-pro --resolution 480p --duration 5 --json
```

### Step B — Run H3 Pro Object Swap or Character Swap (Local Files Supported Directly)

Local MP4 videos (≤ 50 MiB) and PNG/JPEG/WebP images (≤ 12 MiB) are automatically uploaded via `POST /api/v3/uploads` and cached by SHA256 for 2 hours:

```bash
# Object / product swap (locks camera motion, lighting & background)
fablun swap --mode object \
  --video ./source-5s.mp4 \
  --ref ./replacement.png \
  --target "earbuds case" \
  --prompt "Replace the earbuds case with <Picture 1>, keeping exact camera motion and lighting" \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o swapped.mp4 --json

# Character swap (prompt optional — server applies scene-preserving character swap template)
fablun swap --mode character \
  --video ./source-5s.mp4 \
  --ref ./new-actor.png \
  --resolution 480p --duration 5 --ratio 16:9 \
  -o character-swapped.mp4 --json
```

### Step C — Generate Video or Image Across 19 Live Models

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

For parallel jobs, pass `--no-wait` to submit immediately, then poll or download by task ID (`cgt-*` for H3, `gen_*` for router, `img_*` for H3 Image):

```bash
fablun generate seedance-2.5 --prompt "..." --no-wait --json
fablun status gen_0123456789abcdef --wait -o out.mp4 --json
fablun cancel gen_0123456789abcdef --json
```

## 5. Operational Guardrails

- **Auto-refund guarantee**: Failed, cancelled, or expired tasks refund 100% of reserved credits automatically.
- **Idempotency**: The CLI attaches a fresh `Idempotency-Key` per submission and retries transient `429`/`502`/`503` safely without double-billing.
- **Temporary upload privacy**: Uploaded local media expires automatically in 2 hours (or delete early with `fablun upload delete <upload_id>`).
- **Download expiry**: Signed output URLs expire ~1 hour after completion — pass `-o <file>` or download promptly with `fablun download <task_id> -o <file>`.
- **Full model specs & REST schema**: Read `references/models-and-api.md` when you need exact resolution/duration options or raw HTTP payloads.
