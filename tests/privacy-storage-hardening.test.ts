import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import utils from '../worker-utils'

const nodeRequire = createRequire(import.meta.url)
const secureFs: any = nodeRequire('../fs-permissions.ts')

const {
  redactIdentifier,
  redactJidForLog,
  classifyMessagePrivacy,
  shouldPersistHistoryEntry,
  createBoundedMap,
  setBoundedTimestamp,
  pruneTimestampRecord,
  summarizeBaileysDetail
} = utils as any

const { secureWriteFileSync, secureWriteFile } = secureFs as any

describe('log redaction helpers (SEC-13)', () => {
  it('masks JIDs, phones and identifiers deterministically without raw digits', () => {
    const jid = '5541999999999@s.whatsapp.net'
    const redacted = redactJidForLog(jid)
    expect(redacted).toMatch(/^id:[0-9a-f]{8}@s\.whatsapp\.net$/)
    expect(redacted).not.toContain('5541999999999')
    expect(redactJidForLog(jid)).toBe(redacted)
    expect(redactJidForLog('5541888888888@s.whatsapp.net')).not.toBe(redacted)
    const contact = redactIdentifier('Maria 5541999999999')
    expect(contact).toMatch(/^id:[0-9a-f]{8}$/)
    expect(contact).not.toContain('Maria')
    expect(contact).not.toContain('5541999999999')
  })

  it('drops stack traces from summarized Baileys detail', () => {
    expect(
      summarizeBaileysDetail({ err: { message: 'boom' } })
    ).toBe('boom')
    expect(
      summarizeBaileysDetail({ err: { stack: 'Error: secret at C:\\Users\\x\\file.ts' } })
    ).toBe('')
  })
})

describe('view-once / ephemeral classification (SEC-06)', () => {
  it('detects wrappers and flags without downloading', () => {
    expect(
      classifyMessagePrivacy({ viewOnceMessageV2: { message: { imageMessage: { viewOnce: true } } } })
    ).toMatchObject({ isViewOnce: true, isEphemeral: false })
    expect(
      classifyMessagePrivacy({
        ephemeralMessage: {
          message: {
            extendedTextMessage: {
              text: 'x',
              contextInfo: { expiration: 86400 }
            }
          }
        }
      })
    ).toMatchObject({ isViewOnce: false, isEphemeral: true, ephemeralExpiration: 86400 })
    expect(classifyMessagePrivacy({ conversation: 'oi' })).toEqual({
      isViewOnce: false,
      isEphemeral: false,
      ephemeralExpiration: null
    })
  })

  it('refuses persistence for view-once/ephemeral history entries', () => {
    expect(shouldPersistHistoryEntry({ text: 'normal' })).toBe(true)
    expect(shouldPersistHistoryEntry({ text: 'x', viewOnce: true })).toBe(false)
    expect(shouldPersistHistoryEntry({ text: 'x', ephemeral: true })).toBe(false)
  })
})

describe('bounded auxiliary structures and tombstone pruning (RT-21)', () => {
  it('evicts oldest entries beyond the bounded map size', () => {
    const cache = createBoundedMap(2)
    cache.set('a', 1)
    cache.set('b', 2)
    cache.get('a')
    cache.set('c', 3)
    expect(cache.has('a')).toBe(false)
    expect(cache.has('b')).toBe(true)
    expect(cache.has('c')).toBe(true)
    expect(cache.size).toBe(2)
    cache.delete('b')
    expect(cache.size).toBe(1)
  })

  it('bounds timestamp maps and prunes expired keys', () => {
    const map = new Map<string, number>()
    setBoundedTimestamp(map, 'old', 1_000, 10, 5_000)
    setBoundedTimestamp(map, 'fresh', 10_000, 10, 5_000)
    expect(map.has('old')).toBe(false)
    expect(map.get('fresh')).toBe(10_000)
    setBoundedTimestamp(map, 'a', 10_001, 2, 0)
    setBoundedTimestamp(map, 'b', 10_002, 2, 0)
    setBoundedTimestamp(map, 'c', 10_003, 2, 0)
    expect([...map.keys()]).toEqual(['b', 'c'])
  })

  it('prunes tombstones outside the retention window', () => {
    const now = 1_000_000
    const tombstones: Record<string, number> = {
      recent: now - 10,
      old: now - 1000,
      empty: 0
    }
    const removed = pruneTimestampRecord(tombstones, now, 100)
    expect(removed).toBe(2)
    expect(tombstones).toEqual({ recent: now - 10 })
  })
})

describe('secure file permissions (SEC-01 mitigation)', () => {
  it('writes content with restrictive mode from creation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-fs-perm-'))
    const fileSync = path.join(dir, 'sync.txt')
    secureWriteFileSync(fileSync, 'secret')
    expect(fs.readFileSync(fileSync, 'utf8')).toBe('secret')
    if (process.platform !== 'win32') {
      expect(fs.statSync(fileSync).mode & 0o777).toBe(0o600)
    }
    const fileAsync = path.join(dir, 'async.txt')
    await secureWriteFile(fileAsync, 'secret2')
    expect(fs.readFileSync(fileAsync, 'utf8')).toBe('secret2')
    if (process.platform !== 'win32') {
      expect(fs.statSync(fileAsync).mode & 0o777).toBe(0o600)
    }
  })
})
