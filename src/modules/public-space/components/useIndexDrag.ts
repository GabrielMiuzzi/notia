import { useCallback, useEffect, useRef, useState } from 'react'
import type { PageMove } from '../services/publicSpaceClient'

/** How far a pointer travels before a press on the grip becomes a drag. */
const DRAG_THRESHOLD_PX = 4
/** Near the edges of the index, a drag scrolls it. */
const AUTOSCROLL_EDGE_PX = 40
const AUTOSCROLL_STEP_PX = 12
/** The upper part of a folder row drops before the folder; the rest, inside. */
const FOLDER_BEFORE_RATIO = 0.3

type Zone = 'before' | 'after' | 'inside'

interface Drop {
  row: HTMLElement
  zone: Zone
}

interface Press {
  pointerId: number
  path: string
  title: string
  startX: number
  startY: number
  dragging: boolean
}

/** Where a row of the index takes the dragged page: the server decides the rest. */
function moveFor(path: string, drop: Drop): PageMove | null {
  const page = drop.row.dataset.dropPage
  const folder = drop.row.dataset.dropFolder
  if (page) return drop.zone === 'inside' ? null : { path, placement: drop.zone, page }
  if (folder && drop.zone !== 'after') return { path, placement: drop.zone, folder }
  return null
}

function dropAt(x: number, y: number, path: string, nav: HTMLElement): Drop | null {
  const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop-page], [data-drop-folder]')
  if (!row || !nav.contains(row) || row.dataset.dropPage === path) return null
  const rect = row.getBoundingClientRect()
  const ratio = rect.height > 0 ? (y - rect.top) / rect.height : 0
  if (row.dataset.dropPage) return { row, zone: ratio < 0.5 ? 'before' : 'after' }
  const zone: Zone = row.dataset.dropInsideOnly !== undefined || ratio >= FOLDER_BEFORE_RATIO ? 'inside' : 'before'
  return { row, zone }
}

/** The dragged page's label follows the pointer, a little below it. */
export function ghostTransform(x: number, y: number): string {
  return `translate(${x + 12}px, ${y + 8}px)`
}

function autoscroll(nav: HTMLElement, y: number): void {
  const scroller = nav.closest<HTMLElement>('.ps-sidebar')
  if (!scroller) return
  const rect = scroller.getBoundingClientRect()
  if (y < rect.top + AUTOSCROLL_EDGE_PX) scroller.scrollTop -= AUTOSCROLL_STEP_PX
  else if (y > rect.bottom - AUTOSCROLL_EDGE_PX) scroller.scrollTop += AUTOSCROLL_STEP_PX
}

/**
 * Dragging pages in the Owner's index, from a grip on each page: pointer
 * events, so a finger drags as well as a mouse (the grip does not scroll the
 * page). The arrows on a focused grip move the page past its neighbours. Only
 * what the drag looks like lives here; where the page ends up, Rust decides.
 */
export function useIndexDrag(onMove: (move: PageMove) => void) {
  const navRef = useRef<HTMLElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const pressRef = useRef<Press | null>(null)
  const dropRef = useRef<Drop | null>(null)
  const [dragged, setDragged] = useState<{ path: string; title: string; x: number; y: number } | null>(null)

  const showDrop = useCallback((drop: Drop | null) => {
    const previous = dropRef.current
    if (previous && (previous.row !== drop?.row || previous.zone !== drop?.zone)) delete previous.row.dataset.drop
    if (drop) drop.row.dataset.drop = drop.zone
    dropRef.current = drop
  }, [])

  const end = useCallback(() => {
    showDrop(null)
    pressRef.current = null
    setDragged(null)
  }, [showDrop])

  // Escape drops nothing.
  useEffect(() => {
    if (!dragged) return undefined
    const cancel = (event: KeyboardEvent) => {
      if (event.key === 'Escape') end()
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [dragged, end])

  const moveGhost = (x: number, y: number) => {
    if (ghostRef.current) ghostRef.current.style.transform = ghostTransform(x, y)
  }

  const gripProps = (path: string, title: string) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      pressRef.current = { pointerId: event.pointerId, path, title, startX: event.clientX, startY: event.clientY, dragging: false }
    },
    onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => {
      const press = pressRef.current
      const nav = navRef.current
      if (!press || press.pointerId !== event.pointerId || !nav) return
      if (!press.dragging) {
        if (Math.hypot(event.clientX - press.startX, event.clientY - press.startY) < DRAG_THRESHOLD_PX) return
        press.dragging = true
        setDragged({ path: press.path, title: press.title, x: event.clientX, y: event.clientY })
      }
      moveGhost(event.clientX, event.clientY)
      autoscroll(nav, event.clientY)
      showDrop(dropAt(event.clientX, event.clientY, press.path, nav))
    },
    onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => {
      const press = pressRef.current
      if (!press || press.pointerId !== event.pointerId) return
      const drop = dropRef.current
      const move = press.dragging && drop ? moveFor(press.path, drop) : null
      end()
      if (move) onMove(move)
    },
    onPointerCancel: end,
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      const rows = Array.from(navRef.current?.querySelectorAll<HTMLElement>('[data-drop-page]') ?? [])
      const at = rows.findIndex((row) => row.dataset.dropPage === path)
      const neighbour = rows[event.key === 'ArrowUp' ? at - 1 : at + 1]?.dataset.dropPage
      if (at < 0 || !neighbour) return
      event.preventDefault()
      onMove({ path, placement: event.key === 'ArrowUp' ? 'before' : 'after', page: neighbour })
    },
  })

  return { navRef, ghostRef, dragged, gripProps }
}
