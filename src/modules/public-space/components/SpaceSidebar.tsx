import { useEffect, useRef, useState } from 'react'
import type { PublicNavEntry, PublicNavGroup } from '../services/publicSpaceClient'

function containsUrl(entry: PublicNavEntry, url: string): boolean {
  return entry.url === url || entry.children.some((child) => containsUrl(child, url))
}

/** What the signed-in Owner can add from the index. */
export interface IndexEditing {
  onAddPage: (folder: string) => void
  onAddFolder: (folder: string) => void
  onAddGroup: () => void
}

function PlusIcon() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
}

/** «+» of a folder or group: a page or a folder inside it. A visible button
 * with a small menu, so a finger reaches it as well as a pointer. */
function AddMenu({ label, folder, editing }: { label: string; folder: string; editing: IndexEditing }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return undefined
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [open])

  const choose = (action: (folder: string) => void) => {
    setOpen(false)
    action(folder)
  }

  return (
    <div className="ps-add" ref={rootRef}>
      <button type="button" className="ps-nav-toggle ps-add-button" aria-label={`Agregar en ${label}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <PlusIcon />
      </button>
      {open ? (
        <div className="ps-add-menu" role="menu" aria-label={`Agregar en ${label}`}>
          <button type="button" role="menuitem" onClick={() => choose(editing.onAddPage)}>Nueva página</button>
          <button type="button" role="menuitem" onClick={() => choose(editing.onAddFolder)}>Nueva carpeta</button>
        </div>
      ) : null}
    </div>
  )
}

interface EntryProps {
  entry: PublicNavEntry
  currentUrl: string
  depth: number
  onNavigate: (url: string) => void
  editing: IndexEditing | null
}

function NavItem({ entry, currentUrl, depth, onNavigate, editing }: EntryProps) {
  const hasChildren = entry.children.length > 0
  const inside = hasChildren && containsUrl(entry, currentUrl)
  const [open, setOpen] = useState(inside)
  const [wasInside, setWasInside] = useState(inside)
  // Opening a page opens the sections that hold it.
  if (inside !== wasInside) {
    setWasInside(inside)
    if (inside) setOpen(true)
  }
  const active = entry.url === currentUrl
  const draftClass = entry.draft ? ' ps-nav-link--draft' : ''
  const label = entry.url ? (
    <a
      href={entry.url}
      className={`ps-nav-link${draftClass}`}
      aria-current={active ? 'page' : undefined}
      title={entry.draft ? 'Sin publicar: solo la ves vos' : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
        event.preventDefault()
        onNavigate(entry.url as string)
        if (hasChildren) setOpen(true)
      }}
    >
      {entry.title}
    </a>
  ) : (
    <button type="button" className="ps-nav-link ps-nav-folder" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {entry.title}
    </button>
  )
  return (
    <li className="ps-nav-item" data-depth={depth}>
      <div className="ps-nav-row" data-active={active || undefined}>
        {label}
        {editing && entry.folder ? <AddMenu label={entry.title} folder={entry.folder} editing={editing} /> : null}
        {hasChildren ? (
          <button
            type="button"
            className="ps-nav-toggle"
            aria-expanded={open}
            aria-label={open ? `Contraer ${entry.title}` : `Expandir ${entry.title}`}
            onClick={() => setOpen((value) => !value)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
          </button>
        ) : null}
      </div>
      {hasChildren && open ? (
        <ul className="ps-nav-children">
          {entry.children.map((child, index) => (
            <NavItem key={`${child.url ?? child.title}-${index}`} entry={child} currentUrl={currentUrl} depth={depth + 1} onNavigate={onNavigate} editing={editing} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

interface SpaceSidebarProps {
  groups: PublicNavGroup[]
  currentUrl: string
  onNavigate: (url: string) => void
  /** The Owner's additions; `null` for a reader. */
  editing?: IndexEditing | null
  /** Where the Owner's loose pages go: the space's first folder. */
  rootFolder?: string | null
}

/** The index of the space, as GitBook's left column. */
export function SpaceSidebar({ groups, currentUrl, onNavigate, editing = null, rootFolder = null }: SpaceSidebarProps) {
  return (
    <nav className="ps-nav" aria-label="Índice">
      {groups.map((group, index) => (
        <section key={`${group.title ?? 'inicio'}-${index}`} className="ps-nav-group">
          {group.title ? (
            <div className="ps-nav-group-head">
              <h2 className="ps-nav-group-title">{group.title}</h2>
              {editing && group.folder ? <AddMenu label={group.title} folder={group.folder} editing={editing} /> : null}
            </div>
          ) : null}
          <ul className="ps-nav-list">
            {group.entries.map((entry, entryIndex) => (
              <NavItem key={`${entry.url ?? entry.title}-${entryIndex}`} entry={entry} currentUrl={currentUrl} depth={0} onNavigate={onNavigate} editing={editing} />
            ))}
          </ul>
        </section>
      ))}
      {editing && rootFolder ? (
        <div className="ps-nav-owner-actions">
          <button type="button" className="ps-owner-link" onClick={() => editing.onAddPage(rootFolder)}><PlusIcon />Nueva página</button>
          <button type="button" className="ps-owner-link" onClick={editing.onAddGroup}><PlusIcon />Nuevo grupo</button>
        </div>
      ) : null}
    </nav>
  )
}
