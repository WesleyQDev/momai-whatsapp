// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  CUSTOM_SCROLLBAR_CSS,
  ensureCustomScrollbarStyles
} from '../src/utils/scrollbarStyles'

describe('extension scrollbar styles', () => {
  it('widens and increases contrast for .custom-scrollbar thumbs', () => {
    expect(CUSTOM_SCROLLBAR_CSS).toContain('.custom-scrollbar::-webkit-scrollbar')
    expect(CUSTOM_SCROLLBAR_CSS).toContain('width: 10px')
    expect(CUSTOM_SCROLLBAR_CSS).not.toContain('width: 4px')
    expect(CUSTOM_SCROLLBAR_CSS).toContain('background-clip: content-box')
    expect(CUSTOM_SCROLLBAR_CSS).toContain("[data-theme='light'] .custom-scrollbar::-webkit-scrollbar-thumb")
  })

  it('injects the style once into the document', () => {
    ensureCustomScrollbarStyles()
    ensureCustomScrollbarStyles()
    const styles = document.querySelectorAll('#momai-whatsapp-scrollbars')
    expect(styles).toHaveLength(1)
    expect(styles[0].textContent).toContain('width: 10px')
  })
})
