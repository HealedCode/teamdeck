import { _electron as electron, expect, test } from '@playwright/test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

/**
 * Smoke test (Q9): the built app starts on a prepared chat history, shows the start screen,
 * and opens a chat from the sidebar. It runs on throwaway folders, never the real ones.
 */

const SESSION = '11111111-2222-3333-4444-555555555555'

test('starts, shows the start screen and opens a chat from history', async () => {
  // The real path: CI temp folders can come as 8.3 short names, and Claude Code keys chats by the full one.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'teamdeck-e2e-')))
  const project = join(root, 'my-app')
  const claudeDir = join(root, 'claude')
  const userData = join(root, 'userData')
  mkdirSync(project, { recursive: true })
  mkdirSync(userData, { recursive: true })
  const folder = join(claudeDir, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(folder, { recursive: true })
  const ts = new Date().toISOString()
  const lines = [
    {
      type: 'user',
      sessionId: SESSION,
      cwd: project,
      uuid: 'u1',
      parentUuid: null,
      timestamp: ts,
      message: { role: 'user', content: 'Add a health check endpoint' }
    },
    {
      type: 'assistant',
      sessionId: SESSION,
      cwd: project,
      uuid: 'a1',
      parentUuid: 'u1',
      timestamp: ts,
      message: {
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: 'Added GET /health returning 200.' }]
      }
    }
  ]
  writeFileSync(
    join(folder, `${SESSION}.jsonl`),
    lines.map((l) => JSON.stringify(l)).join('\n') + '\n'
  )
  // A settings file marks the first-run guide as done and avoids needing the teamclaude pool.
  writeFileSync(
    join(userData, 'settings.json'),
    JSON.stringify({ onboarded: true, connection: 'login' })
  )

  const app = await electron.launch({
    args: [resolve(__dirname, '..')],
    env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, TEAMDECK_USER_DATA: userData }
  })
  try {
    const page = await app.firstWindow()
    await expect(page.locator('.welcome')).toBeVisible({ timeout: 30_000 })
    const projectRow = page.locator('.project-row', { hasText: 'my-app' })
    await expect(projectRow).toBeVisible()
    await projectRow.locator('.project-name').click()
    await page.locator('.session-text', { hasText: 'Add a health check endpoint' }).click()
    await expect(page.locator('.msg.user-turn')).toContainText('Add a health check endpoint', {
      timeout: 30_000
    })
    await expect(page.locator('.msg.assistant')).toContainText('Added GET /health returning 200.')
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
