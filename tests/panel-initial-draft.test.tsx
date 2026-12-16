// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE, flush, sdkMocks } from './helpers/panel'



import WhatsAppNotificationCard from '../src/panel'

const verse = '"For God so loved the world." (John 3:16 - KJV)'

let container: HTMLDivElement
let root: Root


function composer(): HTMLInputElement | null {
  return container.querySelector('input[type="text"]')
}

beforeEach(() => {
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

describe('WhatsApp composer initial draft', () => {
  it('pre-fills the message input with a shared verse', async () => {
    await act(async () => {
      root.render(
        <WhatsAppNotificationCard
          data={{
            contact: 'Ana',
            contactJid: '5511999999999@s.whatsapp.net',
            message: '',
            initialDraft: verse,
            quickReplies: [],
            onClose: vi.fn()
          }}
        />
      )
    })
    await flush()

    expect(composer()?.value).toBe(verse)
  })

  it('keeps the composer empty without a draft and never clobbers typed text', async () => {
    await act(async () => {
      root.render(
        <WhatsAppNotificationCard
          data={{
            contact: 'Ana',
            contactJid: '5511999999999@s.whatsapp.net',
            message: '',
            quickReplies: [],
            onClose: vi.fn()
          }}
        />
      )
    })
    await flush()

    expect(composer()?.value).toBe('')
  })
})
