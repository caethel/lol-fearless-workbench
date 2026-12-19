import { useCallback, useEffect, useLayoutEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import '../infotip.css'

export default function InfoTip({ metric, lines }: { metric: string; lines: string[] }) {
  const tooltipId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)
  const pinnedRef = useRef(false)
  const triggerHoveredRef = useRef(false)
  const popoverHoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ top: 8, left: 8 })

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const show = useCallback(() => {
    clearCloseTimer()
    setOpen(true)
  }, [clearCloseTimer])

  const scheduleClose = useCallback(() => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      if (!pinnedRef.current && !triggerHoveredRef.current && !popoverHoveredRef.current && !focusedRef.current) {
        setOpen(false)
      }
    }, 150)
  }, [clearCloseTimer])

  const close = useCallback(() => {
    clearCloseTimer()
    pinnedRef.current = false
    triggerHoveredRef.current = false
    popoverHoveredRef.current = false
    focusedRef.current = false
    setOpen(false)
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
      const top = placeBelow
        ? Math.min(triggerRect.bottom + gap, window.innerHeight - popoverRect.height - margin)
        : Math.max(margin, triggerRect.top - popoverRect.height - gap)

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
      if (event.key === 'Escape') close()
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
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
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => {
          triggerHoveredRef.current = true
          show()
        }}
        onMouseLeave={() => {
          triggerHoveredRef.current = false
          scheduleClose()
        }}
        onFocus={() => {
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
            scheduleClose()
          } else {
            pinnedRef.current = true
            show()
          }
        }}
      >
        ?
      </button>
      {open && createPortal(
        <div
          ref={popoverRef}
          id={tooltipId}
          className="infotip-popover"
          role="tooltip"
          aria-label={`How ${metric} is calculated`}
          style={{ top: position.top, left: position.left }}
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
          <ul>
            {lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>,
        document.body,
      )}
    </>
  )
}