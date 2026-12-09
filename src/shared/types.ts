// Types shared by the main process, the preload bridge and the renderer.

export interface AccountView {
  name: string
  current: boolean
  disabled: boolean
  /** Why teamclaude will not route to this account right now, e.g. "quota". */
  unavailable: string | null
  /** Weekly utilization, 0..1, or null when Anthropic has not reported it. */
  weekly: number | null
  weeklyReset: number | null
  /** 5-hour utilization, 0..1, or null when not reported. */
  session5h: number | null
  session5hReset: number | null
  requests: number
}

export type ProxyStatus =
  | {
      online: true
      version: string | null
      currentAccount: string | null
      activeSessions: number
      accounts: AccountView[]
    }
  | { online: false; error: string }

export interface ProjectInfo {
  name: string
  path: string
  /** The path for display, with the home folder shortened to ~. */
  displayPath: string
  /** Number of Claude Code chats started in this folder. */
  chats: number
  /** Newest session time, or when the folder was added; 0 when unknown. */
  lastActive: number
  /** Added by hand with "Open folder…". */
  added: boolean
  /** For a git worktree: the path of its main repository, shown as its parent. */
  parent?: string
}

/** Why a chat counts as clutter and is folded away. */
export type JunkReason = 'empty' | 'short' | 'service' | 'fork'

export interface SessionSummary {
  sessionId: string
  title: string
  lastModified: number
  cwd: string | null
  pinned?: boolean
  archived?: boolean
  /** Set when the chat counts as clutter; such chats fold under "N hidden". */
  hidden?: JunkReason | null
}

/** One chat on the storage screen. */
export interface ChatUsage extends SessionSummary {
  project: string
  /** Messages the person typed (99 = many; large chats are not counted). */
  humans: number
  /** Bytes of every place the chat occupies on disk. */
  bytes: number
}

/** What a move to the recycle bin did. */
export interface TrashResult {
  trashed: string[]
  /** Chats left in place, with why (pinned, open, changed a moment ago). */
  kept: { sessionId: string; reason: string; canForce?: boolean }[]
  freedBytes: number
}

/** Another chat attached to a message with the @ picker. */
export interface ChatRef {
  sessionId: string
  title: string
  cwd: string | null
}

/** A chat from any project, for the @ picker. */
export interface ChatListing extends SessionSummary {
  /** Name of the project folder. */
  project: string
}

/** A sidebar search result. */
export interface ChatHit extends ChatListing {
  /** Text around the match when the message text was searched; null for a title match. */
  snippet: string | null
}

export interface ImageAttachment {
  mediaType: string
  /** Base64 without the data: prefix. */
  data: string
}

/** One rendered row of a conversation. */
export type ChatItem =
  | {
      kind: 'user'
      id: string
      text: string
      images: ImageAttachment[]
      refs?: string[]
      /** Sent while Claude worked: read mid-turn ("next") or after the turn ("later"). */
      delivery?: Delivery
    }
  /** uuid: the transcript message it came from, for forking the chat from here. */
  | { kind: 'text'; id: string; text: string; uuid?: string }
  /** The model's thinking, shown folded (U22). */
  | { kind: 'thinking'; id: string; text: string }
  | {
      kind: 'tool'
      id: string
      name: string
      input: unknown
      result?: string
      isError?: boolean
    }
  | { kind: 'result'; id: string; ok: boolean; durationMs: number; turns: number; text?: string }
  | { kind: 'error'; id: string; text: string }
  /** Output of a slash command, or a note from Claude Code such as "conversation compacted". */
  | { kind: 'notice'; id: string; text: string; tone: NoticeTone; title?: string }

/** When a message sent during a turn reaches Claude: mid-turn, or after the turn. */
export type Delivery = 'next' | 'later'

export type NoticeTone = 'command' | 'info' | 'warning'

export interface PermissionRequest {
  requestId: string
  toolName: string
  input: unknown
  /** Claude Code offered a rule that would stop asking for this kind of call. */
  canAlwaysAllow: boolean
}

export type PermissionDecision = 'allow' | 'always' | 'deny'

/** Extra data with a permission answer: answers to Claude's questions, or why it was declined. */
export interface PermissionReply {
  /** Question text → chosen option label(s), comma-separated, or the person's own words. */
  answers?: Record<string, string>
  /** Told to Claude when declining, e.g. what to change in a plan. */
  message?: string
}

/** Where memory lives: "" is ~/.claude/CLAUDE.md for all projects, else a project folder key. */
export interface MemoryPlace {
  key: string
  name: string
  path: string | null
  claudeMd: string | null
  hasClaudeMd: boolean
  notes: number
}

/** One note Claude keeps in a project's memory folder. */
export interface MemoryNote {
  file: string
  name: string
  description: string
  type: string
  /** The whole file, frontmatter included. */
  text: string
  mtime: number
}

/** One line of the Project setup check. */
export interface SetupItem {
  name: string
  detail?: string
  /** File behind it, to open or show. */
  path?: string
  /** project, yours, local, plugin, memory… */
  source?: string
  tokens?: number
  /** ok: loaded; warn/error: needs a look; off: present but not in use. */
  state: 'ok' | 'warn' | 'error' | 'off'
  note?: string
}

export interface SetupSection {
  id: string
  title: string
  summary: string
  items: SetupItem[]
}

/** What Claude Code loads in a project, checked against the files on disk. */
export interface ProjectSetup {
  dir: string
  checkedAt: number
  version?: string
  /** Claude Code could not be asked; only the files on disk were checked. */
  error?: string
  issues: SetupItem[]
  sections: SetupSection[]
  /** What fills the context before the first message. */
  context: { id: string; label: string; tokens: number }[]
}

/** One MCP server as a tab's Claude Code sees it. */
export interface McpServer {
  name: string
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'
  error?: string
  /** Where it is configured: user, project, local, plugin, claudeai, sdk (TeamDeck's own). */
  source?: string
  tools: number
}

/** A question the main process asks through the window, as an in-app dialog. */
export interface AppQuestion {
  kind: 'quit' | 'install'
  /** Chats still working. */
  count: number
}

/** All app settings, kept by the main process in one file. */
export interface MainSettings {
  /** Format version of the settings file. */
  version: number
  /** The renderer handed over its old localStorage defaults. */
  migrated: boolean
  /** Desktop notifications when Claude finishes or asks while the window is in the background. */
  notifications: boolean
  /** Model for subagents; empty means the same as the chat. */
  agentModel: string
  /** New chats start with these. A tab's own menus change only that tab. */
  defaultModel: string
  defaultEffort: Effort
  /** Never bypassPermissions: the main process refuses it as a default. */
  defaultMode: PermissionMode
  sidebarOpen: boolean
  /** Archive chats untouched for this many days at start; 0 = off. Pinned chats are kept. */
  autoArchiveDays: number
  /** Move chats untouched for this many days to the recycle bin once a day; 0 = off. Pinned are kept. */
  autoTrashDays: number
  /** Sidebar: chats grouped by project, or all chats by time. */
  sidebarView: 'projects' | 'recent'
  /** The pool panel on the right; closed, it is a small indicator in the tab row. */
  poolPanelOpen: boolean
  theme: 'system' | 'dark' | 'light'
  /** Interface zoom, 1 = 100% (U7). */
  zoom: number
  /** Sidebar width in pixels, 220 or more (U3). */
  sidebarWidth: number
  /** Ask before Claude starts a subagent (F7). */
  askBeforeAgents: boolean
  /** Subagents one chat may run at once before asking; 0 = no limit (F7). */
  agentLimit: number
  /** Stop a chat's Claude Code process after this many idle minutes; 0 = never (PF8). */
  idleSleepMinutes: number
  /** Tools that read the person's other chats: allowed, asked each time, or not offered (Q12). */
  chatTools: 'on' | 'ask' | 'off'
  /** stable: tested releases only; beta: also the weekly Claude Code updates (O4). */
  updateChannel: 'stable' | 'beta'
  /** After each answer, suggest the next message in the empty composer, as Claude Code does. */
  promptSuggestions: boolean
  /** Folders whose own Claude Code settings (hooks, env, MCP) the person allowed (review 2, 11). */
  trustedFolders: string[]
  /** How Claude Code reaches Claude (O1). */
  connection: 'teamclaude' | 'login' | 'apikey'
  /** teamclaude address; empty = http://127.0.0.1:3456 (O3). */
  proxyUrl: string
  /** The first-run guide was finished or skipped (O2). */
  onboarded: boolean
  /** The version whose "What's new" was last shown (O9). */
  seenVersion: string
  /** Every subfolder of this folder is listed as a project; empty = none (O3). */
  projectsRoot: string
}

/** Whether chats can start with the chosen connection, and what to run if not. */
export interface ConnectionCheck {
  ok: boolean
  text: string
  command?: string
}

/** An open tab, kept so it comes back after a restart. Only tabs with a session are kept. */
export interface SavedTab {
  sessionId: string
  cwd: string
  title: string
  mode: PermissionMode
  modelChoice: string
  effortChoice: Effort
  /** Text typed but not sent, kept across a restart or an update. */
  draft?: string
}

export interface SavedTabs {
  tabs: SavedTab[]
  /** Index of the front tab in tabs, or -1. */
  active: number
}

export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan' | 'bypassPermissions'

/** Events the main process pushes to the renderer for one open tab. */
export type TabEvent =
  | { type: 'items'; items: ChatItem[] }
  | { type: 'draft'; text: string }
  | { type: 'status'; status: TabStatus }
  | { type: 'session'; sessionId: string; model?: string }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-resolved'; requestId: string }
  | { type: 'agent'; toolUseId: string; patch: AgentPatch }
  /** Claude Code changed the permission mode itself, e.g. after plan approval or Shift+Tab in a hook. */
  | { type: 'mode'; mode: PermissionMode }
  /** How full the context window is, after each turn. */
  | { type: 'context'; percentage: number; used: number; max: number }
  /** What Claude does right now, for the status line while it works; null when it only thinks. */
  | { type: 'activity'; text: string | null }
  /** A predicted next message, shown greyed in the empty composer; Tab takes it. */
  | { type: 'suggestion'; text: string }

export type TabStatus = 'idle' | 'running' | 'error' | 'closed'

export type AgentStatus = 'running' | 'done' | 'failed' | 'stopped'

/** One thing a subagent did: a tool call or a bit of what it said. */
export type AgentStep =
  | { kind: 'tool'; id: string; name: string; summary: string; state: 'running' | 'done' | 'error' }
  | { kind: 'text'; id: string; text: string }

/** A subagent Claude started with the Agent tool, keyed by that tool call's id. */
export interface AgentInfo {
  status: AgentStatus
  description: string
  /** e.g. "general-purpose", "Explore". */
  agentType: string | null
  toolUses: number
  tokens: number
  durationMs: number
  /** Short line on what it is doing now, or its final summary. */
  activity: string | null
  error: string | null
  steps: AgentStep[]
  /** A subagent, or a shell command Claude left running in the background (F8). */
  kind?: 'agent' | 'shell'
  /** Set by the window: when the agent first appeared and when it stopped working. */
  startedAt?: number
  endedAt?: number
}

/** Changes to one agent. Steps are appended; stepDone marks a tool step finished. */
export type AgentPatch = Partial<Omit<AgentInfo, 'steps'>> & {
  steps?: AgentStep[]
  stepDone?: { id: string; isError: boolean }
}

export interface StartTabArgs {
  cwd: string
  /** Resume this Claude Code session instead of starting a new one. */
  resumeSessionId?: string
  permissionMode?: PermissionMode
  /** Model menu value; empty means Claude Code's default. */
  model?: string
  /** Reasoning effort; empty means the model's default. */
  effort?: Effort
}

export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
/** An effort level, or '' for the model's default. */
export type Effort = EffortLevel | ''

/** What Claude Code offers: models for the model menu, commands for the "/" hints. */
export interface Catalog {
  models: { value: string; displayName: string; description: string; effortLevels: EffortLevel[] }[]
  commands: { name: string; description: string; argumentHint: string }[]
}

export type UpdateState = { status: 'downloading' | 'ready'; version: string }

export interface DeckApi {
  appVersion(): Promise<string>
  onUpdate(listener: (state: UpdateState) => void): () => void
  installUpdate(): Promise<void>
  proxyStatus(): Promise<ProxyStatus>
  checkConnection(): Promise<ConnectionCheck>
  /** Whether to ask before Claude Code runs in this folder, and what its settings would do. */
  folderTrust(dir: string): Promise<{ ask: boolean; details: string[] }>
  trustFolder(dir: string): Promise<void>
  /** Version, system, connection and the log's tail, without chat text, for asking for help (O5). */
  diagnostics(): Promise<string>
  /** Release notes to show once after an update (O9). */
  onWhatsNew(listener: (info: { version: string; notes: string }) => void): () => void
  hasApiKey(): Promise<boolean>
  /** Saves the API key encrypted on this computer; an empty key removes it. */
  setApiKey(key: string): Promise<void>
  openDashboard(): Promise<void>
  listProjects(): Promise<ProjectInfo[]>
  /** Shows a folder picker and adds the folder to the list; resolves with its path, or null. */
  openProject(): Promise<string | null>
  /** Removes a folder from the list. Its sessions stay on disk. */
  removeProject(path: string): Promise<void>
  /** Chats of one project, newest first: the newest 30, or all with all = true. */
  /** Every chat of one project, newest first, with pinned / archived / clutter flags. */
  listSessions(dir: string): Promise<SessionSummary[]>
  /** Sidebar search over every project: titles only, or the message text too. */
  searchChats(query: string, inMessages: boolean, includeHidden?: boolean): Promise<ChatHit[]>
  /** A saved chat: the newest messages, with a "load earlier" marker first when cut; all = everything. */
  history(sessionId: string, dir: string, all?: boolean): Promise<ChatItem[]>
  /** Chats from every project, newest first, for the @ picker. */
  listAllChats(): Promise<ChatListing[]>
  startTab(args: StartTabArgs): Promise<{ tabId: string }>
  send(
    tabId: string,
    text: string,
    images: ImageAttachment[],
    refs: ChatRef[],
    delivery?: Delivery
  ): Promise<void>
  interrupt(tabId: string): Promise<void>
  closeTab(tabId: string): Promise<void>
  respondPermission(
    tabId: string,
    requestId: string,
    decision: PermissionDecision,
    reply?: PermissionReply
  ): Promise<void>
  getSettings(): Promise<MainSettings>
  loadTabs(): Promise<SavedTabs | null>
  saveTabs(tabs: SavedTabs): Promise<void>
  /** Writes a window error to the log file. */
  logError(source: string, message: string): void
  openLogs(): Promise<void>
  /** True when the chat of a tab that has not started yet changed outside TeamDeck in the last minute. */
  chatOpenElsewhere(tabId: string): Promise<boolean>
  /** "Install when chats finish" was chosen; the app restarts once every tab is idle. */
  onInstallPending(listener: (pending: boolean) => void): () => void
  setSettings(patch: Partial<MainSettings>): Promise<MainSettings>
  renameChat(sessionId: string, dir: string, title: string): Promise<void>
  /** Deletes the chat's transcript from disk. */
  /** Moves chats to the recycle bin; pinned, open and just-changed chats are kept. */
  /** force: also a chat changed a moment ago outside TeamDeck (asked for by name in its menu). */
  trashChats(sessionIds: string[], force?: boolean): Promise<TrashResult>
  setPinned(sessionId: string, pinned: boolean): Promise<void>
  setArchived(sessionIds: string[], archived: boolean): Promise<void>
  /** Every chat with its size on disk, for the storage screen. */
  chatUsage(): Promise<ChatUsage[]>
  /** Claude Code's own cleanupPeriodDays from ~/.claude/settings.json; null = not set. */
  getClaudeCleanup(): Promise<number | null>
  setClaudeCleanup(days: number | null): Promise<void>
  /** The main process needs an answer: quit with working chats, or install an update. */
  onAsk(listener: (question: AppQuestion) => void): () => void
  answer(kind: AppQuestion['kind'], choice: string): void
  /** Zoom the interface (U7). */
  zoom(step: 'in' | 'out' | 'reset'): void
  /** The window frame follows the app's light or dark look. */
  setWindowTheme(theme: 'dark' | 'light'): void
  /** Opens a folder in Explorer. */
  showFolder(path: string): Promise<void>
  copyText(text: string): void
  /** Chats changed on disk (new, removed, written to). */
  onChatsChanged(listener: () => void): () => void
  /** Something happened on its own, e.g. auto-archive; a line for the person. */
  onNotice(listener: (text: string) => void): () => void
  /** Moves a closed chat to another project folder. */
  moveChat(sessionId: string, fromDir: string, toDir: string): Promise<void>
  /** Folder picker without adding the folder to the project list; null when cancelled. */
  pickFolder(): Promise<string | null>
  setMode(tabId: string, mode: PermissionMode): Promise<void>
  /** Stops one subagent of a tab; the chat itself keeps going. */
  stopAgent(tabId: string, toolUseId: string): Promise<void>
  /** Copies a chat into a new one, up to and including a message when given. */
  forkChat(sessionId: string, dir: string, upToUuid?: string): Promise<{ sessionId: string }>
  /** A desktop notification was clicked: bring that tab forward. */
  onActivateTab(listener: (tabId: string) => void): () => void
  /** process.platform, for platform-specific layout. */
  platform: string
  /** Switches the model of a tab; the next message uses it. Empty means the default. */
  setModel(tabId: string, model: string): Promise<void>
  /** Switches the reasoning effort of a tab; '' goes back to the model's default. */
  setEffort(tabId: string, effort: Effort): Promise<void>
  getCatalog(): Promise<Catalog | null>
  /** MCP servers of a tab's Claude Code; null while a reopened chat has not started yet. */
  mcpStatus(tabId: string, start?: boolean): Promise<McpServer[] | null>
  mcpToggle(tabId: string, name: string, enabled: boolean): Promise<void>
  mcpReconnect(tabId: string, name: string): Promise<void>
  /** Restarts the chat's Claude Code so it reads the MCP servers configured now. */
  mcpReload(tabId: string): Promise<void>
  /** Signs in to an MCP server in the browser; resolves when the sign-in has finished. */
  mcpLogin(tabId: string, name: string): Promise<void>
  /** Project files whose path contains every word, for the "@" picker. */
  findFiles(dir: string, query: string): Promise<string[]>
  memoryPlaces(): Promise<MemoryPlace[]>
  memoryNotes(key: string): Promise<{ notes: MemoryNote[]; index: string | null }>
  /** Saves a note; refuses when it changed since openedAt. Resolves with the new mtime. */
  memorySave(key: string, file: string, text: string, openedAt: number): Promise<number>
  memoryAdd(
    key: string,
    note: { name: string; description: string; type: string; body: string }
  ): Promise<string>
  /** Moves a note to the recycle bin and drops its line from MEMORY.md. */
  memoryDelete(key: string, file: string): Promise<void>
  claudeMdRead(key: string): Promise<{ path: string; text: string; mtime: number }>
  claudeMdSave(key: string, text: string, openedAt: number): Promise<number>
  /** Checks what Claude Code loads in a project; cached until refresh. */
  projectSetup(dir: string, refresh?: boolean): Promise<ProjectSetup>
  /** Opens a text file (Markdown, JSON…) in its app; anything else is shown in its folder. */
  openFile(path: string): Promise<void>
  onCatalog(listener: (catalog: Catalog) => void): () => void
  /** Opens the Windows snipping overlay and resolves with the captured image, or null. */
  captureScreenshot(): Promise<ImageAttachment | null>
  onTabEvent(listener: (tabId: string, event: TabEvent) => void): () => void
  /** Absolute path of a dropped file. */
  pathForFile(file: File): string
}
