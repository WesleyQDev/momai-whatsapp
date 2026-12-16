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
const JID = '5511999999999@s.whatsapp.net'
const NOW_SEC = Math.floor(Date.now() / 1000)

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function composer(): HTMLInputElement | null {
  return container.querySelector('input[type="text"]')
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === text
  ) as HTMLButtonElement | undefined
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.llmComplete.mockReset().mockResolvedValue({ text: '{"text":"Olá, tudo bem?"}' })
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

describe('WhatsApp AI writing assistant', () => {
  it('fixes the draft, shows the before/after diff and lets the user apply or undo', async () => {
    await act(async () => {
      root.render(
        <WhatsAppNotificationCard
          data={{
            contact: 'Ana',
            contactJid: JID,
            isHistoryOverlay: true,
            conversationHistory: [
              { id: 'in-1', direction: 'incoming', text: 'Vamos almoçar?', timestamp: NOW_SEC - 60, from: 'Ana' }
            ],
            initialDraft: 'ola tudo bem',
            quickReplies: [],
            onClose: vi.fn()
          }}
        />
      )
    })
    await flush()
    expect(composer()?.value).toBe('ola tudo bem')

    const sparkles = container.querySelector(
      'button[aria-label="Ajustar com IA"]'
    ) as HTMLButtonElement | null
    expect(sparkles).not.toBeNull()
    await act(async () => {
      sparkles!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(container.textContent).toContain('Ajustar mensagem')

    const fix = buttonByText('Corrigir')
    expect(fix).toBeDefined()
    await act(async () => {
      fix!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(sdkMocks.llmComplete).toHaveBeenCalledTimes(1)
    const call = sdkMocks.llmComplete.mock.calls[0][0]
    expect(call.user).toContain('<mensagem>\nola tudo bem\n</mensagem>')
    expect(call.user).toContain('Corrija apenas erros')
    expect(container.textContent).toContain('Original')
    expect(container.textContent).toContain('Sugestão')
    expect(container.textContent).toContain('Olá, tudo bem?')
    expect(container.textContent).toContain('ola tudo bem')

    const apply = buttonByText('Usar sugestão')
    expect(apply).toBeDefined()
    await act(async () => {
      apply!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(composer()?.value).toBe('Olá, tudo bem?')
    expect(container.textContent).toContain('Sugestão aplicada')

    const undo = buttonByText('Desfazer')
    expect(undo).toBeDefined()
    await act(async () => {
      undo!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(composer()?.value).toBe('ola tudo bem')
  })

  it('supports a custom instruction typed by the user', async () => {
    await act(async () => {
      root.render(
        <WhatsAppNotificationCard
          data={{
            contact: 'Ana',
            contactJid: JID,
            isHistoryOverlay: true,
            conversationHistory: [],
            initialDraft: 'manda o link',
            quickReplies: [],
            onClose: vi.fn()
          }}
        />
      )
    })
    await flush()

    const sparkles = container.querySelector(
      'button[aria-label="Ajustar com IA"]'
    ) as HTMLButtonElement
    await act(async () => {
      sparkles.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const instructionInput = container.querySelector(
      'input[aria-label="Ex.: deixe mais educado"]'
    ) as HTMLInputElement | null
    expect(instructionInput).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set
      setter?.call(instructionInput, 'Deixe mais educado')
      instructionInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await flush()
    const form = instructionInput!.closest('form') as HTMLFormElement
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    await flush()

    expect(sdkMocks.llmComplete).toHaveBeenCalledTimes(1)
    expect(sdkMocks.llmComplete.mock.calls[0][0].user).toContain(
      '<instrucao>\nDeixe mais educado\n</instrucao>'
    )
  })

  it('closes the panel without sending when Escape is pressed', async () => {
    await act(async () => {
      root.render(
        <WhatsAppNotificationCard
          data={{
            contact: 'Ana',
            contactJid: JID,
            isHistoryOverlay: true,
            conversationHistory: [],
            initialDraft: 'oi',
            quickReplies: [],
            onClose: vi.fn()
          }}
        />
      )
    })
    await flush()
    const sparkles = container.querySelector(
      'button[aria-label="Ajustar com IA"]'
    ) as HTMLButtonElement
    await act(async () => {
      sparkles.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(container.textContent).toContain('Ajustar mensagem')

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    await flush()
    expect(container.textContent).not.toContain('Ajustar mensagem')
    expect(sdkMocks.llmComplete).not.toHaveBeenCalled()
  })
})
