// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ContactAvatar from '../src/components/ContactAvatar'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getApiBaseUrl: () => 'http://127.0.0.1:8050',
      getSessionToken: () => 'session-token'
    }
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('ContactAvatar URL allowlist', () => {
  it('renders allowlisted WhatsApp avatars', async () => {
    await act(async () => {
      root.render(
        <ContactAvatar src="https://pps.whatsapp.net/avatar.jpg" name="Ana Silva" id="1@s.whatsapp.net" />
      )
    })
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toBe('https://pps.whatsapp.net/avatar.jpg')
  })

  it('falls back to initials instead of loading an arbitrary remote or local URL', async () => {
    await act(async () => {
      root.render(
        <ContactAvatar src="https://example.com/tracker.jpg" name="Ana Silva" id="1@s.whatsapp.net" />
      )
    })
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('AS')

    await act(async () => {
      root.render(
        <ContactAvatar src="file:///C:/secret.jpg" name="Ana Silva" id="1@s.whatsapp.net" />
      )
    })
    expect(container.querySelector('img')).toBeNull()
  })
})
