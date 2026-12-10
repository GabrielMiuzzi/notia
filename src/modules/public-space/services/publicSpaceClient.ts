import type { StoredChatMessage } from '../../../services/chat/chatDocumentStorage'

/** What the public site reads from its Notia server (`/api/*`). The server
 * decides what is published, builds the index and writes each page. The
 * Owner, signed in from the computer that runs Notia, also edits the space
 * (`/api/owner/*`); the server checks every change. */

export interface PublicNavEntry {
  /** Page it opens; `null` for a folder without a cover note. */
  url: string | null
  title: string
  children: PublicNavEntry[]
  /** Owner only: the page is not published. */
  draft?: boolean
  /** Owner only: the folder the entry stands for, where pages are added. */
  folder?: string | null
  /** Owner only: the note behind the entry, the one dragged to move it. */
  path?: string | null
}

export interface PublicNavGroup {
  title: string | null
  entries: PublicNavEntry[]
  /** Owner only: the subfolder of the group; `null` for the loose pages. */
  folder?: string | null
}

export interface PublicSpace {
  name: string
  groups: PublicNavGroup[]
  home: string | null
  pageCount: number
  /** Owner only: the space's folders, where pages and groups are added. */
  roots?: string[]
}

export interface PublicPageLink {
  url: string
  title: string
}

export interface PublicOutlineEntry {
  id: string
  text: string
  level: number
}

export interface PublicPage {
  url: string
  title: string
  description: string | null
  /** Filtered HTML written by the server. */
  html: string
  outline: PublicOutlineEntry[]
  /** Group and parent pages, for the breadcrumb. */
  trail: string[]
  previous: PublicPageLink | null
  next: PublicPageLink | null
  modifiedAt: number | null
  /** Owner only: the note behind the page, its folder and whether it is unpublished. */
  path?: string
  folder?: string
  draft?: boolean
  /** Owner only: the page shows changes readers do not see until Merge. */
  pending?: boolean
}

export interface PublicSearchResult {
  url: string
  title: string
  snippet: string
  trail: string[] | null
}

export class PublicSpaceError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function answer<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => null) as ({ error?: string } & T) | null
  if (!response.ok || !body) {
    throw new PublicSpaceError(body?.error ?? fallback, response.status)
  }
  return body
}

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  return answer<T>(await fetch(path, { cache: 'no-store', signal, credentials: 'same-origin' }), 'El sitio no está disponible.')
}

async function send<T>(path: string, body: unknown, fallback: string): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return answer<T>(response, fallback)
}

export function readSpace(signal?: AbortSignal): Promise<PublicSpace> {
  return read<PublicSpace>('/api/space', signal)
}

/** The page behind a URL path of the site (as `location.pathname` has it). */
export function readPage(urlPath: string, signal?: AbortSignal): Promise<PublicPage> {
  return read<PublicPage>(`/api/page?path=${encodeURIComponent(urlPath)}`, signal)
}

export async function searchSpace(query: string, signal?: AbortSignal): Promise<PublicSearchResult[]> {
  const body = await read<{ results: PublicSearchResult[] }>(`/api/search?q=${encodeURIComponent(query)}`, signal)
  return body.results
}

// ---------------------------------------------------------------------------
// The Owner
// ---------------------------------------------------------------------------

export interface OwnerSession {
  /** This page runs on the computer that runs Notia: the Owner may sign in. */
  available: boolean
  owner: boolean
  /** The username the Owner asked this computer to remember, to fill the form. */
  username?: string | null
}

export interface OwnerDocument {
  path: string
  /** The pending version when the page has one, or else the note. */
  content: string
  revision: string
  /** The page has changes readers do not see until Merge. */
  pending: boolean
  /** Readers see the page. */
  published: boolean
}

export interface SavedDocument {
  revision: string
  /** The save went to the page's pending version, not to what readers see. */
  pending: boolean
}

export type OwnerEntryKind = 'page' | 'group' | 'folder'

export interface CreatedEntry {
  /** The new page (a group or folder starts with one). */
  path: string
  url: string
}

export function readOwnerSession(signal?: AbortSignal): Promise<OwnerSession> {
  return read<OwnerSession>('/api/owner/session', signal)
}

/** With `remember` the session lasts weeks and survives closing the browser
 * and Notia; the server also keeps the username to fill the form. */
export function signInOwner(username: string, password: string, remember: boolean): Promise<{ owner: boolean }> {
  return send('/api/owner/login', { username, password, remember }, 'No se pudo iniciar sesión.')
}

export function signOutOwner(): Promise<{ owner: boolean }> {
  return send('/api/owner/logout', {}, 'No se pudo cerrar la sesión.')
}

export function readOwnerDocument(path: string, signal?: AbortSignal): Promise<OwnerDocument> {
  return read<OwnerDocument>(`/api/owner/document?path=${encodeURIComponent(path)}`, signal)
}

/** Saves the page over the revision the editor has. The server decides
 * where: a draft in its note, a published page in its pending version. */
export function saveOwnerDocument(path: string, content: string, expectedRevision: string): Promise<SavedDocument> {
  return send<SavedDocument>('/api/owner/save', { path, content, expectedRevision }, 'No se pudo guardar la página.')
}

/** Shows readers the page's pending changes. A 409 means the note changed in
 * Notia meanwhile; `force` replaces it anyway. */
export function mergeOwnerChanges(path: string, force = false): Promise<OwnerDocument & { warning: string | null }> {
  return send('/api/owner/merge', { path, force }, 'No se pudieron publicar los cambios.')
}

/** Forgets the page's pending changes; resolves with the page readers see. */
export function discardOwnerChanges(path: string): Promise<OwnerDocument> {
  return send('/api/owner/discard', { path }, 'No se pudieron descartar los cambios.')
}

/** Publishes the page or makes it a draft again; resolves with the page as it is now. */
export function setOwnerPagePublished(path: string, published: boolean): Promise<OwnerDocument & { draft: boolean }> {
  return send('/api/owner/publish', { path, published }, 'No se pudo cambiar la publicación.')
}

export function createOwnerEntry(kind: OwnerEntryKind, folder: string, title: string, after?: string): Promise<CreatedEntry> {
  return send('/api/owner/create', { kind, folder, title, after }, 'No se pudo crear.')
}

/** Where the Owner dropped a page in the index: next to another page, before
 * a folder or at the end of one. The server moves it there and sets the
 * reading order. */
export type PageMove =
  | { path: string; placement: 'before' | 'after'; page: string }
  | { path: string; placement: 'before' | 'inside'; folder: string }

/** Resolves with where the page is now (it changes when its folder does). */
export function moveOwnerPage(move: PageMove): Promise<CreatedEntry> {
  return send('/api/owner/move', move, 'No se pudo mover la página.')
}

/** What went from the index, and the page to show instead (`null` when none is left). */
export interface DeletedEntry {
  ok: boolean
  url: string | null
}

export function deleteOwnerPage(path: string): Promise<DeletedEntry> {
  return send('/api/owner/delete', { path }, 'No se pudo eliminar la página.')
}

/** A folder of the space with all it holds; `pages` is how many went. */
export function deleteOwnerFolder(folder: string): Promise<DeletedEntry & { pages: number }> {
  return send('/api/owner/delete-folder', { folder }, 'No se pudo eliminar la carpeta.')
}

/** The Owner's AI chat of the wiki, as the server keeps it. */
export interface WikiChatHistory {
  messages: StoredChatMessage[]
  /** A turn of this wiki runs now (in another tab, for example). */
  running?: boolean
}

export function readWikiChat(signal?: AbortSignal): Promise<WikiChatHistory> {
  return read<WikiChatHistory>('/api/owner/assistant', signal)
}

/** Starts a new conversation: the server forgets the previous one. */
export function clearWikiChat(): Promise<WikiChatHistory> {
  return send('/api/owner/assistant/clear', {}, 'No se pudo empezar un chat nuevo.')
}

/** A command of the editor (its blocks and page links), through the site. */
export async function invokeOwnerCommand<T>(command: string, args: Record<string, unknown>): Promise<T> {
  return send<T>('/api/owner/invoke', { command, args }, 'La wiki no pudo completar la operación.')
}
