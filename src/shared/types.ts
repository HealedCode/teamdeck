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
}

export interface SessionSummary {
  sessionId: string
  title: string
  lastModified: number
  cwd: string | null
}

export interface ImageAttachment {
  mediaType: string
  /** Base64 without the data: prefix. */
  data: string
}

/** One rendered row of a conversation. */
export type ChatItem =
  | { kind: 'user'; id: string; text: string; images: ImageAttachment[] }
  | { kind: 'text'; id: string; text: string }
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

export interface PermissionRequest {
  requestId: string
  toolName: string
  input: unknown
  /** Claude Code offered a rule that would stop asking for this kind of call. */
  canAlwaysAllow: boolean
}

export type PermissionDecision = 'allow' | 'always' | 'deny'

export type PermissionMode = 'default' | 'acceptEdits' | 'auto' | 'plan' | 'bypassPermissions'

/** Events the main process pushes to the renderer for one open tab. */
export type TabEvent =
  | { type: 'items'; items: ChatItem[] }
  | { type: 'draft'; text: string }
  | { type: 'status'; status: TabStatus }
  | { type: 'session'; sessionId: string; model?: string }
  | { type: 'permission'; request: PermissionRequest }
  | { type: 'permission-resolved'; requestId: string }

export type TabStatus = 'idle' | 'running' | 'error' | 'closed'

export interface StartTabArgs {
  cwd: string
  /** Resume this Claude Code session instead of starting a new one. */
  resumeSessionId?: string
  permissionMode?: PermissionMode
}

export type UpdateState = { status: 'downloading' | 'ready'; version: string }

export interface DeckApi {
  appVersion(): Promise<string>
  onUpdate(listener: (state: UpdateState) => void): () => void
  installUpdate(): Promise<void>
  proxyStatus(): Promise<ProxyStatus>
  openDashboard(): Promise<void>
  listProjects(): Promise<ProjectInfo[]>
  listSessions(dir: string): Promise<SessionSummary[]>
  history(sessionId: string, dir: string): Promise<ChatItem[]>
  startTab(args: StartTabArgs): Promise<{ tabId: string }>
  send(tabId: string, text: string, images: ImageAttachment[]): Promise<void>
  interrupt(tabId: string): Promise<void>
  closeTab(tabId: string): Promise<void>
  respondPermission(tabId: string, requestId: string, decision: PermissionDecision): Promise<void>
  setMode(tabId: string, mode: PermissionMode): Promise<void>
  /** Opens the Windows snipping overlay and resolves with the captured image, or null. */
  captureScreenshot(): Promise<ImageAttachment | null>
  onTabEvent(listener: (tabId: string, event: TabEvent) => void): () => void
  /** Absolute path of a dropped file. */
  pathForFile(file: File): string
}
