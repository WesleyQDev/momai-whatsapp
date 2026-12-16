// scripts/skills/packaged/whatsapp/baileys-cred-migration.js
// Migrate Baileys `creds.json` to/from `creds.json.enc` and the encrypted auth
// vault so Signal protocol keys are encrypted at rest with the OS keychain
// (via the secure-storage bridge).
//
// Trade-off (v1): Baileys still needs `creds.json` on disk during its run, so we
// decrypt to plain at startup and re-encrypt when the connection opens (or
// `request_qr` triggers a logout/clear). Plain is on disk only between those
// two events.
//
// All migration steps return a tri-state result ({ status: 'ok' | 'noop' |
// 'failed' }) so callers can tell "nothing to do" apart from a real
// safeStorage/keychain failure and avoid disarming encryption permanently.

const fs = require('fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { encryptForStorage, decryptFromStorage } = require('./secure-storage-bridge.ts')
const { secureWriteFileSync } = require('./fs-permissions.ts')

const AUTH_VAULT_FILE = 'auth-vault.enc'
const VAULT_FORMAT_VERSION = 2
const MAX_VAULT_FILE_BYTES = 8 * 1024 * 1024
const MAX_VAULT_TOTAL_BYTES = 32 * 1024 * 1024
const MAX_VAULT_FILES = 500
const MAX_VAULT_PAYLOAD_BYTES = 48 * 1024 * 1024
const MAX_VAULT_FILE_B64_LEN = Math.ceil(MAX_VAULT_FILE_BYTES / 3) * 4
// Baileys writes only json auth files whose names are derived from key ids
// (slashes/colons already replaced, base64 ids may contain + and =).
const SAFE_VAULT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+=-]{0,199}\.json$/

function _plainCredsPath(baseAuth: string) {
  return path.join(baseAuth, 'creds.json')
}
function _encCredsPath(baseAuth: string) {
  return path.join(baseAuth, 'creds.json.enc')
}
function _vaultPath(baseAuth: string) {
  return path.join(baseAuth, AUTH_VAULT_FILE)
}

/**
 * File names allowed in the auth vault: plain auth JSON files only. The legacy
 * `creds.json.enc` backup, the vault itself, path separators, drive/ADS colons
 * and `..` traversal are rejected.
 */
function _isVaultableName(name: any) {
  if (typeof name !== 'string' || !name) return false
  if (name === AUTH_VAULT_FILE || name === 'creds.json.enc') return false
  if (name.includes('..') || name.includes('/') || name.includes('\\') || name.includes(':')) {
    return false
  }
  return SAFE_VAULT_NAME_RE.test(name)
}

function _isValidBase64(value: any) {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length % 4 !== 0) return false
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return false
  const decoded = Buffer.from(value, 'base64')
  return decoded.length > 0 && decoded.toString('base64') === value
}

function _decodeStrictBase64(value: any) {
  if (!_isValidBase64(value)) return null
  return Buffer.from(value, 'base64')
}

function _checksumFiles(files: any) {
  const hash = crypto.createHash('sha256')
  const names = Object.keys(files).sort()
  for (const name of names) {
    hash.update(name, 'utf8')
    hash.update('\0')
    hash.update(String(files[name]), 'utf8')
    hash.update('\0')
  }
  return hash.digest('hex')
}

/**
 * Validates a decrypted vault payload and returns the files map (base64
 * strings) or null when the payload is corrupt/unsupported/oversized.
 */
function _parseVaultPayload(raw: any) {
  if (typeof raw !== 'string' || !raw) return null
  if (Buffer.byteLength(raw, 'utf8') > MAX_VAULT_PAYLOAD_BYTES) return null
  let payload
  try {
    payload = JSON.parse(raw)
  } catch {
    return null
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const version = payload.version
  if (version !== 1 && version !== VAULT_FORMAT_VERSION) return null
  if (!payload.files || typeof payload.files !== 'object' || Array.isArray(payload.files)) {
    return null
  }
  const entries = Object.entries(payload.files)
  if (entries.length > MAX_VAULT_FILES) return null
  const files: Record<string, string> = {}
  let totalBytes = 0
  for (const [name, b64] of entries) {
    if (!_isVaultableName(name)) return null
    if (typeof b64 !== 'string' || b64.length > MAX_VAULT_FILE_B64_LEN) return null
    const decoded = _decodeStrictBase64(b64)
    if (!decoded) return null
    if (decoded.length > MAX_VAULT_FILE_BYTES) return null
    totalBytes += decoded.length
    if (totalBytes > MAX_VAULT_TOTAL_BYTES) return null
    files[name] = b64
  }
  if (version === VAULT_FORMAT_VERSION) {
    if (typeof payload.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(payload.checksum)) {
      return null
    }
    if (_checksumFiles(files) !== payload.checksum) return null
  }
  return files
}

function _credsIdentity(creds: any) {
  if (!creds || typeof creds !== 'object') return null
  const meId = typeof creds.me?.id === 'string' ? creds.me.id.trim() : ''
  const meLid = typeof creds.me?.lid === 'string' ? creds.me.lid.trim() : ''
  if (!meId && !meLid) return null
  return { meId, meLid }
}

function _sameCredsIdentity(a: any, b: any) {
  const idA = _credsIdentity(a)
  const idB = _credsIdentity(b)
  if (!idA || !idB) return false
  if (idA.meId && idB.meId) return idA.meId === idB.meId
  if (idA.meLid && idB.meLid) return idA.meLid === idB.meLid
  return false
}

function _readJsonFile(filePath: any) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'))
  } catch {
    return null
  }
}

/**
 * Factory: build a migration triple bound to a specific bridge.
 * Tests inject a mock bridge; production code uses the default export
 * (which is pre-bound to the real bridge).
 */
function createMigration(bridge: any) {
  async function vaultAuthDirDetailed(baseAuth: any, { deletePlain = false } = {}) {
    if (typeof baseAuth !== 'string' || !baseAuth || !fs.existsSync(baseAuth)) {
      return { status: 'noop' }
    }
    const shouldDelete = Boolean(deletePlain)
    let names = []
    try {
      names = fs.readdirSync(baseAuth)
    } catch (err: any) {
      return { status: 'failed', error: err?.message || String(err) }
    }
    const files: Record<string, string> = {}
    let totalBytes = 0
    for (const name of names) {
      if (!_isVaultableName(name)) continue
      if (Object.keys(files).length >= MAX_VAULT_FILES) {
        return { status: 'failed', error: 'too many auth files for vault' }
      }
      const filePath = path.join(baseAuth, name)
      try {
        const stat = fs.statSync(filePath)
        if (!stat.isFile()) continue
        if (stat.size > MAX_VAULT_FILE_BYTES) {
          return { status: 'failed', error: `auth file too large: ${name}` }
        }
        if (totalBytes + stat.size > MAX_VAULT_TOTAL_BYTES) {
          return { status: 'failed', error: 'auth files exceed vault size limit' }
        }
        const raw = fs.readFileSync(filePath)
        totalBytes += raw.length
        files[name] = raw.toString('base64')
      } catch (err: any) {
        return { status: 'failed', error: err?.message || String(err) }
      }
    }
    if (Object.keys(files).length === 0) return { status: 'noop' }

    const checksum = _checksumFiles(files)
    const payload = JSON.stringify({
      version: VAULT_FORMAT_VERSION,
      createdAt: Date.now(),
      checksum,
      files
    })
    const encrypted = await bridge.encryptForStorage(payload)
    if (!encrypted) {
      return { status: 'failed', error: 'safeStorage unavailable for vault encryption' }
    }

    // Verify the ciphertext round-trips before writing it or deleting any plain
    // file: a corrupt/undecryptable vault must never replace a working session.
    let verified
    try {
      const roundTrip = await bridge.decryptFromStorage(
        Buffer.from(encrypted, 'base64').toString('base64')
      )
      const verifiedFiles = _parseVaultPayload(roundTrip)
      if (!verifiedFiles) {
        return { status: 'failed', error: 'vault ciphertext verification failed' }
      }
      if (_checksumFiles(verifiedFiles) !== checksum) {
        return { status: 'failed', error: 'vault checksum mismatch after encryption' }
      }
      for (const [name, b64] of Object.entries(files)) {
        if (verifiedFiles[name] !== b64) {
          return { status: 'failed', error: `vault verification mismatch: ${name}` }
        }
      }
      verified = verifiedFiles
    } catch (err: any) {
      return { status: 'failed', error: err?.message || String(err) }
    }
    if (!verified) return { status: 'failed', error: 'vault verification failed' }

    const encPath = _vaultPath(baseAuth)
    const tmpPath = `${encPath}.tmp-${process.pid}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`
    try {
      secureWriteFileSync(tmpPath, Buffer.from(encrypted, 'base64'))
      // Rename over the destination (atomic replace on supported filesystems),
      // never unlink the previous vault before the new one is in place.
      fs.renameSync(tmpPath, encPath)
    } catch (err: any) {
      try {
        fs.unlinkSync(tmpPath)
      } catch {}
      return { status: 'failed', error: err?.message || String(err) }
    }

    let deleted = 0
    if (shouldDelete) {
      for (const name of Object.keys(files)) {
        const filePath = path.join(baseAuth, name)
        try {
          if (!fs.existsSync(filePath)) continue
          const current = fs.readFileSync(filePath).toString('base64')
          if (current !== files[name]) {
            return {
              status: 'failed',
              vaultWritten: true,
              deleted,
              error: `plain file changed during vaulting: ${name}`
            }
          }
          fs.unlinkSync(filePath)
          deleted += 1
        } catch (err: any) {
          return {
            status: 'failed',
            vaultWritten: true,
            deleted,
            error: `failed to remove plain file ${name}: ${err?.message || err}`
          }
        }
      }
    }
    return { status: 'ok', vaultWritten: true, deleted }
  }

  return {
    /**
     * One-time migration: encrypt any legacy `creds.json` to `creds.json.enc` as a
     * backup. Also refreshes the backup when `creds.json.enc` exists but is older
     * than `creds.json` (Baileys updated the plain file after the last backup).
     *
     * The PLAIN file is NEVER deleted: it is Baileys' working copy, and deleting it
     * after encrypting made the session hostage to safeStorage availability plus
     * ciphertext integrity. A raced/partial encrypt then destroyed the only usable
     * copy and forced a fresh QR scan on every restart (device-churn → ban risk).
     * `creds.json.enc` is now a best-effort encrypted backup only.
     *
     * Returns { status: 'ok' | 'noop' | 'failed' }.
     */
    async migratePlainCredsToEncrypted(baseAuth: string) {
      const plainCreds = _plainCredsPath(baseAuth)
      const encCreds = _encCredsPath(baseAuth)
      try {
        if (!fs.existsSync(plainCreds)) return { status: 'noop' }
        let shouldMigrate = false
        if (!fs.existsSync(encCreds)) {
          shouldMigrate = true
        } else {
          try {
            const plainStat = fs.statSync(plainCreds)
            const encStat = fs.statSync(encCreds)
            if (plainStat.mtimeMs > encStat.mtimeMs) {
              shouldMigrate = true
            }
          } catch {
            shouldMigrate = true
          }
        }
        if (!shouldMigrate) return { status: 'noop' }
        const plain = fs.readFileSync(plainCreds, 'utf-8')
        const encrypted = await bridge.encryptForStorage(plain)
        if (!encrypted) {
          console.warn('[whatsapp] migration skipped: safeStorage unavailable (using plain session)')
          return { status: 'failed', error: 'safeStorage unavailable' }
        }
        secureWriteFileSync(encCreds, Buffer.from(encrypted, 'base64'))
        console.log('[whatsapp] (re-)encrypted creds.json → creds.json.enc (backup kept)')
        return { status: 'ok' }
      } catch (err: any) {
        return { status: 'failed', error: err?.message || String(err) }
      }
    },

    /**
     * On worker startup, decrypt `creds.json.enc` to `creds.json` so Baileys can use it.
     * Only writes if the plain file is missing (i.e., we just started and Baileys isn't running).
     *
     * Returns { status: 'ok' | 'noop' | 'failed' }: `noop` when there is nothing
     * to decrypt (no enc file, or plain already present — the normal case after
     * startup), `failed` only when decryption was actually needed and failed.
     *
     * On failure (e.g. safeStorage unavailable in dev) the encrypted file is KEPT.
     * It is the only copy of the session; deleting it forces a fresh QR scan on
     * every startup, which looks like device-churn abuse and risks a WhatsApp ban.
     */
    async decryptCredsForBaileys(baseAuth: string) {
      const encCreds = _encCredsPath(baseAuth)
      const plainCreds = _plainCredsPath(baseAuth)
      try {
        if (!fs.existsSync(encCreds) || fs.existsSync(plainCreds)) {
          return { status: 'noop' }
        }
        const encrypted = fs.readFileSync(encCreds).toString('base64')
        const plain = await bridge.decryptFromStorage(encrypted)
        if (plain) {
          secureWriteFileSync(plainCreds, plain, 'utf-8')
          console.log('[whatsapp] decrypted creds.json.enc → creds.json for runtime')
          return { status: 'ok' }
        }
        console.warn(
          '[whatsapp] failed to decrypt creds.json.enc, safeStorage unavailable? ' +
            'Keeping the encrypted session; Baileys will request a new QR if it cannot use it.'
        )
        return { status: 'failed', error: 'safeStorage unavailable or ciphertext invalid' }
      } catch (err: any) {
        return { status: 'failed', error: err?.message || String(err) }
      }
    },

    /**
     * Re-encrypt `creds.json` to `creds.json.enc` as a best-effort backup. The
     * plain file is kept: it is Baileys' working copy and the session must never
     * depend on safeStorage being available later.
     *
     * Returns { status: 'ok' | 'noop' | 'failed' }; `noop` when there is no plain
     * creds to encrypt (never a failure).
     */
    async reEncryptCredsAfterBaileys(baseAuth: string) {
      const plainCreds = _plainCredsPath(baseAuth)
      const encCreds = _encCredsPath(baseAuth)
      try {
        if (!fs.existsSync(plainCreds)) return { status: 'noop' }
        const plain = fs.readFileSync(plainCreds, 'utf-8')
        const encrypted = await bridge.encryptForStorage(plain)
        if (encrypted) {
          secureWriteFileSync(encCreds, Buffer.from(encrypted, 'base64'))
          console.log('[whatsapp] re-encrypted creds.json → creds.json.enc (backup kept)')
          return { status: 'ok' }
        }
        console.log('[whatsapp] re-encryption skipped: safeStorage unavailable')
        return { status: 'failed', error: 'safeStorage unavailable' }
      } catch (err: any) {
        return { status: 'failed', error: err?.message || String(err) }
      }
    },

    vaultAuthDirDetailed,

    /**
     * Encrypts every auth `*.json` file (creds + Signal sessions/pre-keys) into
     * a single OS-keychain vault and, when `deletePlain` is set, removes the
     * plain files. Only safe after the socket is closed, so the worker calls it
     * during clean shutdown: a copied userData folder then no longer yields a
     * usable WhatsApp session at rest (item 1). A crash simply leaves the plain
     * files as before — no regression.
     */
    async vaultAuthDir(baseAuth: any, opts = {}) {
      const result = await vaultAuthDirDetailed(baseAuth, opts)
      return result.status === 'ok'
    },

    /**
     * Restores auth files from the vault. Existing files are never overwritten;
     * when `creds.json` already exists, missing Signal session files are only
     * restored if its identity matches the vault's creds. On failure the vault
     * is kept untouched so the session is not lost.
     */
    async restoreAuthVault(baseAuth: string) {
      const encPath = _vaultPath(baseAuth)
      if (!fs.existsSync(encPath)) {
        return { restored: 0, encryptedPresent: false, failed: false, status: 'noop' }
      }
      let restored = 0
      try {
        const encrypted = fs.readFileSync(encPath).toString('base64')
        const plainJson = await bridge.decryptFromStorage(encrypted)
        if (!plainJson) {
          return {
            restored: 0,
            encryptedPresent: true,
            failed: true,
            status: 'failed',
            error: 'safeStorage unavailable or vault ciphertext invalid'
          }
        }
        const files = _parseVaultPayload(plainJson)
        if (!files) {
          return {
            restored: 0,
            encryptedPresent: true,
            failed: true,
            status: 'failed',
            error: 'vault payload invalid or corrupt'
          }
        }

        const plainCredsPath = _plainCredsPath(baseAuth)
        const plainCredsExists = fs.existsSync(plainCredsPath)
        if (plainCredsExists) {
          const existingCreds = _readJsonFile(plainCredsPath)
          let vaultCreds = null
          if (files['creds.json']) {
            try {
              const decoded = _decodeStrictBase64(files['creds.json'])
              if (decoded) vaultCreds = JSON.parse(decoded.toString('utf8'))
            } catch {
              vaultCreds = null
            }
          }
          if (!_sameCredsIdentity(existingCreds, vaultCreds)) {
            console.log(
              '[whatsapp] auth vault skipped: existing creds identity does not match vault'
            )
            return { restored: 0, encryptedPresent: true, failed: false, status: 'ok' }
          }
        }

        const pending = []
        for (const [name, b64] of Object.entries(files)) {
          if (!_isVaultableName(name)) continue
          const target = path.join(baseAuth, name)
          if (fs.existsSync(target)) continue
          const decoded = _decodeStrictBase64(b64)
          if (!decoded) {
            return {
              restored,
              encryptedPresent: true,
              failed: true,
              status: 'failed',
              error: `vault entry invalid: ${name}`
            }
          }
          pending.push({ target, decoded })
        }
        for (const entry of pending) {
          secureWriteFileSync(entry.target, entry.decoded)
          restored += 1
        }
        console.log(`[whatsapp] restored ${restored} auth file(s) from encrypted vault`)
        return { restored, encryptedPresent: true, failed: false, status: 'ok' }
      } catch (err: any) {
        console.warn(
          '[whatsapp] failed to restore auth vault:',
          err && err.message ? err.message : err
        )
        return {
          restored,
          encryptedPresent: true,
          failed: true,
          status: 'failed',
          error: err?.message || String(err)
        }
      }
    }
  }
}

// Default export: production migration pre-bound to the real bridge.
// Callers (e.g. background-worker.js) can still destructure the three
// migration functions directly from this default export.
module.exports = createMigration({ encryptForStorage, decryptFromStorage })

// Also export the factory so tests can inject a mock bridge.
module.exports.createMigration = createMigration
module.exports.MAX_VAULT_FILE_BYTES = MAX_VAULT_FILE_BYTES
module.exports.MAX_VAULT_TOTAL_BYTES = MAX_VAULT_TOTAL_BYTES
module.exports.MAX_VAULT_FILES = MAX_VAULT_FILES
