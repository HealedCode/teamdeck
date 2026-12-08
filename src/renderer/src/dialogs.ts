export interface DialogButton<T extends string> {
  value: T
  label: string
  kind?: 'primary' | 'danger' | 'plain'
}

export interface DialogRequest {
  id: number
  title: string
  message?: string
  buttons: DialogButton<string>[]
  /** Chosen on Esc or a click outside. */
  cancel: string
  resolve: (value: string) => void
}

let nextId = 1
/** The mounted dialog host listens here. */
export const dialogListeners = new Set<(r: DialogRequest) => void>()

/**
 * Asks the person in an in-app dialog instead of the system one, which looked foreign on
 * Windows. Resolves with the value of the button pressed (cancel on Esc or outside click).
 */
export function ask<T extends string>(options: {
  title: string
  message?: string
  buttons: DialogButton<T>[]
  cancel: T
}): Promise<T> {
  return new Promise((resolve) => {
    const request: DialogRequest = {
      id: nextId++,
      ...options,
      resolve: resolve as (v: string) => void
    }
    if (!dialogListeners.size) return resolve(options.cancel)
    dialogListeners.forEach((fn) => fn(request))
  })
}

/** A yes/no question; true when confirmed. */
export async function confirmAsk(
  title: string,
  message: string,
  yes: string,
  danger = false
): Promise<boolean> {
  const answer = await ask({
    title,
    message,
    cancel: 'no',
    buttons: [
      { value: 'no', label: 'Cancel' },
      { value: 'yes', label: yes, kind: danger ? 'danger' : 'primary' }
    ]
  })
  return answer === 'yes'
}
