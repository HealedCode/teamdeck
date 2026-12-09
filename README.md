<div align="center">

<img src="build/icon.png" width="88" alt="TeamDeck icon" />

# TeamDeck

**A desktop home for Claude Code.** Every session on your computer in one window: live agents,
real diffs, search across all chats, and your subscription pool in view.

[![CI](https://github.com/HealedCode/teamdeck/actions/workflows/ci.yml/badge.svg)](https://github.com/HealedCode/teamdeck/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/HealedCode/teamdeck?color=d97757)](https://github.com/HealedCode/teamdeck/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/HealedCode/teamdeck/total?color=4fb286)](https://github.com/HealedCode/teamdeck/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-555)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-c9a35a)](LICENSE)

[**Download**](https://github.com/HealedCode/teamdeck/releases/latest) ·
[Features](#features) · [Install](#install) · [How it works](#how-it-works) · [FAQ](#faq)

<br />

<img src="docs/demo.gif" alt="Claude starts an Explore agent; the agents panel shows its steps live; then the fix lands as a diff" width="100%" />

</div>

<br />

TeamDeck runs the official Claude Code agent (through the Claude Agent SDK) in a window built for
long days of work: many chats across many projects, subagents running in parallel, and nothing
lost when you close a tab or the app updates. It reads and writes the same history as the
`claude` CLI, so a chat started in a terminal continues here, and the other way round.

It is built for one person working with their own accounts: through the
[teamclaude](https://github.com/KarpelesLab/teamclaude) pool of your own subscriptions, with the
Claude Code login on your computer, or with an API key.

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/agents.png" alt="Agents panel beside the chat" /><br />
      <b>See what every agent is doing.</b> Subagents and background commands from all open chats,
      with their current step, latest tool calls, time and tokens. Stop any of them.
    </td>
    <td width="50%" valign="top">
      <img src="docs/diff.png" alt="An edit shown as a diff" /><br />
      <b>Real diffs, compact tool cards.</b> Edits as red/green changes, related tool calls folded
      into one line, and the next message suggested in the field: press <kbd>Tab</kbd>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/setup.png" alt="Project setup check" /><br />
      <b>Know your setup works.</b> Project setup shows what Claude Code really loads in a folder
      (CLAUDE.md, settings, hooks, agents, skills, MCP) and flags what is broken.
    </td>
    <td width="50%" valign="top">
      <img src="docs/attach.png" alt="@ picker with project files" /><br />
      <b>Bring in files and other chats.</b> Type <kbd>@</kbd> for project files or another chat;
      paste or snip screenshots straight into a message.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/start.png" alt="Start screen with the pool panel" /><br />
      <b>Pick up where you left off.</b> Your projects and recent chats on the start screen, the
      quota of every pooled account on the right.
    </td>
    <td width="50%" valign="top">
      <img src="docs/settings.png" alt="Settings with the connection check" /><br />
      <b>Your choice of connection.</b> teamclaude pool, Claude Code login or API key, with a live
      check and the exact command to fix it.
    </td>
  </tr>
</table>

## Features

**Chats and projects**
- Every Claude Code session on this computer, grouped by project folder, including the ones
  started in a terminal. Pin, rename, archive, fork from any answer, or move a chat to another
  project.
- Full-text search across all chats (<kbd>Ctrl</kbd> <kbd>K</kbd>), indexed in the background.
- Tabs survive restarts and updates, unsent text included.
- Storage screen: what takes space, clutter detection, clean-up to the recycle bin only.

**Working with Claude**
- Model and effort menu, permission modes (ask, accept edits, auto, plan, bypass with a
  confirmation), `/` commands with their output in the chat.
- Send while Claude works: now, or queued for after the turn.
- Questions and plans from Claude as cards; thinking shown folded.
- Next-message suggestions, as in Claude Code.

**Agents**
- Live agent cards in the chat and an agents panel beside it; background shell commands too.
- Optional question before each subagent and a per-chat limit.

**Memory and setup**
- Memory screen: edit `~/.claude/CLAUDE.md`, a project's CLAUDE.md and the notes Claude keeps
  per project.
- Project setup check and a Plugins & MCP panel with status, on/off and reconnect.
- Claude can read your other chats when you mention them (read-only tools; can be set to ask
  or turned off).

**Comfort**
- Desktop notifications when Claude finishes or needs you; zoom; light and dark themes.
- Automatic updates on Windows, with a stable and a beta channel.

## Install

Download the latest build from [Releases](https://github.com/HealedCode/teamdeck/releases/latest).

| | |
| --- | --- |
| **Windows 10/11 (x64)** | Run `teamdeck-<version>-setup.exe`. The installer is not code-signed yet, so SmartScreen asks once: *More info → Run anyway*. Updates install by themselves. |
| **macOS (Apple Silicon)** | Open `teamdeck-<version>-mac-arm64.dmg` and drag TeamDeck to Applications. It is not signed with an Apple Developer ID: the first time, right-click it and choose **Open** (or allow it in *System Settings → Privacy & Security*). No automatic updates on macOS yet. |

On first start TeamDeck asks how to connect:

- **teamclaude pool** — run [teamclaude](https://github.com/KarpelesLab/teamclaude):
  `npm i -g @karpeleslab/teamclaude`, `teamclaude login`, `teamclaude server`.
- **Claude Code login** — sign in once with `claude login`; TeamDeck uses that account.
- **API key** — paste an Anthropic API key; it is stored encrypted by the system.

## How it works

Claude Code writes every session to `~/.claude/projects/<folder>/<id>.jsonl`. TeamDeck reads
those files through the Claude Agent SDK and starts one Claude Code process per open chat, so
the terminal and TeamDeck share one history. Conversations from claude.ai and the Claude desktop
chat live on Anthropic's servers and do not appear here.

**Safety, by design**
- *Pool only, when you choose the pool:* each process gets the proxy's address and has every
  credential variable removed, so it cannot fall back to pay-per-token billing.
- *Links stay links:* only web and mail links open, in your browser; nothing in a chat can open
  a local or network file, or navigate the app window.
- *Folders you trust:* before the first message in a folder whose own settings run commands
  (hooks, MCP servers, environment), TeamDeck asks.
- *Your data stays yours:* everything is local; deleting a chat moves it to the recycle bin.

## Keyboard

| Keys | Action |
| --- | --- |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | Search all chats |
| <kbd>Ctrl</kbd> <kbd>T</kbd> / <kbd>Ctrl</kbd> <kbd>W</kbd> | New chat in this project / close the tab |
| <kbd>Ctrl</kbd> <kbd>Tab</kbd>, <kbd>Ctrl</kbd> <kbd>1</kbd>…<kbd>9</kbd> | Switch tabs |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>T</kbd> | Reopen the closed tab |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>S</kbd> | Snip the screen into the message |
| <kbd>@</kbd> / <kbd>/</kbd> / <kbd>Tab</kbd> | File or chat / commands / take the suggested message |
| <kbd>Esc</kbd> | Stop Claude |
| <kbd>Ctrl</kbd> <kbd>+</kbd> <kbd>−</kbd> <kbd>0</kbd> | Zoom |

## FAQ

**Does it need teamclaude?** No. It works with the Claude Code login on your computer or an API
key; the pool panel appears only in teamclaude mode.

**Will my terminal sessions show up?** Yes, every session in `~/.claude/projects`. You can
continue any of them here, and continue a TeamDeck chat with `claude --resume`.

**Is this an official Anthropic app?** No. It is a community project that drives the official
Claude Code agent through Anthropic's Claude Agent SDK.

**Is it safe to work on TeamDeck from inside TeamDeck?** Yes. The installed app and a checkout
are separate; a broken change only affects `npm run dev`.

## Develop

Requires Node.js 20+.

```bash
npm install
npm run dev        # development, with hot reload
npm test           # unit tests (vitest)
npm run e2e        # end-to-end smoke test of the built app (Playwright)
npm run build:win  # local installer in dist/, nothing published
```

Releases are built by GitHub Actions from a `v*` tag, after the tests pass. A weekly workflow
updates the Claude Agent SDK and ships it to the beta channel.

<details>
<summary>Project layout</summary>

| Path | What |
| --- | --- |
| `src/main/sessions.ts`, `tabHandler.ts` | one Claude Code process per tab; SDK messages to tab events |
| `src/main/chats.ts`, `searchWorker.ts` | reading chats; full-text search in its own thread |
| `src/main/projectSetup.ts`, `memory.ts` | the setup check; CLAUDE.md and memory notes |
| `src/main/connection.ts`, `proxy.ts` | connection modes and the proxied environment |
| `src/main/updater.ts` | updates from GitHub Releases |
| `src/shared/` | types and message-to-row conversion shared by both sides |
| `src/renderer/` | the React UI |
| `test/`, `e2e/` | unit and end-to-end tests |

</details>

## Disclaimer

Community project, not affiliated with or endorsed by Anthropic. It drives the official Claude
Code agent through the Claude Agent SDK. You are responsible for using your accounts within the
terms that apply to them.

## License

[MIT](LICENSE)
