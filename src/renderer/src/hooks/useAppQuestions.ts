import { useEffect } from 'react'
import { ask } from '../dialogs'

/** Questions from the main process (quit or install while chats work), asked in the app's own dialog. */
export function useAppQuestions(): void {
  useEffect(
    () =>
      window.api.onAsk((q) => {
        const chats = `${q.count} ${q.count === 1 ? 'chat is' : 'chats are'} still working`
        const detail =
          'Stopping now ends them mid-task. Their history stays on disk and they can be continued.'
        if (q.kind === 'quit')
          void ask({
            title: chats,
            message: detail,
            cancel: 'stay',
            buttons: [
              { value: 'stay', label: 'Keep working' },
              { value: 'quit', label: 'Quit anyway', kind: 'danger' }
            ]
          }).then((choice) => window.api.answer('quit', choice))
        else
          void ask({
            title: chats,
            message: `${detail} The update can also wait until they finish.`,
            cancel: 'cancel',
            buttons: [
              { value: 'cancel', label: 'Cancel' },
              { value: 'now', label: 'Install now', kind: 'danger' },
              { value: 'wait', label: 'Install when they finish', kind: 'primary' }
            ]
          }).then((choice) => window.api.answer('install', choice))
      }),
    []
  )
}
