import ptBR from '../../locales/pt-BR.json'
import enUS from '../../locales/en-US.json'
import es from '../../locales/es.json'
import fr from '../../locales/fr.json'
import de from '../../locales/de.json'
import it from '../../locales/it.json'
import { getNestedValue, resolveLocale } from '../hooks/useI18n'

export const DEFAULT_UNREAD_LIMIT = 3

export const UNREAD_LIMIT_CHOICES = ['2', '3', '5']

const DICTIONARIES: Record<string, Record<string, unknown>> = {
  'pt-BR': ptBR as Record<string, unknown>,
  'en-US': enUS as Record<string, unknown>,
  es: es as Record<string, unknown>,
  fr: fr as Record<string, unknown>,
  de: de as Record<string, unknown>,
  it: it as Record<string, unknown>
}

// Synchronous lookup for the module-level customization static, which cannot
// call the i18n hook. Shares the hook's locale resolution (SDK first, then
// host globals, normalized — so `en` resolves to en-US instead of pt-BR) and
// the pt-BR dictionary fallback, then falls back to the key itself.
export function translateWidget(key: string): string {
  const locale = resolveLocale()
  return (
    getNestedValue(DICTIONARIES[locale], key) ??
    getNestedValue(DICTIONARIES['pt-BR'], key) ??
    key
  )
}

export function resolveUnreadLimit(config?: Record<string, unknown> | null): number {
  const raw = (config as { limit?: number | string } | undefined)?.limit
  const parsed = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_UNREAD_LIMIT
  return Math.floor(parsed)
}

export function isUnreadConfigCustomized(config?: Record<string, unknown> | null): boolean {
  const raw = (config as { limit?: number | string } | undefined)?.limit
  if (raw === undefined || raw === null || raw === '') return false
  return Number(raw) !== DEFAULT_UNREAD_LIMIT
}

// Title/labels are getters so the customization is evaluated at use (when
// the host opens the dialog), not frozen at module load — a locale change
// after import is reflected on the next read.
export const WHATSAPP_UNREAD_CUSTOMIZATION = {
  isCustomized: (config?: Record<string, unknown>) => isUnreadConfigCustomized(config),
  get title(): string {
    return translateWidget('widget.unread.customizeTitle')
  },
  defaults: {},
  get options() {
    return [
      {
        key: 'limit',
        kind: 'select',
        label: translateWidget('widget.unread.limit'),
        options: UNREAD_LIMIT_CHOICES.map((value) => ({ value, label: value }))
      }
    ]
  }
}
