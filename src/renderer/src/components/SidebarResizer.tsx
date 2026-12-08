interface Props {
  width: number
  /** The live width while dragging. */
  onDrag: (width: number) => void
  /** The width to keep, when the drag ends or on double-click. */
  onSave: (width: number) => void
}

/** The sidebar's edge: drag to resize (220–480 px), double-click for the default width. */
export function SidebarResizer({ width, onDrag, onSave }: Props): React.JSX.Element {
  return (
    <div
      className="sidebar-resizer"
      title="Drag to resize"
      onPointerDown={(e) => {
        e.preventDefault()
        const startX = e.clientX
        const startW = width
        let last = startW
        const move = (ev: PointerEvent): void => {
          last = Math.min(480, Math.max(220, startW + ev.clientX - startX))
          onDrag(last)
        }
        const up = (): void => {
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
          document.body.classList.remove('resizing')
          onSave(last)
        }
        document.body.classList.add('resizing')
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
      onDoubleClick={() => {
        onDrag(260)
        onSave(260)
      }}
    />
  )
}
