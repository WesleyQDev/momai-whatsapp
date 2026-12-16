// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard } from '../src/utils/clipboard'

afterEach(() => {
  vi.restoreAllMocks()
  delete (document as any).execCommand
})

describe('copyTextToClipboard', () => {
  it('returns true when the Web Clipboard API succeeds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    await expect(copyTextToClipboard('texto')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('texto')
  })

  it('returns false when both Clipboard API and execCommand fail', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }
    })
    ;(document as any).execCommand = vi.fn().mockReturnValue(false)
    await expect(copyTextToClipboard('texto')).resolves.toBe(false)
    expect(document.body.querySelector('textarea')).toBeNull()
  })

  it('falls back to execCommand and reports its real result', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined
    })
    ;(document as any).execCommand = vi.fn().mockReturnValue(true)
    await expect(copyTextToClipboard('texto')).resolves.toBe(true)
    expect((document as any).execCommand).toHaveBeenCalledWith('copy')
    expect(document.body.querySelector('textarea')).toBeNull()
  })
})
