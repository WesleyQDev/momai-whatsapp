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
    i18n: { getLocale: () => 'pt-BR' }
  }
}))

import { useReplySuggestions } from '../src/hooks/useReplySuggestions'

let container: HTMLDivElement
let root: Root

function Harness({ latest = 'Qual o hor├írio?' }: { latest?: string }) {
  const { suggestions, loading } = useReplySuggestions({
    contactName: 'Ana',
    contactJid: '5511999@s.whatsapp.net',
    latestMessage: latest,
    history: [{ direction: 'incoming', text: latest }],
    language: 'pt-BR',
    fallback: ['Fallback um', 'Fallback dois']
  })
  return (
    <div data-loading={String(loading)} data-testid="state">
      {suggestions.join('|')}
    </div>
  )
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.llmComplete.mockReset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.useRealTimers()
})

describe('useReplySuggestions', () => {
  it('keeps the placeholder until AI resolves and never swaps fallback first', async () => {
    let resolveComplete!: (value: { text: string }) => void
    sdkMocks.llmComplete.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveComplete = resolve
        })
    )

    await act(async () => {
      root.render(<Harness />)
    })
    const state = () => container.querySelector('[data-testid="state"]') as HTMLDivElement
    expect(state().textContent).toBe('')
    expect(state().dataset.loading).toBe('true')

    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(state().textContent).toBe('')
    expect(state().dataset.loading).toBe('true')

    await act(async () => {
      resolveComplete({ text: '{"suggestions":["Pode ser ├ás 14h?","Confirmo ├ás 14h."]}' })
      await Promise.resolve()
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(state().textContent).toBe('Pode ser ├ás 14h?|Confirmo ├ás 14h.')
    expect(state().dataset.loading).toBe('false')
  })

  it('shows fallback chips only after the model call fails', async () => {
    sdkMocks.llmComplete.mockRejectedValue(new Error('offline'))
    await act(async () => {
      root.render(<Harness latest="Pode confirmar?" />)
    })
    await act(async () => {
      await vi.runAllTimersAsync()
    })
    const state = () => container.querySelector('[data-testid="state"]') as HTMLDivElement
    expect(state().textContent).toBe('Fallback um|Fallback dois')
    expect(state().dataset.loading).toBe('false')
  })
})
