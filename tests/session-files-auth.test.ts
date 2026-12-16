import { describe, it, expect } from 'vitest'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import * as authModule from '../session-files-auth'

const {
  createSessionFilesAuthState,
  readEncryptedSessionJson,
  writeEncryptedSessionJson,
  clearSessionFilesPrefix
} = authModule as any

function makeSessionFiles() {
  const files = new Map<string, string>()
  return {
    files,
    async write(path: string, content: string) {
      if (!path || path.includes('..')) {
        throw Object.assign(new Error('invalid path'), { code: 'invalid_key' })
      }
      files.set(path, String(content))
      return { ok: true, path }
    },
    async read(path: string) {
      if (!files.has(path)) {
        throw Object.assign(new Error('file not found'), { code: 'not_found' })
      }
      const text = files.get(path)!
      return { bytes: new TextEncoder().encode(text), text }
    },
    async list(prefix = '') {
      return [...files.keys()].filter((key) => key.startsWith(prefix)).sort()
    },
    async remove(path: string) {
      if (!files.delete(path)) {
        throw Object.assign(new Error('file not found'), { code: 'not_found' })
      }
      return { ok: true }
    }
  }
}

function makeBridge(available = true) {
  return {
    async encryptForStorage(plain: string) {
      if (!available) return null
      return Buffer.from(`enc:${plain}`, 'utf8').toString('base64')
    },
    async decryptFromStorage(encoded: string) {
      if (!available) return null
      const raw = Buffer.from(encoded, 'base64').toString('utf8')
      return raw.startsWith('enc:') ? raw.slice(4) : null
    }
  }
}

describe('encrypted auth state over momai.sessionFiles (SEC-01 / MF-13)', () => {
  it('stores encrypted creds and keys, never plaintext, and round-trips values', async () => {
    const sessionFiles = makeSessionFiles()
    const bridge = makeBridge()
    const state = await createSessionFilesAuthState({
      sessionFiles,
      bridge,
      prefix: 'baileys-auth'
    })

    expect(state.state.creds.registrationId).toBeGreaterThan(0)
    await state.saveCreds()
    await state.state.keys.set({
      'pre-key': { '1': { public: Buffer.from('signal-bytes'), id: 1 } },
      session: { '5541999999999.0': { marker: 'session-data' } }
    })

    const paths = [...sessionFiles.files.keys()]
    expect(paths).toContain('baileys-auth/creds.json.enc')
    expect(paths).toContain('baileys-auth/pre-key-1.json.enc')
    expect(paths).toContain('baileys-auth/session-5541999999999.0.json.enc')
    for (const content of sessionFiles.files.values()) {
      expect(content).not.toContain('signal-bytes')
      expect(content).not.toContain('session-data')
      expect(content).not.toContain('registrationId')
    }

    const reloaded = await createSessionFilesAuthState({
      sessionFiles,
      bridge,
      prefix: 'baileys-auth'
    })
    expect(reloaded.state.creds.registrationId).toBe(state.state.creds.registrationId)
    const keys = await reloaded.state.keys.get('pre-key', ['1', 'missing'])
    expect(Buffer.isBuffer(keys['1'].public)).toBe(true)
    expect(keys['1'].public.toString()).toBe('signal-bytes')
    expect(keys.missing).toBeNull()

    await reloaded.state.keys.set({ 'pre-key': { '1': null } })
    expect(await sessionFiles.list('baileys-auth/pre-key-1')).toEqual([])
    expect((await reloaded.state.keys.get('pre-key', ['1']))['1']).toBeNull()
  })

  it('fails closed when encryption is unavailable instead of writing plaintext', async () => {
    const sessionFiles = makeSessionFiles()
    await expect(
      writeEncryptedSessionJson(sessionFiles, makeBridge(false), 'baileys-auth', 'creds.json', {
        registered: true
      })
    ).rejects.toMatchObject({ code: 'encryption_unavailable' })
    expect(sessionFiles.files.size).toBe(0)

    const fresh = makeSessionFiles()
    const state = await createSessionFilesAuthState({
      sessionFiles: fresh,
      bridge: makeBridge(false)
    })
    await expect(state.saveCreds()).rejects.toMatchObject({ code: 'encryption_unavailable' })
    expect(fresh.files.size).toBe(0)
  })

  it('fails closed with a visible error when ciphertext cannot be decrypted', async () => {
    const sessionFiles = makeSessionFiles()
    await writeEncryptedSessionJson(sessionFiles, makeBridge(), 'baileys-auth', 'creds.json', {
      me: { id: '5541999999999:1@s.whatsapp.net' }
    })
    await expect(
      createSessionFilesAuthState({
        sessionFiles,
        bridge: makeBridge(false)
      })
    ).rejects.toMatchObject({ code: 'decrypt_failed' })

    const missing = await readEncryptedSessionJson(
      sessionFiles,
      makeBridge(),
      'baileys-auth',
      'absent.json'
    )
    expect(missing.exists).toBe(false)
  })

  it('clears only auth files under the prefix', async () => {
    const sessionFiles = makeSessionFiles()
    const bridge = makeBridge()
    await writeEncryptedSessionJson(sessionFiles, bridge, 'baileys-auth', 'creds.json', { a: 1 })
    await writeEncryptedSessionJson(sessionFiles, bridge, 'baileys-auth', 'session-1.json', { b: 2 })
    await writeEncryptedSessionJson(sessionFiles, bridge, 'other', 'keep.json', { c: 3 })

    const removed = await clearSessionFilesPrefix(sessionFiles, 'baileys-auth')
    expect(removed).toBe(2)
    expect([...sessionFiles.files.keys()]).toEqual(['other/keep.json.enc'])
  })
})
