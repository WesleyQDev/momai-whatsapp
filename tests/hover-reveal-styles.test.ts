// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  HOVER_REVEAL_CSS,
  ensureHoverRevealStyles
} from '../src/utils/hoverRevealStyles'

describe('extension hover reveal styles', () => {
  it('reveals hover actions on row hover and keyboard focus', () => {
    expect(HOVER_REVEAL_CSS).toContain('.wa-hover-action')
    expect(HOVER_REVEAL_CSS).toContain('opacity: 0')
    expect(HOVER_REVEAL_CSS).toContain('pointer-events: none')
    expect(HOVER_REVEAL_CSS).toContain('.wa-hover-group:hover .wa-hover-action')
    expect(HOVER_REVEAL_CSS).toContain('.wa-hover-group:focus-within .wa-hover-action')
    expect(HOVER_REVEAL_CSS).toContain('opacity: 1')
    expect(HOVER_REVEAL_CSS).toContain('pointer-events: auto')
  })

  it('injects the styles once into the document', () => {
    ensureHoverRevealStyles()
    ensureHoverRevealStyles()
    const styles = document.querySelectorAll('#momai-whatsapp-hover-reveal')
    expect(styles).toHaveLength(1)
    expect(styles[0].textContent).toContain('.wa-hover-group:hover .wa-hover-action')
  })
})
