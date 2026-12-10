import { useEffect, useState, type FormEvent } from 'react'
import { PlugZap, Save } from 'lucide-react'
import { NotiaButton } from '../../common/NotiaButton'
import { SettingsCard, SettingsFooter, SettingsRow, SettingsSwitch, type SettingsTone } from './SettingsControls'
import { loadDevicePreferences, saveDevicePreferences, type WebSearchSettings } from '../../../services/preferences/devicePreferencesStorage'
import { checkWebSearch } from '../../../services/ai/webSearchRuntime'

interface Status {
  tone: SettingsTone
  message: string
}

const IDLE: Status = { tone: 'idle', message: '' }

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message
  return fallback
}

/** What the fields hold, as Rust receives it: Rust validates the host and the port (an invalid one takes the default). */
function draftOf(host: string, port: string, https: boolean): WebSearchSettings {
  return { host, port: Number(port), https }
}

/**
 * «Búsqueda web»: el servidor SearXNG con el que el asistente busca en
 * internet (`search_web`). Es de este dispositivo: en un teléfono, el host
 * es la IP de la computadora que lo corre. Rust valida y normaliza el host y
 * el puerto, y hace la prueba.
 */
export function WebSearchSection() {
  const [saved, setSaved] = useState<WebSearchSettings | null>(null)
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [https, setHttps] = useState(false)
  const [busy, setBusy] = useState<'save' | 'check' | null>(null)
  const [status, setStatus] = useState<Status>(IDLE)

  const show = (settings: WebSearchSettings) => {
    setSaved(settings)
    setHost(settings.host)
    setPort(String(settings.port))
    setHttps(settings.https)
  }

  useEffect(() => {
    let active = true
    loadDevicePreferences()
      .then((preferences) => { if (active && preferences.webSearch) show(preferences.webSearch) })
      .catch((error: unknown) => { if (active) setStatus({ tone: 'error', message: messageOf(error, 'No se pudo leer la configuración de la búsqueda web.') }) })
    return () => { active = false }
  }, [])

  const changed = saved !== null && (host !== saved.host || port !== String(saved.port) || https !== saved.https)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy('save')
    setStatus({ tone: 'loading', message: 'Guardando…' })
    try {
      const stored = await saveDevicePreferences({ webSearch: draftOf(host, port, https) })
      if (stored.webSearch) show(stored.webSearch)
      setStatus({ tone: 'success', message: 'Guardado. El asistente busca con este SearXNG.' })
    } catch (error) {
      setStatus({ tone: 'error', message: messageOf(error, 'No se pudo guardar la búsqueda web.') })
    } finally {
      setBusy(null)
    }
  }

  const check = async () => {
    if (busy) return
    setBusy('check')
    setStatus({ tone: 'loading', message: 'Probando la conexión…' })
    try {
      const result = await checkWebSearch(draftOf(host, port, https))
      const found = result.ok && result.results > 0 ? ` Encontró ${result.results} resultados de prueba.` : ''
      setStatus({ tone: result.ok ? 'success' : 'error', message: `${result.message}${found}` })
    } catch (error) {
      setStatus({ tone: 'error', message: messageOf(error, 'No se pudo probar SearXNG.') })
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsCard title="SearXNG">
      <form onSubmit={(event) => { void save(event) }}>
        <SettingsRow
          label="Host"
          description="Nombre o IP del servidor SearXNG. En esta computadora: localhost; desde un teléfono, la IP de la computadora que lo corre (por ejemplo 192.168.1.20)."
          htmlFor="notia-settings-searxng-host"
        >
          <input
            id="notia-settings-searxng-host"
            className="notia-settings-field notia-settings-field--wide"
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoComplete="off"
            value={host}
            placeholder="localhost"
            disabled={saved === null}
            onChange={(event) => setHost(event.target.value)}
          />
        </SettingsRow>
        <SettingsRow label="Puerto" description="El que publica el contenedor (8888 en docker-projects/searxng)." htmlFor="notia-settings-searxng-port">
          <input
            id="notia-settings-searxng-port"
            className="notia-settings-field"
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            value={port}
            placeholder="8888"
            disabled={saved === null}
            onChange={(event) => setPort(event.target.value)}
          />
        </SettingsRow>
        <SettingsRow label="Usar https" description="Solo si SearXNG está detrás de un proxy con certificado." htmlFor="notia-settings-searxng-https" inline>
          <SettingsSwitch id="notia-settings-searxng-https" label="Usar https" checked={https} disabled={saved === null} onChange={setHttps} />
        </SettingsRow>
        <SettingsFooter
          tone={status.tone}
          message={status.message || 'SearXNG tiene que tener «json» en search.formats de su settings.yml.'}
        >
          <NotiaButton type="button" disabled={busy !== null || saved === null || !host.trim()} onClick={() => { void check() }}>
            <PlugZap size={14} aria-hidden="true" />Probar conexión
          </NotiaButton>
          <NotiaButton type="submit" disabled={busy !== null || !changed}>
            <Save size={14} aria-hidden="true" />Guardar
          </NotiaButton>
        </SettingsFooter>
      </form>
    </SettingsCard>
  )
}
