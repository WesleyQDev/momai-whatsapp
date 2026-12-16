// scripts/skills/packaged/whatsapp/secure-storage-bridge.js
// Bridge between the WhatsApp worker (subprocess of node-core) and the OS
// keychain (safeStorage) which lives in the Electron main process.
//
// Flow:
//   worker (background-worker.js)
//     → process.send({ type: 'secure-storage:encrypt', requestId, payload })
//   host (extension-host-manager.js) forwards to main
//     → process.send({ type: 'secure-storage:encrypt', requestId, payload })
//   main (coreManager.ts) calls safeStorage.encryptString(...)
//     → child.send({ type: 'secure-storage:encrypt-result', requestId, ack })
//   host forwards back to worker
//     → child.send({ type: 'secure-storage:encrypt-result', requestId, ack })
//   bridge resolves the matching pending promise.
//
// On any failure (timeout, host unavailable, safeStorage unavailable) we
// resolve to null so the caller can fall back to plain text + warn. Callers
// must distinguish "nothing to encrypt/decrypt" from this real failure (the
// migration functions return a tri-state status for that).

const SECURE_STORAGE_TIMEOUT_MS = 5000

const pending = new Map<
  string,
  {
    resolve: (value: any) => void
    timeout: ReturnType<typeof setTimeout>
    recordError: (reason: string) => void
    recordSuccess: () => void
  }
>()
let nextId = 1
let lastError: string | null = null

function _recordError(reason: string) {
  lastError = reason
  try {
    console.warn(`[whatsapp] secure-storage: ${reason}`)
  } catch { }
}

/**
 * Returns the last transport/keychain error observed by the bridge (null when
 * the last completed request succeeded). Used for persistent degradation logs.
 */
function getLastSecureStorageError() {
  return lastError
}

if (typeof process !== 'undefined' && typeof process.on === 'function') {
  process.on('message', (rawMsg) => {
    if (!rawMsg || typeof rawMsg !== 'object') return
    const msg = rawMsg as { type?: string; requestId?: string; ack?: any }
    if (
      typeof msg.requestId === 'string' &&
      (msg.type === 'secure-storage:encrypt-result' ||
        msg.type === 'secure-storage:decrypt-result')
    ) {
      const handler = pending.get(msg.requestId)
      if (handler) {
        pending.delete(msg.requestId)
        clearTimeout(handler.timeout)
        const ack = msg.ack || null
        if (!ack || !ack.ok) {
          handler.recordError(ack?.error || 'host denied secure-storage request')
        } else {
          handler.recordSuccess()
        }
        handler.resolve(ack)
      }
    }
  })
}

function _request(
  requestType: string,
  payload: any
): Promise<any> {
  return new Promise<any>((resolve) => {
    if (typeof process === 'undefined' || typeof process.send !== 'function') {
      _recordError('worker IPC unavailable')
      resolve(null)
      return
    }
    const requestId = `sstorage-${nextId++}-${Date.now()}`
    const recordError = (reason: string) => {
      lastError = `${requestType}: ${reason}`
      try {
        console.warn(`[whatsapp] secure-storage ${requestType} failed: ${reason}`)
      } catch { }
    }
    const recordSuccess = () => {
      lastError = null
    }
    const timeout = setTimeout(() => {
      pending.delete(requestId)
      recordError(`timeout after ${SECURE_STORAGE_TIMEOUT_MS}ms`)
      resolve(null)
    }, SECURE_STORAGE_TIMEOUT_MS)
    pending.set(requestId, { resolve, timeout, recordError, recordSuccess })
    try {
      process.send({ type: requestType, requestId, payload })
    } catch (err: any) {
      pending.delete(requestId)
      clearTimeout(timeout)
      recordError(err?.message || 'process.send failed')
      resolve(null)
    }
  })
}

/**
 * Encrypt a plaintext string. Returns base64-encoded ciphertext, or null on failure/timeout.
 */
async function encryptForStorage(plain: any) {
  const ack = await _request('secure-storage:encrypt', { plain })
  return ack && ack.ok ? ack.encrypted : null
}

/**
 * Decrypt a base64-encoded ciphertext. Returns plaintext, or null on failure/timeout.
 */
async function decryptFromStorage(encryptedBase64: any) {
  const ack = await _request('secure-storage:decrypt', { encryptedBase64 })
  return ack && ack.ok ? ack.plain : null
}

module.exports = {
  encryptForStorage,
  decryptFromStorage,
  getLastSecureStorageError,
  SECURE_STORAGE_TIMEOUT_MS
}
