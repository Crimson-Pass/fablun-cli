# Fablun CLI / MCP / Skill — 5-Minute Multi-Channel Release Checklist (v0.3.0)

Run every command from the `fablun-cli/` repository root once you are ready to publish.

---

## 0. Pre-Flight Verification (~30s)

```bash
npm test
npm run smoke
npm pack --dry-run
```

Confirm:
- Zero external runtime dependencies (`package.json` has no `dependencies` block).
- `package.json` (`0.3.0`), `src/version.js` (`0.3.0`), `server.json` (`0.3.0`), and `skills/fablun/SKILL.md` (`0.3.0`) match.
- Zero `/dashboard` or `$1.00 free` strings remain (enforced automatically by `test/manifests.test.js`).

### Optional: Attach Inline Swap Demo Video / WebP to GitHub README
Ready-to-use copyright-cleared local masters (outside this repo — never commit raw MP4s into the npm tarball):
- **3-Clip Object & Character Swap Reel**: `../output/twitter-launch-ready/01-fablun-official/first-tweet-h3-swap-3clips.mp4` (3.7 MiB)
- **Handheld Object Swap (4:5)**: `../fablun-app/marketing/meta-ads/outputs/fablun_meta_v1_object_swap_4x5.mp4`
- **1 Video → Multi-SKU Batch Swap (9:16)**: `../fablun-app/marketing/meta-ads/outputs/fablun_meta_v2_one_video_multi_sku_9x16.mp4`

```bash
# Option A: Generate a ~1.5 MiB animated WebP preview to host under https://fablun.com/assets/
ffmpeg -i ../output/twitter-launch-ready/01-fablun-official/first-tweet-h3-swap-3clips.mp4 \
  -t 8 -vf "fps=12,scale=720:-1:flags=lanczos" -loop 0 -q:v 70 /tmp/fablun-swap-demo.webp

# Option B: Drag-and-drop first-tweet-h3-swap-3clips.mp4 directly into a GitHub Issue or README editor
# to get a permanent https://github.com/user-attachments/assets/... inline MP4 embed URL,
# then embed it under the "Live Showcase" section in README.md.
```

---

## 1. Push Git & Tag Release (~20s)

```bash
git push origin main
git tag -a v0.3.0 -m "v0.3.0: anti-timeout MCP, batch-swap CSV engine, doctor, and Remotion-tier Skill"
git push origin v0.3.0
```

---

## 2. Publish to npm (~30s)

```bash
npm whoami
npm publish --access public
```

Verify live install:

```bash
npx -y fablun@0.3.0 --version
npx -y fablun@0.3.0 quote --compare --duration 5
```

---

## 3. Publish to Official MCP Registry (~45s)

Requires `fablun@0.3.0` to be live on npm first (OIDC verifies `mcpName: "io.github.Crimson-Pass/fablun-cli"` in `package.json`).

```bash
gh workflow run publish-mcp-registry.yml --repo Crimson-Pass/fablun-cli
gh run watch --repo Crimson-Pass/fablun-cli
```

Verify listing:

```bash
curl -fsSL "https://registry.modelcontextprotocol.io/v0/servers?search=fablun" | head -c 500
```

---

## 4. Sync Ecosystem Directories & Skill Markets (~2 min)

| Channel | Action / URL | Copy-Paste Metadata |
| :--- | :--- | :--- |
| **Smithery** | Open `https://smithery.ai` -> Re-index / Publish `Crimson-Pass/fablun-cli` (reads `smithery.yaml`) | Title: `Fablun Video Object Swap & AI Video MCP` |
| **Glama** | Open `https://glama.ai/mcp/servers/Crimson-Pass/fablun-cli` -> Sync / verify `glama.json` (`mornz`) | Confirm 7 tools appear in Glama Inspector |
| **PulseMCP** | Submit `https://github.com/Crimson-Pass/fablun-cli` at `https://www.pulsemcp.com/submit` | Tagline: `Production Video Object/Character Swap ($0.025/s) & 19-Model AI Video MCP (H3 Pro, Kling, Veo, Seedance)` |
| **MCP.so** | Submit `https://github.com/Crimson-Pass/fablun-cli` at `https://mcp.so/submit` | Category: `Video & Media Generation` |
| **`skills.sh`** | Verify discovery: `npx -y skills add Crimson-Pass/fablun-cli --list` | Auto-indexed from `skills/fablun/SKILL.md` on first install |
| **OpenCode Skills / Claude Directory** | Submit `Crimson-Pass/fablun-cli` (`npx skills add Crimson-Pass/fablun-cli` + `claude mcp add fablun -- npx -y fablun mcp`) | Keywords: `video-object-swap`, `ai-video-mcp`, `ecommerce-product-swap`, `claude-code-video`, `cursor-mcp` |

---

## 5. Post-Publish Smoke Test (~30s)

```bash
# Confirm stdio MCP handshake & 7 tools from published npm package
printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","clientInfo":{"name":"smoke","version":"1.0"}}}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n' \
  | npx -y fablun@0.3.0 mcp
```
