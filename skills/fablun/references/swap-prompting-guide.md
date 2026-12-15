# Fablun H3 Pro Swap & Multi-Shot Prompting Guide

Practical production rules for high first-pass success rates on H3 Pro Video Object Swap, Character Swap, Bulk SKU pipelines, and Multi-Shot Relay.

---

## 1. Choosing 480p vs 720p

| Dimension | `480p` (`$0.025/s` · `$0.125/5s`) | `720p` (`$0.052/s` · `$0.26/5s`) |
| :--- | :--- | :--- |
| **Typical render time** | ~25–60s | ~45–90s |
| **Best for** | Prompt validation, TikTok/Reels/Shorts 9:16 mobile ads, rapid multi-SKU testing (10–100 SKUs), UGC hooks | Final hero cuts, small packaging typography/logos, desktop 16:9 landing-page embeds |
| **Workflow pattern** | Always validate the source clip + `--target` + prompt at `480p` first | Re-run only winning SKUs/prompts at `720p` (reuses SHA256 upload cache automatically) |

---

## 2. E-Commerce Object / Product Swap Rules (`--mode object`)

### Source Video Checklist
- **Format**: H.264 MP4 (`<= 50 MiB`), matching target `--duration` (`5`, `10`, or `12` seconds) and `--ratio` (`9:16` for vertical UGC, `16:9` for landscape, `1:1` for square feed).
- **Target visibility**: Best results when the target product is clearly visible from frame 1, well-lit, and occupies ~10%–45% of the frame.
- **Scale match**: Replacing a handheld object with a similarly sized object (e.g., bottle -> bottle, earbuds case -> earbuds case, sneakers -> sneakers) preserves natural finger grip and occlusion far better than swapping objects of wildly different geometry.

### Reference Image Checklist (`--ref`)
- **Clean studio or cutout images**: Neutral/plain background, crisp front angle, no overlapping hands or heavy text watermarks.
- **Multi-angle boost**: Pass 2–3 angles (`--ref front.png --ref side.png --ref back.png`, up to 4 total) when the hand rotates the product during the clip so H3 Pro preserves 3D consistency.

### Prompt & `--target` Formula
- Always pass a concise, unmistakable `--target` noun phrase (e.g., `--target "matte white earbuds case"` or `--target "glass serum bottle"`).
- Reference the replacement explicitly as `<Picture 1>` (and `<Picture 2>` if passing extra angles):
  ```text
  Replace the [target object] with <Picture 1>. Preserve the exact hand grip, finger occlusion, camera motion, ambient lighting, specular reflections, and background.
  ```
- **What NOT to put in the prompt**: Avoid asking to change the background, lighting, camera angle, or unrelated props during `object_swap` — let `object_swap` lock the entire scene except the target.

---

## 3. Character Swap Rules (`--mode character`)

- **Omit `--prompt` first**: When `--prompt` is omitted in `--mode character`, Fablun applies its scene-preserving character swap template automatically — this yields the cleanest motion, background, and lighting lock on the first try.
- **Only add `--prompt` when needed**: Use a short directive if you want to reinforce wardrobe or hair consistency (e.g., `"Replace the main person with <Picture 1>, keeping exact choreography, facial expression timing, camera pan, and studio lighting"`).
- **Reference image framing**: Match the shot framing when possible (full-body reference for full-body dance/walk clips; waist-up portrait for talking-head UGC). Up to 4 reference images (`--ref face.png --ref fullbody.png`) improve identity lock on turning shots.
- **Do not pass `--target`** in `character_swap` (the CLI omits it automatically).

---

## 4. Bulk E-Commerce Pipeline (1 Source Video × N SKUs)

1. Validate source video + 1 SKU at `480p` (`$0.125`) using `fablun swap`.
2. Build `skus.csv` with one row per SKU.
3. Run dry-run pre-flight to validate every local image file and print total USD cost:
   ```bash
   fablun batch-swap ./skus.csv --video ./base-hook.mp4 --out-dir ./swaps --dry-run
   ```
4. Execute with `--concurrency 2` (or match `max_concurrent_tasks` from `fablun doctor --json`). `base-hook.mp4` uploads once and reuses its SHA256 cache for every SKU.
5. Inspect `./swaps/batch-manifest.json` for per-SKU `task_id`, `status`, `elapsed_seconds`, `cost_usd`, and `output_path`.

---

## 5. Multi-Shot Storyboard Relay (Last-Frame Chaining)

Chain multiple 5-second clips into a continuous 15–30s story without visual jump cuts:

```bash
# Shot 1: Generate opening shot (or run an H3 Pro swap)
fablun generate magi-2 \
  --prompt "Overhead dolly across minimalist oak desk toward ceramic espresso cup, warm morning sunbeams" \
  --resolution 1080P --duration 5 --ratio 16:9 -o shot1.mp4

# Extract the exact final frame as PNG
ffmpeg -sseof -0.1 -i shot1.mp4 -frames:v 1 -q:v 2 shot1-last.png

# Shot 2: Continue seamlessly from shot1-last.png
fablun generate h3-pro \
  --image ./shot1-last.png \
  --prompt "Hand enters frame to lift the ceramic espresso cup, steam rising in golden light, gentle handheld push-in" \
  --resolution 720p --duration 5 --ratio 16:9 -o shot2.mp4

# Concatenate shots cleanly
printf "file 'shot1.mp4'\nfile 'shot2.mp4'\n" > concat.txt
ffmpeg -f concat -safe 0 -i concat.txt -c copy final-story.mp4
```

---

## 6. Fast Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| Hand blurs or clips over the swapped product | Add `"preserving exact finger grip and natural hand occlusion"` to `--prompt` and supply a clean cutout `--ref` with matching orientation |
| Swapped label text looks soft at `480p` | Validate motion lock at `480p` (`$0.125`), then re-render the winning prompt at `--resolution 720p` (`$0.26`) with a high-res front `--ref` |
| Source clip is `.mov` / `.webm` or `> 50 MiB` | `ffmpeg -i input.mov -t 10 -vf "scale=-2:720" -c:v libx264 -pix_fmt yuv420p -crf 22 -c:a aac -movflags +faststart input.mp4` |
| MCP client says task still running after 25–30s | Normal for video renders (`done: false`, `timed_out_chunk: true`). Poll the same `task_id` again with `fablun_get_task(task_id, wait_seconds=25)` — never resubmit |
| `402 Insufficient balance` | Stop retrying; top up pay-as-you-go from `$10` at `https://fablun.com/console#billing` |
