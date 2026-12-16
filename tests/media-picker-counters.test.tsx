// @vitest-environment happy-dom
import React from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import MediaPicker from '../src/components/MediaPicker'

// Regression (UI-14/PG-24): translated counters were followed by a literal
// "//{count})" JSX artifact (e.g. "All (12) //12)"). The translations already
// include the count, so the picker must render only the translated text.
describe('MediaPicker counters (UI-14/PG-24)', () => {
  let container: HTMLDivElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    container.remove()
  })

  async function renderPicker() {
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <MediaPicker
          onSelectEmoji={() => {}}
          onSelectGif={() => {}}
          onSelectSticker={() => {}}
          onClose={() => {}}
          getStickerUrl={(f) => f}
          stickers={['a.webp', 'b.webp']}
        />
      )
    })
    return root
  }

  function buttonByText(text: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find(
      (b) => (b.textContent || '').trim() === text
    ) as HTMLButtonElement | undefined
  }

  it('shows the sticker counter once, without the // artifact', async () => {
    const root = await renderPicker()
    const stickerTab = buttonByText('Sticker')
    expect(stickerTab, 'sticker tab button').toBeTruthy()
    await act(async () => {
      stickerTab!.click()
    })
    const text = container.textContent || ''
    expect(text).toContain('Todas (2)')
    expect(text).not.toContain('//2)')
    expect(text).not.toContain('// (')
    await act(async () => {
      root.unmount()
    })
  })

  it('shows emoji search results without duplicated count text', async () => {
    const root = await renderPicker()
    const input = container.querySelector('input[placeholder="Pesquisar emoji..."]') as HTMLInputElement | null
    expect(input, 'emoji search input').toBeTruthy()
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set
    await act(async () => {
      setter?.call(input, 'sorriso')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const text = container.textContent || ''
    expect(text).toContain('Resultados da pesquisa')
    expect(text).not.toContain('// (')
    await act(async () => {
      root.unmount()
    })
  })
})
