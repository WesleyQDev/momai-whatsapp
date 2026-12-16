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
import { PENDING_SHARE_KEY } from '../src/services/share-intent'
import { __emitExtensionEvent, __resetExtensionEvents } from './stubs/momai-events'

const API_BASE = 'http://127.0.0.1:8050'
const JID = '5511999999999@s.whatsapp.net'
const OTHER_JID = '5511888888888@s.whatsapp.net'
const NOW_SEC = Math.floor(Date.now() / 1000)

let container: HTMLDivElement
let root: Root

async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function jsonResponse(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), {
    status: ok ? 200 : 500,
    headers: { 'Content-Type': 'application/json' }
  })
}

function createFetchMock(
  handlers: Record<string, (init?: RequestInit, body?: any) => Promise<Response> | Response>
) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    let body: any = {}
    try {
      body = JSON.parse(String(init?.body || '{}'))
    } catch { }
    const toolName = String(body?.toolName || '')
    const handler = handlers[toolName] || handlers.default
    if (handler) return handler(init, body)
    if (String(url).includes('/command')) return jsonResponse({ ok: true })
    return jsonResponse({ ok: true })
  })
}

function renderCard(data: Record<string, unknown>) {
  return act(async () => {
    root.render(
      <WhatsAppNotificationCard
        data={{
          contact: 'Lucas',
          contactJid: JID,
          isHistoryOverlay: true,
          conversationHistory: [],
          quickReplies: [],
          onClose: vi.fn(),
          ...data
        }}
      />
    )
  })
}

function typeIntoComposer(text: string): HTMLInputElement | null {
  const input = container.querySelector('input[type="text"]') as HTMLInputElement | null
  expect(input).not.toBeNull()
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setter?.call(input!, text)
  input!.dispatchEvent(new Event('input', { bubbles: true }))
  return input
}

async function pressEnter(input: HTMLInputElement): Promise<void> {
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
  })
  await flush()
}

async function openMessageMenu(messageId: string): Promise<HTMLElement> {
  const msgEl = container.querySelector(`[data-msg-id="${messageId}"]`) as HTMLElement | null
  expect(msgEl).not.toBeNull()
  await act(async () => {
    msgEl!.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 120
      })
    )
  })
  await flush()
  return msgEl!
}

function findMenuItem(label: string): HTMLButtonElement | undefined {
  return Array.from(document.body.querySelectorAll('button[role="menuitem"]')).find((btn) =>
    btn.textContent?.includes(label)
  ) as HTMLButtonElement | undefined
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  sessionStorage.clear()
  __resetExtensionEvents()
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: { ok: true } })
  sdkMocks.llmComplete.mockReset().mockResolvedValue({ text: '{"suggestions":[]}' })
  vi.stubGlobal('fetch', createFetchMock({}))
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
  __resetExtensionEvents()
})

describe('UI-01: identidade de mensagem por stanzaId', () => {
  it('apaga apenas a mensagem selecionada mesmo com duas no mesmo timestamp', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        delete_chat_messages: () => jsonResponse({ ok: true })
      })
    )
    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'primeira mensagem', from: 'Lucas' },
        { id: 'B', timestamp: 1000, direction: 'incoming', text: 'segunda mensagem', from: 'Lucas' }
      ]
    })
    await flush()

    await openMessageMenu('A')
    const deleteOption = findMenuItem('Apagar')
    expect(deleteOption).toBeDefined()
    await act(async () => {
      deleteOption!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    // Apenas A ficou selecionada (não a vizinha de mesmo timestamp).
    expect(container.textContent).toContain('1 selecionada')
    const trashButton = container.querySelector('button[title="Apagar"]') as HTMLButtonElement | null
    expect(trashButton).not.toBeNull()
    await act(async () => {
      trashButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(document.body.textContent).toContain('Deseja apagar a mensagem?')
    const deleteForMe = Array.from(document.body.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Apagar para mim')
    )
    expect(deleteForMe).toBeDefined()
    await act(async () => {
      deleteForMe!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(container.querySelector('[data-msg-id="A"]')).toBeNull()
    expect(container.querySelector('[data-msg-id="B"]')).not.toBeNull()
    expect(container.textContent).toContain('segunda mensagem')
    expect(container.textContent).not.toContain('primeira mensagem')
  })
})

describe('UI-02: restauração de draft e citação em falha de envio', () => {
  it('restaura texto e citação quando o worker responde ok=false', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        send_message: () => jsonResponse({ ok: false, error: 'falha simulada' })
      })
    )
    await renderCard({
      conversationHistory: [
        { id: 'orig-1', timestamp: 1000, direction: 'incoming', text: 'pergunta original', from: 'Lucas' }
      ]
    })
    await flush()

    const msgEl = container.querySelector('[data-msg-id="orig-1"]') as HTMLElement | null
    expect(msgEl).not.toBeNull()
    await act(async () => {
      msgEl!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    await flush()
    expect(container.querySelector('.group\\/reply')).not.toBeNull()

    const input = typeIntoComposer('rascunho importante')!
    await flush()
    await pressEnter(input)

    expect((container.querySelector('input[type="text"]') as HTMLInputElement).value).toBe(
      'rascunho importante'
    )
    expect(container.querySelector('.group\\/reply')).not.toBeNull()
    expect(container.textContent).toContain('falha simulada')
  })

  it('restaura texto quando o fetch lança erro de rede', async () => {
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        send_message: () => Promise.reject(new Error('rede caiu'))
      })
    )
    await renderCard({ conversationHistory: [] })
    await flush()

    const input = typeIntoComposer('texto para reenviar')!
    await flush()
    await pressEnter(input)

    expect((container.querySelector('input[type="text"]') as HTMLInputElement).value).toBe(
      'texto para reenviar'
    )
    expect(container.textContent).toContain('rede caiu')
  })
})

describe('UI-04: troca de destinatário reseta composer e recarrega fixadas', () => {
  it('limpa draft/citação e troca pin/star pela chave do novo contato no mesmo mount', async () => {
    localStorage.setItem(`momai_wa_pinned_msgs_${JID}`, JSON.stringify(['id:A']))
    localStorage.setItem(`momai_wa_starred_msgs_${JID}`, JSON.stringify(['id:A']))
    localStorage.setItem(`momai_wa_pinned_msgs_${OTHER_JID}`, JSON.stringify(['id:B2']))

    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'conversa antiga', from: 'Lucas' }
      ]
    })
    await flush()
    expect(container.querySelector('.group\\/pin')).not.toBeNull()

    const input = typeIntoComposer('rascunho da conversa antiga')!
    await flush()
    const msgEl = container.querySelector('[data-msg-id="A"]') as HTMLElement
    await act(async () => {
      msgEl.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    await flush()
    expect(container.querySelector('.group\\/reply')).not.toBeNull()

    await renderCard({
      contact: 'Maria',
      contactJid: OTHER_JID,
      conversationHistory: [
        { id: 'B2', timestamp: 2000, direction: 'incoming', text: 'conversa nova', from: 'Maria' }
      ]
    })
    await flush()

    const newInput = container.querySelector('input[type="text"]') as HTMLInputElement
    expect(newInput.value).toBe('')
    expect(container.querySelector('.group\\/reply')).toBeNull()
    const pinnedBanner = container.querySelector('.group\\/pin')
    expect(pinnedBanner).not.toBeNull()
    expect(pinnedBanner?.textContent).toContain('conversa nova')
  })
})

describe('UI-05: rollback de exclusão preserva mensagens novas e fixadas', () => {
  it('reinsere apenas as mensagens removidas sobre o histórico atual e restaura pin/star', async () => {
    localStorage.setItem(`momai_wa_pinned_msgs_${JID}`, JSON.stringify(['id:A']))
    localStorage.setItem(`momai_wa_starred_msgs_${JID}`, JSON.stringify(['id:A']))

    let resolveDelete!: (response: Response) => void
    const deletePromise = new Promise<Response>((resolve) => {
      resolveDelete = resolve
    })
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        delete_chat_messages: () => deletePromise
      })
    )
    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'mensagem apagada', from: 'Lucas' },
        { id: 'B', timestamp: 2000, direction: 'incoming', text: 'mensagem vizinha', from: 'Lucas' }
      ]
    })
    await flush()
    expect(container.querySelector('.group\\/pin')).not.toBeNull()

    await openMessageMenu('A')
    const deleteOption = findMenuItem('Apagar')
    await act(async () => {
      deleteOption!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    const trashButton = container.querySelector('button[title="Apagar"]') as HTMLButtonElement | null
    expect(trashButton).not.toBeNull()
    await act(async () => {
      trashButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    const deleteForMe = Array.from(document.body.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Apagar para mim')
    )
    expect(deleteForMe).toBeDefined()
    await act(async () => {
      deleteForMe!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    // Mensagem recebida enquanto o delete está em voo.
    await act(async () => {
      __emitExtensionEvent({
        eventType: 'whatsapp_message',
        data: {
          contactJid: JID,
          jid: JID,
          id: 'C',
          direction: 'incoming',
          text: 'mensagem nova durante delete',
          from: 'Lucas',
          timestamp: 3000
        }
      })
    })
    await flush()
    expect(container.textContent).toContain('mensagem nova durante delete')
    expect(container.textContent).not.toContain('mensagem apagada')

    await act(async () => {
      resolveDelete(jsonResponse({ ok: false, error: 'falhou' }))
      await deletePromise
    })
    await flush()

    expect(container.querySelector('[data-msg-id="A"]')).not.toBeNull()
    expect(container.textContent).toContain('mensagem apagada')
    expect(container.textContent).toContain('mensagem vizinha')
    expect(container.textContent).toContain('mensagem nova durante delete')
    expect(container.querySelector('.group\\/pin')).not.toBeNull()
    const starred = JSON.parse(localStorage.getItem(`momai_wa_starred_msgs_${JID}`) || '[]')
    expect(starred).toContain('id:A')
  })
})

describe('UI-12: cancelamento de envio de voz', () => {
  it('aborta o fetch de send_message quando o evento de voz dá timeout', async () => {
    let sendSignal: AbortSignal | undefined
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        send_message: (init) =>
          new Promise<Response>((_resolve, reject) => {
            sendSignal = init?.signal || undefined
            sendSignal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            )
          })
      })
    )
    await renderCard({ conversationHistory: [] })
    await flush()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'voice_response',
        data: { contactJid: JID, status: 'complete', text: 'enviar por voz' }
      })
    })
    await flush()
    expect(sendSignal).toBeDefined()
    expect(sendSignal?.aborted).toBe(false)

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'voice_response',
        data: { contactJid: JID, status: 'timeout' }
      })
    })
    await flush()

    expect(sendSignal?.aborted).toBe(true)
  })
})

describe('UI-13: reação com rollback e filtro de eventos de status/reação', () => {
  it('reverte a reação otimista quando o worker rejeita o envio', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { })
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        panel_send_reaction: () => jsonResponse({ ok: false, error: 'rejeitada' })
      })
    )
    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'reagir aqui', from: 'Lucas' }
      ]
    })
    await flush()

    await openMessageMenu('A')
    const reactOption = findMenuItem('Reagir')
    expect(reactOption).toBeDefined()
    await act(async () => {
      reactOption!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const quickReaction = document.body.querySelector(
      'button[aria-label="👍"]'
    ) as HTMLButtonElement | null
    expect(quickReaction).not.toBeNull()
    await act(async () => {
      quickReaction!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(container.querySelector('button[title="Reações"]')).toBeNull()
    errorSpy.mockRestore()
  })

  it('ignora reação de outra conversa e aceita reação da conversa atual', async () => {
    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'reagir aqui', from: 'Lucas' }
      ]
    })
    await flush()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'message_reaction',
        data: { jid: OTHER_JID, messageId: 'A', emoji: '❤️', fromMe: false }
      })
    })
    await flush()
    expect(container.querySelector('button[title="Reações"]')).toBeNull()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'message_reaction',
        data: { jid: JID, messageId: 'A', emoji: '❤️', fromMe: false }
      })
    })
    await flush()
    const badge = container.querySelector('button[title="Reações"]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toContain('❤️')
  })

  it('ignora message_status de outra conversa e exige id exato (sem sufixo)', async () => {
    await renderCard({
      conversationHistory: [
        {
          id: 'STATUS-1',
          timestamp: NOW_SEC,
          direction: 'outgoing',
          text: 'minha mensagem',
          status: 2
        }
      ]
    })
    await flush()
    expect(container.querySelector('span[title="Enviada"]')).not.toBeNull()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'message_status',
        data: { jid: OTHER_JID, id: 'STATUS-1', status: 4 }
      })
    })
    await flush()
    expect(container.querySelector('span[title="Enviada"]')).not.toBeNull()
    expect(container.querySelector('span[title="Lida"]')).toBeNull()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'message_status',
        data: { jid: JID, id: 'LONG-STATUS-1', status: 4 }
      })
    })
    await flush()
    expect(container.querySelector('span[title="Enviada"]')).not.toBeNull()

    await act(async () => {
      __emitExtensionEvent({
        eventType: 'message_status',
        data: { jid: JID, id: 'STATUS-1', status: 4 }
      })
    })
    await flush()
    expect(container.querySelector('span[title="Lida"]')).not.toBeNull()
  })
})

describe('UI-15: feedback de cópia/encaminhamento em falha do clipboard', () => {
  it('mostra erro e não grava share pendente quando o clipboard nega', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
    })
    ;(document as any).execCommand = vi.fn().mockReturnValue(false)

    await renderCard({
      conversationHistory: [
        { id: 'A', timestamp: 1000, direction: 'incoming', text: 'texto para copiar', from: 'Lucas' }
      ]
    })
    await flush()

    await openMessageMenu('A')
    const copyOption = findMenuItem('Copiar')
    expect(copyOption).toBeDefined()
    await act(async () => {
      copyOption!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(container.textContent).toContain('Não foi possível copiar')
    expect(container.textContent).not.toContain('Copiado para')

    await openMessageMenu('A')
    const forwardOption = findMenuItem('Encaminhar')
    expect(forwardOption).toBeDefined()
    await act(async () => {
      forwardOption!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()
    expect(container.textContent).toContain('Não foi possível copiar')
    expect(container.textContent).not.toContain('Pronto para encaminhar')
  })
})

describe('UI-25: player de áudio reseta estado ao trocar src', () => {
  it('zera tempo/duração exibidos quando a mídia muda', async () => {
    await renderCard({
      conversationHistory: [
        { id: 'AUD-1', timestamp: 1000, direction: 'incoming', text: '🎙️ Áudio', audio: 'one.ogg' }
      ]
    })
    await flush()

    expect(container.textContent).toContain('0:00')
    await renderCard({
      conversationHistory: [
        { id: 'AUD-2', timestamp: 2000, direction: 'incoming', text: '🎙️ Áudio', audio: 'two.ogg' }
      ]
    })
    await flush()
    expect(container.textContent).toContain('0:00')
  })
})
