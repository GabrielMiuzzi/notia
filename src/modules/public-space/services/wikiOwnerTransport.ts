import type { BackendTransport } from '../../../services/transport'
import { invokeOwnerCommand } from './publicSpaceClient'

/** What the app's editor may ask the wiki's server while the Owner edits a
 * page: the GitBook blocks of the page and its page links. The server checks
 * each one against the space; the rest of the editor's backend is not here
 * and its features stay hidden (`supports`). */
const WIKI_EDITOR_COMMANDS = new Set(['markdown_blocks_resolve', 'backend_sync_page_link'])

/** A file of the library, by its logical path, as the site serves it. */
export function wikiFileUrl(path: string): string {
  return `/files/${path.split('/').map(encodeURIComponent).join('/')}`
}

/** Backend of the editor on the wiki's site, signed in as the Owner. */
export const wikiOwnerTransport: BackendTransport = {
  kind: 'published',
  platform: () => 'unknown',
  call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!WIKI_EDITOR_COMMANDS.has(command)) return Promise.reject(new Error('La wiki no ofrece esa operación.'))
    return invokeOwnerCommand<T>(command, args)
  },
  subscribe: () => Promise.resolve(() => undefined),
  fileUrl: wikiFileUrl,
  supports: (command: string) => WIKI_EDITOR_COMMANDS.has(command),
}
