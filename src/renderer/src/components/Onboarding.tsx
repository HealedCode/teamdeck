import { useState } from 'react'
import type { MainSettings, ProjectInfo } from '../../../shared/types'
import { ConnectionSettings } from './ConnectionSettings'

interface Props {
  settings: MainSettings | null
  onChange: (patch: Partial<MainSettings>) => void
  onStart: (project: ProjectInfo) => void
  onDone: () => void
}

/** First run in three steps: how to connect, which folder, the first chat (O2). */
export function Onboarding({ settings, onChange, onStart, onDone }: Props): React.JSX.Element {
  const [step, setStep] = useState(0)
  const [folder, setFolder] = useState<string | null>(null)

  const pick = async (): Promise<void> => {
    // Picks the folder and adds it to the project list.
    const path = await window.api.openProject()
    if (path) setFolder(path)
  }

  const name = folder?.split(/[\\/]/).filter(Boolean).pop() ?? ''

  return (
    <div className="dialog-backdrop">
      <div className="dialog onboarding" role="dialog" aria-label="Get started">
        <div className="onboarding-steps">
          {['Connect', 'Pick a folder', 'First chat'].map((t, i) => (
            <span
              key={t}
              className={`onboarding-step ${i === step ? 'on' : i < step ? 'done' : ''}`}
            >
              {i + 1}. {t}
            </span>
          ))}
        </div>

        {step === 0 && (
          <>
            <h2>How should TeamDeck reach Claude?</h2>
            <ConnectionSettings settings={settings} onChange={onChange} />
          </>
        )}
        {step === 1 && (
          <>
            <h2>Pick a project folder</h2>
            <p className="setting-hint">
              Claude reads and changes files only inside this folder. Folders you already used with
              Claude Code are listed in the sidebar on their own.
            </p>
            <div className="onboarding-folder">
              <button className="btn" onClick={() => void pick()}>
                Choose a folder…
              </button>
              {folder && <code>{folder}</code>}
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h2>Ready</h2>
            <p className="setting-hint">
              Start a chat{name ? ` in ${name}` : ''} and say what to build or fix. Type @ to bring
              in a file or another chat, / for commands, and paste screenshots with Ctrl+V.
            </p>
          </>
        )}

        <div className="ask-dialog-actions">
          <button className="btn" onClick={onDone}>
            Skip
          </button>
          {step > 0 && (
            <button className="btn" onClick={() => setStep(step - 1)}>
              Back
            </button>
          )}
          {step < 2 ? (
            <button className="btn primary" onClick={() => setStep(step + 1)}>
              Next
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() => {
                if (folder)
                  onStart({
                    name,
                    path: folder,
                    displayPath: folder,
                    chats: 0,
                    lastActive: Date.now(),
                    added: true
                  })
                onDone()
              }}
            >
              {folder ? 'Start the first chat' : 'Done'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
