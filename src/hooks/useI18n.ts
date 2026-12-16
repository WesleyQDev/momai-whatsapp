/**
 * Extension-local i18n hook for MomAI WhatsApp.
 *
 * Reads the extension's locale files from `locales/` directory and
 * syncs with the host app's locale via `sdk.i18n.getLocale()`.
 * Falls back to `pt-BR` when the requested locale is not available.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import sdk from 'momai:sdk'

import ptBR from '../../locales/pt-BR.json'
import enUS from '../../locales/en-US.json'
import es from '../../locales/es.json'
import fr from '../../locales/fr.json'
import de from '../../locales/de.json'
import it from '../../locales/it.json'

const dictionaries: Record<string, Record<string, unknown>> = {
  'pt-BR': ptBR,
  'en-US': enUS,
  es,
  fr,
  de,
  it
}

const DEFAULT_LOCALE = 'pt-BR'

export function normalizeLocale(value?: string | null): string {
  if (!value || typeof value !== 'string') return DEFAULT_LOCALE
  if (value in dictionaries) return value
  if (value === 'en') return 'en-US'
  if (value === 'pt') return 'pt-BR'
  const lower = value.toLowerCase()
  if (lower.startsWith('pt')) return 'pt-BR'
  if (lower.startsWith('en')) return 'en-US'
  if (lower.startsWith('es')) return 'es'
  if (lower.startsWith('fr')) return 'fr'
  if (lower.startsWith('de')) return 'de'
  if (lower.startsWith('it')) return 'it'
  return DEFAULT_LOCALE
}

export function getNestedValue(obj: unknown, path: string): string | undefined {
  if (!path || typeof path !== 'string') return undefined
  const parts = path.split('.')
  let current: unknown = obj
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return typeof current === 'string' ? current : undefined
}

/** Host locale via the SDK bridge — the primary source promised above. */
export function getSdkLocale(): string | null {
  try {
    const value = (sdk as any)?.i18n?.getLocale?.()
    return typeof value === 'string' && value ? value : null
  } catch {
    return null
  }
}

function readGlobalLocale(): string | null {
  try {
    const value = (window as any).__MOMAI_LOCALE__ || localStorage.getItem('momai_locale')
    return typeof value === 'string' && value ? value : null
  } catch {
    return null
  }
}

/**
 * Single locale resolution shared by the hook and synchronous consumers
 * (widget customization): SDK first, host globals/storage as fallback,
 * always normalized to a bundled dictionary.
 */
export function resolveLocale(): string {
  return normalizeLocale(getSdkLocale() || readGlobalLocale())
}

export function useI18n() {
  const [locale, setLocaleState] = useState<string>(() => resolveLocale())

  useEffect(() => {
    const handler = (event: Event) => {
      const customEvent = event as CustomEvent<{ locale: string }>
      const detailLocale = customEvent?.detail?.locale
      setLocaleState(detailLocale ? normalizeLocale(detailLocale) : resolveLocale())
    }

    // The SDK bridge may only answer after the first render; re-resolve once
    // on mount so a late host locale still wins over the globals fallback.
    setLocaleState((prev) => {
      const next = resolveLocale()
      return next === prev ? prev : next
    })

    window.addEventListener('momai:locale-changed', handler)

    const storageHandler = (e: StorageEvent) => {
      if (e.key === 'momai_locale' && e.newValue) {
        setLocaleState(normalizeLocale(e.newValue))
      }
    }
    window.addEventListener('storage', storageHandler)

    return () => {
      window.removeEventListener('momai:locale-changed', handler)
      window.removeEventListener('storage', storageHandler)
    }
  }, [])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>): string => {
      if (!key || typeof key !== 'string') return ''
      const dict = dictionaries[locale] || dictionaries[DEFAULT_LOCALE]
      let text = getNestedValue(dict, key) ?? getNestedValue(dictionaries[DEFAULT_LOCALE], key) ?? key
      if (vars && typeof text === 'string') {
        for (const [varKey, varValue] of Object.entries(vars)) {
          text = text.replaceAll(`{{${varKey}}}`, String(varValue))
        }
      }
      return text
    },
    [locale]
  )

  return useMemo(() => ({ locale, t }), [locale, t])
}
