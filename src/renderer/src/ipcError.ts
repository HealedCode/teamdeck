/**
 * The readable part of an error from window.api: Electron wraps what the main process threw as
 * "Error invoking remote method 'x': Error: …", and only the "…" means anything to a person.
 */
export function ipcErrorText(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err)
  return text.replace(/^(Error: )?Error invoking remote method '[^']+': (Error: )?/, '')
}
