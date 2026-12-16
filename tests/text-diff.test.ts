import { describe, expect, it } from 'vitest'
import {
  diffText,
  hasTextChanges,
  segmentsForAfter,
  segmentsForBefore
} from '../src/utils/textDiff'

function rebuild(segments: ReturnType<typeof diffText>, side: 'before' | 'after'): string {
  const visible = side === 'before' ? segmentsForBefore(segments) : segmentsForAfter(segments)
  return visible.map((segment) => segment.text).join('')
}

describe('diffText', () => {
  it('returns a single equal segment for identical texts', () => {
    const segments = diffText('Olá, tudo bem?', 'Olá, tudo bem?')
    expect(segments).toEqual([{ kind: 'equal', text: 'Olá, tudo bem?' }])
    expect(hasTextChanges(segments)).toBe(false)
  })

  it('marks corrections and rebuilds both sides exactly', () => {
    const before = 'ola tudo bem'
    const after = 'Olá, tudo bem?'
    const segments = diffText(before, after)
    expect(rebuild(segments, 'before')).toBe(before)
    expect(rebuild(segments, 'after')).toBe(after)
    expect(segments.some((segment) => segment.kind === 'removed')).toBe(true)
    expect(segments.some((segment) => segment.kind === 'added')).toBe(true)
    expect(hasTextChanges(segments)).toBe(true)
  })

  it('preserves emojis, accents and multi-line messages', () => {
    const before = 'Oi 😊\nvou chegar 10h'
    const after = 'Oi 😊\nVou chegar às 10h'
    const segments = diffText(before, after)
    expect(rebuild(segments, 'before')).toBe(before)
    expect(rebuild(segments, 'after')).toBe(after)
    expect(segments.map((segment) => segment.text).join('')).toContain('😊')
  })

  it('handles insertions and deletions at the edges', () => {
    const insertion = diffText('tudo bem', 'tudo bem mesmo')
    expect(rebuild(insertion, 'before')).toBe('tudo bem')
    expect(rebuild(insertion, 'after')).toBe('tudo bem mesmo')

    const deletion = diffText('tudo bem mesmo', 'tudo bem')
    expect(rebuild(deletion, 'before')).toBe('tudo bem mesmo')
    expect(rebuild(deletion, 'after')).toBe('tudo bem')
  })

  it('handles empty inputs', () => {
    expect(diffText('', '')).toEqual([])
    const added = diffText('', 'oi')
    expect(rebuild(added, 'before')).toBe('')
    expect(rebuild(added, 'after')).toBe('oi')
    const removed = diffText('oi', '')
    expect(rebuild(removed, 'before')).toBe('oi')
    expect(rebuild(removed, 'after')).toBe('')
  })

  it('falls back to a replacement for very long inputs', () => {
    const before = 'a '.repeat(700)
    const after = 'b '.repeat(700)
    const segments = diffText(before, after)
    expect(segments).toEqual([
      { kind: 'removed', text: before },
      { kind: 'added', text: after }
    ])
  })
})
