// Auth state adapter backed by the host `momai.sessionFiles` contract.
//
// Every Baileys auth file (creds, Signal sessions, pre-keys, sender keys,
// app-state sync keys) is serialized with BufferJSON, encrypted through the
// host secure-storage bridge and stored as ciphertext through sessionFiles.
// Plaintext credentials never touch disk. If encryption/decryption is
// unavailable the adapter fails closed with a visible error instead of
// falling back to plain JSON.
'use strict'

const DEFAULT_PREFIX = 'baileys-auth'
const AUTH_FILE_SUFFIX = '.enc'

function _authError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code?: string }
  err.code = code
  return err
}

function _isNotFound(error: any): boolean {
  if (!error) return false
  if (error.code === 'not_found') return true
  return /not[_ ]?found|no such file/i.test(String(error.message || error))
}

function _normalizePrefix(prefix: unknown): string {
  const raw = String(prefix || DEFAULT_PREFIX)
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
  if (!raw || raw.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw _authError('invalid_key', `Invalid sessionFiles prefix: ${String(prefix)}`)
  }
  return raw
}

/** Mirrors Baileys' file-name mapping so logical names stay portable. */
function _fixFileName(file: string): string {
  return String(file || '')
    .replace(/\//g, '__')
    .replace(/:/g, '-')
}

function _logicalPath(prefix: string, file: string): string {
  return `${prefix}/${_fixFileName(file)}${AUTH_FILE_SUFFIX}`
}

function _assertSessionFiles(sessionFiles: any): void {
  for (const method of ['write', 'read', 'list', 'remove']) {
    if (!sessionFiles || typeof sessionFiles[method] !== 'function') {
      throw _authError('session_files_unavailable', `sessionFiles.${method} is unavailable`)
    }
  }
}

function _encodeJson(value: any, BufferJSON: any): string {
  return JSON.stringify(value, BufferJSON?.replacer)
}

function _decodeJson(raw: string, BufferJSON: any): any {
  return JSON.parse(raw, BufferJSON?.reviver)
}

async function _readEncryptedText(
  sessionFiles: any,
  bridge: any,
  path: string
): Promise<string | null> {
  let record: any
  try {
    record = await sessionFiles.read(path)
  } catch (err) {
    if (_isNotFound(err)) return null
    throw err
  }
  const encrypted =
    typeof record === 'string'
      ? record.trim()
      : String(record?.text ?? '').trim()
  if (!encrypted) {
    throw _authError('decrypt_failed', `Encrypted session file is empty: ${path}`)
  }
  let plain: any
  try {
    plain = await bridge.decryptFromStorage(encrypted)
  } catch (err: any) {
    throw _authError(
      'decrypt_failed',
      `Failed to decrypt ${path}: ${err?.message || err}`
    )
  }
  if (plain === null || plain === undefined) {
    throw _authError('decrypt_failed', `Failed to decrypt ${path}: secure storage unavailable`)
  }
  return String(plain)
}

async function _writeEncryptedText(
  sessionFiles: any,
  bridge: any,
  path: string,
  plain: string
): Promise<void> {
  let encrypted: any
  try {
    encrypted = await bridge.encryptForStorage(plain)
  } catch (err: any) {
    throw _authError(
      'encryption_unavailable',
      `Failed to encrypt ${path}: ${err?.message || err}`
    )
  }
  if (typeof encrypted !== 'string' || !encrypted) {
    throw _authError(
      'encryption_unavailable',
      `Failed to encrypt ${path}: secure storage unavailable`
    )
  }
  await sessionFiles.write(path, encrypted)
}

/**
 * Reads one auth JSON document from encrypted sessionFiles. Returns null when
 * the file is absent; throws when ciphertext exists but cannot be decrypted.
 */
async function readEncryptedSessionJson(
  sessionFiles: any,
  bridge: any,
  prefix: string,
  file: string,
  BufferJSON: any = require('@whiskeysockets/baileys').BufferJSON
): Promise<{ exists: boolean; value: any }> {
  _assertSessionFiles(sessionFiles)
  const normalizedPrefix = _normalizePrefix(prefix)
  const path = _logicalPath(normalizedPrefix, file)
  const plain = await _readEncryptedText(sessionFiles, bridge, path)
  if (plain === null) return { exists: false, value: null }
  try {
    return { exists: true, value: _decodeJson(plain, BufferJSON) }
  } catch (err: any) {
    throw _authError('decrypt_failed', `Invalid JSON in ${path}: ${err?.message || err}`)
  }
}

/** Writes one auth JSON document encrypted through the host bridge. */
async function writeEncryptedSessionJson(
  sessionFiles: any,
  bridge: any,
  prefix: string,
  file: string,
  value: any,
  BufferJSON: any = require('@whiskeysockets/baileys').BufferJSON
): Promise<string> {
  _assertSessionFiles(sessionFiles)
  const normalizedPrefix = _normalizePrefix(prefix)
  const path = _logicalPath(normalizedPrefix, file)
  await _writeEncryptedText(sessionFiles, bridge, path, _encodeJson(value, BufferJSON))
  return path
}

/**
 * Removes every session file under `prefix/` (used on logout/force pairing).
 * Missing files are ignored; host errors are surfaced to the caller.
 */
async function clearSessionFilesPrefix(sessionFiles: any, prefix: string): Promise<number> {
  _assertSessionFiles(sessionFiles)
  const normalizedPrefix = _normalizePrefix(prefix)
  const files = await sessionFiles.list(`${normalizedPrefix}/`)
  let removed = 0
  for (const file of Array.isArray(files) ? files : []) {
    try {
      await sessionFiles.remove(file)
      removed += 1
    } catch (err) {
      if (!_isNotFound(err)) throw err
    }
  }
  return removed
}

/**
 * Builds a Baileys-compatible AuthenticationState whose key store is backed by
 * encrypted sessionFiles entries. Uses the same locking/round-trip semantics
 * as Baileys' useMultiFileAuthState, but fails closed on crypto errors.
 */
async function createSessionFilesAuthState(options: any = {}) {
  const {
    sessionFiles,
    bridge,
    prefix = DEFAULT_PREFIX,
    baileys = null
  } = options
  _assertSessionFiles(sessionFiles)
  if (!bridge || typeof bridge.encryptForStorage !== 'function' || typeof bridge.decryptFromStorage !== 'function') {
    throw _authError('encryption_unavailable', 'Secure storage bridge is unavailable')
  }
  const normalizedPrefix = _normalizePrefix(prefix)
  const baileysModule = baileys || require('@whiskeysockets/baileys')
  const BufferJSON = baileysModule.BufferJSON
  const initAuthCreds = baileysModule.initAuthCreds
  const AppStateSyncKeyData = baileysModule.proto?.Message?.AppStateSyncKeyData

  if (!BufferJSON || typeof initAuthCreds !== 'function') {
    throw _authError('baileys_unavailable', 'Baileys auth helpers are unavailable')
  }

  const locks = new Map<string, Promise<any>>()
  function withFileLock<T>(path: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(path) || Promise.resolve()
    const run = previous.catch(() => {}).then(task)
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    locks.set(path, settled)
    settled.then(() => {
      if (locks.get(path) === settled) locks.delete(path)
    })
    return run
  }

  async function readData(file: string): Promise<any> {
    const path = _logicalPath(normalizedPrefix, file)
    return withFileLock(path, async () => {
      const plain = await _readEncryptedText(sessionFiles, bridge, path)
      if (plain === null) return null
      try {
        return _decodeJson(plain, BufferJSON)
      } catch (err: any) {
        throw _authError('decrypt_failed', `Invalid JSON in ${path}: ${err?.message || err}`)
      }
    })
  }

  async function writeData(data: any, file: string): Promise<void> {
    const path = _logicalPath(normalizedPrefix, file)
    const plain = _encodeJson(data, BufferJSON)
    return withFileLock(path, () => _writeEncryptedText(sessionFiles, bridge, path, plain))
  }

  async function removeData(file: string): Promise<void> {
    const path = _logicalPath(normalizedPrefix, file)
    return withFileLock(path, async () => {
      try {
        await sessionFiles.remove(path)
      } catch (err) {
        if (!_isNotFound(err)) throw err
      }
    })
  }

  let creds: any = null
  const storedCreds = await readData('creds.json')
  if (storedCreds) {
    creds = storedCreds
  } else {
    creds = initAuthCreds()
  }

  return {
    state: {
      creds,
      keys: {
        get: async (type: string, ids: string[]) => {
          const data: Record<string, any> = {}
          await Promise.all(
            (Array.isArray(ids) ? ids : []).map(async (id) => {
              let value = await readData(`${type}-${id}.json`)
              if (type === 'app-state-sync-key' && value && AppStateSyncKeyData) {
                value = AppStateSyncKeyData.fromObject(value)
              }
              data[id] = value
            })
          )
          return data
        },
        set: async (data: Record<string, Record<string, any>>) => {
          const tasks: Promise<void>[] = []
          for (const category of Object.keys(data || {})) {
            const entries = data[category] || {}
            for (const id of Object.keys(entries)) {
              const value = entries[id]
              const file = `${category}-${id}.json`
              tasks.push(value ? writeData(value, file) : removeData(file))
            }
          }
          await Promise.all(tasks)
        }
      }
    },
    saveCreds: () => writeData(creds, 'creds.json')
  }
}

module.exports = {
  DEFAULT_PREFIX,
  AUTH_FILE_SUFFIX,
  createSessionFilesAuthState,
  readEncryptedSessionJson,
  writeEncryptedSessionJson,
  clearSessionFilesPrefix
}
