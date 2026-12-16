// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest'
import {
  MAX_SHARE_TEXT_LENGTH,
  PENDING_SHARE_KEY,
  PENDING_SHARE_MAX_AGE_MS,
  SHARE_EVENT,
  clearPendingShare,
  parseShareDetail,
  readPendingShare,
  writePendingShare
} from '../src/services/share-intent'

const OTHER_EXTENSION = 'momai-other-extension'

beforeEach(() => {
  sessionStorage.clear()
})

describe('share-intent contract', () => {
  it('exposes the same storage key and event the other extension writes', () => {
    expect(PENDING_SHARE_KEY).toBe('momai_whatsapp_pending_share')
    expect(SHARE_EVENT).toBe('momai_whatsapp_share')
  })

  it('round-trips a pending share through sessionStorage', () => {
    expect(writePendingShare('shared text', OTHER_EXTENSION)).toBe(true)

    const pending = readPendingShare()
    expect(pending).toMatchObject({
      text: 'shared text',
      source: OTHER_EXTENSION
    })
    expect(typeof pending?.at).toBe('number')
  })

  it('returns null when nothing was shared', () => {
    expect(readPendingShare()).toBeNull()
  })

  it('returns null for a corrupted payload', () => {
    sessionStorage.setItem(PENDING_SHARE_KEY, 'not-json{{{')
    expect(readPendingShare()).toBeNull()

    sessionStorage.setItem(PENDING_SHARE_KEY, JSON.stringify({ text: '   ', at: Date.now() }))
    expect(readPendingShare()).toBeNull()
  })

  it('discards stale and timestamp-less stored shares', () => {
    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({
        text: 'old share',
        source: OTHER_EXTENSION,
        at: Date.now() - PENDING_SHARE_MAX_AGE_MS - 1000
      })
    )
    expect(readPendingShare()).toBeNull()
    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()

    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({ text: 'no timestamp', source: OTHER_EXTENSION })
    )
    expect(readPendingShare()).toBeNull()
  })

  it('rejects oversized text instead of storing it', () => {
    expect(writePendingShare('x'.repeat(MAX_SHARE_TEXT_LENGTH + 1), OTHER_EXTENSION)).toBe(false)
    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()

    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({
        text: 'x'.repeat(MAX_SHARE_TEXT_LENGTH + 1),
        source: OTHER_EXTENSION,
        at: Date.now()
      })
    )
    expect(readPendingShare()).toBeNull()
  })

  it('validates the producer source id', () => {
    expect(writePendingShare('text', 'invalid source!')).toBe(false)
    expect(writePendingShare('text', '../evil')).toBe(false)
    expect(writePendingShare('text', 'untrusted')).toBe(false)
    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({ text: 'text', source: 'invalid source!', at: Date.now() })
    )
    expect(readPendingShare()).toBeNull()
  })

  it('clears the pending share after it is consumed', () => {
    writePendingShare('shared text')
    clearPendingShare()
    expect(readPendingShare()).toBeNull()
    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()
  })

  it('parses fresh live event details and rejects invalid/stale ones', () => {
    const now = 1_000_000
    expect(parseShareDetail({ text: 'shared', source: OTHER_EXTENSION, at: now - 1000 }, now)).toEqual({
      text: 'shared',
      source: OTHER_EXTENSION,
      at: now - 1000
    })
    expect(parseShareDetail(null, now)).toBeNull()
    expect(parseShareDetail({}, now)).toBeNull()
    expect(parseShareDetail({ text: '   ', at: now }, now)).toBeNull()
    expect(parseShareDetail({ text: 'stale', at: now - PENDING_SHARE_MAX_AGE_MS - 1 }, now)).toBeNull()
    expect(parseShareDetail({ text: 'no timestamp' }, now)).toBeNull()
    expect(parseShareDetail({ text: 'bad source', source: 'bad source!', at: now }, now)).toBeNull()
  })

  it('rejects and clears an expired pending share instead of pasting a stale draft', () => {
    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({ text: 'old verse', at: Date.now() - PENDING_SHARE_MAX_AGE_MS - 1000 })
    )
    expect(readPendingShare()).toBeNull()
    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()
  })

  it('rejects payloads without a timestamp or with future clock skew', () => {
    sessionStorage.setItem(PENDING_SHARE_KEY, JSON.stringify({ text: 'no timestamp' }))
    expect(readPendingShare()).toBeNull()

    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({ text: 'future', at: Date.now() + 10 * 60 * 1000 })
    )
    expect(readPendingShare()).toBeNull()
  })

  it('refuses oversized share text', () => {
    const huge = 'a'.repeat(MAX_SHARE_TEXT_LENGTH + 1)
    writePendingShare(huge)
    expect(sessionStorage.getItem(PENDING_SHARE_KEY)).toBeNull()
    expect(parseShareDetail({ text: huge })).toBeNull()
  })
})
