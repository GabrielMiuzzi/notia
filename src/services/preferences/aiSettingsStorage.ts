const AI_SETTINGS_STORAGE_KEY = 'notia:ai-settings:v1'

/*
 * AI preferences of the interface (OpenCode Go). Each library stores its own
 * in its configuration, which the backend normalizes (`library_config.rs`);
 * this module keeps the last ones used on this device as the starting point
 * of a library without them, and holds the credential only in memory.
 */

// localStorage keeps only non-secret preferences. The OpenCode Go key is
// held in memory here and the library config synchronizer persists it for
// the active library. Native adapters receive it only when a request is sent.

/** The credential of OpenCode Go. */
export interface AiSessionKeys {
  opencodeApiKey: string
}

export type AiKeyField = keyof AiSessionKeys

// Replaced, never mutated: `useSyncExternalStore` compares snapshots.
let sessionKeys: AiSessionKeys = { opencodeApiKey: '' }
const sessionKeyListeners = new Set<() => void>()

export type AiProgressMode = 'minimal' | 'standard' | 'detailed' | 'off'

export interface AiPreferences {
  /**
   * Only at the boundaries (the settings field, the library configuration,
   * the native transport). Redux and localStorage never carry it: without
   * the property, saving the preferences keeps the session credential.
   */
  opencodeApiKey?: string
  opencodeModel: string
  /** Model of the calls with images; empty uses `opencodeModel`. */
  opencodeImageModel?: string
  /** Model of the routing call of each turn; empty uses `opencodeModel`. */
  opencodeRoutingModel?: string
  /** Operations that run without asking for confirmation; Rust keeps only real ones. */
  skipConfirmation?: string[]
  thinkingEnabled: boolean
  thinkingLevel: AiThinkingLevel
  progressMode?: AiProgressMode
  showPlan?: boolean
  showReasoningSummary?: boolean
  editProgressMessage?: boolean
}

export type AiThinkingLevel = 'low' | 'medium' | 'high'

const DEFAULT_AI_PREFERENCES: AiPreferences = {
  opencodeModel: '',
  opencodeImageModel: '',
  opencodeRoutingModel: '',
  skipConfirmation: [],
  thinkingEnabled: true,
  thinkingLevel: 'medium',
  progressMode: 'minimal',
  showPlan: true,
  showReasoningSummary: true,
  editProgressMessage: true,
}

/** Keys of older versions (Ollama's endpoint, key and models): never kept. */
const LEGACY_KEYS = ['provider', 'ollamaUrl', 'apiKey', 'selectedModel', 'imageModel', 'routingModel'] as const

/** The preferences without the credential, as Redux and localStorage keep them. */
export function withoutAiKeys<T extends Partial<AiPreferences>>(value: T): Omit<T, 'opencodeApiKey'> {
  const rest: T = { ...value }
  delete rest.opencodeApiKey
  return rest
}

/** Stored preferences of this device, without the credential. */
export function loadAiPreferences(): AiPreferences {
  try {
    const rawValue = window.localStorage.getItem(AI_SETTINGS_STORAGE_KEY)
    const stored = rawValue ? JSON.parse(rawValue) as Record<string, unknown> | null : null
    if (!stored || typeof stored !== 'object') return { ...DEFAULT_AI_PREFERENCES }
    const legacy = LEGACY_KEYS.some((key) => key in stored)
    const current: Record<string, unknown> = { ...stored }
    LEGACY_KEYS.forEach((key) => { delete current[key] })
    const preferences = withoutAiKeys({ ...DEFAULT_AI_PREFERENCES, ...(current as Partial<AiPreferences>) })
    if (legacy || stored.opencodeApiKey) {
      // A credential or an older version's keys must not stay on disk.
      window.localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(preferences))
    }
    return preferences
  } catch {
    return { ...DEFAULT_AI_PREFERENCES }
  }
}

/**
 * Stores the preferences of this device. The session credential changes
 * only when `value` carries `opencodeApiKey` (an empty one erases it):
 * preferences taken from Redux, without it, keep the credential typed in
 * the settings.
 */
export function saveAiPreferences(value: AiPreferences): void {
  const next = value.opencodeApiKey
  if (next !== undefined && next !== sessionKeys.opencodeApiKey) {
    sessionKeys = { opencodeApiKey: next }
    sessionKeyListeners.forEach((listener) => listener())
  }
  window.localStorage.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(withoutAiKeys(value)))
}

/*
 * An empty credential sent with the library configuration does not erase
 * the stored one (Rust keeps it). The settings ask for it explicitly when
 * the person empties the field; the next configuration write carries it.
 */
let aiKeyClearRequested = false

export function requestAiKeyClear(): void {
  aiKeyClearRequested = true
}

/** The marker that erases the stored credential on the next write; asking resets it. */
export function takeAiKeyClears(): { clearOpencodeApiKey?: true } {
  const markers: { clearOpencodeApiKey?: true } = aiKeyClearRequested ? { clearOpencodeApiKey: true } : {}
  aiKeyClearRequested = false
  return markers
}

export function getSessionAiKeys(): AiSessionKeys {
  return sessionKeys
}

/** Notifies when the session credential changes; for `useSyncExternalStore`. */
export function subscribeSessionAiKeys(listener: () => void): () => void {
  sessionKeyListeners.add(listener)
  return () => {
    sessionKeyListeners.delete(listener)
  }
}

/** Adds the session credential only at the native transport boundary. */
export function resolveAiPreferencesForTransport(value: AiPreferences): AiPreferences {
  return { ...value, opencodeApiKey: value.opencodeApiKey || sessionKeys.opencodeApiKey }
}
