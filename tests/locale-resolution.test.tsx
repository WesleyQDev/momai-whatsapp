// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdkLocale = vi.hoisted(() => ({ value: 'pt-BR' as string | null }))

vi.mock('momai:sdk', () => ({
  default: {
    i18n: { getLocale: () => sdkLocale.value },
    media: { url: (_extensionId: string, file: string) => `/extensions/momai-whatsapp/${file}` }
  }
}))

import { useI18n } from '../src/hooks/useI18n'
import {
  WHATSAPP_UNREAD_CUSTOMIZATION,
  translateWidget
} from '../src/widgets/unreadCustomization'

function LocaleProbe() {
  const { locale } = useI18n()
  return <span data-testid="locale">{locale}</span>
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sdkLocale.value = 'pt-BR'
  localStorage.clear()
  delete (window as any).__MOMAI_LOCALE__
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  localStorage.clear()
  delete (window as any).__MOMAI_LOCALE__
})

async function renderProbe(): Promise<string> {
  await act(async () => {
    root.render(<LocaleProbe />)
  })
  return container.querySelector('[data-testid="locale"]')?.textContent ?? ''
}

describe('locale resolution (PG-22)', () => {
  it('prefers sdk.i18n.getLocale() over window/localStorage globals', async () => {
    sdkLocale.value = 'en-US'
    ;(window as any).__MOMAI_LOCALE__ = 'pt-BR'
    localStorage.setItem('momai_locale', 'es')

    expect(await renderProbe()).toBe('en-US')
    expect(translateWidget('widget.unread.limit')).toBe('Max conversations')
  })

  it('normalizes bare "en" from the SDK to en-US instead of falling back to pt-BR', async () => {
    sdkLocale.value = 'en'
    ;(window as any).__MOMAI_LOCALE__ = 'pt-BR'

    expect(await renderProbe()).toBe('en-US')
    expect(translateWidget('widget.unread.customizeTitle')).toBe('Customize unread')
  })

  it('falls back to host globals when the SDK reports no locale', async () => {
    sdkLocale.value = null
    ;(window as any).__MOMAI_LOCALE__ = 'es'

    expect(await renderProbe()).toBe('es')
  })

  it('falls back to the pt-BR dictionary for keys missing in the active locale', () => {
    sdkLocale.value = 'de'
    // A key present in pt-BR exercises the dictionary fallback chain.
    expect(translateWidget('widget.unread.limit')).toBeTruthy()
    expect(translateWidget('widget.unread.limit')).not.toBe('widget.unread.limit')
  })

  it('evaluates the unread customization at read time, not at module load', () => {
    sdkLocale.value = 'pt-BR'
    expect(WHATSAPP_UNREAD_CUSTOMIZATION.title).toBe('Personalizar não lidas')
    expect(WHATSAPP_UNREAD_CUSTOMIZATION.options[0].label).toBe('Máximo de conversas')

    sdkLocale.value = 'en-US'
    expect(WHATSAPP_UNREAD_CUSTOMIZATION.title).toBe('Customize unread')
    expect(WHATSAPP_UNREAD_CUSTOMIZATION.options[0].label).toBe('Max conversations')
  })
})
