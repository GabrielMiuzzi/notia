// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PublicSpaceApp } from './PublicSpaceApp'

vi.mock('../services/articleEnhancer', () => ({ enhanceArticle: vi.fn(async () => {}) }))
// The app's editor is heavy; the site only needs to know it opened.
vi.mock('../editor/OwnerPageEditor', () => ({
  default: ({ path, onPendingChange }: { path: string; onPendingChange: (pending: boolean) => void }) => (
    <>
      <div data-testid="owner-editor">{path}</div>
      <button type="button" onClick={() => onPendingChange(true)}>Escribir</button>
    </>
  ),
}))

const OWNER_SPACE = {
  name: 'Curso',
  home: '/Curso/Indice',
  pageCount: 2,
  roots: ['Curso'],
  groups: [
    {
      title: null,
      folder: null,
      entries: [
        { url: '/Curso/Indice', title: 'Índice', children: [], draft: false },
        { url: '/Curso/Borrador', title: 'Borrador', children: [], draft: true },
      ],
    },
  ],
}

function page(url: string, title: string, extra: Record<string, unknown> = {}) {
  return { url, title, description: null, html: `<p>Texto de ${title}</p>`, outline: [], trail: [], previous: null, next: null, modifiedAt: null, ...extra }
}

function respond(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

interface Call { path: string; body: unknown }

/** A site whose `/api/owner/session` answers `session`; records the POSTs. */
function serveSite(session: { available: boolean; owner: boolean; username?: string | null }, space: unknown = OWNER_SPACE, answers: Record<string, Array<() => Promise<Response>>> = {}) {
  const posts: Call[] = []
  vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://space')
    if (init?.method === 'POST') {
      posts.push({ path: url.pathname, body: JSON.parse(String(init.body)) })
      const answer = answers[url.pathname]?.shift()
      if (answer) return answer()
      if (url.pathname === '/api/owner/create') return respond({ url: '/Curso/Siguiente', path: 'Curso/Siguiente.md' })
      if (url.pathname === '/api/owner/login') return respond({ error: 'Usuario o contraseña incorrectos.' }, 401)
      return respond({})
    }
    if (url.pathname === '/api/owner/session') return respond(session)
    if (url.pathname === '/api/space') return respond(space)
    if (url.pathname === '/api/page') {
      const path = url.searchParams.get('path')
      if (path === '/Curso/Indice') return respond(page('/Curso/Indice', 'Índice', session.owner ? { path: 'Curso/Indice.md', draft: false, folder: 'Curso', pending: false } : {}))
      if (path === '/Curso/Borrador' && session.owner) return respond(page('/Curso/Borrador', 'Borrador', { path: 'Curso/Borrador.md', draft: true, folder: 'Curso' }))
      if (path === '/Curso/Siguiente' && session.owner) return respond(page('/Curso/Siguiente', 'Siguiente', { path: 'Curso/Siguiente.md', draft: true, folder: 'Curso' }))
      return respond({ error: 'Esa página no está publicada.' }, 404)
    }
    return respond({}, 404)
  }))
  return posts
}

describe('PublicSpaceApp for the Owner', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
  })

  it('offers no sign-in to a reader on another device', async () => {
    serveSite({ available: false, owner: false }, { ...OWNER_SPACE, roots: undefined, groups: [{ title: null, entries: [{ url: '/Curso/Indice', title: 'Índice', children: [] }] }] })
    render(<PublicSpaceApp />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Índice' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Iniciar sesión' })).toBeNull()
    expect(screen.queryByRole('toolbar', { name: 'Edición de la página' })).toBeNull()
  })

  it('signs in from this computer and shows the server error', async () => {
    const posts = serveSite({ available: true, owner: false })
    render(<PublicSpaceApp />)
    fireEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión' }))
    const dialog = screen.getByRole('dialog', { name: 'Iniciar sesión para editar' })
    fireEvent.change(within(dialog).getByLabelText('Usuario'), { target: { value: ' owner ' } })
    fireEvent.change(within(dialog).getByLabelText('Contraseña'), { target: { value: 'secreta' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Entrar' })) })
    expect(posts).toEqual([{ path: '/api/owner/login', body: { username: 'owner', password: 'secreta', remember: false } }])
    expect((await within(dialog).findByRole('alert')).textContent).toBe('Usuario o contraseña incorrectos.')
  })

  it('fills the remembered username and asks to keep remembering it', async () => {
    const posts = serveSite({ available: true, owner: false, username: 'gabriel' })
    render(<PublicSpaceApp />)
    fireEvent.click(await screen.findByRole('button', { name: 'Iniciar sesión' }))
    const dialog = screen.getByRole('dialog', { name: 'Iniciar sesión para editar' })
    expect((within(dialog).getByLabelText('Usuario') as HTMLInputElement).value).toBe('gabriel')
    const remember = within(dialog).getByRole('checkbox', { name: /Recordarme en esta computadora/ }) as HTMLInputElement
    expect(remember.checked).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Contraseña'), { target: { value: 'secreta' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Entrar' })) })
    expect(posts).toEqual([{ path: '/api/owner/login', body: { username: 'gabriel', password: 'secreta', remember: true } }])
  })

  it('edits a draft, marks it and adds the next page after it', async () => {
    window.history.replaceState(null, '', '/Curso/Borrador')
    const posts = serveSite({ available: true, owner: true })
    render(<PublicSpaceApp />)
    expect((await screen.findByTestId('owner-editor')).textContent).toBe('Curso/Borrador.md')
    const bar = screen.getByRole('toolbar', { name: 'Edición de la página' })
    expect(within(bar).getByText('Sin publicar')).toBeTruthy()
    expect(within(bar).getByRole('button', { name: 'Publicar' })).toBeTruthy()
    expect(screen.getByText('Owner')).toBeTruthy()
    // The draft stands out in the index.
    const index = screen.getByRole('navigation', { name: 'Índice' })
    expect(within(index).getByRole('link', { name: 'Borrador' }).className).toContain('ps-nav-link--draft')
    expect(within(index).getByRole('link', { name: 'Índice' }).className).not.toContain('ps-nav-link--draft')

    // The preview shows the article with the draft's title marked.
    fireEvent.click(within(bar).getByRole('button', { name: 'Vista previa' }))
    expect((await screen.findByRole('heading', { level: 1, name: 'Borrador' })).className).toContain('ps-article-title--draft')
    fireEvent.click(within(bar).getByRole('button', { name: 'Editar' }))

    await act(async () => { fireEvent.click(within(bar).getByRole('button', { name: '+ Página siguiente' })) })
    const dialog = screen.getByRole('dialog', { name: 'Nueva página siguiente' })
    fireEvent.change(within(dialog).getByLabelText('Título'), { target: { value: 'Siguiente' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Crear página' })) })
    expect(posts).toContainEqual({ path: '/api/owner/create', body: { kind: 'page', folder: 'Curso', title: 'Siguiente', after: 'Curso/Borrador.md' } })
    expect(window.location.pathname).toBe('/Curso/Siguiente')
    expect((await screen.findByTestId('owner-editor')).textContent).toBe('Curso/Siguiente.md')
  })

  it('creates a group from the index', async () => {
    const posts = serveSite({ available: true, owner: true })
    render(<PublicSpaceApp />)
    await screen.findByTestId('owner-editor')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Nuevo grupo' })) })
    const dialog = screen.getByRole('dialog', { name: 'Nuevo grupo' })
    fireEvent.change(within(dialog).getByLabelText('Nombre del grupo'), { target: { value: 'Anexos' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Crear grupo' })) })
    expect(posts).toContainEqual({ path: '/api/owner/create', body: { kind: 'group', folder: 'Curso', title: 'Anexos' } })
  })

  it('warns of the changes of a published page and merges them, asking when Notia changed it', async () => {
    const merged = { path: 'Curso/Indice.md', content: '', revision: 'r2', pending: false, published: true, warning: null }
    const posts = serveSite({ available: true, owner: true }, OWNER_SPACE, {
      '/api/owner/merge': [
        () => respond({ error: 'La página cambió en Notia después de que empezaste a editarla en la wiki.' }, 409),
        () => respond(merged),
      ],
    })
    render(<PublicSpaceApp />)
    await screen.findByTestId('owner-editor')
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()

    // Typing in a published page: the warning and Merge appear.
    fireEvent.click(screen.getByRole('button', { name: 'Escribir' }))
    expect(screen.getByText(/Los lectores siguen viendo la versión publicada/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Merge' })) })
    expect(posts).toContainEqual({ path: '/api/owner/merge', body: { path: 'Curso/Indice.md', force: false } })

    const dialog = screen.getByRole('dialog', { name: 'La página cambió en Notia' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Reemplazar y publicar' })) })
    expect(posts).toContainEqual({ path: '/api/owner/merge', body: { path: 'Curso/Indice.md', force: true } })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Cambios publicados: los lectores ya ven esta versión.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
  })

  it('opens a page with saved changes still pending and discards them', async () => {
    const restored = { path: 'Curso/Indice.md', content: '', revision: 'r1', pending: false, published: true }
    const posts = serveSite({ available: true, owner: true }, OWNER_SPACE, { '/api/owner/discard': [() => respond(restored)] })
    const base = vi.mocked(fetch).getMockImplementation() as (input: string, init?: RequestInit) => Promise<Response>
    vi.mocked(fetch).mockImplementation((input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input), 'http://space')
      if (url.pathname === '/api/page' && url.searchParams.get('path') === '/Curso/Indice') {
        return respond(page('/Curso/Indice', 'Índice', { path: 'Curso/Indice.md', draft: false, folder: 'Curso', pending: true }))
      }
      return base(String(input), init)
    })
    render(<PublicSpaceApp />)
    await screen.findByTestId('owner-editor')
    expect(await screen.findByRole('button', { name: 'Merge' })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' })) })
    const dialog = screen.getByRole('dialog', { name: 'Descartar los cambios' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Descartar' })) })
    expect(posts).toContainEqual({ path: '/api/owner/discard', body: { path: 'Curso/Indice.md' } })
    expect(screen.queryByRole('button', { name: 'Merge' })).toBeNull()
  })
})
