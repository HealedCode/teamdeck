# TeamDeck

**Claude Code in a window.** Every Claude Code chat from your computer in one place, with
live agents, diffs, forks and search, running on your
[teamclaude](https://github.com/KarpelesLab/teamclaude) subscription pool.

![TeamDeck: Claude starts an Explore agent, then edits the code](docs/demo.gif)

## Why

Claude Code is great in a terminal, and hard to keep track of when you run several sessions
across several projects. TeamDeck gives it a desktop home: your chats are listed per
project, they can find and read each other, and the quota of every pooled account is in
view while you work.

## Features

**Chats and projects**
- Every Claude Code session on this computer, grouped by project folder, including the
  ones you started in a terminal. Continue any of them; continue a TeamDeck chat in the
  terminal with `claude --resume`.
- Search all chats by title or message text (`Ctrl K`).
- Fork a chat, whole or from any answer, and try another way in a new tab.

**Chats that know each other**
- Claude gets read-only tools to list, search and read your other chats, so "what did we
  decide in the other chat?" just works.
- Type `@` to attach another chat to a message.

**Working with Claude**
- Model and effort menu, like `/model` in Claude Code, switchable mid-chat.
- Permission modes: ask, accept edits, auto, plan, bypass.
- Edits shown as red/green diffs; tool calls as compact cards.
- `/` lists Claude Code's commands; their output shows in the chat.
- Paste or snip screenshots straight into a message (`Ctrl V`, `Ctrl Shift S`).

**Agents**
- Subagents appear as live cards: type, task, current step, tools, tokens, time.
- The activity panel shows every agent at work across all tabs, each with a Stop button.

**Pool and comfort**
- Live quota of every teamclaude account; chats run only through the pool.
- Desktop notifications when Claude finishes or needs your OK.
- Auto-updates on Windows. New models and commands arrive by themselves: a weekly
  workflow updates the Claude Agent SDK and ships a release.

| | |
| --- | --- |
| ![Start screen](docs/start.png) | ![Model and effort menu](docs/model.png) |
| ![Edit shown as a diff](docs/diff.png) | ![Attaching another chat with @](docs/attach.png) |

## Requirements

- A running `teamclaude server` with at least one account:
  `npm i -g @karpeleslab/teamclaude`, then `teamclaude login` and `teamclaude server`.
- Windows 10/11 (x64) or macOS on Apple Silicon.

## Install

Download the latest build from [Releases](https://github.com/HealedCode/teamdeck/releases).

**Windows:** run `teamdeck-<version>-setup.exe`. The installer is not code-signed yet, so
SmartScreen asks once: *More info → Run anyway*. TeamDeck checks for updates every 30
minutes and when you switch to it, and offers **Restart to update**.

**macOS (Apple Silicon):** open `teamdeck-<version>-mac-arm64.dmg` and drag TeamDeck to
Applications. The app is not signed with an Apple Developer ID, so the first time
right-click it and choose **Open**. There are no automatic updates on macOS; download new
versions from Releases.

## Billing guard

Every session runs through the teamclaude proxy and nothing else:

- The app starts a session only when the proxy answers on `http://127.0.0.1:3456`.
- Each Claude Code process gets `ANTHROPIC_BASE_URL` pointing at the proxy, and has
  `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and the other credential variables removed,
  so it can never fall back to pay-per-token API billing.

## Where the chats come from

Claude Code writes every session to `~/.claude/projects/<folder>/<id>.jsonl`. TeamDeck
reads those files through the Claude Agent SDK and writes new chats to the same place, so
the terminal and TeamDeck share one history. Conversations from claude.ai and the Claude
desktop chat live on Anthropic's servers and do not appear here.

## Develop

Requires Node.js 20+.

```bash
npm install
npm run dev        # development, with hot reload
npm run build:win  # local installer in dist/, nothing published
npm run release    # bump the patch version and push the tag; CI publishes the release
```

The installed app and your checkout are separate: you can work on TeamDeck from inside
TeamDeck, and a broken change only affects `npm run dev`, never the installed copy.
Set `TEAMDECK_ROOT` to also list every subfolder of one folder as a project.

## Stack

Electron + electron-vite, React, TypeScript, `@anthropic-ai/claude-agent-sdk`.

| Path | What |
| --- | --- |
| `src/main/sessions.ts` | one long-lived Claude Code process per tab, agents, forks |
| `src/main/chats.ts` | reading and searching chats; the tools Claude gets for other chats |
| `src/main/projects.ts` | the project list from Claude Code's history and added folders |
| `src/main/catalog.ts` | models and slash commands, asked from Claude Code |
| `src/main/proxy.ts` | teamclaude status API and the proxied environment |
| `src/main/updater.ts` | background updates from GitHub Releases |
| `src/shared/` | types and message-to-row conversion shared by both sides |
| `src/renderer/` | the React UI |

## Disclaimer

Community project, not affiliated with or endorsed by Anthropic. It drives the official
Claude Code agent through the Claude Agent SDK. You are responsible for using your
accounts within the terms that apply to them.

## License

MIT
