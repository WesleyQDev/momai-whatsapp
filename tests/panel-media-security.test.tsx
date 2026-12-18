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

async function renderOverlay(
  conversationHistory: unknown[],
  extraData: Record<string, unknown> = {}
): Promise<void> {
  await act(async () => {
    root.render(
      <WhatsAppNotificationCard
        data={{
          contact: 'Lucas',
          contactJid: '5511999999999@s.whatsapp.net',
          isHistoryOverlay: true,
          conversationHistory,
          quickReplies: [],
          onClose: vi.fn(),
          ...extraData
        }}
      />
    )
  })
  await flush()
}

function mediaSources(): string[] {
  return Array.from(container.querySelectorAll('img, video, audio'))
    .map((el) => el.getAttribute('src') || '')
    .filter(Boolean)
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.llmComplete.mockReset().mockResolvedValue({ text: '{"suggestions":[]}' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, history: [] }), {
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

describe('panel media URL allowlist (UI-08)', () => {
  it('never loads file:, data: or arbitrary http(s) media from history messages', async () => {
    await renderOverlay([
      {
        id: 'm1',
        timestamp: 1000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'foto',
        image: 'file:///etc/passwd'
      },
      {
        id: 'm2',
        timestamp: 2000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'video',
        video: 'data:video/mp4;base64,AAAA'
      },
      {
        id: 'm3',
        timestamp: 3000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'sticker',
        sticker: 'https://tracker.example/sticker.webp'
      },
      {
        id: 'm4',
        timestamp: 4000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'audio',
        audio: 'http://127.0.0.1:8050/private.wav'
      },
      {
        id: 'm5',
        timestamp: 5000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'gif',
        gif: 'https://evil.example/a.gif'
      },
      {
        id: 'm6',
        timestamp: 6000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'https://evil.example/b.gif'
      }
    ])

    for (const src of mediaSources()) {
      expect(src).not.toMatch(/^(file:|data:|blob:)/i)
      expect(src).not.toContain('tracker.example')
      expect(src).not.toContain('evil.example')
      expect(src).not.toContain('private.wav')
    }
    // The unsafe gif field/text must not render a GifThumbnail image/video.
    expect(container.querySelectorAll('img, video, audio')).toHaveLength(0)
  })

  it('renders worker media through sdk.media.url and allowlisted external GIFs', async () => {
    await renderOverlay([
      {
        id: 'safe-1',
        timestamp: 1000,
        direction: 'incoming',
        from: 'Lucas',
        text: '',
        image: 'photo.jpg'
      },
      {
        id: 'safe-2',
        timestamp: 2000,
        direction: 'incoming',
        from: 'Lucas',
        text: 'gif',
        gif: 'https://media.giphy.com/media/abc/giphy.gif'
      }
    ])

    const sources = mediaSources()
    expect(sources).toContain(`${API_BASE}/extensions/momai-whatsapp/images/photo.jpg`)
    expect(sources).toContain('https://media.giphy.com/media/abc/giphy.gif')
  })

  it('applies the same media allowlist in notification mode', async () => {
    await renderOverlay([], {
      isHistoryOverlay: false,
      message: 'foto',
      image: 'file:///etc/passwd'
    })

    expect(container.querySelectorAll('img, video, audio')).toHaveLength(0)

    await renderOverlay([], {
      isHistoryOverlay: false,
      message: 'foto',
      image: 'photo.jpg'
    })

    expect(mediaSources()).toContain(`${API_BASE}/extensions/momai-whatsapp/images/photo.jpg`)
  })

  it('uses extension-owned hover classes instead of host-scanned group variants', async () => {
    await renderOverlay([
      {
        id: 'hover-1',
        timestamp: 1000,
        direction: 'outgoing',
        text: 'mensagem'
      }
    ])

    const reaction = container.querySelector('button[title="Reagir com emoji"]') as HTMLElement | null
    expect(reaction).not.toBeNull()
    expect(reaction!.className).toContain('wa-hover-action')
    expect(reaction!.className).not.toContain('group-hover/')
    expect(reaction!.style.opacity).toBe('')
    expect(reaction!.closest('.wa-hover-group')).not.toBeNull()

    const options = container.querySelector('button[title="Opções da mensagem"]') as HTMLElement | null
    expect(options).not.toBeNull()
    expect(options!.className).toContain('wa-hover-action')
    expect(options!.className).not.toContain('group-hover/')
    expect(options!.style.opacity).toBe('')
  })

  it('keeps the reaction action reachable in notification bubbles', async () => {
    await renderOverlay(
      [
        {
          id: 'hover-notif-1',
          timestamp: 1000,
          direction: 'incoming',
          from: 'Lucas',
          text: 'nova mensagem'
        }
      ],
      { isHistoryOverlay: false }
    )

    const reaction = container.querySelector('button[title="Reagir com emoji"]') as HTMLElement | null
    expect(reaction).not.toBeNull()
    expect(reaction!.className).toContain('wa-hover-action')
    expect(reaction!.className).not.toContain('group-hover/notifrow')
    expect(reaction!.closest('.wa-hover-group')).not.toBeNull()
  })
})
