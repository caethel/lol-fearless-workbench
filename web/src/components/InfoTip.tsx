import { useCallback, useEffect, useLayoutEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import '../infotip.css'

function fallbackSummary(metric: string): string[] | undefined {
  if (metric === 'Objective Odds') return ['Objective takes and wins by game state.']
  if (metric === 'Blindability 2×2') return ['Win rate versus average and pick safety.']
  if (metric.startsWith('Top Blinds · ')) return ['Ranks safe blind picks for this role.']
  if (metric === 'Response Patterns') return ['Historical enemy replies to picks.']
  return undefined
}

export default function InfoTip({ metric, lines, details }: { metric: string; lines: string[]; details?: string[] }) {
  const tooltipId = useId()
  const detailsId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const pinnedRef = useRef(false)
  const suppressFocusRef = useRef(false)
  const triggerHoveredRef = useRef(false)
  const popoverHoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const [open, setOpen] = useState(false)
  const [shiftHeld, setShiftHeld] = useState(false)
  const [mathPinned, setMathPinned] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  const [position, setPosition] = useState({ top: 8, left: 8 })
  const summary = details === undefined ? fallbackSummary(metric) : undefined
  const summaryLines = summary ?? lines
  const detailLines = details ?? (summary ? lines : undefined)
  const expanded = shiftHeld || mathPinned

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const show = useCallback(() => {
    clearCloseTimer()
    setPortalTarget(triggerRef.current?.closest('dialog[open]') ?? document.body)
    setOpen(true)
  }, [clearCloseTimer])

  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      if (!pinnedRef.current && !triggerHoveredRef.current && !popoverHoveredRef.current && !focusedRef.current) {
        setOpen(false)
        setShiftHeld(false)
        setMathPinned(false)
      }
    }, 150)
  }, [clearCloseTimer])

  const close = useCallback(() => {
    clearCloseTimer()
    pinnedRef.current = false
    setPinned(false)
    triggerHoveredRef.current = false
    popoverHoveredRef.current = false
    focusedRef.current = false
    setOpen(false)
    setShiftHeld(false)
    setMathPinned(false)
  }, [clearCloseTimer])

  useLayoutEffect(() => {
    if (!open) return undefined

    const updatePosition = () => {
      const trigger = triggerRef.current
      const popover = popoverRef.current
      if (!trigger || !popover) return

      const triggerRect = trigger.getBoundingClientRect()
      const popoverRect = popover.getBoundingClientRect()
      const margin = 12
      const gap = 8
      const left = Math.max(margin, Math.min(
        triggerRect.left,
        window.innerWidth - popoverRect.width - margin,
      ))
      const belowSpace = window.innerHeight - triggerRect.bottom - margin - gap
      const aboveSpace = triggerRect.top - margin - gap
      const placeBelow = belowSpace >= popoverRect.height || belowSpace >= aboveSpace
      const desiredTop = placeBelow
        ? Math.min(triggerRect.bottom + gap, window.innerHeight - popoverRect.height - margin)
        : Math.max(margin, triggerRect.top - popoverRect.height - gap)
      const top = Math.max(margin, Math.min(desiredTop, window.innerHeight - popoverRect.height - margin))

      setPosition({ top, left })
    }

    updatePosition()
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(updatePosition)
    if (popoverRef.current) resizeObserver?.observe(popoverRef.current)

    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
      resizeObserver?.disconnect()
    }
  }, [open])

  useEffect(() => {
    if (!open) return undefined

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setShiftHeld(true)
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      const restoreFocus = popoverRef.current?.contains(document.activeElement)
      close()
      if (restoreFocus) {
        suppressFocusRef.current = true
        triggerRef.current?.focus()
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setShiftHeld(false)
    }

    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', close)
    }
  }, [close, open])

  useEffect(() => () => {
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current)
  }, [])

  return (
    <>
      <button
        ref={triggerRef}
        className="infotip-trigger"
        type="button"
        aria-label={`How ${metric} is calculated`}
        aria-expanded={open}
        aria-controls={tooltipId}
        aria-haspopup={detailLines?.length ? 'dialog' : undefined}
        aria-describedby={open && !detailLines?.length ? tooltipId : undefined}
        onMouseEnter={() => {
          triggerHoveredRef.current = true
          show()
        }}
        onMouseLeave={() => {
          triggerHoveredRef.current = false
          scheduleClose()
        }}
        onFocus={() => {
          if (suppressFocusRef.current) {
            suppressFocusRef.current = false
            return
          }
          focusedRef.current = true
          show()
        }}
        onBlur={() => {
          focusedRef.current = false
          scheduleClose()
        }}
        onClick={() => {
          if (pinnedRef.current) {
            pinnedRef.current = false
            setPinned(false)
            setMathPinned(false)
            scheduleClose()
          } else {
            pinnedRef.current = true
            setPinned(true)
            show()
          }
        }}
      >
        ?
      </button>
      {open && portalTarget && createPortal(
        <div
          ref={popoverRef}
          id={tooltipId}
          className="infotip-popover"
          role={detailLines?.length ? 'dialog' : 'tooltip'}
          aria-label={`How ${metric} is calculated`}
          style={{ top: position.top, left: position.left }}
          onFocus={() => {
            focusedRef.current = true
            clearCloseTimer()
          }}
          onBlur={(event) => {
            if (event.relatedTarget === triggerRef.current || popoverRef.current?.contains(event.relatedTarget)) return
            focusedRef.current = false
            scheduleClose()
          }}
          onMouseEnter={() => {
            popoverHoveredRef.current = true
            clearCloseTimer()
          }}
          onMouseLeave={() => {
            popoverHoveredRef.current = false
            scheduleClose()
          }}
        >
          <strong>{metric}</strong>
          <div className="infotip-content">
            <ul>
              {summaryLines.map((line, index) => <li key={index}>{line}</li>)}
            </ul>
            {detailLines && expanded && <ul id={detailsId} className="infotip-details">
              {detailLines.map((line, index) => <li key={index}>{line}</li>)}
            </ul>}
          </div>
          {!!detailLines?.length && <div className="infotip-footer">
            <span>Curious how? Hold <kbd>Shift</kbd></span>
            {pinned && <button
              type="button"
              aria-expanded={mathPinned}
              aria-controls={expanded ? detailsId : undefined}
              onClick={() => {
                clearCloseTimer()
                setMathPinned((value) => !value)
              }}
            >
              {mathPinned ? 'Hide math' : 'Show math'}
            </button>}
          </div>}
        </div>,
        portalTarget,
      )}
    </>
  )
}