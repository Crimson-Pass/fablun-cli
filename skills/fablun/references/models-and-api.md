# Fablun Models, Batch CSV & REST API Reference (v0.3.0)

- **Base URL**: `https://fablun.com/api/v3`
- **Auth Header**: `Authorization: Bearer $FABLUN_API_KEY`
- **API Keys**: `https://fablun.com/console#keys`
- **Pay-as-you-go Billing (`$10+`)**: `https://fablun.com/console#billing` (no subscription, never expires, 100% auto-refund on failed/cancelled jobs)
- **User-Agent**: `fablun-cli/0.3.0`

---

## Live Public Models (19)

### Native Fablun Models
| Slug | Kind | Modes | Specs | Published Rate |
| :--- | :--- | :--- | :--- | :--- |
| `h3-pro` | video | `object_swap` (`preserve_scene`), `character_swap`, `reference-to-video` (`standard`), `text-to-video`, `image-to-video` | `480p` / `720p` · `5 / 10 / 12s` · `16:9, 9:16, 1:1, 3:4, 4:3` · 24fps synced audio | **`$0.025/s` (`$0.125/5s`) @ 480p** · **`$0.052/s` (`$0.26/5s`) @ 720p** |
| `h3-image` | image | `text-to-image`, `image-edit` | Presets: `{1k,1.5k,2k,3k,4k}-{square,landscape,portrait,classic-landscape,classic-portrait}` | Tiered USD per image (`fablun quote h3-image`) |

### Unified Router Video Models (`POST /api/v3/generations`)
| Slug | Brand | Modes | Typical Specs |
| :--- | :--- | :--- | :--- |
| `magi-2` | Sand AI | T2V, I2V | 720P / 1080P · 4–10s · native synced audio |
| `seedance-2.5` | ByteDance | T2V, I2V | 720P / 1080P · 4–10s |
| `seedance-2.5-flash` | ByteDance | T2V, I2V | Faster/lower-cost Seedance 2.5 |
| `seedance-2.0` | ByteDance | T2V, I2V | 480P / 720P / 1080P · 4–10s |
| `seedance-2.0-fast` | ByteDance | T2V, I2V | Fast Seedance 2.0 |
| `kling-4.0` | Kuaishou | T2V, I2V | 720P / 1080P · 5s / 10s |
| `kling-3-pro` | Kuaishou | T2V, I2V | 720P / 1080P · 5s / 10s |
| `veo-3.1` | Google | T2V, I2V | 720P / 1080P · 4 / 6 / 8s |
| `veo-3.1-fast` | Google | T2V, I2V | Fast Veo 3.1 |
| `veo-3.1-lite` | Google | T2V, I2V | Lightweight Veo 3.1 |
| `gemini-omni-1.2-flash` | Google | T2V, I2V | Fast multimodal video |

### Unified Router Image Models (`POST /api/v3/generations`)
- `flux-3` (Black Forest Labs)
- `gpt-image-2` (OpenAI)
- `nano-banana-2.1` / `nano-banana-pro` (Google)
- `kling-image-4.0` (Kuaishou)
- `seedream-5.5` (ByteDance)

> Always verify live specs and current USD pricing via `fablun models --json` or `fablun quote <model> --json`.

---

## REST v3 Endpoint Map

| Capability / Prefix | Submit / Action | Poll / Read | Download / Delete | Cancel |
| :--- | :--- | :--- | :--- | :--- |
| `cgt-*` (H3 Video & Swap) | `POST /api/v3/contents/generations/tasks` | `GET /api/v3/contents/generations/tasks/{id}` | Signed `content.video_url` | `DELETE /api/v3/contents/generations/tasks/{id}` |
| `gen_*` (Unified Router) | `POST /api/v3/generations` | `GET /api/v3/generations/{id}` | `GET /api/v3/generations/{id}/media` (Bearer auth) | `POST /api/v3/generations/{id}/cancel` |
| `img_*` (H3 Image) | `POST /api/v3/images/generations` | `GET /api/v3/images/tasks/{id}` | Signed `image_url` | `POST /api/v3/images/tasks/{id}/cancel` |
| `upl_*` (Temp Media Upload) | `POST /api/v3/uploads` (`multipart/form-data`, `file`) | Returns 2h signed HTTPS `url` | `DELETE /api/v3/uploads/{id}` | Auto-expires in 2h |
| CLI Browser Auth (RFC 8628) | `POST /api/v3/cli-auth/start` | `POST /api/v3/cli-auth/poll` | Approve at `/cli/auth?code=XXXX-XXXX` | One-time key delivery |

Metadata & account endpoints:
- `GET /api/v3/balance` — live USD cash balance, reserved balance, and billing URL
- `GET /api/v3/limits` — RPM, max concurrent tasks, max queued tasks, active counts
- `GET /api/v3/catalog/models?display_currency=USD` — live Router model catalog & USD pricing
- `GET /api/v3/generations/quote?model=...` / `POST /api/v3/generations/quote` — real-time USD quote
- `GET /api/v3/models` — native H3 video models
- `GET /api/v3/images/models` — native H3 image models

---

## H3 Pro `reference_mode` Values

| Mode | CLI Flag | Requirements | Behavior |
| :--- | :--- | :--- | :--- |
| `object_swap` (alias `preserve_scene`) | `--mode object` | 1 `reference_video` + 1–4 `reference_image`; `prompt` optional; supports `reference_target` | Swaps foreground object/product while locking camera motion, lighting, shadows, hands, and background |
| `character_swap` | `--mode character` | 1 `reference_video` + 1–4 `reference_image`; `prompt` optional | Replaces the main person/character while preserving motion, camera movement, lighting, and background |
| `standard` | `fablun ref` | 0–2 `reference_video` + 0–4 `reference_image` (min 1); `prompt` required | Free reference-to-video synthesis combining identity/style/motion from references |

---

## Batch Swap Manifest Formats (`fablun batch-swap`)

### CSV Format (`skus.csv`)
Relative paths resolve against the CSV file's directory. Multiple reference images per row can be separated with `;` or `|`.

```csv
sku,ref,target,prompt,resolution,duration,ratio
bottle-obsidian,./skus/obsidian.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",480p,5,9:16
bottle-sage,./skus/sage.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",480p,5,9:16
bottle-coral,./skus/coral-front.png;./skus/coral-side.png,water bottle,"Replace the water bottle with <Picture 1>, keeping exact hand grip and sunlight",720p,5,9:16
```

Optional columns: `video` (overrides `--video`), `mode` (`object` | `character`), `output` (custom output MP4 path), `generate_audio` (`true` | `false`).

### JSON Format (`skus.json`)

```json
{
  "video": "./base-hook.mp4",
  "jobs": [
    {
      "sku": "bottle-obsidian",
      "refs": ["./skus/obsidian.png"],
      "target": "water bottle",
      "resolution": "480p",
      "duration": 5,
      "ratio": "9:16"
    }
  ]
}
```

---

## HTTP Error Codes

| Status | Meaning | Agent Action |
| :--- | :--- | :--- |
| `401` | Missing or invalid API key | **Terminal — do NOT retry.** Run `fablun login` or get a key at `https://fablun.com/console#keys`. |
| `402` | Insufficient USD balance | **Terminal — do NOT retry.** Top up pay-as-you-go from `$10` at `https://fablun.com/console#billing`. |
| `409` | Idempotency conflict | Reuse an `Idempotency-Key` only with the identical payload. |
| `413` | File exceeds upload limit | Compress MP4 to `<= 50 MiB` or image to `<= 12 MiB`. |
| `422` | Invalid model parameter / spec | Check supported resolutions/durations via `fablun models --json`. |
| `429` | Rate limit or 500 MiB active upload quota | Retry after `Retry-After` keeping the same `Idempotency-Key`, or delete old uploads. |
| `502` / `503` | Transient upstream capacity | CLI retries automatically with the same `Idempotency-Key`. |
