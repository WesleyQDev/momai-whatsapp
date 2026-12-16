// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdkMocks = vi.hoisted(() => ({
  apiPost: vi.fn(),
  llmComplete: vi.fn()
}))

vi.mock('momai:sdk', () => ({
  default: {
    api: { post: (...args: unknown[]) => sdkMocks.apiPost(...args) },
    llm: { complete: (...args: unknown[]) => sdkMocks.llmComplete(...args) },
    i18n: { getLocale: () => 'pt-BR' },
    media: { url: (_extensionId: string, file: string) => `/extensions/momai-whatsapp/${file}` }
  }
}))

import WhatsAppNotificationCard from '../src/panel'

const API_BASE = 'http://127.0.0.1:8050'

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.llmComplete.mockReset().mockResolvedValue({ text: '{"suggestions":[]}' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getApiBaseUrl: () => API_BASE,
      getSessionToken: () => 'test-session-token'
    }
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function renderOverlay(conversationHistory: unknown[]) {
  return act(async () => {
    root.render(
      <WhatsAppNotificationCard
        data={{
          contact: 'Lucas',
          contactJid: '5511999999999@s.whatsapp.net',
          isHistoryOverlay: true,
          conversationHistory,
          quickReplies: [],
          onClose: vi.fn()
        }}
      />
    )
  })
}

describe('panel accessibility (UI-07/UI-17/UI-18)', () => {
  it('delete confirmation is a portalized alertdialog with initial focus, Escape and focus restore', async () => {
    await renderOverlay([
      { id: 'msg-1', timestamp: 1000, direction: 'incoming', text: 'Olá tudo bem?', from: 'Lucas' }
    ])
    await flush()

    const msgEl = container.querySelector('[data-msg-id="msg-1"]')!
    await act(async () => {
      msgEl.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 })
      )
    })
    await flush()

    const deleteOption = Array.from(document.body.querySelectorAll('button[role="menuitem"]')).find(
      (btn) => btn.textContent?.includes('Apagar')
    )!
    await act(async () => {
      deleteOption.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const deleteButtonInBar = container.querySelector('button[title="Apagar"]') as HTMLButtonElement
    expect(deleteButtonInBar).not.toBeNull()
    deleteButtonInBar.focus()
    await act(async () => {
      deleteButtonInBar.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const dialog = document.body.querySelector('[role="alertdialog"]') as HTMLElement
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const labelId = dialog.getAttribute('aria-labelledby')
    expect(labelId).toBeTruthy()
    expect(document.getElementById(labelId!)?.textContent).toContain('Deseja apagar a mensagem?')
    // Portalized: rendered outside the panel container, into the overlay root fallback (body).
    expect(container.contains(dialog)).toBe(false)
    // Safe action (Cancel) receives initial focus.
    const cancelButton = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cancelar')
    ) as HTMLButtonElement
    expect(document.activeElement).toBe(cancelButton)

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await flush()

    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull()
    // Focus returns to the button that opened the dialog.
    expect(document.activeElement).toBe(deleteButtonInBar)
  })

  it('renders the image thumbnail as a button that opens a focused preview dialog with keyboard zoom', async () => {
    await renderOverlay([
      {
        id: 'img-1',
        timestamp: 3000,
        direction: 'incoming',
        text: '📷 Foto',
        image: 'photo.jpg',
        from: 'Lucas'
      }
    ])
    await flush()

    const thumbButton = container.querySelector('button.group\\/thumb') as HTMLButtonElement
    expect(thumbButton).not.toBeNull()

    thumbButton.focus()
    await act(async () => {
      thumbButton.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const dialog = container.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).not.toBeNull()
    expect(dialog.contains(document.activeElement)).toBe(true)

    // Keyboard zoom: focus the media area and press "+".
    const mediaArea = dialog.querySelector('[tabindex="0"]') as HTMLElement
    expect(mediaArea).not.toBeNull()
    mediaArea.focus()
    await act(async () => {
      mediaArea.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }))
    })
    await flush()
    expect(dialog.textContent).toContain('125%')

    // Escape closes the preview (panel-level shortcut) and focus returns to the thumbnail.
    await act(async () => {
      mediaArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await flush()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(thumbButton)
  })
})
