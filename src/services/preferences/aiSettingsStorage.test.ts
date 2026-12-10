import { beforeEach, describe, expect, it } from 'vitest'

import {
  getSessionAiKeys,
  loadAiPreferences,
  requestAiKeyClear,
  resolveAiPreferencesForTransport,
  saveAiPreferences,
  takeAiKeyClears,
  withoutAiKeys,
} from './aiSettingsStorage'

const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    },
  })
})

// The backend normalizes the preferences (`backend-core::library_config`,
// `backend-core::ai_settings`); this storage only caches them on the device.
describe('aiSettingsStorage', () => {
  const preferences = { opencodeModel: 'glm-5.3', thinkingEnabled: true, thinkingLevel: 'medium' } as const

  it('starts from the defaults when nothing is stored', () => {
    expect(loadAiPreferences()).toMatchObject({ thinkingEnabled: true, thinkingLevel: 'medium', opencodeModel: '' })
    expect(loadAiPreferences()).not.toHaveProperty('opencodeApiKey')
  })

  it('keeps the OpenCode Go key out of localStorage while exposing it only to transport resolution', () => {
    saveAiPreferences({ ...preferences, opencodeApiKey: 'fixture-credential' })

    expect(values.get('notia:ai-settings:v1')).not.toContain('fixture-credential')
    expect(loadAiPreferences()).toMatchObject({ opencodeModel: 'glm-5.3' })
    expect(loadAiPreferences()).not.toHaveProperty('opencodeApiKey')
    expect(getSessionAiKeys()).toEqual({ opencodeApiKey: 'fixture-credential' })
    expect(resolveAiPreferencesForTransport({ ...preferences, opencodeApiKey: '' }).opencodeApiKey).toBe('fixture-credential')

    saveAiPreferences({ ...preferences, opencodeApiKey: '' })
    expect(getSessionAiKeys()).toEqual({ opencodeApiKey: '' })
  })

  it('drops the credential and the Ollama keys of older versions from the device', () => {
    values.set('notia:ai-settings:v1', JSON.stringify({
      provider: 'ollama',
      ollamaUrl: 'https://ollama.com',
      apiKey: 'legacy-credential',
      selectedModel: 'qwen3',
      opencodeApiKey: 'stored-credential',
      opencodeModel: 'kimi-k3',
    }))

    const loaded = loadAiPreferences() as unknown as Record<string, unknown>
    expect(loaded).toMatchObject({ opencodeModel: 'kimi-k3' })
    expect(loaded).not.toHaveProperty('opencodeApiKey')
    for (const key of ['provider', 'ollamaUrl', 'apiKey', 'selectedModel']) expect(loaded).not.toHaveProperty(key)
    const stored = values.get('notia:ai-settings:v1') ?? ''
    expect(stored).not.toContain('legacy-credential')
    expect(stored).not.toContain('stored-credential')
    expect(stored).not.toContain('ollama')
  })

  // Settings → IA picks the first model of the list with the preferences
  // of Redux, which never carry the key: that must not erase the key just
  // typed (it did, so the key was lost when the window closed).
  it('keeps the session credential when preferences without it are saved', () => {
    saveAiPreferences({ ...preferences, opencodeApiKey: 'typed-key' })
    saveAiPreferences({ ...withoutAiKeys({ ...preferences, opencodeApiKey: 'typed-key' }), opencodeModel: 'kimi-k3' })
    expect(getSessionAiKeys()).toEqual({ opencodeApiKey: 'typed-key' })
    expect(withoutAiKeys({ ...preferences, opencodeApiKey: 'typed-key' })).not.toHaveProperty('opencodeApiKey')
    // Only an explicit empty key (the person emptied the field, or a library without one) erases it.
    saveAiPreferences({ ...preferences, opencodeApiKey: '' })
    expect(getSessionAiKeys()).toEqual({ opencodeApiKey: '' })
  })

  it('asks to erase the stored credential only once, when the settings request it', () => {
    expect(takeAiKeyClears()).toEqual({})
    requestAiKeyClear()
    expect(takeAiKeyClears()).toEqual({ clearOpencodeApiKey: true })
    expect(takeAiKeyClears()).toEqual({})
  })
})
