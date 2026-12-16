// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdkMocks = vi.hoisted(() => ({
  llmComplete: vi.fn(),
  apiPost: vi.fn()
}))

vi.mock('momai:sdk', () => ({
  default: {
    api: { post: (...args: unknown[]) => sdkMocks.apiPost(...args) },
    llm: { complete: (...args: unknown[]) => sdkMocks.llmComplete(...args) },
    i18n: { getLocale: () => 'pt-BR' },
    media: { url: (_extensionId: string, file: string) => `/extensions/momai-whatsapp/${file}` }
  }
}))

import { useReplySuggestions, type UseReplySuggestionsOptions } from '../src/hooks/useReplySuggestions'

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function Probe(options: UseReplySuggestionsOptions) {
  const { suggestions, loading } = useReplySuggestions(options)
  return (
    <div data-loading={String(loading)} data-suggestions={suggestions.join('|')}>
      {suggestions.join('|')}
    </div>
  )
}

function deferredCompletion() {
  let resolve!: (value: { text: string }) => void
  const promise = new Promise<{ text: string }>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sdkMocks.llmComplete.mockReset()
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('useReplySuggestions contextual cache (UI-10)', () => {
  it('hides previous chat suggestions immediately and ignores the late old response', async () => {
    const first = deferredCompletion()
    const second = deferredCompletion()
    sdkMocks.llmComplete
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const base: UseReplySuggestionsOptions = {
      enabled: true,
      contactName: 'Grupo A',
      contactJid: 'group-a@g.us',
      isGroup: true,
      latestMessage: 'mensagem do grupo',
      history: [{ direction: 'incoming', from: 'Ana', text: 'mensagem do grupo' }],
      language: 'pt-BR'
    }

    await act(async () => {
      root.render(<Probe {...base} />)
    })
    await flush()
    expect((container.firstChild as HTMLElement).getAttribute('data-loading')).toBe('true')

    await act(async () => {
      first.resolve({ text: '{"suggestions":["resposta do grupo"]}' })
    })
    await flush()
    expect(container.textContent).toContain('resposta do grupo')

    // Troca para DM do participante: a sugestão antiga não pode continuar clicável.
    const dm: UseReplySuggestionsOptions = {
      ...base,
      contactName: 'Ana',
      contactJid: '5511999999999@s.whatsapp.net',
      isGroup: false,
      latestMessage: 'mensagem do grupo'
    }
    await act(async () => {
      root.render(<Probe {...dm} />)
    })
    expect(container.textContent).not.toContain('resposta do grupo')
    expect((container.firstChild as HTMLElement).getAttribute('data-loading')).toBe('true')

    await act(async () => {
      second.resolve({ text: '{"suggestions":["resposta da Ana"]}' })
    })
    await flush()
    expect(container.textContent).toContain('resposta da Ana')

    // A resposta atrasada do primeiro pedido não sobrescreve a conversa nova.
    await act(async () => {
      first.resolve({ text: '{"suggestions":["tardia"]}' })
    })
    await flush()
    expect(container.textContent).toContain('resposta da Ana')
    expect(container.textContent).not.toContain('tardia')
  })

  it('keys suggestions by contact name and history tail, not only by JID', async () => {
    const first = deferredCompletion()
    const second = deferredCompletion()
    sdkMocks.llmComplete
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const base: UseReplySuggestionsOptions = {
      enabled: true,
      contactName: 'Ana',
      contactJid: '5511777777777@s.whatsapp.net',
      isGroup: false,
      latestMessage: 'mensagem 1',
      history: [{ direction: 'incoming', from: 'Ana', text: 'mensagem 1' }],
      language: 'pt-BR'
    }
    await act(async () => {
      root.render(<Probe {...base} />)
    })
    await flush()
    await act(async () => {
      first.resolve({ text: '{"suggestions":["primeira"]}' })
    })
    await flush()
    expect(container.textContent).toContain('primeira')

    await act(async () => {
      root.render(
        <Probe
          {...base}
          contactName="Ana Paula"
          latestMessage="mensagem 2"
          history={[{ direction: 'incoming', from: 'Ana Paula', text: 'mensagem 2' }]}
        />
      )
    })
    expect(container.textContent).not.toContain('primeira')
    await act(async () => {
      second.resolve({ text: '{"suggestions":["segunda"]}' })
    })
    await flush()
    expect(container.textContent).toContain('segunda')
  })
})
