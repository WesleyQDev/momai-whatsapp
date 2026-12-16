// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const overlay = vi.hoisted(() => ({ root: null as HTMLElement | null }))

vi.mock('momai:sdk', () => ({
  default: {
    ui: { overlayRoot: () => overlay.root },
    i18n: { getLocale: () => 'pt-BR' },
    media: { url: (_extensionId: string, file: string) => `/extensions/momai-whatsapp/${file}` }
  }
}))

import ReactionPicker from '../src/components/ReactionPicker'
import MediaPicker from '../src/components/MediaPicker'
import MonitoringDropdown from '../src/components/MonitoringDropdown'
import { QuotedMessage } from '../src/components/QuotedMessage'
import { EMOJI_CATEGORIES } from '../src/data/emojis'

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function click(el: Element | null | undefined): void {
  el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  overlay.root = null
  localStorage.clear()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  overlay.root?.remove()
  overlay.root = null
  document.querySelectorAll('[role="dialog"]').forEach((el) => el.remove())
})

describe('ReactionPicker accessibility and portal (PG-20/PG-23/UI-16/UI-18)', () => {
  it('portals into document.body when the host provides no overlay root', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <ReactionPicker x={10} y={10} onSelectReaction={vi.fn()} onClose={onClose} />
      )
    })
    await flush()

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog).not.toBeNull()
    expect(dialog.parentElement).toBe(document.body)
    expect(dialog.getAttribute('aria-modal')).toBe('false')
    // Focus moves into the dialog on open.
    expect(dialog.contains(document.activeElement)).toBe(true)

    const expand = dialog.querySelector('button[aria-expanded]') as HTMLButtonElement
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      click(expand)
    })
    await flush()
    expect(expand.getAttribute('aria-expanded')).toBe('true')

    // Only the active category is mounted, not the full catalog.
    const total = EMOJI_CATEGORIES.reduce((sum, c) => sum + c.emojis.length, 0)
    const emojiButtons = dialog.querySelectorAll('button[aria-label]')
    expect(emojiButtons.length).toBeLessThan(total)
  })

  it('portals into sdk.ui.overlayRoot() when the host provides one', async () => {
    const hostRoot = document.createElement('div')
    hostRoot.id = 'host-overlay-root'
    document.body.appendChild(hostRoot)
    overlay.root = hostRoot

    await act(async () => {
      root.render(
        <ReactionPicker x={10} y={10} onSelectReaction={vi.fn()} onClose={vi.fn()} />
      )
    })
    await flush()

    const dialog = hostRoot.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
  })

  it('closes on Escape', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        <ReactionPicker x={10} y={10} onSelectReaction={vi.fn()} onClose={onClose} />
      )
    })
    // Outside-click/Escape listeners attach after a short delay.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
    })

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await flush()
    expect(onClose).toHaveBeenCalled()
  })
})

describe('MediaPicker sticker and emoji rendering (PG-20/UI-16)', () => {
  function renderPicker(overrides: Partial<React.ComponentProps<typeof MediaPicker>> = {}) {
    return act(async () => {
      root.render(
        <MediaPicker
          onSelectEmoji={vi.fn()}
          onSelectGif={vi.fn()}
          onSelectSticker={vi.fn()}
          onClose={vi.fn()}
          getStickerUrl={(f) => `/stickers/${f}`}
          stickers={['cat.webp']}
          {...overrides}
        />
      )
    })
  }

  it('mounts only the active emoji category', async () => {
    await renderPicker()
    await flush()

    const smileys = EMOJI_CATEGORIES[0]
    const food = EMOJI_CATEGORIES.find((c) => c.id === 'food')!
    const texts = () => Array.from(container.querySelectorAll('button')).map((b) => b.textContent)

    expect(texts()).toContain(smileys.emojis[0].emoji)
    expect(texts()).not.toContain(food.emojis[0].emoji)

    const foodTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === food.name
    )!
    await act(async () => {
      click(foodTab)
    })
    await flush()

    expect(texts()).toContain(food.emojis[0].emoji)
    expect(texts()).not.toContain(smileys.emojis[0].emoji)
  })

  it('renders each sticker as a real button with a sibling favorite toggle', async () => {
    const onSelectSticker = vi.fn()
    const onClose = vi.fn()
    await renderPicker({ onSelectSticker, onClose })
    await flush()

    const stickerTab = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Sticker')
    )!
    await act(async () => {
      click(stickerTab)
    })
    await flush()

    const sendButton = container.querySelector('button[aria-label="Enviar figurinha"]') as HTMLButtonElement
    expect(sendButton).not.toBeNull()
    expect(sendButton.tagName).toBe('BUTTON')

    const favButton = container.querySelector('button[aria-pressed]') as HTMLButtonElement
    expect(favButton).not.toBeNull()
    expect(favButton.getAttribute('aria-pressed')).toBe('false')
    await act(async () => {
      click(favButton)
    })
    await flush()
    expect(favButton.getAttribute('aria-pressed')).toBe('true')
    expect(onSelectSticker).not.toHaveBeenCalled()

    await act(async () => {
      click(sendButton)
    })
    await flush()
    expect(onSelectSticker).toHaveBeenCalledWith('cat.webp')
    expect(onClose).toHaveBeenCalled()
  })
})

describe('MonitoringDropdown menu semantics (UI-18)', () => {
  it('exposes aria-haspopup/expanded, focuses the first item, closes on Escape and restores focus', async () => {
    const onToggle = vi.fn()
    await act(async () => {
      root.render(<MonitoringDropdown id="chat-1" monitoring={false} onToggle={onToggle} />)
    })
    await flush()

    const trigger = container.querySelector('button') as HTMLButtonElement
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    await act(async () => {
      click(trigger)
    })
    await flush()

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = container.querySelector('[role="menu"]') as HTMLElement
    expect(menu).not.toBeNull()
    const items = Array.from(menu.querySelectorAll('[role="menuitemradio"]')) as HTMLButtonElement[]
    expect(items.length).toBe(2)
    // First item receives focus on open.
    expect(document.activeElement).toBe(items[0])

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await flush()
    expect(container.querySelector('[role="menu"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on outside click and toggles monitoring on selection', async () => {
    const onToggle = vi.fn()
    await act(async () => {
      root.render(<MonitoringDropdown id="chat-1" monitoring={false} onToggle={onToggle} />)
    })
    await flush()

    const trigger = container.querySelector('button') as HTMLButtonElement
    await act(async () => {
      click(trigger)
    })
    await flush()

    const outside = document.createElement('div')
    document.body.appendChild(outside)
    await act(async () => {
      outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    })
    await flush()
    expect(container.querySelector('[role="menu"]')).toBeNull()
    outside.remove()

    await act(async () => {
      click(trigger)
    })
    await flush()
    const items = Array.from(
      container.querySelectorAll('[role="menuitemradio"]')
    ) as HTMLButtonElement[]
    await act(async () => {
      click(items[0])
    })
    await flush()
    expect(onToggle).toHaveBeenCalledWith('chat-1')
    expect(container.querySelector('[role="menu"]')).toBeNull()
  })
})

describe('QuotedMessage keyboard operability (UI-17)', () => {
  it('renders the quote as a real button that navigates on click', async () => {
    const onOpenQuote = vi.fn()
    await act(async () => {
      root.render(
        <QuotedMessage
          quoted={{ text: 'mensagem citada', timestamp: 4242 }}
          isOutgoing={false}
          youLabel="Você"
          replyLabel="Responder"
          onOpenQuote={onOpenQuote}
        />
      )
    })
    await flush()

    const button = container.querySelector('button') as HTMLButtonElement
    expect(button).not.toBeNull()
    expect(button.textContent).toContain('mensagem citada')

    await act(async () => {
      click(button)
    })
    await flush()
    expect(onOpenQuote).toHaveBeenCalledWith(4242)
  })
})
