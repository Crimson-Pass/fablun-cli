# Fablun Models & REST API Reference

Base URL: `https://fablun.com/api/v3`
Auth Header: `Authorization: Bearer $FABLUN_API_KEY`
Custom User-Agent recommended (e.g. `fablun-cli/0.1.0`).

## Live Public Models (19)

### Native Fablun Models
| Slug | Kind | Modes | Specs | Public Rate |
| :--- | :--- | :--- | :--- | :--- |
| `h3-pro` | video | `text-to-video`, `image-to-video`, `reference-to-video` (`standard`), `precise-swap` (`preserve_scene`) | `480p` / `720p` · `5 / 10 / 12s` · `16:9, 9:16, 1:1, 3:4, 4:3` · 24fps synced audio | `$0.025/s` (480p) · `$0.052/s` (720p) · eligible for `$1.00` free credit |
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

| Task Prefix | Submit | Poll | Download | Cancel |
| :--- | :--- | :--- | :--- | :--- |
| `cgt-*` (H3 Video & Swap) | `POST /api/v3/contents/generations/tasks` | `GET /api/v3/contents/generations/tasks/{id}` | Signed `content.video_url` | `DELETE /api/v3/contents/generations/tasks/{id}` |
| `gen_*` (Unified Router) | `POST /api/v3/generations` | `GET /api/v3/generations/{id}` | `GET /api/v3/generations/{id}/media` (Bearer auth) | `POST /api/v3/generations/{id}/cancel` |
| `img_*` (H3 Image) | `POST /api/v3/images/generations` | `GET /api/v3/images/tasks/{id}` | Signed `image_url` | `POST /api/v3/images/tasks/{id}/cancel` |

Catalog & metadata:
- `GET /api/v3/catalog/models?display_currency=USD`
- `GET /api/v3/generations/quote?model=...` / `POST /api/v3/generations/quote`
- `GET /api/v3/models`
- `GET /api/v3/images/models`
- `GET /api/v3/limits`

## Error Codes
- `401` Authentication failed — verify `FABLUN_API_KEY`
- `402` Insufficient balance — top up from `$5` (no subscription) at `https://fablun.com/console`
- `409` Idempotency conflict — reuse the same key only with the identical request body
- `422` Invalid parameter / unsupported spec — check `fablun models --json`
- `429` Rate limit or queue full — respect `Retry-After` and keep the same `Idempotency-Key`
