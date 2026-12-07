# Claude Deck

A desktop chat app for Claude Code, built for running several sessions at once through
[teamclaude](https://github.com/KarpelesLab/teamclaude), the multi-account subscription pool.

- Chats per project, with history: past Claude Code sessions (including ones started in a
  terminal) show up in the sidebar and can be continued.
- Screenshots: paste with Ctrl+V or drag images in. Other dropped files are inserted as
  `@"path"` mentions.
- Tool calls shown as cards; permission requests answered with Allow / Deny.
- Live quota panel: every pooled account with weekly / 5-hour usage and reset times.

## Billing guard

Every session runs through the teamclaude proxy and nothing else:

- The app starts a session only when the proxy answers on `http://127.0.0.1:3456`.
- Each Claude Code process gets `ANTHROPIC_BASE_URL` pointing at the proxy, and has
  `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and the other credential variables removed,
  so it can never fall back to pay-per-token API billing.

## Run

Requires Node.js 20+ and a running `teamclaude server`.

```bash
npm install
npm run dev        # development, with hot reload
npm run build:win  # installer in dist/
```

Projects are read from `~/RiderProjects`; set `CLAUDE_DECK_ROOT` to use another folder.

## Stack

Electron + electron-vite, React, TypeScript, `@anthropic-ai/claude-agent-sdk`.

| Path | What |
| --- | --- |
| `src/main/proxy.ts` | teamclaude status API and the proxied environment |
| `src/main/sessions.ts` | one long-lived Claude Code process per tab, via the Agent SDK |
| `src/shared/` | types and message-to-row conversion shared by both sides |
| `src/renderer/` | the React UI |
