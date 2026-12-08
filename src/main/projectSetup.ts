import { query } from '@anthropic-ai/claude-agent-sdk'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { homedir } from 'os'
import { basename, dirname, extname, join, resolve } from 'path'
import type { ProjectSetup, SetupItem, SetupSection } from '../shared/types'
import { log } from './log'
import { connectionEnv } from './connection'
import { claudeExecutable } from './sessions'

/**
 * "Project setup": what Claude Code really loads in a project (instructions, settings, hooks,
 * agents, skills, workflows, commands, MCP) next to what lies on disk, so a file that is
 * there but not read stands out. Claude Code is asked without a message, so nothing is
 * written to any chat.
 */

const claudeHome = (): string => join(homedir(), '.claude')

interface Probe {
  version?: string
  memoryFiles: { path: string; type: string; tokens: number }[]
  agents: { name: string; source: string; path?: string; tokens: number; model?: string }[]
  skills: { name: string; source: string; path?: string; tokens: number }[]
  commands: string[]
  mcp: { name: string; status: string; source?: string; error?: string; tools: number }[]
  context: { id: string; label: string; tokens: number }[]
}

async function* idle(stop: Promise<void>): AsyncGenerator<SDKUserMessage> {
  await stop
  yield* []
}

async function probe(dir: string): Promise<Probe> {
  let release!: () => void
  const stop = new Promise<void>((r) => (release = r))
  const q = query({
    prompt: idle(stop),
    options: {
      cwd: dir,
      env: connectionEnv(),
      pathToClaudeCodeExecutable: claudeExecutable(),
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' }
    }
  })
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('Claude Code did not answer in 30 s')), 30_000)
  )
  try {
    return await Promise.race([
      (async (): Promise<Probe> => {
        const init = await q.initializationResult()
        const usage = await q.getContextUsage({ detail: 'summary' })
        // Servers connect in the background; give them a few seconds to settle.
        let mcp = await q.mcpServerStatus()
        for (let i = 0; i < 8 && mcp.some((s) => s.status === 'pending'); i++) {
          await new Promise((r) => setTimeout(r, 500))
          mcp = await q.mcpServerStatus()
        }
        const models = new Map(init.agents.map((a) => [a.name, a.model]))
        return {
          version: init.claude_code_version,
          memoryFiles: usage.memoryFiles,
          agents: usage.agents.map((a) => ({
            name: a.agentType,
            source: a.source,
            path: a.path,
            tokens: a.tokens,
            model: models.get(a.agentType)
          })),
          skills: (usage.skills?.skillFrontmatter ?? []).map((s) => ({
            name: s.name,
            source: s.source,
            path: s.path,
            tokens: s.tokens
          })),
          commands: init.commands.map((c) => c.name),
          mcp: mcp.map((s) => ({
            name: s.name,
            status: s.status,
            source: s.source ?? s.scope,
            error: s.error,
            tools: s.tools?.length ?? 0
          })),
          context: usage.categories
            .filter((c) => c.kind === 'used' && c.id !== 'messages' && c.tokens > 0)
            .map((c) => ({ id: c.id ?? c.name, label: c.name, tokens: c.tokens }))
        }
      })(),
      timeout
    ])
  } finally {
    release()
    q.close()
  }
}

const same = (a?: string, b?: string): boolean =>
  !!a && !!b && resolve(a).toLowerCase() === resolve(b).toLowerCase()

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

const k = (tokens: number): string =>
  tokens >= 1000
    ? `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}k tokens`
    : `${tokens} tokens`

const SOURCE: Record<string, string> = {
  projectSettings: 'project',
  userSettings: 'yours',
  localSettings: 'local',
  plugin: 'plugin',
  'built-in': 'built-in',
  syncedSkills: 'claude.ai',
  Project: 'project',
  User: 'yours',
  Local: 'local',
  AutoMem: 'memory',
  user: 'yours',
  local: 'local',
  project: 'project',
  claudeai: 'claude.ai',
  sdk: 'TeamDeck',
  Managed: 'managed'
}
const src = (s?: string): string | undefined => (s ? (SOURCE[s] ?? s) : undefined)

/** Paths an instruction file points at: @imports, and `path/like.md` in backticks. */
function references(text: string): { imports: string[]; mentions: string[] } {
  const noBlocks = text.replace(/```[\s\S]*?```/g, '')
  const imports = [
    ...noBlocks.replace(/`[^`\n]*`/g, '').matchAll(/(?:^|\s)@((?:~|\.{1,2})?[\w.\\/-]+\.\w+)/gm)
  ].map((m) => m[1])
  const mentions = [
    ...noBlocks.matchAll(/`([\w.-]+(?:\/[\w.-]+)+\.(?:md|js|mjs|ts|sh|json|ya?ml|toml))`/g)
  ]
    .map((m) => m[1])
    .filter((p) => !/[*<>{}$]/.test(p))
  return { imports: [...new Set(imports)], mentions: [...new Set(mentions)] }
}

function instructions(dir: string, p: Probe, issues: SetupItem[]): SetupSection {
  const items: SetupItem[] = []
  for (const f of p.memoryFiles) {
    const big = f.type !== 'AutoMem' && f.tokens > 20_000
    const item: SetupItem = {
      name: f.type === 'AutoMem' ? `Memory notes · ${basename(f.path)}` : basename(f.path),
      detail: f.path,
      path: f.path,
      source: src(f.type),
      tokens: f.tokens,
      state: big ? 'warn' : 'ok',
      note: big
        ? `Large: ${k(f.tokens)} go into every chat in this project before you type.`
        : undefined
    }
    items.push(item)
    if (big) issues.push(item)
    const text = readText(f.path)
    if (!text || f.type === 'AutoMem') continue
    const { imports, mentions } = references(text)
    const base = dirname(f.path)
    for (const imp of imports) {
      const target = imp.startsWith('~') ? join(homedir(), imp.slice(1)) : resolve(base, imp)
      if (existsSync(target)) continue
      const miss: SetupItem = {
        name: `@${imp}`,
        detail: `imported by ${basename(f.path)}`,
        state: 'error',
        note: 'Imported file does not exist, so Claude never sees it.'
      }
      items.push(miss)
      issues.push(miss)
    }
    const missing = mentions.filter(
      (m) => !existsSync(resolve(dir, m)) && !existsSync(resolve(base, m))
    )
    if (missing.length) {
      const miss: SetupItem = {
        name: `${missing.length} mentioned ${missing.length === 1 ? 'file is' : 'files are'} missing`,
        detail: missing.slice(0, 8).join(', ') + (missing.length > 8 ? '…' : ''),
        state: 'warn',
        note: `${basename(f.path)} names these paths, but they are not in the project.`
      }
      items.push(miss)
      issues.push(miss)
    }
  }
  // Files people expect Claude to read, but which it reads only when imported.
  const loadedText = p.memoryFiles.map((f) => readText(f.path) ?? '').join('\n')
  for (const name of ['AGENTS.md', 'CLAUDE.local.md', '.claude/CLAUDE.md']) {
    const path = join(dir, name)
    if (!existsSync(path) || p.memoryFiles.some((f) => same(f.path, path))) continue
    const imported = loadedText.includes(`@${name}`)
    items.push({
      name,
      detail: path,
      path,
      state: 'off',
      note: imported
        ? undefined
        : 'Not read by Claude Code (other tools use it). Import it with @' +
          name +
          ' to include it.'
    })
  }
  if (!p.memoryFiles.some((f) => f.type === 'User'))
    items.push({
      name: '~/.claude/CLAUDE.md',
      state: 'off',
      note: 'No personal instructions for all projects.'
    })
  const total = p.memoryFiles.reduce((n, f) => n + f.tokens, 0)
  return {
    id: 'instructions',
    title: 'Instructions',
    summary: `${p.memoryFiles.length} loaded · ${k(total)}`,
    items
  }
}

/** A permission rule as Claude Code accepts it: Tool or Tool(content), nothing after ")". */
const PERMISSION_RULE = /^[A-Za-z][\w-]*(\*)?(\(.*\))?$/s

interface HookGroup {
  matcher?: string
  hooks?: { type: string; command?: string; url?: string }[]
}

/** The parts of a Claude Code settings file this check reads. */
interface SettingsData {
  permissions?: { allow?: string[]; deny?: string[]; ask?: string[]; defaultMode?: string }
  model?: string
  env?: Record<string, string>
  hooks?: Record<string, HookGroup[]>
  enabledPlugins?: Record<string, boolean>
}

interface SettingsFile {
  label: string
  path: string
  data: SettingsData | null
}

function settingsFiles(
  dir: string,
  issues: SetupItem[]
): { files: SettingsFile[]; section: SetupSection } {
  const files: SettingsFile[] = [
    { label: 'Yours', path: join(claudeHome(), 'settings.json'), data: null },
    { label: 'Project', path: join(dir, '.claude', 'settings.json'), data: null },
    { label: 'Local', path: join(dir, '.claude', 'settings.local.json'), data: null }
  ]
  const items: SetupItem[] = []
  for (const f of files) {
    const text = readText(f.path)
    if (text === null) {
      items.push({ name: `${f.label} settings`, detail: f.path, state: 'off', note: 'No file.' })
      continue
    }
    try {
      f.data = JSON.parse(text)
    } catch (err) {
      const bad: SetupItem = {
        name: `${f.label} settings`,
        detail: f.path,
        path: f.path,
        state: 'error',
        note: `Not valid JSON, so Claude Code ignores all of it: ${(err as Error).message}`
      }
      items.push(bad)
      issues.push(bad)
      continue
    }
    const d = f.data!
    const perms = d.permissions ?? {}
    const parts = [
      perms.allow?.length && `${perms.allow.length} allowed`,
      perms.deny?.length && `${perms.deny.length} denied`,
      perms.ask?.length && `${perms.ask.length} ask`,
      perms.defaultMode && `mode ${perms.defaultMode}`,
      d.model && `model ${d.model}`,
      d.env && `env ${Object.keys(d.env).join(', ')}`
    ].filter(Boolean)
    // Claude Code takes rules as Tool or Tool(content) and skips anything else, with a
    // warning at every start; people often put notes there as fake "rules".
    const bad = (['allow', 'deny', 'ask'] as const).flatMap((key) =>
      (perms[key] ?? [])
        .filter((r) => typeof r !== 'string' || !PERMISSION_RULE.test(r))
        .map((r) => `${key}: ${String(r)}`)
    )
    const item: SetupItem = {
      name: `${f.label} settings`,
      detail: parts.join(' · ') || 'no permissions or env',
      path: f.path,
      state: bad.length ? 'warn' : 'ok',
      note: bad.length
        ? `${bad.length} permission ${bad.length === 1 ? 'entry is a note' : 'entries are notes'}, not rules, and ${bad.length === 1 ? 'does' : 'do'} nothing.${bad.some((r) => r.includes('(')) ? ' One with brackets makes Claude Code print a warning at the start of every chat.' : ''} Rules look like Tool or Tool(content); JSON has no comments, so keep notes elsewhere. First: ${bad[0].length > 90 ? bad[0].slice(0, 90) + '…' : bad[0]}`
        : undefined
    }
    items.push(item)
    if (bad.length) issues.push(item)
  }
  return {
    files,
    section: {
      id: 'settings',
      title: 'Settings and permissions',
      summary: `${files.filter((f) => f.data).length} of 3 files`,
      items
    }
  }
}

/** Script paths a hook command runs, with $CLAUDE_PROJECT_DIR and ~ filled in. */
function hookPaths(command: string, dir: string): string[] {
  const filled = command
    .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, dir.replace(/\\/g, '/'))
    .replace(/(^|\s|")~\//g, `$1${homedir().replace(/\\/g, '/')}/`)
  return filled
    .split(/\s+/)
    .map((t) => t.replace(/["']/g, ''))
    .filter(
      (t) => /^([A-Za-z]:[\\/]|\.{1,2}\/)/.test(t) || t.startsWith(homedir().replace(/\\/g, '/'))
    )
}

function hooks(dir: string, files: SettingsFile[], issues: SetupItem[]): SetupSection {
  const items: SetupItem[] = []
  for (const f of files) {
    for (const [event, groups] of Object.entries(f.data?.hooks ?? {})) {
      for (const g of groups ?? []) {
        for (const h of g.hooks ?? []) {
          const command = h.command ?? h.url ?? h.type
          const missing =
            h.type === 'command' ? hookPaths(command, dir).filter((p) => !existsSync(p)) : []
          // A script named relative to the folder runs only when Claude starts in the project
          // root, not in a subfolder.
          const relative =
            h.type === 'command'
              ? command
                  .split(/\s+/)
                  .map((t) => t.replace(/["']/g, ''))
                  .filter((t) =>
                    /^(?![A-Za-z]:|[/~$])[\w.-]+\/[\w./-]+\.(sh|js|mjs|cjs|ts|py|ps1|cmd|bat)$/.test(
                      t
                    )
                  )
              : []
          const relMissing = relative.filter((t) => !existsSync(resolve(dir, t)))
          const state =
            missing.length || relMissing.length ? 'error' : relative.length ? 'warn' : 'ok'
          const item: SetupItem = {
            name: `${event}${g.matcher ? ` · ${g.matcher}` : ''}`,
            detail: command,
            source: f.label.toLowerCase(),
            state,
            note:
              missing.length || relMissing.length
                ? `Script not found: ${[...missing, ...relMissing].join(', ')}`
                : relative.length
                  ? `Relative path: works only when Claude starts in the project root, not in a subfolder. Write "$CLAUDE_PROJECT_DIR"/${relative[0]} instead.`
                  : undefined
          }
          items.push(item)
          if (state !== 'ok') issues.push(item)
        }
      }
    }
  }
  return { id: 'hooks', title: 'Hooks', summary: items.length ? `${items.length}` : 'none', items }
}

function agents(dir: string, p: Probe, issues: SetupItem[]): SetupSection {
  // The project's own agents first, then personal ones, then those plugins bring.
  const order = ['projectSettings', 'localSettings', 'userSettings']
  const rank = (source: string): number =>
    order.includes(source) ? order.indexOf(source) : order.length
  const items: SetupItem[] = p.agents
    .filter((a) => a.source !== 'built-in')
    .sort((a, b) => rank(a.source) - rank(b.source))
    .map((a) => ({
      name: a.name,
      detail: a.model
        ? a.model === 'inherit'
          ? 'model: same as the chat'
          : `model ${a.model}`
        : undefined,
      path: a.path,
      source: src(a.source),
      tokens: a.tokens,
      state: 'ok' as const
    }))
  for (const folder of [join(dir, '.claude', 'agents'), join(claudeHome(), 'agents')]) {
    for (const file of list(folder).filter((f) => f.endsWith('.md'))) {
      const path = join(folder, file)
      if (p.agents.some((a) => same(a.path, path))) continue
      const bad: SetupItem = {
        name: file,
        detail: path,
        path,
        state: 'error',
        note: 'On disk but not loaded: check its frontmatter has name and description.'
      }
      items.push(bad)
      issues.push(bad)
    }
  }
  const own = p.agents.filter((a) => a.source === 'projectSettings').length
  return { id: 'agents', title: 'Agents', summary: `${own} project · ${items.length} total`, items }
}

function skills(dir: string, p: Probe, issues: SetupItem[]): SetupSection[] {
  const pathed = p.skills.filter((s) => s.path)
  const items: SetupItem[] = pathed
    .filter((s) => s.source !== 'plugin' && s.source !== 'syncedSkills')
    .map((s) => ({
      name: s.name,
      path: s.path,
      source: src(s.source),
      tokens: s.tokens,
      state: 'ok' as const
    }))
  for (const folder of [join(dir, '.claude', 'skills'), join(claudeHome(), 'skills')]) {
    for (const entry of list(folder)) {
      // Claude Code skips hidden folders such as .trash.
      if (entry === 'synced' || entry.startsWith('.')) continue
      const path = join(folder, entry)
      let isFile: boolean
      try {
        isFile = statSync(path).isFile()
      } catch {
        continue
      }
      let note: string | null = null
      if (isFile) {
        const text = (readText(path) ?? '').trim()
        note =
          /^[.\w/\\-]+$/.test(text) && !text.includes('\n')
            ? `A link stored as a plain text file (git checked it out with symlinks off). It points to ${text}. Turn on Windows Developer Mode, run "git config core.symlinks true", then check the file out again.`
            : 'A file, not a skill folder.'
      } else if (!existsSync(join(path, 'SKILL.md'))) note = 'Folder has no SKILL.md.'
      else if (!pathed.some((s) => same(s.path, join(path, 'SKILL.md'))))
        note = 'SKILL.md is there but not loaded: check its frontmatter (name, description).'
      if (!note) continue
      const bad: SetupItem = { name: entry, detail: path, path, state: 'error', note }
      items.push(bad)
      issues.push(bad)
    }
  }
  const sections: SetupSection[] = [
    {
      id: 'skills',
      title: 'Skills',
      summary: `${pathed.filter((s) => s.source === 'projectSettings').length} project · ${p.skills.length} loaded in all`,
      items
    }
  ]
  // Workflow scripts show up as skills without a file path.
  const wfDir = join(dir, '.claude', 'workflows')
  const scripts = list(wfDir).filter((f) => extname(f) === '.js')
  if (scripts.length) {
    const loaded = new Set(p.skills.filter((s) => !s.path).map((s) => s.name))
    const wf: SetupItem[] = scripts.map((f) => {
      const name = basename(f, '.js')
      const ok = loaded.has(name)
      const item: SetupItem = {
        name,
        path: join(wfDir, f),
        state: ok ? 'ok' : 'error',
        note: ok
          ? undefined
          : 'Script is there but Claude Code did not load it: check its "export const meta".'
      }
      if (!ok) issues.push(item)
      return item
    })
    sections.push({
      id: 'workflows',
      title: 'Workflows',
      summary: `${wf.filter((w) => w.state === 'ok').length} of ${wf.length}`,
      items: wf
    })
  }
  return sections
}

function commands(dir: string, p: Probe): SetupSection | null {
  const items: SetupItem[] = []
  for (const [folder, source] of [
    [join(dir, '.claude', 'commands'), 'project'],
    [join(claudeHome(), 'commands'), 'yours']
  ] as const) {
    for (const f of list(folder).filter((f) => f.endsWith('.md'))) {
      const name = basename(f, '.md')
      const ok = p.commands.includes(name)
      items.push({
        name: `/${name}`,
        path: join(folder, f),
        source,
        state: ok ? 'ok' : 'warn',
        note: ok ? undefined : 'Not in the list Claude Code offers.'
      })
    }
  }
  return items.length
    ? { id: 'commands', title: 'Commands', summary: `${items.length}`, items }
    : null
}

const MCP_STATE: Record<string, SetupItem['state']> = {
  connected: 'ok',
  pending: 'warn',
  failed: 'error',
  'needs-auth': 'warn',
  disabled: 'off'
}

function mcp(dir: string, p: Probe, files: SettingsFile[], issues: SetupItem[]): SetupSection {
  const items: SetupItem[] = p.mcp.map((s) => {
    const item: SetupItem = {
      name: s.name.replace(/^plugin:[^:]+:/, '').replace(/^claude\.ai /, ''),
      detail: s.status === 'connected' ? `${s.tools} tools` : s.status,
      source: src(s.source),
      state: MCP_STATE[s.status] ?? 'warn',
      note: s.error ?? (s.status === 'needs-auth' ? 'Needs sign-in.' : undefined)
    }
    if (s.status === 'failed') issues.push(item)
    return item
  })
  // Servers in .mcp.json that Claude Code did not start: not approved for this project.
  const text = readText(join(dir, '.mcp.json'))
  if (text) {
    try {
      const declared = Object.keys(JSON.parse(text).mcpServers ?? {})
      for (const name of declared.filter((n) => !p.mcp.some((s) => s.name === n)))
        items.push({
          name,
          detail: '.mcp.json',
          state: 'off',
          note: 'Declared in .mcp.json but not started: it needs approval (enableAllProjectMcpServers or enabledMcpjsonServers).'
        })
    } catch (err) {
      const bad: SetupItem = {
        name: '.mcp.json',
        path: join(dir, '.mcp.json'),
        state: 'error',
        note: `Not valid JSON: ${(err as Error).message}`
      }
      items.push(bad)
      issues.push(bad)
    }
  }
  const plugins = Object.entries<boolean>(
    Object.assign({}, ...files.map((f) => f.data?.enabledPlugins ?? {}))
  )
  for (const [name, on] of plugins)
    items.push({
      name: name.split('@')[0],
      detail: `plugin · ${name.split('@')[1] ?? ''}`,
      state: on ? 'ok' : 'off'
    })
  return {
    id: 'mcp',
    title: 'MCP and plugins',
    summary: `${p.mcp.filter((s) => s.status === 'connected').length} of ${p.mcp.length} connected · ${plugins.filter(([, on]) => on).length} plugins`,
    items
  }
}

const cache = new Map<string, ProjectSetup>()

export async function projectSetup(dir: string, refresh = false): Promise<ProjectSetup> {
  const cached = cache.get(dir.toLowerCase())
  if (cached && !refresh) return cached
  const issues: SetupItem[] = []
  const { files, section: settings } = settingsFiles(dir, issues)
  let p: Probe
  try {
    p = await probe(dir)
  } catch (err) {
    log('warn', 'setup', `probe failed for ${dir}: ${String(err)}`)
    return {
      dir,
      checkedAt: Date.now(),
      error: String((err as Error)?.message ?? err),
      issues,
      sections: [settings, hooks(dir, files, issues)],
      context: []
    }
  }
  const sections = [
    instructions(dir, p, issues),
    settings,
    hooks(dir, files, issues),
    agents(dir, p, issues),
    ...skills(dir, p, issues),
    commands(dir, p),
    mcp(dir, p, files, issues)
  ].filter((s): s is SetupSection => !!s)
  const result: ProjectSetup = {
    dir,
    checkedAt: Date.now(),
    version: p.version,
    issues,
    sections,
    context: p.context
  }
  cache.set(dir.toLowerCase(), result)
  return result
}
