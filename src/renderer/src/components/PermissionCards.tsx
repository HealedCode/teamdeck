import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { PermissionMode, PermissionRequest } from '../../../shared/types'

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Question {
  question: string
  header?: string
  multiSelect?: boolean
  options: { label: string; description?: string }[]
}

/** Claude asks the person something (AskUserQuestion): pick an option per question, or write your own. */
export function QuestionCard({
  tabId,
  p
}: {
  tabId: string
  p: PermissionRequest
}): React.JSX.Element {
  const questions: Question[] = Array.isArray((p.input as any)?.questions)
    ? (p.input as any).questions
    : []
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [own, setOwn] = useState<Record<string, string>>({})

  const toggle = (q: Question, label: string): void => {
    setPicked((prev) => {
      const now = prev[q.question] ?? []
      const next = q.multiSelect
        ? now.includes(label)
          ? now.filter((l) => l !== label)
          : [...now, label]
        : [label]
      return { ...prev, [q.question]: next }
    })
    if (!q.multiSelect) setOwn((prev) => ({ ...prev, [q.question]: '' }))
  }

  const answerOf = (q: Question): string => {
    const text = own[q.question]?.trim()
    const labels = picked[q.question] ?? []
    return [...labels, ...(text ? [text] : [])].join(', ')
  }
  const ready = questions.length > 0 && questions.every((q) => answerOf(q))

  const send = (): void => {
    const answers = Object.fromEntries(questions.map((q) => [q.question, answerOf(q)]))
    void window.api.respondPermission(tabId, p.requestId, 'allow', { answers })
  }

  return (
    <div className="permission ask">
      <div className="ask-title">
        Claude has {questions.length === 1 ? 'a question' : `${questions.length} questions`}
      </div>
      {questions.map((q) => (
        <div key={q.question} className="ask-q">
          {q.header && <span className="ask-header">{q.header}</span>}
          <div className="ask-text">{q.question}</div>
          <div className="ask-options">
            {q.options.map((o) => {
              const on = (picked[q.question] ?? []).includes(o.label)
              return (
                <button
                  key={o.label}
                  className={`ask-option ${on ? 'on' : ''}`}
                  onClick={() => toggle(q, o.label)}
                >
                  <span className="ask-mark">
                    {q.multiSelect ? (on ? '☑' : '☐') : on ? '●' : '○'}
                  </span>
                  <span>
                    <span className="ask-label">{o.label}</span>
                    {o.description && <span className="ask-desc">{o.description}</span>}
                  </span>
                </button>
              )
            })}
          </div>
          <input
            className="ask-own"
            placeholder="Or write your own answer"
            value={own[q.question] ?? ''}
            onChange={(e) => {
              const text = e.target.value
              setOwn((prev) => ({ ...prev, [q.question]: text }))
              if (!q.multiSelect && text) setPicked((prev) => ({ ...prev, [q.question]: [] }))
            }}
            onKeyDown={(e) => e.key === 'Enter' && ready && send()}
          />
        </div>
      ))}
      <div className="permission-actions">
        <button
          className="btn"
          onClick={() =>
            void window.api.respondPermission(tabId, p.requestId, 'deny', {
              message:
                'The person skipped these questions. Continue with your best judgement or ask in the chat.'
            })
          }
        >
          Skip
        </button>
        <button className="btn primary" disabled={!ready} onClick={send}>
          Answer
        </button>
      </div>
    </div>
  )
}

/** Claude finished planning (ExitPlanMode): read the plan, then start or keep planning. */
export function PlanCard({
  tabId,
  p,
  onMode
}: {
  tabId: string
  p: PermissionRequest
  onMode: (mode: PermissionMode) => void
}): React.JSX.Element {
  const plan =
    typeof (p.input as any)?.plan === 'string'
      ? (p.input as any).plan
      : JSON.stringify(p.input, null, 2)
  const [feedback, setFeedback] = useState('')

  const start = (mode: PermissionMode): void => {
    onMode(mode)
    void window.api
      .setMode(tabId, mode)
      .then(() => window.api.respondPermission(tabId, p.requestId, 'allow'))
  }

  return (
    <div className="permission plan">
      <div className="ask-title">Plan ready</div>
      <div className="plan-body markdown">
        <Markdown remarkPlugins={[remarkGfm]}>{plan}</Markdown>
      </div>
      <input
        className="ask-own"
        placeholder="What should change? (for Keep planning)"
        value={feedback}
        onChange={(e) => setFeedback(e.target.value)}
      />
      <div className="permission-actions">
        <button
          className="btn"
          onClick={() =>
            void window.api.respondPermission(tabId, p.requestId, 'deny', {
              message: feedback.trim()
                ? `Keep planning. The person asks: ${feedback.trim()}`
                : 'Keep planning; the person is not ready to start.'
            })
          }
        >
          Keep planning
        </button>
        <button
          className="btn"
          title="Start; ask before each edit"
          onClick={() => start('default')}
        >
          Start, ask for edits
        </button>
        <button
          className="btn primary"
          title="Start and edit files without asking"
          onClick={() => start('acceptEdits')}
        >
          Start
        </button>
      </div>
    </div>
  )
}
