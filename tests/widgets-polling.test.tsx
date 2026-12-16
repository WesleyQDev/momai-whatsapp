// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const postMock = vi.hoisted(() => vi.fn())

vi.mock('momai:sdk', () => ({
  default: {
    API_URL: 'http://127.0.0.1:8050',
    i18n: { getLocale: () => 'pt-BR' },
    media: { url: (extensionId: string, file: string) => `/extensions/${extensionId}/${file}` },
    api: {
      post: (...args: unknown[]) => (postMock as (...a: unknown[]) => unknown)(...args)
    }
  }
}))

import {
  WIDGET_HISTORY_POLL_MS,
  fetchWidgetHistory,
  resetWidgetApiCache
} from '../src/widgets/services/widgetApi'
import { useUnreadWidget } from '../src/widgets/hooks/useUnreadWidget'
import { __resetExtensionEvents } from './stubs/momai-events'

const NOW = 1758036670

function historyCalls(): number {
  return postMock.mock.calls.filter((call) => call[1]?.toolName === 'get_history').length
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  __resetExtensionEvents()
  resetWidgetApiCache()
  postMock.mockReset()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getApiBaseUrl: () => 'http://127.0.0.1:8050',
      getSessionToken: () => 'test-session-token'
    }
  })
  postMock.mockImplementation(async (_path: unknown, body: any) => {
    if (body?.toolName === 'get_stats') return { data: { connected: true, totalMessages: 2 } }
    if (body?.toolName === 'get_history') {
      return {
        data: {
          history: [
            {
              jid: '5511999999999@s.whatsapp.net',
              from: 'João',
              text: 'oi',
              timestamp: NOW,
              direction: 'incoming',
              profilePicUrl: 'https://example.com/joao.jpg'
            }
          ]
        }
      }
    }
    if (body?.toolName === 'get_avatars') return { data: { avatars: {} } }
    return { data: {} }
  })
})

afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(document, 'hidden', { configurable: true, value: false })
})

describe('widget shared loading and polling', () => {
  it('coalesces concurrent widget history loads into one request', async () => {
    const [unread, last] = await Promise.all([
      fetchWidgetHistory(20, { force: true }),
      fetchWidgetHistory(5, { force: true })
    ])
    expect(historyCalls()).toBe(1)
    expect(unread).toHaveLength(1)
    expect(last).toHaveLength(1)

    await fetchWidgetHistory(5)
    expect(historyCalls()).toBe(1)

    resetWidgetApiCache()
    await fetchWidgetHistory(5, { force: true })
    expect(historyCalls()).toBe(2)
  })

  it('pauses polling while hidden, refreshes when visible and stops on unmount', async () => {
    vi.useFakeTimers()
    let hidden = true
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden
    })

    let latest: ReturnType<typeof useUnreadWidget> | null = null
    function Harness() {
      latest = useUnreadWidget(3)
      return null
    }

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root: Root = createRoot(container)
    await act(async () => {
      root.render(<Harness />)
    })
    await flush()
    expect(latest).not.toBeNull()
    expect(historyCalls()).toBe(1)

    await act(async () => {
      vi.advanceTimersByTime(WIDGET_HISTORY_POLL_MS)
    })
    await flush()
    expect(historyCalls()).toBe(1)

    hidden = false
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await flush()
    expect(historyCalls()).toBe(2)

    await act(async () => {
      root.unmount()
    })
    await act(async () => {
      vi.advanceTimersByTime(WIDGET_HISTORY_POLL_MS * 3)
    })
    await flush()
    expect(historyCalls()).toBe(2)
    container.remove()
  })
})
