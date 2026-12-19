# Learnings

- 2026-12-18 — Blissful Littles: claude.ai artifact frames block the raw microphone (Web Speech API). Use the `dictation` capability when hosted, fall back to `webkitSpeechRecognition` when standalone, and show a keyboard-mic tip when neither exists.
- 2026-12-18 — Artifact `db`: keep one document per child per day for logs (not one per event) to stay under the 25k-document cap; never seed sample data into the shared db, and offer it only in local mode.
- 2026-12-18 — SVGs with a `width` attribute overflow 360–420px screens unless CSS forces `width:100%;height:auto` on every container that holds them.
- 2026-12-19 — Netlify deploys from this cloud session: `@netlify/mcp` uses Node's built-in fetch, which ignores HTTPS_PROXY. Run it with `NODE_USE_ENV_PROXY=1`, and allow `netlify-mcp.netlify.app` in the environment.
- 2026-12-19 — Netlify MCP `manage-env-vars` returns 403 when `envVarIsSecret: true` (plan limit); set as a regular variable scoped to all.
- 2026-12-19 — Headless Chromium always reports `Notification.permission === 'denied'`; stub it with `addInitScript` to test the "turn on alerts" UI.
- 2026-12-19 — Blissful Littles auth pattern: one teacher password (scrypt) plus per-family invite tokens stored only as SHA-256; parent sessions carry the invite version so "new link" revokes them.
