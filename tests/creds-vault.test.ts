import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)
const migrationModule: any = nodeRequire('../baileys-cred-migration.ts')

const migration = migrationModule as any
const createMigration = migration.createMigration || migration.default?.createMigration

function mockBridge() {
  return {
    encryptForStorage: async (plain: string) =>
      Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
    decryptFromStorage: async (b64: string) => {
      const raw = Buffer.from(b64, 'base64').toString('utf8')
      return raw.startsWith('enc:') ? raw.slice(4) : null
    }
  }
}

function makeAuthDir(): string {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-vault-'))
  fs.writeFileSync(path.join(base, 'creds.json'), '{"me":true}')
  fs.writeFileSync(path.join(base, 'session-123.json'), 'signal-keys')
  fs.writeFileSync(path.join(base, 'worker.lock'), '1234')
  fs.writeFileSync(path.join(base, 'creds.json.enc'), 'legacy-backup')
  return base
}

describe('auth vault (item 1)', () => {
  it('encrypts every json auth file and removes the plain copies on request', async () => {
    const base = makeAuthDir()
    const migrate = createMigration(mockBridge())

    expect(await migrate.vaultAuthDir(base, { deletePlain: true })).toBe(true)

    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(false)
    expect(fs.existsSync(path.join(base, 'session-123.json'))).toBe(false)
    // Runtime lock and the legacy encrypted backup are never touched.
    expect(fs.existsSync(path.join(base, 'worker.lock'))).toBe(true)
    expect(fs.existsSync(path.join(base, 'creds.json.enc'))).toBe(true)
    expect(fs.existsSync(path.join(base, 'auth-vault.enc'))).toBe(true)
  })

  it('restores the plain files from the vault on the next startup', async () => {
    const base = makeAuthDir()
    const migrate = createMigration(mockBridge())
    await migrate.vaultAuthDir(base, { deletePlain: true })

    const restored = await migrate.restoreAuthVault(base)

    expect(restored.restored).toBe(2)
    expect(restored.failed).toBe(false)
    expect(fs.readFileSync(path.join(base, 'creds.json'), 'utf8')).toBe('{"me":true}')
    expect(fs.readFileSync(path.join(base, 'session-123.json'), 'utf8')).toBe('signal-keys')
  })

  it('keeps the plain files when encryption is unavailable', async () => {
    const base = makeAuthDir()
    const migrate = createMigration({
      encryptForStorage: async () => null,
      decryptFromStorage: async () => null
    })

    expect(await migrate.vaultAuthDir(base, { deletePlain: true })).toBe(false)
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(true)
    expect(fs.existsSync(path.join(base, 'session-123.json'))).toBe(true)
    expect(fs.existsSync(path.join(base, 'auth-vault.enc'))).toBe(false)
  })

  it('reports failure and keeps the vault when decryption is unavailable', async () => {
    const base = makeAuthDir()
    const good = createMigration(mockBridge())
    await good.vaultAuthDir(base, { deletePlain: true })

    const broken = createMigration({
      encryptForStorage: async () => null,
      decryptFromStorage: async () => null
    })
    const restored = await broken.restoreAuthVault(base)

    expect(restored.failed).toBe(true)
    expect(restored.restored).toBe(0)
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(false)
    expect(fs.existsSync(path.join(base, 'auth-vault.enc'))).toBe(true)
  })

  it('does not overwrite a live plain session with the vault', async () => {
    const base = makeAuthDir()
    const migrate = createMigration(mockBridge())
    await migrate.vaultAuthDir(base, { deletePlain: true })
    fs.writeFileSync(path.join(base, 'creds.json'), '{"fresh":true}')

    const restored = await migrate.restoreAuthVault(base)

    expect(restored.restored).toBe(0)
    expect(fs.readFileSync(path.join(base, 'creds.json'), 'utf8')).toBe('{"fresh":true}')
  })
})

describe('credential migration tri-state (RT-02 / SEC-18)', () => {
  function emptyDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-creds-'))
  }

  it('distinguishes nothing-to-do from real failure in migrate', async () => {
    const base = emptyDir()
    const migrate = createMigration(mockBridge())
    expect((await migrate.migratePlainCredsToEncrypted(base)).status).toBe('noop')

    fs.writeFileSync(path.join(base, 'creds.json'), '{"me":true}')
    expect((await migrate.migratePlainCredsToEncrypted(base)).status).toBe('ok')
    expect((await migrate.migratePlainCredsToEncrypted(base)).status).toBe('noop')

    const plainOnly = emptyDir()
    fs.writeFileSync(path.join(plainOnly, 'creds.json'), '{"me":true}')
    const broken = createMigration({ encryptForStorage: async () => null, decryptFromStorage: async () => null })
    expect((await broken.migratePlainCredsToEncrypted(plainOnly)).status).toBe('failed')
  })

  it('treats existing plain creds as noop on decrypt (normal startup)', async () => {
    const base = makeAuthDir()
    const migrate = createMigration({
      encryptForStorage: async () => null,
      decryptFromStorage: async () => null
    })
    const result = await migrate.decryptCredsForBaileys(base)
    expect(result.status).toBe('noop')
  })

  it('flags decrypt failure only when an encrypted file is the only copy', async () => {
    const base = emptyDir()
    fs.writeFileSync(path.join(base, 'creds.json.enc'), Buffer.from('ciphertext').toString('base64'))
    const broken = createMigration({ encryptForStorage: async () => null, decryptFromStorage: async () => null })
    const result = await broken.decryptCredsForBaileys(base)
    expect(result.status).toBe('failed')
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(false)
  })

  it('treats missing plain creds as noop on re-encrypt (never a failure)', async () => {
    const base = emptyDir()
    const broken = createMigration({ encryptForStorage: async () => null, decryptFromStorage: async () => null })
    expect((await broken.reEncryptCredsAfterBaileys(base)).status).toBe('noop')
    fs.writeFileSync(path.join(base, 'creds.json'), '{"me":true}')
    expect((await broken.reEncryptCredsAfterBaileys(base)).status).toBe('failed')
  })
})

describe('auth vault hardening (RT-22 / SEC-20)', () => {
  const migrationModuleAny = migrationModule as any
  const MAX_FILES = migrationModuleAny.MAX_VAULT_FILES || 500

  function freshDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-vault-hard-'))
  }

  async function writeEncryptedVault(base: string, payload: any, bridge = mockBridge()) {
    const encrypted = await bridge.encryptForStorage(JSON.stringify(payload))
    fs.writeFileSync(path.join(base, 'auth-vault.enc'), Buffer.from(encrypted, 'base64'))
  }

  it('verifies ciphertext before deleting plain files or replacing the vault', async () => {
    const base = makeAuthDir()
    const good = createMigration(mockBridge())
    expect(await good.vaultAuthDir(base, { deletePlain: true })).toBe(true)
    const previousVault = fs.readFileSync(path.join(base, 'auth-vault.enc'))
    fs.writeFileSync(path.join(base, 'creds.json'), '{"changed":true}')

    const verifyFails = createMigration({
      encryptForStorage: mockBridge().encryptForStorage,
      decryptFromStorage: async () => null
    })
    expect(await verifyFails.vaultAuthDir(base, { deletePlain: true })).toBe(false)
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(true)
    expect(fs.readFileSync(path.join(base, 'auth-vault.enc')).equals(previousVault)).toBe(true)
  })

  it('keeps the previous vault when a new encryption fails', async () => {
    const base = makeAuthDir()
    const good = createMigration(mockBridge())
    await good.vaultAuthDir(base, { deletePlain: false })
    const previousVault = fs.readFileSync(path.join(base, 'auth-vault.enc'))
    fs.writeFileSync(path.join(base, 'creds.json'), '{"newer":true}')

    const broken = createMigration({ encryptForStorage: async () => null, decryptFromStorage: async () => null })
    expect(await broken.vaultAuthDir(base, { deletePlain: true })).toBe(false)
    expect(fs.readFileSync(path.join(base, 'auth-vault.enc')).equals(previousVault)).toBe(true)
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(true)
  })

  it('rejects unsafe vault file names without writing anything', async () => {
    for (const evilName of ['../evil.json', 'a:b.json', 'evil.txt', 'sub/file.json', '..json']) {
      const base = freshDir()
      const migrate = createMigration(mockBridge())
      const b64 = Buffer.from('{}').toString('base64')
      await writeEncryptedVault(base, { version: 1, files: { [evilName]: b64 } })
      const result = await migrate.restoreAuthVault(base)
      expect(result.failed).toBe(true)
      expect(result.restored).toBe(0)
      expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(false)
    }
    const parent = freshDir()
    const base = path.join(parent, 'auth')
    fs.mkdirSync(base)
    const migrate = createMigration(mockBridge())
    await writeEncryptedVault(base, {
      version: 1,
      files: { '../evil.json': Buffer.from('{}').toString('base64') }
    })
    const result = await migrate.restoreAuthVault(base)
    expect(result.failed).toBe(true)
    expect(fs.existsSync(path.join(parent, 'evil.json'))).toBe(false)
  })

  it('rejects oversized file counts and invalid base64 in vault payloads', async () => {
    const many: Record<string, string> = {}
    for (let i = 0; i <= MAX_FILES; i++) many[`session-${i}.json`] = Buffer.from('{}').toString('base64')
    const baseMany = freshDir()
    await writeEncryptedVault(baseMany, { version: 1, files: many })
    expect((await createMigration(mockBridge()).restoreAuthVault(baseMany)).failed).toBe(true)

    const baseInvalid = freshDir()
    await writeEncryptedVault(baseInvalid, { version: 1, files: { 'creds.json': 'not base64!!!' } })
    expect((await createMigration(mockBridge()).restoreAuthVault(baseInvalid)).failed).toBe(true)
  })

  it('rejects a vault whose checksum no longer matches the payload', async () => {
    const base = makeAuthDir()
    const bridge = mockBridge()
    const migrate = createMigration(bridge)
    await migrate.vaultAuthDir(base, { deletePlain: true })

    const encrypted = fs.readFileSync(path.join(base, 'auth-vault.enc')).toString('base64')
    const payload = JSON.parse((await bridge.decryptFromStorage(encrypted)) as string)
    expect(payload.version).toBe(2)
    payload.files['creds.json'] = Buffer.from('{"tampered":true}').toString('base64')
    await writeEncryptedVault(base, payload, bridge)

    const result = await migrate.restoreAuthVault(base)
    expect(result.failed).toBe(true)
    expect(result.restored).toBe(0)
    expect(fs.existsSync(path.join(base, 'creds.json'))).toBe(false)
  })

  it('restores missing session files when plain creds identity matches the vault', async () => {
    const base = freshDir()
    const creds = { me: { id: '5541999999999@s.whatsapp.net' }, registrationId: 7 }
    fs.writeFileSync(path.join(base, 'creds.json'), JSON.stringify(creds))
    fs.writeFileSync(path.join(base, 'session-1.json'), 'signal-keys')
    const migrate = createMigration(mockBridge())
    await migrate.vaultAuthDir(base, { deletePlain: true })

    // Later startup already has creds.json (same account) but lost session files.
    fs.writeFileSync(
      path.join(base, 'creds.json'),
      JSON.stringify({ ...creds, registered: true })
    )
    const restored = await migrate.restoreAuthVault(base)
    expect(restored.failed).toBe(false)
    expect(restored.restored).toBe(1)
    expect(fs.readFileSync(path.join(base, 'session-1.json'), 'utf8')).toBe('signal-keys')
    expect(JSON.parse(fs.readFileSync(path.join(base, 'creds.json'), 'utf8')).registered).toBe(true)
  })

  it('does not restore sessions when plain creds belong to another identity', async () => {
    const base = freshDir()
    fs.writeFileSync(
      path.join(base, 'creds.json'),
      JSON.stringify({ me: { id: '111@s.whatsapp.net' }, registrationId: 7 })
    )
    fs.writeFileSync(path.join(base, 'session-1.json'), 'signal-keys')
    const migrate = createMigration(mockBridge())
    await migrate.vaultAuthDir(base, { deletePlain: true })

    fs.writeFileSync(
      path.join(base, 'creds.json'),
      JSON.stringify({ me: { id: '222@s.whatsapp.net' }, registrationId: 8 })
    )
    const restored = await migrate.restoreAuthVault(base)
    expect(restored.failed).toBe(false)
    expect(restored.restored).toBe(0)
    expect(fs.existsSync(path.join(base, 'session-1.json'))).toBe(false)
  })
})
