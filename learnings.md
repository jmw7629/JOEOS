# Learnings

- 2026-12-18 — Blissful Littles: claude.ai artifact frames block the raw microphone (Web Speech API). Use the `dictation` capability when hosted, fall back to `webkitSpeechRecognition` when standalone, and show a keyboard-mic tip when neither exists.
- 2026-12-18 — Artifact `db`: keep one document per child per day for logs (not one per event) to stay under the 25k-document cap; never seed sample data into the shared db, and offer it only in local mode.
- 2026-12-18 — SVGs with a `width` attribute overflow 360–420px screens unless CSS forces `width:100%;height:auto` on every container that holds them.
- 2026-12-19 — Netlify deploys from this cloud session: `@netlify/mcp` uses Node's built-in fetch, which ignores HTTPS_PROXY. Run it with `NODE_USE_ENV_PROXY=1`, and allow `netlify-mcp.netlify.app` in the environment.
- 2026-12-19 — Netlify MCP `manage-env-vars` returns 403 when `envVarIsSecret: true` (plan limit); set as a regular variable scoped to all.
- 2026-12-19 — Headless Chromium always reports `Notification.permission === 'denied'`; stub it with `addInitScript` to test the "turn on alerts" UI.
- 2026-12-19 — Blissful Littles auth pattern: one teacher password (scrypt) plus per-family invite tokens stored only as SHA-256; parent sessions carry the invite version so "new link" revokes them.

- 2026-12-19 · Blissful Littles: the app script is wrapped in a `{ }` block, so Playwright `page.evaluate` cannot see `S`, `today`, `call`. Seed tests via `fetch('/api/do')` with the token from localStorage. Server item ids must match `^[\w-]{4,40}$` (short ids like `f1` get "bad item").
- 2026-12-19 · Attendance model: family `{days:[weekday ints], extra:[dates], skip:[dates]}`; a kid comes on d when not skipped and (weekday in days or d in extra). Tapping a weekly day in the picker toggles skip; tapping any other day toggles extra.
- 2026-12-19 · noeticbyte.com DNS is at Hostinger (dns-parking.com nameservers); not on the Vercel or Netlify accounts this session can reach. Netlify custom domains can't be added through the Netlify MCP tools: the owner adds them in the Netlify UI. Blissful Littles goes on its own subdomain (separate origin), never a path under noeticbyte.com, so storage and sign-ins stay apart.
- 2026-12-19 · The NoeticByte repo's services/claude-owner already enforces "a personal Claude subscription may not power AI for other people" (owner account only). Blissful Littles' assistant must use an Anthropic API key, not that service.

## 2026-12-19 — Peony (in-app helper) & tours
- Helper modules for Netlify Functions live in `netlify/lib/`, never `netlify/functions/` (every top-level file there becomes its own function).
- Peony acts only through the same `staffOp` ops as the buttons (injected as `h.run`), so every action gets push alerts and a server-built Undo. Model output = one flat JSON-schema action shape (all fields required, unused = ""/[]/-1/0) so it works for both structured-output paths (owner's claude-owner `/structured` and the API).
- Custom look is sanitized server-side (`cleanLook`): no url()/@import/expression, 12KB cap. Parents see it too.
- `#sheet-body` is reused by every sheet: use `el.onclick=` (reset in openSheet/closeSheet), not addEventListener, for multi-step sheets or old step handlers stack up.
- Tour/test scripts: set `localStorage bl:welcomed / bl:toured-p` via addInitScript to skip the first-run wizard.
