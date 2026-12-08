import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  /** Where it broke, for the log line. */
  where: string
  /** Shown instead of the broken part. */
  fallback?: ReactNode
  children: ReactNode
}

/**
 * Catches a rendering error in one part of the window, logs it and shows a placeholder there,
 * so one odd message does not blank the whole app.
 */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    window.api.logError(
      `render:${this.props.where}`,
      `${error.stack ?? error.message}\n${info.componentStack ?? ''}`
    )
  }

  render(): ReactNode {
    if (this.state.failed)
      return (
        this.props.fallback ?? (
          <div className="render-failed">
            This part could not be shown. The error is in the log.
          </div>
        )
      )
    return this.props.children
  }
}
