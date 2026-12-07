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

## Install

Download `claude-deck-<version>-setup.exe` from
[Releases](https://github.com/HealedCode/claude-deck/releases) and run it. The app checks
for new releases every few hours, downloads them in the background and offers
**Restart to update**; otherwise the update installs the next time the app quits.

The installer is not code-signed yet, so Windows SmartScreen asks once: *More info → Run anyway*.

You need a running `teamclaude server` with at least one account
(`npm i -g @karpeleslab/teamclaude`, then `teamclaude login`).

## Develop

Requires Node.js 20+.

```bash
npm install
npm run dev        # development, with hot reload
npm run build:win  # local installer in dist/, nothing published
npm run release    # bump the patch version and push the tag; CI publishes the release
```

Projects are the subfolders of the first of `~/RiderProjects`, `~/projects`,
`~/source/repos`, `~/code`, `~/dev` that exists; set `CLAUDE_DECK_ROOT` to choose another.

The installed app and your checkout are separate: you can work on Claude Deck from inside
Claude Deck, and a broken change only affects `npm run dev`, never the installed copy.

## Stack

Electron + electron-vite, React, TypeScript, `@anthropic-ai/claude-agent-sdk`.

| Path | What |
| --- | --- |
| `src/main/proxy.ts` | teamclaude status API and the proxied environment |
| `src/main/sessions.ts` | one long-lived Claude Code process per tab, via the Agent SDK |
| `src/shared/` | types and message-to-row conversion shared by both sides |
| `src/renderer/` | the React UI |
| `src/main/updater.ts` | background updates from GitHub Releases |

## Disclaimer

Community project, not affiliated with or endorsed by Anthropic. It drives the official
Claude Code agent through the Claude Agent SDK. You are responsible for using your
accounts within the terms that apply to them.

## License

MIT
