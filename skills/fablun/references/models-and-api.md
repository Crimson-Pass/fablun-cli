# Fablun Models & REST API Reference

Base URL: `https://fablun.com/api/v3`
Auth Header: `Authorization: Bearer $FABLUN_API_KEY`
Custom User-Agent recommended (e.g. `fablun-cli/0.2.0`).

## Live Public Models (19)

### Native Fablun Models
| Slug | Kind | Modes | Specs | Public Rate |
| :--- | :--- | :--- | :--- | :--- |
| `h3-pro` | video | `text-to-video`, `image-to-video`, `object_swap` (`preserve_scene`), `character_swap`, `reference-to-video` (`standard`) | `480p` / `720p` · `5 / 10 / 12s` · `16:9, 9:16, 1:1, 3:4, 4:3` · 24fps synced audio | `$0.025/s` (480p) · `$0.052/s` (720p) · eligible for `$1.00` free credit |
| `h3-image` | image | `text-to-image`, `image-edit` | Presets: `{1k,1.5k,2k,3k,4k}-{square,landscape,portrait,classic-landscape,classic-portrait}` | Tiered USD per image |

### Unified Router Video Models (`POST /api/v3/generations`)
| Slug | Brand | Modes | Notes |
| :--- | :--- | :--- | :--- |
| `magi-2` | Sand AI | T2V, I2V | 1080p native audio · `$0.08/s` |
| `seedance-2.5` | ByteDance | T2V, I2V | 720P / 1080P · 4–10s |
| `seedance-2.5-flash` | ByteDance | T2V, I2V | Faster/lower-cost Seedance 2.5 |
| `seedance-2.0` | ByteDance | T2V, I2V | 480P / 720P / 1080P · 4–10s |
| `seedance-2.0-fast` | ByteDance | T2V, I2V | Fast Seedance 2.0 |
| `kling-4.0` | Kuaishou | T2V, I2V | 720P / 1080P · 5s / 10s |
| `kling-3-pro` | Kuaishou | T2V, I2V | 720P / 1080P · 5s / 10s |
| `veo-3.1` | Google | T2V, I2V | 720P / 1080P |
| `veo-3.1-fast` | Google | T2V, I2V | Fast Veo 3.1 |
| `veo-3.1-lite` | Google | T2V, I2V | Lightweight Veo 3.1 |
| `gemini-omni-1.2-flash` | Google | T2V, I2V | Fast multimodal video |

### Unified Router Image Models (`POST /api/v3/generations`)
- `flux-3` (Black Forest Labs)
- `gpt-image-2` (OpenAI)
- `nano-banana-2.1` / `nano-banana-pro` (Google)
- `kling-image-4.0` (Kuaishou)
- `seedream-5.5` (ByteDance)

> Always check exact live specs and rates via `fablun models --json` or `fablun quote <model> --json`.

## Endpoint Map

| Capability / Prefix | Submit / Action | Poll / Read | Download / Delete | Cancel |
| :--- | :--- | :--- | :--- | :--- |
| `cgt-*` (H3 Video & Swap) | `POST /api/v3/contents/generations/tasks` | `GET /api/v3/contents/generations/tasks/{id}` | Signed `content.video_url` | `DELETE /api/v3/contents/generations/tasks/{id}` |
| `gen_*` (Unified Router) | `POST /api/v3/generations` | `GET /api/v3/generations/{id}` | `GET /api/v3/generations/{id}/media` (Bearer auth) | `POST /api/v3/generations/{id}/cancel` |
| `img_*` (H3 Image) | `POST /api/v3/images/generations` | `GET /api/v3/images/tasks/{id}` | Signed `image_url` | `POST /api/v3/images/tasks/{id}/cancel` |
| `upl_*` (Temp Media Upload) | `POST /api/v3/uploads` (`multipart/form-data`, `file`) | Returns 2h signed HTTPS `url` | `DELETE /api/v3/uploads/{id}` | Auto-expires in 2h |
| CLI Browser Auth (RFC 8628) | `POST /api/v3/cli-auth/start` | `POST /api/v3/cli-auth/poll` | User approves at `/cli/auth?code=XXXX-XXXX` | One-time key delivery |

Catalog & metadata:
- `GET /api/v3/balance` (cash balance, H3 Pro free trial credit, expiry, and `topup_url`)
- `GET /api/v3/catalog/models?display_currency=USD`
- `GET /api/v3/generations/quote?model=...` / `POST /api/v3/generations/quote`
- `GET /api/v3/models`
- `GET /api/v3/images/models`
- `GET /api/v3/limits` (RPM, concurrency limits, plus embedded `balance` and `topup_url`)

## H3 Pro `reference_mode` Values
- `object_swap` (alias `preserve_scene`): Swaps foreground object/product while locking camera motion, lighting, and background. Requires 1 `reference_video` + 1–4 `reference_image`; text prompt optional; supports `reference_target`.
- `character_swap`: Swaps main person/character while preserving camera movement, background, lighting, and motion. Requires 1 `reference_video` + 1–4 `reference_image`; text prompt optional.
- `standard`: Free reference-to-video synthesis. Accepts 0–2 `reference_video` + 0–4 `reference_image` (at least 1); text prompt required.

## Error Codes
- `401` Authentication failed (terminal — never retry) — run `fablun login` or verify `FABLUN_API_KEY`
- `402` Insufficient balance (terminal — never retry) — `$1.00` free credit is for `h3-pro` only; top up from `$5` (no subscription) at `https://fablun.com/topup`
- `409` Idempotency conflict — reuse the same key only with the identical request body
- `413` Uploaded media exceeds limit (50 MiB video / 12 MiB image)
- `422` Invalid parameter / unsupported spec — check `fablun models --json`
- `429` Rate limit or active upload quota (500 MiB) — respect `Retry-After` and keep the same `Idempotency-Key`
