// scripts/skills/packaged/whatsapp/background-worker.js
// Persistent worker for WhatsApp Web connection via Baileys

const MAX_HISTORY = 300
const MAX_PERSISTED_CONVERSATIONS = 10
// The host synthesizes sentence by sentence (30s ceiling each); 20s was too
// tight when Phonon is under load and aborted audio that the server completed.
const TTS_SYNTHESIS_TIMEOUT_MS = 90000
const CHAT_HISTORY_KEY = 'chat_history'
const UNREAD_BADGE_KEY = 'whatsapp_unread_badges'
const unreadBadgeJids = new Set()
let _unreadBadgesLoaded = false
// Presence (online / visto por último) + privacy policy.
// `presenceState` only ever holds fields the policy allowed at write time; the
// payload builders re-check before emitting so a policy change hides instantly.
const PRESENCE_POLICY_KEY = 'presence_privacy'
const PRESENCE_CACHE_KEY = 'whatsapp_presence_cache'
const WA_PRIVACY_SETTINGS_KEY = 'whatsapp_privacy_settings'
// Presença é orientada a eventos: o servidor manda "available" quando o contato
// entra e "unavailable" quando sai. Um TTL curto marcava como offline quem
// estava online e apenas inativo (contagem menor que no WhatsApp). Mantemos só
// uma válvula de segurança longa para casos de socket perdido.
const PRESENCE_ONLINE_TTL_MS = 30 * 60 * 1000
// Reenvia a assinatura de presença depois desse tempo: assinaturas podem expirar
// silenciosamente no servidor e aí as mudanças param de chegar.
const PRESENCE_RESUBSCRIBE_MS = 90 * 1000
const PRESENCE_SUBSCRIBE_LIMIT = 40
const PRESENCE_RECENT_CONVERSATIONS = 20
// Overlays de conversa (chat aberto por clique) anunciados pelo panel via
// `history_overlay_presence` (opened/heartbeat/closed). Enquanto algum
// estiver aberto, `whatsapp_notification` é suprimido: a notificação abriria
// um novo overlay e substituiria o chat aberto (strategy `replace` do host).
// Badges + `whatsapp_message` (automations, NOVA, append ao vivo) continuam.
const historyOverlayPresence = new Map()
function isAnyHistoryOverlayOpen() {
  return _isHistoryOverlayOpen(historyOverlayPresence, Date.now(), _HISTORY_OVERLAY_PRESENCE_TTL_MS)
}

let makeWASocket: any,
  useMultiFileAuthState: any,
  DisconnectReason: any,
  fetchLatestBaileysVersion: any,
  makeCacheableSignalKeyStore: any,
  pino: any
let baileysLoaded = false
function loadBaileys() {
  if (baileysLoaded) return
  try {
    const start = Date.now()
    const baileys = require('@whiskeysockets/baileys')
    makeWASocket = baileys.makeWASocket || baileys.default?.makeWASocket
    useMultiFileAuthState = baileys.useMultiFileAuthState || baileys.default?.useMultiFileAuthState
    DisconnectReason = baileys.DisconnectReason
    fetchLatestBaileysVersion =
      baileys.fetchLatestBaileysVersion || baileys.default?.fetchLatestBaileysVersion
    makeCacheableSignalKeyStore =
      baileys.makeCacheableSignalKeyStore || baileys.default?.makeCacheableSignalKeyStore
    try {
      pino = require('pino')
    } catch (e: any) { }
    baileysLoaded = true
    process.send?.({ type: 'log', message: `Baileys loaded successfully in ${Date.now() - start}ms (lazy)` })
  } catch (err: any) {
    try {
      process.send?.({ type: 'log', message: `Baileys load error: ${err.message}` })
    } catch { }
    process.exit(1)
  }
}
const path = require('path')
const fs = require('node:fs/promises')
const {
  migratePlainCredsToEncrypted: _migratePlainCredsToEncrypted,
  decryptCredsForBaileys: _decryptCredsForBaileys,
  reEncryptCredsAfterBaileys: _reEncryptCredsAfterBaileys,
  vaultAuthDirDetailed: _vaultAuthDirDetailed,
  restoreAuthVault: _restoreAuthVault
} = require('./baileys-cred-migration.ts')
const {
  withTimeout,
  friendlySendError,
  classifySendError,
  isSafeRetrySendError,
  buildConnectionQrCardResult: _buildConnectionQrCardResult,
  buildMessageContent,
  sanitizeMediaFilename,
  mediaDedupeBaseName: _mediaDedupeBaseName,
  listUniqueStickerFiles: _listUniqueStickerFiles,
  findStickerByContent: _findStickerByContent,
  detectImageExtension: _detectImageExtension,
  detectVideoExtension: _detectVideoExtension,
  detectAudioExtension: _detectAudioExtension,
  resolveSafeDocumentExtension: _resolveSafeDocumentExtension,
  hasDangerousFileSignature: _hasDangerousFileSignature,
  getDeclaredMediaLength: _getDeclaredMediaLength,
  collectStreamWithLimit: _collectStreamWithLimit,
  resolveJidForSending: _resolveJidForSendingPure,
  resolveRecipientForSending: _resolveRecipientForSendingPure,
  resolveLidFallbackJid: _resolveLidFallbackJid,
  isBadRequestSendError: _isBadRequestSendError,
  rewriteSelfSendJid: _rewriteSelfSendJid,
  findExactGroupCandidates: _findExactGroupCandidates,
  normalizeRateLimitKey: _normalizeRateLimitKey,
  isAllowedSendJid: _isAllowedSendJid,
  shouldCheckWhatsAppExistence: _shouldCheckWhatsAppExistence,
  forEachYield: _forEachYield,
  isBenignBaileysLog: _isBenignBaileysLog,
  summarizeBaileysDetail: _summarizeBaileysDetail,
  isImageMessage: _isImageMessage,
  getImageNotificationText: _getImageNotificationText,
  isDocumentMessage: _isDocumentMessage,
  getDocumentNotificationText: _getDocumentNotificationText,
  isVideoMessage: _isVideoMessage,
  getVideoNotificationText: _getVideoNotificationText,
  isGifMessage: _isGifMessage,
  getGifNotificationText: _getGifNotificationText,
  getRecentChatMedia: _getRecentChatMedia,
  resolveDocumentPath: _resolveDocumentPath,
  isStatusUpdate: _isStatusUpdate,
  isChannelUpdate: _isChannelUpdate,
  shouldSuppressStatusOrChannelUpdate: _shouldSuppressStatusOrChannelUpdate,
  resolveNotificationReplyJid: _resolveNotificationReplyJid,
  getStatusTtsText: _getStatusTtsText,
  getNotificationTtsText: _getNotificationTtsText,
  resolveStatusReplyQuoted: _resolveStatusReplyQuoted,
  resolveReplyQuoted: _resolveReplyQuoted,
  extractQuotedMessage: _extractQuotedMessage,
  toUnixTimestamp,
  cacheGet: _cacheGet,
  cacheSet: _cacheSet,
  trackHistoryMessage: _trackHistoryMessage,
  loadHistoryMessages: _loadHistoryMessages,
  deleteHistoryMessages: _deleteHistoryMessages,
  isSameChat: _isSameChat,
  pruneHistoryMessages: _pruneHistoryMessages,
  HISTORY_RETENTION_MS: _HISTORY_RETENTION_MS,
  loadContacts: _loadContacts,
  syncContacts: _syncContacts,
  rekeyContacts: _rekeyContacts,
  fetchContactPage: _fetchContactPage,
  searchContacts: _searchContacts,
  mapWithConcurrency: _mapWithConcurrency,
  GROUP_FETCH_COOLDOWN_MS,
  shouldFetchGroups,
  HISTORY_OVERLAY_PRESENCE_TTL_MS: _HISTORY_OVERLAY_PRESENCE_TTL_MS,
  cleanHistoryOverlayJid: _cleanHistoryOverlayJid,
  noteHistoryOverlayPresence: _noteHistoryOverlayPresence,
  removeHistoryOverlayPresence: _removeHistoryOverlayPresence,
  isHistoryOverlayOpen: _isHistoryOverlayOpen,
  isHistoryOverlayOpenFor: _isHistoryOverlayOpenFor,
  MAX_AUDIO_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_STICKER_BYTES,
  MAX_VIDEO_BYTES,
  MAX_ATTACHMENTS_PER_SEND,
  MAX_MESSAGE_CHARS,
  MAX_TTS_TEXT_CHARS,
  MAX_TTS_JSON_BYTES,
  MAX_GIF_JSON_BYTES,
  SEND_RATE_WINDOW_MS,
  SEND_RATE_MAX_PER_WINDOW,
  pruneMediaDirectories: _pruneMediaDirectories,
  sanitizeRemoteMediaUrl: _sanitizeRemoteMediaUrl,
  normalizeAllowedApiBaseUrl: _normalizeAllowedApiBaseUrl,
  fetchWithTimeout: _fetchWithTimeout,
  readResponseBufferWithLimit: _readResponseBufferWithLimit,
  readResponseJsonWithLimit: _readResponseJsonWithLimit,
  downloadRemoteMediaBuffer: _downloadRemoteMediaBuffer,
  evaluateMediaPathPolicy: _evaluateMediaPathPolicy,
  buildSendSuccessResult,
  normalizeJidUser,
  isDecryptFailureDetail,
  shouldRepairSelfLid,
  buildSessionClearKeys,
  createDecryptFailureTracker,
  createRepairBudget,
  createBoundedMap: _createBoundedMap,
  setBoundedTimestamp: _setBoundedTimestamp,
  pruneTimestampRecord: _pruneTimestampRecord,
  redactIdentifier: _redactIdentifier,
  redactJidForLog: _redactJidForLog,
  isDebugLoggingEnabled: _isDebugLoggingEnabled,
  classifyMessagePrivacy: _classifyMessagePrivacy,
  shouldPersistHistoryEntry: _shouldPersistHistoryEntry
} = require('./worker-utils.ts')

// Presence visibility rules (Todos / Meus contatos / Exceto... / Ninguém).
// Kept in a pure module so the same decision gates the event stream, the
// `get_presence` tool and the subscriptions.
const {
  normalizePhone: _normalizePrivacyPhone,
  normalizePolicy: _normalizePresencePolicy,
  normalizeRule: _normalizePresenceRule,
  policyAllows: _presencePolicyAllows,
  shouldSubscribePresence: _shouldSubscribePresence,
  derivePolicyFromWhatsAppPrivacy: _derivePresencePolicy,
  createDefaultPolicy: _createDefaultPresencePolicy,
  applyPresencePolicy: _applyPresencePolicy,
  isPresenceFresh: _isPresenceFresh,
  isPresenceCacheFresh: _isPresenceCacheFresh,
  filterPresenceCache: _filterPresenceCache,
  subjectKeys: _presenceSubjectKeys,
  PRESENCE_CACHE_TTL_MS: _PRESENCE_CACHE_TTL_MS,
  normalizeSubjectKey: _normalizePresenceSubjectKey
} = require('./presence-privacy.ts')

const {
  createSessionFilesAuthState: _createSessionFilesAuthState,
  readEncryptedSessionJson: _readEncryptedSessionJson,
  writeEncryptedSessionJson: _writeEncryptedSessionJson,
  clearSessionFilesPrefix: _clearSessionFilesPrefix
} = require('./session-files-auth.ts')
const {
  encryptForStorage: _bridgeEncryptForStorage,
  decryptFromStorage: _bridgeDecryptFromStorage
} = require('./secure-storage-bridge.ts')
const SESSION_AUTH_PREFIX = 'baileys-auth'
const _sessionAuthBridge = {
  encryptForStorage: _bridgeEncryptForStorage,
  decryptFromStorage: _bridgeDecryptFromStorage
}

let safeStorageAvailable = true
// The migration helpers return tri-state results ({ status: 'ok' | 'noop' |
// 'failed' }). Only a real failure degrades safeStorage; 'noop' ("nothing to
// encrypt/decrypt") must never disarm encryption. A failed latch uses bounded
// exponential backoff and is reset on any successful operation.
let safeStorageRetryAt = 0
let safeStorageFailureCount = 0
let safeStorageDegraded = false
const SAFE_STORAGE_RETRY_BASE_MS = 5000
const SAFE_STORAGE_RETRY_MAX_MS = 5 * 60 * 1000
let _authMode: 'sessionFiles' | 'legacy' | null = null
let _cachedAuthCreds: any = null

/**
 * Runs an encrypted secure-storage request only when the bridge can cipher.
 * On failure the caller must fail closed (no plaintext fallback).
 */
function _isAuthCredsUsable(creds: any): boolean {
  return Boolean(
    creds &&
      (creds.registered === true || Boolean(creds.me?.id)) &&
      Number.isFinite(creds.registrationId) &&
      creds.registrationId > 0
  )
}

async function _probeSessionFiles(): Promise<string[] | null> {
  try {
    const files = await momai.sessionFiles.list(`${SESSION_AUTH_PREFIX}/`)
    if (!Array.isArray(files)) throw new Error('sessionFiles.list returned a non-array')
    return files
  } catch (err: any) {
    momai.log(
      `[whatsapp] sessionFiles unavailable (${err?.code || err?.message || err}); using legacy encrypted auth dir`
    )
    return null
  }
}

async function _migrateLegacyAuthDirToSessionFiles(authDir: string) {
  const fsSync = require('fs')
  if (!fsSync.existsSync(authDir)) return { migrated: 0, names: [] as string[] }
  let BufferJSON: any = null
  try {
    BufferJSON = require('@whiskeysockets/baileys').BufferJSON
  } catch {}
  const names = fsSync
    .readdirSync(authDir)
    .filter((name: string) => name.endsWith('.json') && name !== 'creds.json.enc')
  const migratedNames: string[] = []
  for (const name of names) {
    const fullPath = path.join(authDir, name)
    try {
      const stat = fsSync.statSync(fullPath)
      if (!stat.isFile()) continue
      const raw = fsSync.readFileSync(fullPath, 'utf-8')
      const parsed = BufferJSON ? JSON.parse(raw, BufferJSON.reviver) : JSON.parse(raw)
      await _writeEncryptedSessionJson(
        momai.sessionFiles,
        _sessionAuthBridge,
        SESSION_AUTH_PREFIX,
        name,
        parsed,
        BufferJSON || undefined
      )
      migratedNames.push(name)
    } catch (err: any) {
      momai.log(
        `[whatsapp] ERROR: failed to migrate legacy auth file ${name}: ${err?.message || err}`
      )
      throw err
    }
  }
  if (migratedNames.includes('creds.json')) {
    // Verify the encrypted copy is readable before removing any plain file.
    const verified = await _readEncryptedSessionJson(
      momai.sessionFiles,
      _sessionAuthBridge,
      SESSION_AUTH_PREFIX,
      'creds.json',
      BufferJSON || undefined
    )
    if (!verified.exists || !verified.value) {
      throw new Error('Migrated creds.json could not be read back from sessionFiles')
    }
  }
  return { migrated: migratedNames.length, names: migratedNames }
}

function _cleanupLegacyAuthDir(authDir: string, migratedNames: string[]) {
  const fsSync = require('fs')
  const removable = new Set(migratedNames)
  // Encrypted legacy backups are superseded by encrypted sessionFiles records.
  removable.add('creds.json.enc')
  removable.add('auth-vault.enc')
  for (const name of removable) {
    try {
      const fullPath = path.join(authDir, name)
      if (fsSync.existsSync(fullPath)) fsSync.unlinkSync(fullPath)
    } catch {}
  }
}

async function _initAuthStorage() {
  const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
  const files = await _probeSessionFiles()
  if (files) {
    _authMode = 'sessionFiles'
    let sessionFiles = files
    const hasCreds = sessionFiles.includes(`${SESSION_AUTH_PREFIX}/creds.json.enc`)
    if (!hasCreds) {
      // One-time migration from the legacy local auth directory (including a
      // restored vault) to encrypted sessionFiles records.
      await restoreAuthVault(authDir)
      try {
        const fsSync = require('fs')
        if (
          !fsSync.existsSync(path.join(authDir, 'creds.json')) &&
          fsSync.existsSync(path.join(authDir, 'creds.json.enc'))
        ) {
          await decryptCredsForBaileys(authDir)
        }
      } catch {}
      try {
        const migrated = await _migrateLegacyAuthDirToSessionFiles(authDir)
        if (migrated.migrated > 0) {
          momai.log(
            `[whatsapp] migrated ${migrated.migrated} legacy auth file(s) to encrypted sessionFiles`
          )
          _cleanupLegacyAuthDir(authDir, migrated.names)
          sessionFiles = await momai.sessionFiles.list(`${SESSION_AUTH_PREFIX}/`)
        }
      } catch (err: any) {
        momai.log(
          `[whatsapp] ERROR: auth migration to sessionFiles failed: ${err?.message || err}`
        )
      }
    }
    if (sessionFiles.includes(`${SESSION_AUTH_PREFIX}/creds.json.enc`)) {
      // Remove any stale legacy plain files once encrypted records exist.
      try {
        const fsSync = require('fs')
        if (fsSync.existsSync(authDir)) {
          for (const name of fsSync.readdirSync(authDir)) {
            if (name === 'worker.lock') continue
            try {
              fsSync.unlinkSync(path.join(authDir, name))
            } catch { }
          }
        }
      } catch { }
      try {
        const loaded = await _readEncryptedSessionJson(
          momai.sessionFiles,
          _sessionAuthBridge,
          SESSION_AUTH_PREFIX,
          'creds.json'
        )
        _cachedAuthCreds = loaded.exists ? loaded.value : null
      } catch (err: any) {
        _cachedAuthCreds = null
        momai.log(
          `[whatsapp] ERROR: failed to decrypt credentials from sessionFiles: ${err?.message || err}`
        )
      }
    } else {
      _cachedAuthCreds = null
    }
    return
  }
  _authMode = 'legacy'
  await restoreAuthVault(authDir)
}

async function _clearAuthStorage(authDir: string) {
  if (_authMode === 'sessionFiles') {
    try {
      const removed = await _clearSessionFilesPrefix(momai.sessionFiles, SESSION_AUTH_PREFIX)
      if (removed > 0) momai.log(`[whatsapp] removed ${removed} encrypted auth file(s) from sessionFiles`)
    } catch (err: any) {
      momai.log(`[whatsapp] ERROR: failed to clear encrypted sessionFiles auth: ${err?.message || err}`)
    }
    _cachedAuthCreds = null
  }
  try {
    const fsSync = require('fs')
    if (fsSync.existsSync(authDir)) fsSync.rmSync(authDir, { recursive: true, force: true })
  } catch (err: any) {
    momai.log(`[whatsapp] Auth storage wipe failed: ${err?.message || err}`)
  }
}

async function _readActiveAuthCreds(): Promise<any | null> {
  if (_authMode === 'sessionFiles') return _cachedAuthCreds
  try {
    const credsPath = path.join(momai.storage.storageDir, 'baileys-auth', 'creds.json')
    const content = await fs.readFile(credsPath, 'utf-8')
    return JSON.parse(content)
  } catch {
    return null
  }
}

function _safeStorageCanAttempt(now = Date.now()) {
  return safeStorageAvailable || now >= safeStorageRetryAt
}

function _noteSafeStorageSuccess(context: any) {
  if (safeStorageDegraded || !safeStorageAvailable) {
    momai.log(`[whatsapp] safeStorage recovered during ${context}`)
  }
  safeStorageAvailable = true
  safeStorageRetryAt = 0
  safeStorageFailureCount = 0
  safeStorageDegraded = false
}

function _noteSafeStorageFailure(context: any, detail: any) {
  safeStorageFailureCount += 1
  const delay = Math.min(
    SAFE_STORAGE_RETRY_MAX_MS,
    SAFE_STORAGE_RETRY_BASE_MS * Math.pow(2, safeStorageFailureCount - 1)
  )
  safeStorageAvailable = false
  safeStorageRetryAt = Date.now() + delay
  safeStorageDegraded = true
  momai.log(
    `[whatsapp] WARN: safeStorage degraded during ${context}: ${detail || 'unavailable'}; ` +
      `credentials stay plain, retrying in ${Math.round(delay / 1000)}s`
  )
}

function _migrationStatus(result: any) {
  if (result && typeof result === 'object' && typeof result.status === 'string') {
    return result.status
  }
  return result ? 'ok' : 'noop'
}

async function _runSafeStorageStep(context: any, operation: any, onOk?: any) {
  if (!_safeStorageCanAttempt()) return false
  try {
    const result = await operation()
    const status = _migrationStatus(result)
    if (status === 'failed') {
      _noteSafeStorageFailure(context, result?.error)
      return false
    }
    if (status === 'ok') {
      _noteSafeStorageSuccess(context)
      return onOk ? onOk(result) : true
    }
    return false
  } catch (err: any) {
    _noteSafeStorageFailure(context, err?.message || String(err))
    return false
  }
}

async function migratePlainCredsToEncrypted(baseAuth: any) {
  return _runSafeStorageStep('migrate', () => _migratePlainCredsToEncrypted(baseAuth))
}

async function decryptCredsForBaileys(baseAuth: any) {
  return _runSafeStorageStep('decrypt', () => _decryptCredsForBaileys(baseAuth))
}

async function reEncryptCredsAfterBaileys(baseAuth: any) {
  return _runSafeStorageStep('reencrypt', () => _reEncryptCredsAfterBaileys(baseAuth))
}

// Auth vault (item 1): all auth files encrypted at rest on clean shutdown and
// restored on startup. Plain files may only be deleted after the socket is
// closed; while a socket is alive the vault acts as a backup only.
async function vaultAuthDir(baseAuth: any, opts: any = {}) {
  const effectiveOpts: any = { ...opts }
  if (effectiveOpts.deletePlain && (sock || connected)) {
    momai.log(
      '[whatsapp] WARN: vaultAuthDir deletePlain blocked while socket is live; keeping plain files'
    )
    effectiveOpts.deletePlain = false
  }
  return _runSafeStorageStep('vault', () => _vaultAuthDirDetailed(baseAuth, effectiveOpts))
}

async function restoreAuthVault(baseAuth: any) {
  if (!_safeStorageCanAttempt()) {
    return { restored: 0, encryptedPresent: false, failed: false, status: 'noop', skipped: true }
  }
  try {
    const result = await _restoreAuthVault(baseAuth)
    const status = _migrationStatus(result)
    if (status === 'failed' || (result && result.failed)) {
      _noteSafeStorageFailure('restore', result?.error)
      return result || { restored: 0, encryptedPresent: true, failed: true, status: 'failed' }
    }
    if (status === 'ok') _noteSafeStorageSuccess('restore')
    return result || { restored: 0, encryptedPresent: false, failed: false, status: 'noop' }
  } catch (err: any) {
    _noteSafeStorageFailure('restore', err?.message || String(err))
    return {
      restored: 0,
      encryptedPresent: true,
      failed: true,
      status: 'failed',
      error: err?.message || String(err)
    }
  }
}

// Crash protection — log instead of exiting on unhandled errors
process.on('uncaughtException', (err: any) => {
  try {
    process.send?.({ type: 'log', message: `UNCAUGHT: ${err.message}` })
  } catch { }
})
process.on('unhandledRejection', (err: any) => {
  try {
    process.send?.({ type: 'log', message: `UNHANDLED: ${(err && err.message) || err}` })
  } catch { }
})

const DISABLED_CONTACTS_KEY = 'disabled_contacts'
const workerStartTime = Math.floor(Date.now() / 1000)
// Last successful (re)connect, updated on every connection open. Messages with a
// timestamp older than this were sent while the app was closed and must land in
// history without opening the overlay.
let lastConnectAtSec = workerStartTime
// Message ids already processed, guards against Baileys delivering the same
// upsert twice (notify + append) which opened two identical overlays.
// Keyed by message id alone: the same logical message can arrive with a
// different remoteJid format (s.whatsapp.net vs lid).
const notifiedMessageIds = new Set()
/**
 * Marks a message id as already processed so a retransmission (notify +
 * append, or the echo of our own send) is never tracked or emitted twice.
 * Own sends are registered right after `sock.sendMessage` resolves.
 */
function markMessageNotified(messageId: any) {
  const id = messageId ? String(messageId) : null
  if (!id) return
  notifiedMessageIds.add(id)
  if (notifiedMessageIds.size > 500) {
    const oldest = notifiedMessageIds.values().next().value
    notifiedMessageIds.delete(oldest)
  }
}
// Last overlay content + time, suppresses retransmissions that arrive with a
// fresh message id but identical content within a short window.
let lastOverlayKey = ''
let lastOverlayAt = 0
const CONTACT_NAMES_KEY = 'contact_names'
const WA_CONTACTS_KEY = 'wa_contacts'
const SETTINGS_KEY = 'settings'
const ACTIONS_KEY = 'actions'
const DEFAULT_CONTACT_KEY = 'default_contact'
const DELETED_CONVERSATIONS_KEY = 'deleted_conversations'
const DELETED_CONVERSATION_NAMES_KEY = 'deleted_conversation_names'
const DELETED_TOMBSTONE_RETENTION_SEC = 90 * 24 * 60 * 60
let deletedConversations: Record<string, number> = {}
// Tombstones por NOME normalizado (ex: "piriguetes", "paisao", "paiso"):
// cobrem divergência de formato de JID (@lid vs @s.whatsapp.net) entre o
// momento do delete e o reload. Mapa nome -> deletedAt (segundos).
let deletedConversationNames: Record<string, number> = {}
const _msgTombstoneIndex = new Map<string, number>()
const _chatTombstoneIndex = new Map<string, number>()

function _rebuildTombstoneIndexes() {
  _msgTombstoneIndex.clear()
  _chatTombstoneIndex.clear()
  for (const [key, rawTs] of Object.entries(deletedConversations || {})) {
    const ts = Number(rawTs) || 0
    if (!ts) continue
    if (key.startsWith('msg_')) _msgTombstoneIndex.set(key.slice('msg_'.length), ts)
    else _chatTombstoneIndex.set(key, ts)
  }
}

function _pruneAllTombstones(nowSec = Math.floor(Date.now() / 1000)) {
  const removedConversations = _pruneTimestampRecord(
    deletedConversations,
    nowSec,
    DELETED_TOMBSTONE_RETENTION_SEC
  )
  const removedNames = _pruneTimestampRecord(
    deletedConversationNames,
    nowSec,
    DELETED_TOMBSTONE_RETENTION_SEC
  )
  if (removedConversations > 0) _rebuildTombstoneIndexes()
  return removedConversations + removedNames
}

async function _persistDeletedConversations() {
  _pruneAllTombstones()
  if (!_currentPhone) return false
  try {
    await momai.storage.set(_getDeletedConversationsKey(), deletedConversations)
    return true
  } catch (err: any) {
    momai.log(`persistDeletedConversations: ${err?.code || ''} ${err?.message || err}`)
    return false
  }
}
function _normalizeConversationName(str: any) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .trim()
}
function _getDeletedConversationNamesKey() {
  return _currentPhone ? `${DELETED_CONVERSATION_NAMES_KEY}-${_currentPhone}` : DELETED_CONVERSATION_NAMES_KEY
}
async function loadDeletedConversationNames() {
  // Fail closed: unscoped tombstones are never read without an account phone.
  if (!_currentPhone) return
  try {
    const scopedKey = _getDeletedConversationNamesKey()
    let legacyFound = false
    const readInto = async (key: string) => {
      const saved = await momai.storage.get(key)
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        for (const [name, ts] of Object.entries(saved)) {
          const norm = _normalizeConversationName(name)
          if (!norm) continue
          const prev = deletedConversationNames[norm] || 0
          const cur = Number(ts) || 0
          if (cur > prev) deletedConversationNames[norm] = cur
        }
      }
    }
    try {
      await readInto(scopedKey)
    } catch { }
    try {
      await readInto(DELETED_CONVERSATION_NAMES_KEY)
      legacyFound = true
    } catch { }
    _pruneAllTombstones()
    if (legacyFound) {
      await saveDeletedConversationNames()
      try {
        if (typeof momai.storage.delete === 'function') {
          await momai.storage.delete(DELETED_CONVERSATION_NAMES_KEY)
        }
      } catch { }
    }
  } catch { }
}
async function saveDeletedConversationNames() {
  if (!_currentPhone) return
  _pruneAllTombstones()
  try {
    await momai.storage.set(_getDeletedConversationNamesKey(), deletedConversationNames)
  } catch (e: any) {
    momai.log(`saveDeletedConversationNames: ${e?.message || e}`)
  }
}
/** True se algum dos nomes (from/groupName/etc) foi apagado e a msg é anterior ao delete. */
function isNameDeleted(names: any, timestampSec: any = 0) {
  const ts = Number(timestampSec) || 0
  const list = Array.isArray(names) ? names : [names]
  for (const n of list) {
    const norm = _normalizeConversationName(n)
    if (!norm) continue
    const deletedAt = deletedConversationNames[norm]
    if (deletedAt && (!ts || ts <= Number(deletedAt))) return true
  }
  return false
}

// Self-contained momai bridge (not loaded via extension-host-worker).
// The host always hands the worker its mode-scoped storage directory; never
// derive sibling data paths from MOMAI_DATA_DIR/__dirname.
const _skillId = process.env.MOMAI_EXTENSION_ID || 'momai-whatsapp'
const _storageBaseEnv = String(process.env.MOMAI_EXTENSION_STORAGE_DIR || '').trim()
if (!_storageBaseEnv) {
  throw new Error('MOMAI_EXTENSION_STORAGE_DIR is required by the WhatsApp worker')
}
const _storageBase = path.resolve(_storageBaseEnv)
// Host contract note (MF-13): Signal auth credentials use encrypted
// momai.sessionFiles when the host exposes it (legacy local auth dir fallback
// below). Media files still use this mode-scoped storageDir because the public
// SDK only exposes read-only media URLs (no upload/write API) and sessionFiles
// caps (5 MB/file) are unsuitable for documents/videos.

function _debugLog(...args: any[]) {
  if (_isDebugLoggingEnabled()) console.log(...args)
}

// Host-owned storage via IPC (Phase 1): same storage/collections/sessionFiles
// shape as the pool bridge, executed by the parent process against the
// extension's SQLite database. Replaces the former self-contained JSON files.
const { createIpcMomai: _createIpcMomai } = require('./worker-utils.ts')
let _storageResponseListener: ((msg: any) => void) | null = null
const _ipcMomai = _createIpcMomai({
  send: (msg: any) => {
    try {
      if (typeof process.send === 'function' && process.connected !== false) {
        process.send(msg)
      }
    } catch { }
  },
  onResponse: (fn: any) => {
    _storageResponseListener = fn
  },
  storageDir: _storageBase,
  log: (msg: any) => {
    try {
      if (typeof process.send === 'function' && process.connected !== false) {
        process.send?.({ type: 'log', message: String(msg) })
      }
    } catch { }
  }
})

const momai = {
  log: (msg: any) => {
    try {
      if (typeof process.send === 'function' && process.connected !== false) {
        process.send?.({ type: 'log', message: String(msg) })
      }
    } catch { }
  },
  sendEvent: (eventType: any, data: any) => {
    try {
      if (typeof process.send === 'function' && process.connected !== false) {
        process.send({ type: 'event', eventType: String(eventType), data })
      }
    } catch { }
  },
  sendStructuredResponse: (data: any) => {
    try {
      if (typeof process.send === 'function' && process.connected !== false) {
        process.send({ type: 'structured_response', data })
      }
    } catch { }
  },
  storage: _ipcMomai.storage,
  collections: _ipcMomai.collections,
  sessionFiles: _ipcMomai.sessionFiles
}

// Actions config ("quando chegar mensagem → executar X") + default contact for
// pre-filling the "para quem" field. Persisted in the extension storage and
// attached to the whatsapp_message event for the host to execute (MOM-115).
async function getActionsConfig() {
  try {
    const stored = await momai.storage.get(ACTIONS_KEY)
    return Array.isArray(stored) ? stored : []
  } catch {
    return []
  }
}

async function saveActionsConfig(actions: any) {
  await momai.storage.set(ACTIONS_KEY, Array.isArray(actions) ? actions : [])
}

function _normalize(str: any) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

const WHEN_KEYS = ['contact', 'groupName', 'isGroup', 'startsWith', 'endsWith', 'contains']

function _toBool(v: any) {
  if (v === true || v === false) return v
  if (v === 'true') return true
  if (v === 'false') return false
  return undefined
}

function _hasWhen(action: any) {
  const when = action && action.when
  if (!when || typeof when !== 'object') return false
  return WHEN_KEYS.some((k: any) => {
    if (k === 'isGroup') return _toBool(when[k]) !== undefined
    const v = when[k]
    return typeof v === 'string' && v.trim().length > 0
  })
}

/**
 * Filtro de gatilho das actions do whatsapp_message: each action can carry an
 * optional `when` with:
 *   contact?, groupName?, isGroup?   -> remetente/conversa
 *   startsWith?, endsWith?, contains? -> conteúdo da mensagem
 * Empty/absent fields mean "any". The action only runs when the incoming
 * message matches every filled trigger (AND).
 */
function actionMatchesEvent(action: any, data: any) {
  if (!action || typeof action !== 'object') return false
  if (!_hasWhen(action)) return true
  const when = action.when
  const evt = data || {}

  if (typeof when.contact === 'string' && when.contact.trim()) {
    const q = _normalize(when.contact)
    if (
      !_normalize(evt.contact).includes(q) &&
      !_normalize(evt.contactJid).includes(q) &&
      !_normalize(evt.senderJid).includes(q)
    ) return false
  }
  if (typeof when.groupName === 'string' && when.groupName.trim()) {
    if (!_normalize(evt.groupName).includes(_normalize(when.groupName))) return false
  }
  const wantGroup = _toBool(when.isGroup)
  if (wantGroup !== undefined && !!evt.isGroup !== wantGroup) return false

  const msg = _normalize(evt.message)
  if (typeof when.startsWith === 'string' && when.startsWith.trim()) {
    if (!msg.startsWith(_normalize(when.startsWith))) return false
  }
  if (typeof when.endsWith === 'string' && when.endsWith.trim()) {
    if (!msg.endsWith(_normalize(when.endsWith))) return false
  }
  if (typeof when.contains === 'string' && when.contains.trim()) {
    if (!msg.includes(_normalize(when.contains))) return false
  }
  return true
}

async function getDefaultContact() {
  try {
    const stored = await momai.storage.get(DEFAULT_CONTACT_KEY)
    return typeof stored === 'string' && stored.trim() ? stored.trim() : null
  } catch {
    return null
  }
}

class MessageRetryCache {
  store: any
  constructor(maxEntries = 500) {
    this.store = _createBoundedMap(maxEntries)
  }
  get(key: any) {
    return this.store.get(key)
  }
  set(key: any, value: any) {
    this.store.set(key, value)
  }
  del(key: any) {
    this.store.delete(key)
  }
  delete(key: any) {
    this.store.delete(key)
  }
  has(key: any) {
    return this.store.has(key)
  }
  clear() {
    this.store.clear()
  }
}
const msgRetryCounterCache = new MessageRetryCache(500)

const fsSync = require('fs')
// jid -> timestamp of last repair request; bounded/expired to avoid growth.
const lastSessionReset = new Map()
// A stuck own-device session retries the same message every ~5.5s. Only clear
// after a few failures so a transient decrypt error never destroys a session.
const selfLidFailureTracker = createDecryptFailureTracker({ threshold: 3, maxEntries: 500 })
// At most two own-LID clears per hour. If the phone never re-handshakes, the
// user needs a fresh pairing; stop hammering the session store.
const selfLidRepairBudget = createRepairBudget({ max: 2, windowMs: 60 * 60 * 1000 })
const selfLidRepairWarned = new Set()

function isPidRunning(pid: any) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e: any) {
    return e.code === 'EPERM'
  }
}

function _readLockContent(lockFile: any) {
  try {
    return fsSync.readFileSync(lockFile, 'utf-8').trim()
  } catch (err: any) {
    if (err && err.code === 'ENOENT') return ''
    throw err
  }
}

function _lockOwnerState(content: any, myLockToken: any) {
  if (!content) return 'stale'
  if (content === myLockToken) return 'mine'
  const [pidStr, threadStr] = content.split(':')
  const existingPid = parseInt(pidStr, 10)
  if (!Number.isFinite(existingPid) || existingPid <= 0) return 'stale'
  if (existingPid === process.pid) {
    const existingThread = threadStr ? parseInt(threadStr, 10) : null
    let currentThreadId = 0
    try {
      const wt = require('node:worker_threads')
      currentThreadId = wt.threadId || 0
    } catch { }
    if (existingThread === null || existingThread === currentThreadId) return 'mine'
    // Same process, another live worker thread: holds the lock.
    return 'busy'
  }
  return isPidRunning(existingPid) ? 'busy' : 'stale'
}

async function acquireLock() {
  const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
  const lockFile = path.join(authDir, 'worker.lock')
  if (!fsSync.existsSync(authDir)) {
    fsSync.mkdirSync(authDir, { recursive: true })
  }
  let currentThreadId = 0
  try {
    const wt = require('node:worker_threads')
    currentThreadId = wt.threadId || 0
  } catch { }
  const myLockToken = currentThreadId ? `${process.pid}:${currentThreadId}` : String(process.pid)

  // A worker restart (host hot-reload / health restart) can briefly overlap with
  // the previous worker still releasing the lock. Retry before giving up, but
  // NEVER override a lock held by a live PID. Stale locks (dead PID / corrupt
  // content) are removed and re-created atomically with O_EXCL ('wx'); if two
  // contenders race for a stale lock only one can create the new file.
  const MAX_ATTEMPTS = 6
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const fd = fsSync.openSync(lockFile, 'wx', 0o600)
      try {
        fsSync.writeFileSync(fd, myLockToken, 'utf-8')
      } finally {
        fsSync.closeSync(fd)
      }
      momai.log(`[whatsapp] Acquired worker lock (${myLockToken})`)
      return
    } catch (err: any) {
      if (!err || err.code !== 'EEXIST') throw err
    }

    let content = ''
    try {
      content = _readLockContent(lockFile)
    } catch (err: any) {
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 250))
        continue
      }
      throw new Error(`Failed to read worker lock: ${err?.message || err}`)
    }
    const owner = _lockOwnerState(content, myLockToken)
    if (owner === 'mine') {
      momai.log(`[whatsapp] Worker lock already held by this worker (${myLockToken})`)
      return
    }
    if (owner === 'busy') {
      if (attempt >= MAX_ATTEMPTS) {
        throw new Error(`Worker lock held by live instance (${content})`)
      }
      momai.log(
        `[whatsapp] Another instance is running (${content}); retrying lock (${attempt}/${MAX_ATTEMPTS - 1})...`
      )
      await new Promise((r) => setTimeout(r, 1000))
      continue
    }
    // Dead PID or corrupt lock: unlink and let the next openSync('wx') race
    // decide the single winner. If another worker already replaced it, unlink
    // may remove the new lock? Re-check content before removing.
    try {
      const current = _readLockContent(lockFile)
      if (current === content) {
        fsSync.unlinkSync(lockFile)
        momai.log(`[whatsapp] Removed stale worker lock (${content || 'empty'})`)
      }
    } catch (err: any) {
      if (err && err.code !== 'ENOENT') {
        momai.log(`[whatsapp] Failed to remove stale lock: ${err.message}`)
      }
    }
  }
  throw new Error('Could not acquire worker lock')
}

function releaseLock() {
  const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
  const lockFile = path.join(authDir, 'worker.lock')
  let currentThreadId = 0
  try {
    const wt = require('node:worker_threads')
    currentThreadId = wt.threadId || 0
  } catch { }
  const myLockToken = currentThreadId ? `${process.pid}:${currentThreadId}` : String(process.pid)

  try {
    if (fsSync.existsSync(lockFile)) {
      const content = fsSync.readFileSync(lockFile, 'utf-8').trim()
      if (content === myLockToken) {
        fsSync.unlinkSync(lockFile)
        momai.log(`[whatsapp] Released worker lock (${myLockToken})`)
      }
    }
  } catch (err: any) {
    momai.log(`[whatsapp] Failed to release lockfile: ${err.message}`)
  }
}

async function loadMessageCaches() {
  try {
    const sent = await _cacheGet(momai, 'message_cache_sent')
    if (sent && typeof sent === 'object') {
      for (const [k, v] of Object.entries(sent)) {
        sentMessagesCache.set(k, v)
      }
    }
    const stored = await _cacheGet(momai, 'message_cache_store')
    if (stored && typeof stored === 'object') {
      for (const [k, v] of Object.entries(stored)) {
        messageStore.set(k, v)
      }
    }
    momai.log(
      `[whatsapp] Loaded cached messages: sent=${sentMessagesCache.size}, store=${messageStore.size}`
    )
  } catch (err: any) {
    momai.log(`[whatsapp] Failed to load message caches: ${err.message}`)
  }
}

let saveCacheTimer: ReturnType<typeof setTimeout> | null = null
const CACHE_TRIM_TARGET = 1000
const CACHE_TRIM_TARGET_ON_QUOTA = 300
let cacheQuotaWarnedAt = 0
function queueSaveMessageCaches() {
  if (saveCacheTimer) return
  saveCacheTimer = setTimeout(async () => {
    saveCacheTimer = null
    try {
      await _persistMessageCaches()
    } catch (err: any) {
      // Quota (5MB): encolhe os caches e tenta uma vez antes de reclamar.
      _trimMessageCaches(CACHE_TRIM_TARGET_ON_QUOTA)
      try {
        await _persistMessageCaches()
      } catch (err2: any) {
        const now = Date.now()
        if (now - cacheQuotaWarnedAt > 60000) {
          cacheQuotaWarnedAt = now
          momai.log(`[whatsapp] message caches ainda excedem a quota após trim: ${err2.message}`)
        }
      }
    }
  }, 10000)
}

async function _persistMessageCaches() {
  const sentObj = Object.fromEntries(sentMessagesCache.entries())
  const storeObj = Object.fromEntries(messageStore.entries())
  await _cacheSet(momai, 'message_cache_sent', sentObj)
  await _cacheSet(momai, 'message_cache_store', storeObj)
}

const SESSION_REPAIR_COOLDOWN_MS = 300000 // 5 minutes

async function repairSession(jid: any) {
  if (!jid) return
  // Contact LID sessions are owned by WhatsApp's multi-device protocol and must
  // never be cleared here: that destroys the multi-device state and causes
  // permanent "No session record" failures. Own-LID recovery is handled
  // separately by repairSelfLidSession(), gated by fromMe + a retry threshold.
  if (jid.endsWith('@lid')) {
    return
  }

  const now = Date.now()
  const lastReset = lastSessionReset.get(jid) || 0
  // Rate-limit: max 1 reset per 5 minutes
  if (now - lastReset < SESSION_REPAIR_COOLDOWN_MS) {
    return
  }
  _markSessionReset(jid, now)
  momai.log(`[whatsapp] Triggering session repair for ${_redactJidForLog(jid)} (Signal re-handshake)`)

  if (jid.endsWith('@g.us')) {
    await resetGroupSenderKeyMemory(jid)
    return
  }

  await forceClearSession(jid)
}

function getAltJid(jid: any) {
  if (!jid || typeof jid !== 'string' || !jid.endsWith('@s.whatsapp.net')) return null
  const digits = normalizeJidUser(jid)
  if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
    const altDigits = digits.slice(0, 4) + digits.slice(5)
    return `${altDigits}@s.whatsapp.net`
  } else if (digits.startsWith('55') && digits.length === 12) {
    const altDigits = digits.slice(0, 4) + '9' + digits.slice(4)
    return `${altDigits}@s.whatsapp.net`
  }
  return null
}

function getSessionFiles(authDir: any, jid: any) {
  if (!jid || !fsSync.existsSync(authDir)) return []
  const digits = normalizeJidUser(jid)
  if (!digits) return []

  const targetDigitsList = [digits]
  const alt = getAltJid(jid)
  if (alt) {
    const altDigits = normalizeJidUser(alt)
    if (altDigits) targetDigitsList.push(altDigits)
  }

  try {
    const allFiles = fsSync.readdirSync(authDir)
    const matchingFiles = []
    for (const f of allFiles) {
      if (!f.startsWith('session-') || !f.endsWith('.json')) continue
      const rest = f.slice('session-'.length, -'.json'.length)
      const userDigits = rest.split('.')[0]
      if (targetDigitsList.includes(userDigits)) {
        matchingFiles.push(path.join(authDir, f))
      }
    }
    return matchingFiles
  } catch {
    return []
  }
}

/**
 * Apaga a sessão Signal de um contato (memória + arquivo, via keys.set do
 * Baileys). Uma sessão criada mas nunca confirmada (baseKeyType 1) faz o
 * WhatsApp aceitar o envio e deixar a mensagem para sempre no relógio
 * "Aguardando mensagem". Limpar a sessão força o Baileys a refazer o handshake
 * de prekeys na próxima tentativa.
 *
 * NÃO usa fsSync.unlinkSync direto nos arquivos `session-*.json`: o Baileys com
 * useMultiFileAuthState lê/escreve esses arquivos a cada operação, e remover do
 * disco por fora do file-lock interno causa corrida (arquivo some no meio de uma
 * leitura → decriptação falha → handleLogEvent → repairSession → loop de
 * ressincronização). `keys.set({ session: { jid: null } })` remove os arquivos
 * com o lock do próprio Baileys (removeData).
 */
async function forceClearSession(jid: any) {
  if (!jid) return

  const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
  const sessionFiles = getSessionFiles(authDir, jid)
  const digits = normalizeJidUser(jid)
  const alt = getAltJid(jid)
  const altDigits = alt ? normalizeJidUser(alt) : null

  if (sock?.authState?.keys?.set) {
    try {
      const keysToNull: Record<string, null> = buildSessionClearKeys(
        jid,
        sessionFiles.map((file: any) => path.basename(file)),
        alt
      ) as Record<string, null>

      for (const d of [digits, altDigits].filter(Boolean)) {
        keysToNull[`${d}`] = null
        keysToNull[`${d}.0`] = null
        keysToNull[`${d}.1`] = null
        keysToNull[`${d}:0`] = null
        keysToNull[`${d}-0`] = null
        keysToNull[`${d}@s.whatsapp.net`] = null
        keysToNull[`${d}:0@s.whatsapp.net`] = null
      }

      await sock.authState.keys.set({ session: keysToNull })
      momai.log(`[whatsapp] Cleared session for ${_redactJidForLog(jid)} (Signal re-handshake on next send)`)
    } catch (err: any) {
      momai.log(`[whatsapp] Failed to clear session for ${_redactJidForLog(jid)}: ${err.message}`)
    }
  } else {
    for (const file of sessionFiles) {
      try {
        fsSync.unlinkSync(file)
        momai.log(`[whatsapp] Cleared stale session file: ${_redactIdentifier(path.basename(file))}`)
      } catch (err: any) {
        momai.log(
          `[whatsapp] Failed to delete session file ${_redactIdentifier(path.basename(file))}: ${err.message}`
        )
      }
    }
  }
}

function getSelfLidUser() {
  const lid = sock?.user?.lid || sock?.authState?.creds?.me?.lid || ''
  return normalizeJidUser(lid)
}

/**
 * Clears the Signal sessions with our own LID devices (phone + other linked
 * devices) so the next retry includes a fresh PreKey bundle. This is the only
 * LID case the extension repairs: contact LIDs are owned by WhatsApp's
 * multi-device protocol and must never be cleared here (v0.12.0 regression).
 */
async function repairSelfLidSession(reason: any) {
  const lidUser = getSelfLidUser()
  if (!lidUser) return
  const cooldownKey = `self-lid:${lidUser}`
  const now = Date.now()
  const lastReset = lastSessionReset.get(cooldownKey) || 0
  if (now - lastReset < SESSION_REPAIR_COOLDOWN_MS) return
  const budget = selfLidRepairBudget.tryAcquire(lidUser, now)
  if (!budget.allowed) {
    if (!selfLidRepairWarned.has(lidUser)) {
      selfLidRepairWarned.add(lidUser)
      momai.log(
        `[whatsapp] Own LID session still failing after ${budget.attempts} repairs; ` +
        'a new WhatsApp pairing may be required'
      )
    }
    return
  }
  _markSessionReset(cooldownKey, now)
  momai.log(`[whatsapp] Clearing own LID sessions (${reason})`)
  await forceClearSession(`${lidUser}@lid`)
}

function handleLogEvent(obj: any, msgStr: any = '') {
  const detail = obj?.err?.message || obj?.error || ''
  const key = obj?.key || {}

  if (!isDecryptFailureDetail(detail)) return

  // Own message (fromMe): the sender is one of our devices, addressed through
  // our LID. Handle this before remoteJid, which for a self-sent DM is the
  // recipient and for a group is @g.us (neither is the failing session).
  const selfLidJid = shouldRepairSelfLid(detail, key, getSelfLidUser())
  if (selfLidJid) {
    const messageId = key.id ? String(key.id) : 'unknown'
    if (selfLidFailureTracker.record(messageId)) {
      repairSelfLidSession('own message decrypt failure').catch((e: any) => {
        momai.log(`[whatsapp] Error repairing own LID session: ${e.message}`)
      })
    }
    return
  }

  // Only trigger contact repair on unrecoverable Signal ratchet corruption like
  // "Bad MAC" for regular phone JIDs. Never on transient "No matching sessions"
  // or generic "failed to decrypt message" / "No session record": Baileys'
  // native sendRetryRequest already handles the pre-key retry. Wiping the session
  // immediately destroys the ratchet and breaks message reception and delivery.
  if (!/Bad MAC/i.test(String(detail))) return
  const jid = key.remoteJid
  if (jid && !jid.endsWith('@lid') && !jid.endsWith('@g.us')) {
    const now = Date.now()
    const lastReset = lastSessionReset.get(jid) || 0
    if (now - lastReset >= SESSION_REPAIR_COOLDOWN_MS) {
      repairSession(jid).catch((e) => {
        momai.log(`[whatsapp] Error repairing session for ${_redactJidForLog(jid)}: ${e.message}`)
      })
    }
  }
}
const sentMessagesCache = new Map()
/** Full message protos keyed by remoteJid:messageId for Baileys retries/decrypt */
const messageStore = new Map()
/** @type {Map<string, { data: object, fetchedAt: number }>} */
const groupMetaCache = new Map()

/** Cooldown do fetch de grupos no WhatsApp (evita rate-overlimit e refetch frequente). */
let lastGroupFetchTs = 0
let pendingGroupFetchPromise: Promise<void> | null = null

let sock: any = null
let preventAutoReconnect = false
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let isConnecting = false
let connectPromise: Promise<void> | null = null
// Incremented on every connect attempt and every forced teardown. In-flight
// connect() calls check it after each await and abort without creating a
// second socket over the same auth dir.
let connectionGeneration = 0
// Serializes destructive QR/pairing lifecycle transitions (close -> wipe ->
// connect) so concurrent request_qr polls cannot race each other.
let qrLifecycleChain: Promise<void> = Promise.resolve()

// Reconnect backoff: rapid reconnect loops look abusive to WhatsApp and can get
// the account temporarily restricted. Delay grows 5s → 60s and resets on open.
let reconnectAttempts = 0
const RECONNECT_BASE_MS = 5000
const RECONNECT_MAX_MS = 60000
function nextReconnectDelay() {
  const delay = Math.min(RECONNECT_BASE_MS * Math.pow(2, reconnectAttempts), RECONNECT_MAX_MS)
  reconnectAttempts++
  return delay
}
function resetReconnectBackoff() {
  reconnectAttempts = 0
}

// Repeated `CB:stream:error` fires on every reconnect attempt (~6s loop),
// so identical stream errors are throttled to one log line per minute. The
// `Connection closed (statusCode=...)` line below still logs every attempt.
let lastStreamErrorAt = 0
const STREAM_ERROR_THROTTLE_MS = 60000
function _shouldLogStreamError(msgText: any) {
  if (!/stream errored out/i.test(String(msgText || ''))) return true
  const now = Date.now()
  if (now - lastStreamErrorAt < STREAM_ERROR_THROTTLE_MS) return false
  lastStreamErrorAt = now
  return true
}

// Repeated `failed to decrypt message` / `No session record` fires on every retransmission (~5.5s loop),
// so identical decryption failure errors for the same JID are throttled to one log line per 2 minutes.
const lastDecryptErrorLog = new Map<string, number>()
const DECRYPT_ERROR_THROTTLE_MS = 120000
const SESSION_RESET_MAX_ENTRIES = 500
const DECRYPT_ERROR_MAX_ENTRIES = 500
function _markSessionReset(key: string, now = Date.now()) {
  _setBoundedTimestamp(lastSessionReset, key, now, SESSION_RESET_MAX_ENTRIES, 6 * 60 * 60 * 1000)
}
function _shouldLogDecryptError(msgText: any, detail: any, jid: any) {
  const combined = String(msgText || '') + ' ' + String(detail || '')
  if (!isDecryptFailureDetail(combined)) return true
  const key = String(jid || 'unknown')
  const now = Date.now()
  const last = lastDecryptErrorLog.get(key) || 0
  if (now - last < DECRYPT_ERROR_THROTTLE_MS) return false
  _setBoundedTimestamp(
    lastDecryptErrorLog,
    key,
    now,
    DECRYPT_ERROR_MAX_ENTRIES,
    DECRYPT_ERROR_THROTTLE_MS * 10
  )
  return true
}

// libsignal logs decrypt failures directly with console.error, bypassing the
// pino logger and its throttle. Keep the worker stderr quiet without hiding
// unrelated errors; the canonical line still comes from `[Baileys:ERROR]`.
const _originalConsoleError = console.error.bind(console)
let _lastLibsignalDecryptErrorAt = 0
console.error = (...args: any) => {
  const text = args.map((arg: any) => (typeof arg === 'string' ? arg : '')).join(' ')
  if (/Failed to decrypt message with any known session|Session error:.*Bad MAC/i.test(text)) {
    const now = Date.now()
    if (now - _lastLibsignalDecryptErrorAt < DECRYPT_ERROR_THROTTLE_MS) return
    _lastLibsignalDecryptErrorAt = now
  }
  _originalConsoleError(...args)
}

function _clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
}

/**
 * Detaches worker listeners from a socket, ends it and waits for its 'close'
 * event before the caller wipes or reopens the shared auth directory. This
 * guarantees the old socket cannot keep writing credentials while a new
 * pairing/connect starts.
 */
async function _closeSocketAndWait(oldSock: any, { timeoutMs = 1500 } = {}) {
  if (!oldSock) return true
  if (sock === oldSock) sock = null
  connected = false
  try {
    oldSock.ev?.removeAllListeners?.('connection.update')
    oldSock.ev?.removeAllListeners?.('creds.update')
    oldSock.ev?.removeAllListeners?.('messages.upsert')
    oldSock.ev?.removeAllListeners?.('messages.update')
    oldSock.ev?.removeAllListeners?.('message-receipt.update')
    oldSock.ev?.removeAllListeners?.('call')
  } catch { }

  const wsAlreadyClosed = Boolean(
    oldSock.ws &&
      (oldSock.ws.isClosed === true ||
        oldSock.ws.isClosing === true ||
        oldSock.ws.readyState === 3)
  )
  const canObserveClose =
    !wsAlreadyClosed &&
    (typeof oldSock.ev?.on === 'function' || typeof oldSock.ws?.once === 'function')
  let closed = !canObserveClose
  let waitClose: Promise<void> = Promise.resolve()
  if (canObserveClose) {
    waitClose = new Promise<void>((resolve) => {
      let settled = false
      let timer: any = null
      const done = () => {
        if (settled) return
        settled = true
        closed = true
        if (timer) clearTimeout(timer)
        try {
          oldSock.ev?.off?.('connection.update', onUpdate)
        } catch { }
        resolve()
      }
      const onUpdate = (u: any) => {
        if (!u || u.connection === 'close') done()
      }
      try {
        oldSock.ev?.on?.('connection.update', onUpdate)
      } catch { }
      try {
        oldSock.ws?.once?.('close', done)
      } catch { }
      timer = setTimeout(() => {
        if (settled) return
        settled = true
        try {
          oldSock.ev?.off?.('connection.update', onUpdate)
        } catch { }
        resolve()
      }, timeoutMs)
      if (timer.unref) timer.unref()
    })
  }
  try {
    const maybePromise = oldSock.end?.(undefined)
    if (maybePromise && typeof maybePromise.then === 'function') {
      await Promise.race([maybePromise.catch(() => { }), waitClose])
    }
  } catch { }
  try {
    oldSock.ws?.close?.()
  } catch { }
  await waitClose
  return closed
}

/**
 * Clears every piece of state that belongs to a dead session. Called both on an
 * explicit disconnect and on a server-side loggedOut (phone unlinked / session
 * invalidated). Per-phone preferences (disabled contacts, custom names,
 * notification settings) are intentionally preserved, matching the explicit
 * disconnect behavior.
 */
function _clearAccountScopedMemory() {
  chatHistory = []
  totalMessages = 0
  waContacts = {}
  contactNames = {}
  disabledContacts = []
  deletedConversations = {}
  deletedConversationNames = {}
  _rebuildTombstoneIndexes()
  waContactsSnapshot = null
  waContactsDirty = false
  presenceState.clear()
  presenceSubscribed.clear()
  presenceGatedLogged.clear()
  waPrivacySettings = {}
  _loadChatHistoryPromise = null
  unreadBadgeJids.clear()
  _unreadBadgesLoaded = false
  if (!presencePolicy?.customized) presencePolicy = _createDefaultPresencePolicy()
}

function _resetSessionState() {
  if (sock) {
    try {
      sock.ev.removeAllListeners('connection.update')
      sock.ev.removeAllListeners('creds.update')
      sock.ev.removeAllListeners('messages.upsert')
      sock.ev.removeAllListeners('messages.update')
      sock.ev.removeAllListeners('message-receipt.update')
      sock.ev.removeAllListeners('call')
    } catch { }
  }
  sock = null
  connected = false
  lastQr = null
  lastQrAt = 0
  _currentPhone = null
  _clearAccountScopedMemory()
}

let disabledContacts: any[] = []
let contactNames: any = {}
let waContacts: any = {}
let notificationsDisabled = false
let statusNotificationsDisabled = true
let connected = false
let lastQr: any = null
// Presence state keyed by conversation jid. Entries contain only the fields the
// privacy policy allowed when the update arrived.
const presenceState = new Map()
// jid -> timestamp da última assinatura (assinaturas expiram e são renovadas).
const presenceSubscribed = new Map()
const presenceGatedLogged = new Set()
let presencePolicy: any = _createDefaultPresencePolicy()
let waPrivacySettings: Record<string, any> = {}

// Últimas mensagens de Status (stories) recebidas, por id, mantidas apenas em
// memória. A resposta do overlay cita a story original para o destinatário ver
// "Nome · Status" com a prévia da mídia, igual ao WhatsApp.
const STATUS_MESSAGE_CACHE_MAX = 20
const statusMessagesById = new Map()
function _rememberStatusMessage(msg: any) {
  if (!msg || !msg.key || !msg.key.id) return
  statusMessagesById.set(String(msg.key.id), msg)
  while (statusMessagesById.size > STATUS_MESSAGE_CACHE_MAX) {
    const oldest = statusMessagesById.keys().next().value
    if (oldest === undefined) break
    statusMessagesById.delete(oldest)
  }
}

// True enquanto o histórico/contatos do WhatsApp estão sendo sincronizados após
// uma conexão (messaging-history.set popula waContacts aos poucos). Durante esse
// janela, consultas de existência (onWhatsApp) podem devolver vazio para números
// válidos — o envio não deve concluir "Número não registrado" nesse caso.
let syncingContacts = false
let syncingContactsTimer: ReturnType<typeof setTimeout> | null = null
function _markSyncingContacts() {
  syncingContacts = true
  if (syncingContactsTimer) clearTimeout(syncingContactsTimer)
  syncingContactsTimer = setTimeout(() => {
    syncingContacts = false
  }, 10000)
}

let lastQrAt = 0
const QR_TTL_MS = 65000
// Bounded wait for a fresh QR while `show_connection_qr` assembles its chat
// card: long enough for the Baileys handshake, short enough to answer the tool
// call promptly (the host aborts calls at 120s; the card handles "pending" by
// refreshing itself when the qr_code event arrives).
const QR_CARD_WAIT_MS = 20000
let qrWaiters: Array<{ resolve: (qr: any) => void; timer: ReturnType<typeof setTimeout> }> = []

let cachedBaileysVersion: any = null
let cachedBaileysVersionAt = 0
let installedBaileysVersion: any = null

// Versão do Baileys instalado (package.json). Fallback para a versão com a qual
// a extensão foi publicada caso o package.json não seja resolvível no sandbox.
function getInstalledBaileysVersion() {
  if (installedBaileysVersion) return installedBaileysVersion
  try {
    const pkg = require('@whiskeysockets/baileys/package.json')
    const parts = String(pkg.version || '')
      .split('.')
      .map((n: any) => parseInt(n, 10))
    if (parts.length >= 2 && parts.every((n: any) => Number.isFinite(n))) {
      installedBaileysVersion = [parts[0], parts[1], parts[2] ?? 0]
      return installedBaileysVersion
    }
  } catch (e: any) {
    // package.json não resolvível (ex.: sandbox) — cai na constante abaixo
  }
  installedBaileysVersion = [6, 17, 16] // mesma versão da dependência no package.json
  return installedBaileysVersion
}

async function getBaileysVersion() {
  if (cachedBaileysVersion && Date.now() - cachedBaileysVersionAt < 86400000) {
    return cachedBaileysVersion
  }
  try {
    const { version } = await withTimeout(
      fetchLatestBaileysVersion(),
      10000,
      'fetchLatestBaileysVersion timeout'
    )
    cachedBaileysVersion = version
    cachedBaileysVersionAt = Date.now()
    return version
  } catch (err: any) {
    // fetchLatestBaileysVersion consulta a API do GitHub (api.github.com) para
    // pegar a última versão. Em redes com rate-limit/GitHub bloqueado isso
    // estoura o timeout de 10s e derrubava o connect() inteiro (QR nunca
    // aparecia). Fallback para a versão instalada: o WhatsApp funciona
    // normalmente, só não usa a versão "latest" do protocolo.
    const fallback = getInstalledBaileysVersion()
    momai.log(
      `[whatsapp] Baileys version fetch failed (${err.message}); using installed ${fallback.join('.')}`
    )
    cachedBaileysVersion = fallback
    cachedBaileysVersionAt = Date.now()
    return fallback
  }
}

function _qrStillValid() {
  return Boolean(lastQr && Date.now() - lastQrAt < QR_TTL_MS)
}

function _qrExpiresInSeconds() {
  return Math.max(1, Math.ceil((QR_TTL_MS - (Date.now() - lastQrAt)) / 1000))
}

/**
 * Resolves with the next valid QR payload (current cache or a fresh emission),
 * or `null` when Baileys did not deliver one within `timeoutMs`. Used by the
 * `show_connection_qr` tool so the chat card can ship with a real QR whenever
 * the handshake cooperates.
 */
function _waitForQr(timeoutMs: any = QR_CARD_WAIT_MS) {
  if (_qrStillValid()) return Promise.resolve(lastQr)
  return new Promise((resolve: any) => {
    const wait = {
      resolve: (qr: any) => {
        clearTimeout(wait.timer)
        resolve(qr)
      },
      timer: setTimeout(() => {
        qrWaiters = qrWaiters.filter((candidate: any) => candidate !== wait)
        resolve(null)
      }, timeoutMs)
    }
    qrWaiters.push(wait)
  })
}

function _resolveQrWaiters(qr: any) {
  for (const wait of qrWaiters.splice(0)) {
    wait.resolve(qr)
  }
}

function _enqueueQrLifecycle(task: any) {
  const run = qrLifecycleChain.then(task, task)
  qrLifecycleChain = run.catch(() => { })
  return run
}

/**
 * Kicks off a pairing handshake when there is no usable QR. Shared by the
 * `show_connection_qr` tool and the disconnected `send_message` failure so both
 * paths reach the same state (connect() owns the socket lifecycle).
 */
function _triggerConnectionForQr() {
  if (connected || isConnecting || _qrStillValid()) return
  _clearReconnectTimer()
  preventAutoReconnect = false
  resetReconnectBackoff()
  connect().catch((err: any) => momai.log(`qr connect failed: ${err.message}`))
}

/**
 * Card for the current connection state without waiting for a fresh QR: ready
 * when one is already cached, pending (and a newly triggered handshake) when
 * not. The chat card follows `qr_code` events, so a pending card fills itself.
 */
function _connectionQrCardNow() {
  if (_qrStillValid()) {
    return _buildConnectionQrCardResult({
      connected: false,
      qr: lastQr,
      expiresIn: _qrExpiresInSeconds(),
      now: Date.now()
    })
  }
  _triggerConnectionForQr()
  return _buildConnectionQrCardResult({ connected: false, qr: null, expiresIn: 0, now: Date.now() })
}

// Baileys fires `creds.update` very frequently (every few hundred ms while
// connected). Re-encrypting on every event would thrash safeStorage. Debounce
// so the .enc is at most RE_ENCRYPT_DEBOUNCE_MS behind the plain file. The
// migration in baileys-cred-migration.js picks up any remaining drift on the
// next worker restart as a safety net.
const RE_ENCRYPT_DEBOUNCE_MS = 1000
let reEncryptDebounceTimer: ReturnType<typeof setTimeout> | null = null
function _scheduleReEncrypt() {
  if (_authMode === 'sessionFiles') return
  if (reEncryptDebounceTimer) return
  reEncryptDebounceTimer = setTimeout(() => {
    reEncryptDebounceTimer = null
    if (_authMode === 'sessionFiles') return
    reEncryptCredsAfterBaileys(path.join(momai.storage.storageDir, 'baileys-auth')).catch((err) =>
      momai.log(`debounced re-encrypt failed: ${err.message}`)
    )
  }, RE_ENCRYPT_DEBOUNCE_MS)
}

/* creds.json exists after useMultiFileAuthState even without a real session.
   Only treat it as "valid" if Baileys saved a real registrationId AND the
   session was registered (user scanned QR at least once). Without the
   `registered` check, _hasSavedSession returns true on a fresh install
   because Baileys generates a registrationId before pairing, which makes
   hasCredentials=true and the QR never shows in the UI. */
function _hasSavedSession() {
  try {
    if (connected) return true

    const creds = sock?.authState?.creds
    if (
      creds &&
      (creds.registered === true || Boolean(creds.me?.id)) &&
      Number.isFinite(creds.registrationId) &&
      creds.registrationId > 0
    ) {
      return true
    }
    if (_authMode === 'sessionFiles') {
      return _isAuthCredsUsable(_cachedAuthCreds)
    }
    const cp = path.join(momai.storage.storageDir, 'baileys-auth', 'creds.json')
    const ecp = path.join(momai.storage.storageDir, 'baileys-auth', 'creds.json.enc')
    const fs = require('fs')
    if (fs.existsSync(cp)) {
      const raw = fs.readFileSync(cp, 'utf8')
      const fileCreds = JSON.parse(raw)
      // creds.registered is only true after the user scans the QR code,
      // or fileCreds.me.id is populated when paired.
      return (
        (fileCreds.registered === true || Boolean(fileCreds.me?.id)) &&
        Number.isFinite(fileCreds.registrationId) &&
        fileCreds.registrationId > 0
      )
    }
    if (fs.existsSync(ecp)) {
      // .enc may exist even for un-paired sessions (written on close);
      // conservatively return false — the user will see a fresh QR.
      return false
    }
    return false
  } catch {
    return false
  }
}

function _emitQrCode(qr: any) {
  const isSameQr = Boolean(lastQr && qr === lastQr)
  lastQr = qr
  // QR novo reseta o relógio; re-emissão do MESMO QR (ex.: request_qr com QR em
  // cache) deve refletir o TTL restante, não o TTL cheio de novo.
  if (!isSameQr) lastQrAt = Date.now()
  const elapsed = Date.now() - lastQrAt
  const expiresIn = Math.max(1, Math.ceil((QR_TTL_MS - elapsed) / 1000))
  momai.sendEvent('qr_code', { qr, expiresIn })
  _resolveQrWaiters(qr)
}

/** 0 = name starts with a letter (A–Z, including accented); 1 = digits, symbols, emoji, etc. */
function _contactDisplayNameSortTier(displayName: any) {
  const trimmed = String(displayName || '').trim()
  if (!trimmed) return 1
  return /^\p{L}/u.test(trimmed) ? 0 : 1
}

function _compareContactsForList(a: any, b: any) {
  if (a.hasName !== b.hasName) {
    return a.hasName ? -1 : 1
  }
  const tierA = _contactDisplayNameSortTier(a.displayName)
  const tierB = _contactDisplayNameSortTier(b.displayName)
  if (tierA !== tierB) return tierA - tierB
  return String(a.displayName || '').localeCompare(String(b.displayName || ''), 'pt-BR', {
    sensitivity: 'base',
    numeric: true
  })
}

function normalizeSearchText(str: any): string {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

/** Shapes one contact row for list responses (server page or memory path). */
function enrichContactRow(c: any, groupsOnly: any) {
  const resolvedLabel = _resolveWaContactDisplayName(c, c.id)
  const phone = c?.phone || (c.id || '').split('@')[0]
  const jidDigits = (c.id || '').split('@')[0].replace(/\D/g, '')
  const phoneDigits = String(phone || '').replace(/\D/g, '')
  const customName = _pickContactLabel(
    contactNames[c.id],
    contactNames[phone],
    contactNames[jidDigits],
    contactNames[phoneDigits],
    c.lid && contactNames[c.lid],
    c.lid && contactNames[c.lid.split('@')[0]]
  )
  const hasRealName = Boolean(customName || _isUsableDisplayName(c.name))
  return {
    id: c.id,
    displayName: resolvedLabel,
    hasName: hasRealName,
    name: _isUsableDisplayName(c.name) ? c.name : null,
    notify: _isUsableDisplayName(c.notify) ? c.notify : null,
    phone: c.phone || c.id.split('@')[0],
    monitoring: !_isContactDisabled(c.id),
    profilePicUrl: c.profilePicUrl || null,
    isGroup: groupsOnly
  }
}

/** Sort key stored per row so server-side pages arrive ordered. */
function resolveContactSortKey(jid: any, contact: any) {
  const phone = contact?.phone || (jid || '').split('@')[0]
  const jidDigits = (jid || '').split('@')[0].replace(/\D/g, '')
  const phoneDigits = String(phone || '').replace(/\D/g, '')
  const label = _pickContactLabel(
    contactNames[jid],
    contactNames[phone],
    contactNames[jidDigits],
    contactNames[phoneDigits],
    contact?.lid && contactNames[contact.lid],
    contact?.lid && contactNames[contact.lid.split('@')[0]],
    contact?.name,
    contact?.notify,
    contact?.verifiedName,
    contact?.subject,
    contact?.phone,
    jid
  )
  return (label || jid || '').toLowerCase()
}

async function _fetchPaginatedWaEntries({ groupsOnly, search, page, perPage }: any) {
  const rawQuery = String(search || '').trim()
  const qNorm = normalizeSearchText(rawQuery)
  const qDigits = rawQuery.replace(/\D/g, '')
  const pageNum = parseInt(page) || 1
  const perPageNum = parseInt(perPage) || 20

  // No-search pages come straight from storage (filter + sort + count),
  // so page turns cost one window instead of sorting the whole map.
  if (!qNorm && !qDigits) {
    try {
      const server = await _fetchContactPage(momai, {
        phone: _currentPhone || null,
        groupsOnly: Boolean(groupsOnly),
        limit: perPageNum,
        offset: (pageNum - 1) * perPageNum
      })
      if (server && Array.isArray(server.contacts)) {
        const paginated = server.contacts.map((c: any) => enrichContactRow(c, Boolean(groupsOnly)))
        const totalPages = Math.max(1, Math.ceil(server.total / perPageNum))
        return {
          contacts: paginated,
          total: server.total,
          totalFiltered: server.total,
          page: pageNum,
          totalPages,
          perPage: perPageNum
        }
      }
    } catch { }
  }

  let entries = Object.values<any>(waContacts).filter((c: any) =>
    groupsOnly
      ? c.id && c.id.endsWith('@g.us')
      : c.id && !c.id.endsWith('@g.us') && !c.id.endsWith('@lid')
  )

  if (qNorm || qDigits) {
    entries = entries.filter((c: any) => {
      const jid = String(c.id || '')
      const phone = String(c.phone || jid.split('@')[0] || '')
      const phoneDigits = phone.replace(/\D/g, '')
      const jidDigits = jid.split('@')[0].replace(/\D/g, '')
      const lidDigits = c.lid ? String(c.lid).split('@')[0].replace(/\D/g, '') : ''

      // 1. Nome renomeado pelo usuário (contactNames)
      const customName = _pickContactLabel(
        contactNames[jid],
        contactNames[phone],
        contactNames[jidDigits],
        contactNames[phoneDigits],
        c.lid && contactNames[c.lid],
        c.lid && contactNames[lidDigits]
      )
      const customNorm = normalizeSearchText(customName)

      // 2. Nome do contato salvo no WhatsApp / agenda / grupo
      const waNameNorm = normalizeSearchText(c.name)
      const notifyNorm = normalizeSearchText(c.notify)
      const verifiedNorm = normalizeSearchText(c.verifiedName)
      const subjectNorm = normalizeSearchText(c.subject)
      const displayNameNorm = normalizeSearchText(_resolveWaContactDisplayName(c, jid))

      // 3. Checagem de texto (com suporte a acentuação)
      const textMatched = Boolean(
        (qNorm && displayNameNorm.includes(qNorm)) ||
        (qNorm && customNorm.includes(qNorm)) ||
        (qNorm && waNameNorm.includes(qNorm)) ||
        (qNorm && notifyNorm.includes(qNorm)) ||
        (qNorm && verifiedNorm.includes(qNorm)) ||
        (qNorm && subjectNorm.includes(qNorm)) ||
        (qNorm && jid.toLowerCase().includes(qNorm)) ||
        (qNorm && phone.toLowerCase().includes(qNorm))
      )

      // 4. Checagem por número de telefone (dígitos)
      const digitsMatched = Boolean(
        qDigits.length >= 2 &&
        (phoneDigits.includes(qDigits) ||
          jidDigits.includes(qDigits) ||
          (lidDigits && lidDigits.includes(qDigits)))
      )

      return textMatched || digitsMatched
    })
  }

  const sorted = entries
    .map((c: any) => enrichContactRow(c, groupsOnly))
    .sort(_compareContactsForList)

  const totalFiltered = sorted.length
  const totalPages = Math.max(1, Math.ceil(totalFiltered / perPageNum))
  const start = (pageNum - 1) * perPageNum
  const paginated = sorted.slice(start, start + perPageNum)

  return {
    contacts: paginated,
    total: entries.length,
    totalFiltered,
    page: pageNum,
    totalPages,
    perPage: perPageNum
  }
}

/** WhatsApp often syncs "." or ".." when the user hides their display name. */
function _isUsableDisplayName(value: any) {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return false
  if (/^[\p{P}\p{S}]+$/u.test(trimmed)) return false
  return true
}

function _pickContactLabel(...candidates: any) {
  for (const candidate of candidates) {
    if (_isUsableDisplayName(candidate)) return String(candidate).trim()
  }
  return null
}

function _formatPhoneLabel(phone: any) {
  const digits = String(phone || '').replace(/\D/g, '')
  if (!digits) return 'Contato'
  return `+${digits}`
}

function _resolveWaContactDisplayName(contact: any, jid: any) {
  const phone = contact?.phone || (jid || '').split('@')[0]
  const jidDigits = (jid || '').split('@')[0].replace(/\D/g, '')
  const phoneDigits = String(phone || '').replace(/\D/g, '')
  const custom = _pickContactLabel(
    contactNames[jid],
    contactNames[phone],
    contactNames[jidDigits],
    contactNames[phoneDigits],
    contact?.lid && contactNames[contact.lid],
    contact?.lid && contactNames[contact.lid.split('@')[0]]
  )
  const fromWa = _pickContactLabel(
    contact?.name,
    contact?.notify,
    contact?.verifiedName,
    contact?.subject
  )
  if (custom) return custom
  if (fromWa) return fromWa
  if (jid?.endsWith('@g.us')) return 'Grupo'
  return _formatPhoneLabel(phone)
}

function _sanitizeStoredContactNames() {
  let changed = false
  for (const contact of Object.values<any>(waContacts)) {
    if (contact.name && !_isUsableDisplayName(contact.name)) {
      contact.name = null
      changed = true
    }
    if (contact.notify && !_isUsableDisplayName(contact.notify)) {
      contact.notify = null
      changed = true
    }
    if (contact.verifiedName && !_isUsableDisplayName(contact.verifiedName)) {
      contact.verifiedName = null
      changed = true
    }
  }
  return changed
}

async function fetchAndStoreGroups(options: { force?: boolean } = {}) {
  if (!sock || !connected) return
  const force = Boolean(options && options.force)
  if (!shouldFetchGroups(lastGroupFetchTs, GROUP_FETCH_COOLDOWN_MS, Date.now(), force)) {
    return
  }
  if (pendingGroupFetchPromise) {
    return pendingGroupFetchPromise
  }

  pendingGroupFetchPromise = (async () => {
    try {
      lastGroupFetchTs = Date.now()
      momai.log('Fetching participating WhatsApp groups...')
      const groups = await sock.groupFetchAllParticipating()
      if (groups && typeof groups === 'object') {
        let added = 0
        let updated = 0
        const groupEntries = Object.entries<any>(groups)
        await _forEachYield(groupEntries, (entry: any) => {
          const [jid, meta] = entry
          if (!jid.endsWith('@g.us')) return
          groupMetaCache.set(jid, { data: meta, fetchedAt: Date.now() })

          const subjectName = meta.subject ? String(meta.subject).trim() : null
          const formattedName = _isUsableDisplayName(subjectName) ? subjectName : 'Grupo'

          if (!waContacts[jid]) {
            waContacts[jid] = {
              id: jid,
              name: formattedName,
              notify: null,
              verifiedName: null,
              phone: null,
              lid: null
            }
            added++
          } else {
            if (_isUsableDisplayName(subjectName)) {
              waContacts[jid].name = subjectName
            }
            updated++
          }
        })
        if (added > 0 || updated > 0) {
          _scheduleWaContactsPersist()
          momai.log(
            `Groups updated: ${added} new groups, ${updated} updated, ${Object.keys(waContacts).length} total waContacts`
          )
          _notifyContactsUpdated()
        }

        // Remove do cache grupos em que o número não participa mais (JID velho
        // de grupo excluído/removido). Sem isso, o nome do grupo continua
        // resolvendo para o JID fantasma e o envio é recusado pelo WhatsApp
        // com "not-acceptable" (não-membro). Só poda quando o fetch retornou a
        // lista real de grupos participados (evita apagar tudo em fetch parcial).
        const participating = new Set(Object.keys(groups))
        if (participating.size > 0) {
          let pruned = 0
          await _forEachYield(Object.keys(waContacts), (jid: any) => {
            if (jid.endsWith('@g.us') && !participating.has(jid)) {
              delete waContacts[jid]
              groupMetaCache.delete(jid)
              pruned++
            }
          })
          if (pruned > 0) {
            _scheduleWaContactsPersist()
            momai.log(`Groups pruned: removed ${pruned} stale group(s) not in participating list`)
          }
        }
      }
    } catch (err: any) {
      lastGroupFetchTs = Date.now()
      momai.log(`Failed to fetch groups: ${err?.message || err}`)
    } finally {
      pendingGroupFetchPromise = null
    }
  })()

  return pendingGroupFetchPromise
}

function populateContactsFromChatHistory() {
  let added = 0
  for (const m of chatHistory) {
    if (!m.jid) continue
    if (m.jid.endsWith('@g.us') || m.jid.endsWith('@lid')) continue

    const jid = m.jid
    const phone = jid.split('@')[0].replace(/\D/g, '')
    if (!phone) continue

    const label = _pickContactLabel(
      contactNames[jid],
      contactNames[phone],
      m.contactName,
      m.pushName,
      m.senderName
    )

    if (!waContacts[jid]) {
      waContacts[jid] = {
        id: jid,
        name: null,
        notify: label,
        verifiedName: null,
        phone,
        lid: null
      }
      added++
    } else if (label && !waContacts[jid].name && !waContacts[jid].notify) {
      waContacts[jid].notify = label
      added++
    }
  }
  return added
}
let chatHistory: any[] = []
let totalMessages = 0
let _currentPhone: string | null = null

function _messageCacheKey(key: any) {
  if (!key?.id) return null
  return `${key.remoteJid || ''}:${key.id}`
}

function _trimMessageCaches(max: any = CACHE_TRIM_TARGET) {
  while (sentMessagesCache.size > max) {
    const firstKey = sentMessagesCache.keys().next().value
    sentMessagesCache.delete(firstKey)
  }
  while (messageStore.size > max) {
    const firstKey = messageStore.keys().next().value
    messageStore.delete(firstKey)
  }
}

function cacheMessage(key: any, message: any) {
  if (!key?.id || !message) return
  sentMessagesCache.set(key.id, message)
  const composite = _messageCacheKey(key)
  if (composite) messageStore.set(composite, message)
  _trimMessageCaches()
  queueSaveMessageCaches()
}

/**
 * Stale sender-key-memory makes Baileys skip SKDM distribution → "Aguardando mensagem" in groups.
 *
 * Só a MEMÓRIA de sender-key é resetada (via keys.set com null, o mesmo mecanismo
 * que o próprio Baileys usa em sendMessagesAgain). Os arquivos `sender-key-*.json`
 * (as chaves criptográficas do grupo) NÃO são apagados do disco em runtime: o
 * Baileys com useMultiFileAuthState lê do disco a cada operação, e apagar as
 * chaves enquanto conectado corrompe o estado → mensagens do grupo falham na
 * decriptação → handleLogEvent → repairSession → loop de ressincronização.
 */
async function resetGroupSenderKeyMemory(groupJid: any) {
  if (!groupJid?.endsWith('@g.us')) return

  if (sock?.authState?.keys?.set) {
    try {
      // null → removeData (com o file-lock do Baileys), forçando re-distribuição
      // de SKDM na próxima mensagem do grupo. É o comportamento canônico.
      await sock.authState.keys.set({ 'sender-key-memory': { [groupJid]: null } })
      momai.log(`Cleared sender-key-memory for ${_redactJidForLog(groupJid)}`)
    } catch (e: any) {
      momai.log(`Failed to reset in-memory sender-key-memory: ${e.message}`)
    }
  }
}

function isSenderKeyMemoryStale(groupJid: any, participantIds: any) {
  if (!participantIds?.length) return false

  const fsSync = require('fs')
  const memFile = path.join(
    momai.storage.storageDir,
    'baileys-auth',
    `sender-key-memory-${groupJid}.json`
  )
  if (!fsSync.existsSync(memFile)) return true

  try {
    const mem = JSON.parse(fsSync.readFileSync(memFile, 'utf-8'))
    const marked = Object.keys(mem).filter((k: any) => mem[k])
    if (marked.length === 0) return true

    const participantBases = new Set(
      participantIds.map((p: any) => (p || '').split('@')[0].split(':')[0]).filter(Boolean)
    )
    if (participantBases.size === 0) return false

    let covered = 0
    for (const base of participantBases) {
      if (marked.some((m: any) => m.split('@')[0].split(':')[0] === base)) covered++
    }
    // Se faltar algum participante em grupos pequenos (ou mais de 10% em grupos grandes),
    // a memória está desatualizada e deve ser refeita para evitar 'Aguardando mensagem'.
    const requiredCoverage =
      participantBases.size <= 5
        ? participantBases.size
        : Math.ceil(participantBases.size * 0.9)
    return covered < requiredCoverage
  } catch {
    return true
  }
}

async function prepareGroupForSend(groupJid: any) {
  if (!sock || !connected) return

  let meta
  try {
    // Best-effort: se o metadata não chegar em 5s, segue com o envio mesmo
    // assim (o check de sender-key-memory é apenas um heal). Antes eram 15s,
    // o que sozinho já estourava o timeout do painel em grupos grandes.
    meta = await withTimeout(sock.groupMetadata(groupJid), 5000)
    groupMetaCache.set(groupJid, { data: meta, fetchedAt: Date.now() })
  } catch (e: any) {
    momai.log(`prepareGroupForSend metadata: ${e.message}`)
    return
  }

  const participantIds = meta?.participants?.map((p: any) => p.id) || []
  momai.log(`prepareGroupForSend: ${_redactJidForLog(groupJid)} participants=${participantIds.length}`)

  if (isSenderKeyMemoryStale(groupJid, participantIds)) {
    momai.log(
      `prepareGroupForSend: stale sender-key-memory for ${_redactJidForLog(groupJid)} (${participantIds.length} participants)`
    )
    await resetGroupSenderKeyMemory(groupJid)
  }
}

async function getGroupParticipants(groupJid: any) {
  if (!sock || !connected || !groupJid) {
    return { ok: false, error: 'WhatsApp desconectado ou JID de grupo inválido', participants: [] }
  }

  let meta
  try {
    meta = await withTimeout(sock.groupMetadata(groupJid), 10000)
    groupMetaCache.set(groupJid, { data: meta, fetchedAt: Date.now() })
  } catch (err: any) {
    const cached = groupMetaCache.get(groupJid)
    if (cached?.data) {
      meta = cached.data
    } else {
      momai.log(`getGroupParticipants failed: ${err.message}`)
      return { ok: false, error: err.message, participants: [] }
    }
  }

  const rawParticipants = meta?.participants || []
  const participants = rawParticipants.map((p: any) => {
    const jid = p.id
    const rawNumber = (jid || '').split('@')[0] || ''
    const name = resolveContactName(jid)
    const avatar = getStoredAvatarUrl(jid)
    const isAdmin = p.admin === 'admin' || p.admin === 'superadmin'
    return {
      id: jid,
      phone: rawNumber,
      name: name || _formatPhoneLabel(rawNumber),
      admin: isAdmin ? (p.admin === 'superadmin' ? 'Superadmin' : 'Admin') : undefined,
      avatar: avatar || null
    }
  })

  // Ordenar: admins primeiro, depois alfabética
  participants.sort((a: any, b: any) => {
    if (a.admin && !b.admin) return -1
    if (!a.admin && b.admin) return 1
    return (a.name || '').localeCompare(b.name || '', 'pt-BR')
  })

  return {
    ok: true,
    groupJid,
    groupName: meta?.subject || 'Grupo',
    participants
  }
}

function _getDisabledContactsKey() {
  return _currentPhone ? `disabled_contacts-${_currentPhone}` : DISABLED_CONTACTS_KEY
}

function _getContactNamesKey() {
  return _currentPhone ? `contact_names-${_currentPhone}` : CONTACT_NAMES_KEY
}

function _getWaContactsKey() {
  return _currentPhone ? `wa_contacts-${_currentPhone}` : WA_CONTACTS_KEY
}

function _getSettingsKey() {
  return _currentPhone ? `settings-${_currentPhone}` : SETTINGS_KEY
}

function _getChatHistoryKey() {
  return _currentPhone ? `${CHAT_HISTORY_KEY}-${_currentPhone}` : CHAT_HISTORY_KEY
}

function _getDeletedConversationsKey() {
  return _currentPhone ? `deleted_conversations-${_currentPhone}` : DELETED_CONVERSATIONS_KEY
}

async function loadDeletedConversations() {
  // Fail closed: never load unscoped tombstones without an account phone.
  if (!_currentPhone) {
    deletedConversations = {}
    _rebuildTombstoneIndexes()
    return
  }
  try {
    const scopedKey = _getDeletedConversationsKey()
    let legacyFound = false
    const readInto = async (key: string) => {
      const saved = await momai.storage.get(key)
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        Object.assign(deletedConversations, saved)
      }
    }
    try {
      await readInto(scopedKey)
    } catch { }
    try {
      await readInto(DELETED_CONVERSATIONS_KEY)
      legacyFound = true
    } catch { }
    _pruneAllTombstones()
    _rebuildTombstoneIndexes()
    if (legacyFound) {
      await _persistDeletedConversations()
      try {
        if (typeof momai.storage.delete === 'function') {
          await momai.storage.delete(DELETED_CONVERSATIONS_KEY)
        }
      } catch { }
    }
  } catch (e: any) {
    momai.log(`loadDeletedConversations: ${e?.message || e}`)
  }
  try {
    await loadDeletedConversationNames()
  } catch { }
}

function _isMessageTombstoned(key: string): boolean {
  const ts = _msgTombstoneIndex.get(key)
  return ts !== undefined && ts > 0
}

function _isChatTombstoned(candidates: Set<string>, timestampSec: number): boolean {
  for (const candidate of candidates) {
    const deletedAt = _chatTombstoneIndex.get(candidate)
    if (deletedAt && (!timestampSec || timestampSec <= deletedAt)) return true
  }
  for (const [key, deletedAt] of _chatTombstoneIndex) {
    if (!deletedAt) continue
    if ([...candidates].some((c) => _isSameChat(c, key))) {
      if (!timestampSec || timestampSec <= deletedAt) return true
    }
  }
  return false
}

function isMessageFromDeletedConversation(jid: string | null | undefined, timestampSec: number, messageId?: string | null): boolean {
  if (messageId && _isMessageTombstoned(String(messageId))) return true
  if (jid && timestampSec && _isMessageTombstoned(`${jid}_${timestampSec}`)) return true
  if (!jid) return false
  if (jid.endsWith('@g.us')) {
    const clean = jid.includes(':') ? `${jid.split('@')[0].split(':')[0]}@${jid.split('@')[1]}` : jid
    if (timestampSec && _isMessageTombstoned(`${clean}_${timestampSec}`)) return true
    return _isChatTombstoned(new Set([jid, clean]), timestampSec)
  }
  const std = resolveStandardJid(jid) || jid
  if (std && timestampSec && _isMessageTombstoned(`${std}_${timestampSec}`)) return true
  const rawNum = std.split('@')[0].replace(/\D/g, '')
  const matchedContact =
    waContacts[jid] ||
    waContacts[std] ||
    (rawNum ? Object.values<any>(waContacts).find((c: any) => c.phone === rawNum || c.id?.split('@')[0] === rawNum) : null)
  const candidates = new Set<string>([jid, std])
  if (rawNum) {
    candidates.add(rawNum)
    candidates.add(`${rawNum}@s.whatsapp.net`)
  }
  if (matchedContact) {
    if (matchedContact.id) candidates.add(matchedContact.id)
    if (matchedContact.lid) candidates.add(matchedContact.lid)
    if (matchedContact.phone) candidates.add(matchedContact.phone)
  }
  return _isChatTombstoned(candidates, timestampSec)
}


let _contactsUpdatedTimer: ReturnType<typeof setTimeout> | null = null
function _notifyContactsUpdated() {
  if (_contactsUpdatedTimer) return
  _contactsUpdatedTimer = setTimeout(() => {
    _contactsUpdatedTimer = null
    momai.sendEvent('contacts_updated', {})
  }, 1000)
}

/**
 * Persistência agrupada do waContacts para updates de avatar (foto por foto).
 * Antes, cada perfil resolvido fazia `storage.set(_getWaContactsKey(), waContacts)`
 * — fetch paginado com N contatos = N writes síncronos + N eventos. Aqui a escrita
 * é serializada 1× por janela (1500ms), após todas as mutações do lote.
 */
let waContactsPersistTimer: ReturnType<typeof setTimeout> | null = null
let waContactsDirty = false
let waContactsSnapshot: any = null
function _scheduleWaContactsPersist({ emitEvent = true }: any = {}) {
  waContactsDirty = true
  if (waContactsPersistTimer) return
  waContactsPersistTimer = setTimeout(async () => {
    waContactsPersistTimer = null
    if (!waContactsDirty) return
    waContactsDirty = false
    try {
      const result = await _syncContacts(momai, {
        phone: _currentPhone || null,
        map: waContacts,
        snapshot: waContactsSnapshot,
        sortKeyFor: resolveContactSortKey
      })
      waContactsSnapshot = result.snapshot
      // Por padrão emite contacts_updated para manter a UI sincronizada.
      // Passar { emitEvent: false } para evitar loops (ex: retry de avatar).
      if (emitEvent) {
        _notifyContactsUpdated()
      }
    } catch (err: any) {
      momai.log(`[whatsapp] Failed to persist waContacts (avatars): ${err.message}`)
    }
  }, 1500)
}

/** Immediate contacts flush for shutdown (the debounced scheduler may not fire). */
async function flushPersistedContacts() {
  if (!waContactsDirty) return
  waContactsDirty = false
  if (waContactsPersistTimer) {
    clearTimeout(waContactsPersistTimer)
    waContactsPersistTimer = null
  }
  try {
    const result = await _syncContacts(momai, {
      phone: _currentPhone || null,
      map: waContacts,
      snapshot: waContactsSnapshot,
      sortKeyFor: resolveContactSortKey
    })
    waContactsSnapshot = result.snapshot
  } catch (err: any) {
    momai.log(`[whatsapp] Failed to flush waContacts: ${err.message}`)
  }
}

function buildPersistedHistorySnapshot(limit: any = MAX_PERSISTED_CONVERSATIONS) {
  if (chatHistory.length === 0) return []

  const latestByJid = new Map()
  for (const m of chatHistory) {
    const ts = Number(m.timestamp) || 0
    const prev = latestByJid.get(m.jid) || 0
    if (ts > prev) latestByJid.set(m.jid, ts)
  }

  const keepJids = new Set(
    [...latestByJid.entries()]
      .sort((a: any, b: any) => b[1] - a[1])
      .slice(0, limit)
      .map(([jid]: any) => jid)
  )

  return chatHistory.filter((m) => _shouldPersistHistoryEntry(m) && keepJids.has(m.jid))
}

/** Periodic prune: history lives as one row per message, retention enforced by age. */
async function persistChatHistorySnapshot() {
  try {
    await _pruneHistoryMessages(momai, _HISTORY_RETENTION_MS)
  } catch (e: any) {
    momai.log(`persistChatHistorySnapshot: ${e.message}`)
  }
}

/** Ao fechar o app: alinha memoria ao limite e poda registros vencidos. */
async function flushPersistedChatHistory() {
  if (!_currentPhone || chatHistory.length === 0) return
  try {
    chatHistory = buildPersistedHistorySnapshot()
    await _pruneHistoryMessages(momai, _HISTORY_RETENTION_MS)
  } catch (e: any) {
    momai.log(`flushPersistedChatHistory: ${e.message}`)
  }
}

let _loadChatHistoryPromise: Promise<boolean> | null = null

async function loadChatHistory() {
  if (!_currentPhone) return false
  if (chatHistory.length > 0) return true
  if (_loadChatHistoryPromise) return _loadChatHistoryPromise
  _loadChatHistoryPromise = (async () => {
    try {
      await loadDeletedConversations()
      const phone = _currentPhone
      if (!phone) return false
      // Legacy unscoped CHAT_HISTORY_KEY is migrated once into the current
      // phone's scoped collection rows and deleted after backfill.
      const sources = [
        { key: _getChatHistoryKey(), phone },
        { key: CHAT_HISTORY_KEY, phone }
      ]
      const saved = await _loadHistoryMessages(momai, { sources, phone })
      if (!Array.isArray(saved) || saved.length === 0) return false
      const validSaved = saved.filter(
        (m: any) =>
          !isMessageFromDeletedConversation(m.jid, Number(m.timestamp) || 0) &&
          !isNameDeleted([m.from, m.groupName, m.senderName, m.pushName], Number(m.timestamp) || 0)
      )
      chatHistory = validSaved.map(enrichHistoryEntry)
      totalMessages = Math.max(totalMessages, chatHistory.length)
      momai.log(`loadChatHistory: ${chatHistory.length} msgs from collection/legacy`)
      schedulePersistChatHistory()
      return true
    } catch (e: any) {
      momai.log(`loadChatHistory: ${e?.message || e}`)
    } finally {
      _loadChatHistoryPromise = null
    }
    return false
  })()
  return _loadChatHistoryPromise
}

let _persistHistoryTimer: ReturnType<typeof setTimeout> | null = null
function schedulePersistChatHistory() {
  if (!_currentPhone) return
  if (_persistHistoryTimer) clearTimeout(_persistHistoryTimer)
  _persistHistoryTimer = setTimeout(() => {
    _persistHistoryTimer = null
    persistChatHistorySnapshot().catch(() => { })
  }, 2000)
}

function _getUnreadBadgeKey() {
  return _currentPhone ? `${UNREAD_BADGE_KEY}-${_currentPhone}` : UNREAD_BADGE_KEY
}

async function loadUnreadBadges() {
  if (_unreadBadgesLoaded) return
  _unreadBadgesLoaded = true
  if (!_currentPhone) return
  try {
    const scopedKey = _getUnreadBadgeKey()
    const scoped = await momai.storage.get(scopedKey)
    if (Array.isArray(scoped) && scoped.length > 0) {
      scoped
        .filter((v) => typeof v === 'string' && v.includes('@'))
        .forEach((v) => unreadBadgeJids.add(v))
      return
    }
    const legacy = await momai.storage.get(UNREAD_BADGE_KEY)
    if (Array.isArray(legacy) && legacy.length > 0) {
      legacy
        .filter((v) => typeof v === 'string' && v.includes('@'))
        .forEach((v) => unreadBadgeJids.add(v))
      await momai.storage.set(scopedKey, [...unreadBadgeJids]).catch(() => { })
      if (scopedKey !== UNREAD_BADGE_KEY && typeof momai.storage.delete === 'function') {
        await momai.storage.delete(UNREAD_BADGE_KEY).catch(() => { })
      }
    }
  } catch (e: any) {
    momai.log(`loadUnreadBadges: ${e.message}`)
  }
}

function persistUnreadBadges() {
  if (!_currentPhone) return
  try {
    momai.storage.set(_getUnreadBadgeKey(), [...unreadBadgeJids]).catch(() => { })
  } catch { }
}

function unreadBadgeMatches(entry: any, jid: any) {
  if (entry === jid) return true
  const [entryUser, entryDomain] = String(entry).split('@')
  const [jidUser, jidDomain] = String(jid).split('@')
  if (!entryUser || !jidUser) return false
  if (entryUser.split(':')[0] === jidUser.split(':')[0] && entryDomain === jidDomain) return true
  if (String(jid).endsWith('@g.us') || String(entry).endsWith('@g.us')) return false
  const entryDigits = entryUser.replace(/\D/g, '')
  const jidDigits = jidUser.replace(/\D/g, '')
  return !!entryDigits && entryDigits === jidDigits
}

async function addUnreadBadge(jid: any) {
  if (!jid || typeof jid !== 'string' || !jid.includes('@')) return
  await loadUnreadBadges()
  if (!unreadBadgeJids.has(jid)) {
    unreadBadgeJids.add(jid)
    persistUnreadBadges()
  }
  momai.sendEvent('badge_update', {
    extensionId: 'momai-whatsapp',
    count: unreadBadgeJids.size > 0,
    contactJid: jid
  })
}

async function removeUnreadBadge(jid: any) {
  if (!jid || typeof jid !== 'string' || !jid.includes('@')) return false
  await loadUnreadBadges()
  let changed = false
  for (const entry of [...unreadBadgeJids]) {
    if (unreadBadgeMatches(entry, jid)) {
      unreadBadgeJids.delete(entry)
      changed = true
    }
  }
  if (changed) persistUnreadBadges()
  momai.sendEvent('badge_update', {
    extensionId: 'momai-whatsapp',
    count: unreadBadgeJids.size > 0,
    contactJid: jid
  })
  return changed
}

function resolveStandardJid(jid: any) {
  if (!jid) return null

  // Strip Baileys device suffix (e.g. 55...:1@s.whatsapp.net -> 55...@s.whatsapp.net)
  let standard = jid
  if (jid.includes(':') && jid.includes('@')) {
    const [user, domain] = jid.split('@')
    standard = user.split(':')[0] + '@' + domain
  }

  const rawNumber = standard.split('@')[0]
  const digitsOnly = rawNumber.replace(/\D/g, '')

  // Try to find by LID mapping
  const matchByLid = Object.values<any>(waContacts).find(
    (c: any) => c.lid === standard || c.lid === rawNumber || (c.lid && c.lid.split('@')[0] === rawNumber)
  )
  if (matchByLid) return matchByLid.id

  // Try to find by phone (for LID-like JIDs or phone numbers that are actually mapped)
  const matchByPhone = Object.values<any>(waContacts).find(
    (c: any) => c.phone === rawNumber || (digitsOnly.length >= 7 && c.phone === digitsOnly)
  )
  if (matchByPhone) return matchByPhone.id

  // Try to find by matching ID
  if (digitsOnly.length >= 7 && !standard.endsWith('@g.us')) {
    const matchById = Object.values<any>(waContacts).find(
      (c: any) => c.id && c.id.split('@')[0].replace(/\D/g, '') === digitsOnly
    )
    if (matchById) return matchById.id
    if (!standard.endsWith('@lid') && !standard.endsWith('@s.whatsapp.net')) {
      return `${digitsOnly}@s.whatsapp.net`
    }
  }

  return standard
}

/** DM via @lid: Baileys may put a @g.us JID in participant — ignore for 1:1 chats. */
function resolveMessageSenderJid(remoteJid: any, participant: any) {
  const isGroup = remoteJid?.endsWith('@g.us')
  if (isGroup) {
    const sender = participant || remoteJid
    return resolveStandardJid(sender) || sender
  }
  if (participant && !participant.endsWith('@g.us')) {
    return resolveStandardJid(participant) || participant
  }
  return resolveStandardJid(remoteJid) || remoteJid
}

function enrichHistoryEntry(h: any) {
  if (!h) return h
  let remoteJid = h.jid || ''
  const isGroupChat = remoteJid.endsWith('@g.us')

  if (!isGroupChat && remoteJid.endsWith('@lid')) {
    const std = resolveStandardJid(remoteJid)
    if (std && std.endsWith('@s.whatsapp.net')) {
      remoteJid = std
    }
  }

  let senderJid = h.senderJid || remoteJid
  if (!isGroupChat && senderJid.endsWith('@g.us')) {
    senderJid = resolveStandardJid(remoteJid) || remoteJid
  } else {
    senderJid = resolveMessageSenderJid(remoteJid, isGroupChat ? h.senderJid : senderJid)
  }

  const replyJid = isGroupChat ? remoteJid : resolveStandardJid(remoteJid) || remoteJid

  const timestamp = toUnixTimestamp(h.timestamp, Math.floor(Date.now() / 1000))

  const groupLabel = _pickContactLabel(
    contactNames[remoteJid],
    waContacts[remoteJid]?.name,
    waContacts[remoteJid]?.verifiedName,
    h.groupName
  )

  const resolvedGroupName = isGroupChat ? groupLabel || resolveContactName(remoteJid) || 'Grupo' : null

  let from = h.from
  if (isGroupChat) {
    if (h.direction === 'outgoing' || h.from === 'Você') {
      from = 'Você'
    } else {
      const senderDisplayName =
        resolveContactName(senderJid) ||
        h.senderName ||
        (h.from && h.from !== groupLabel && h.from !== 'Grupo' ? h.from : null) ||
        (senderJid && !senderJid.endsWith('@g.us') ? senderJid.split('@')[0] : '')
      from = senderDisplayName
    }
  } else {
    from = resolveContactName(senderJid) || resolveContactName(remoteJid) || h.from || ''
  }

  return {
    ...h,
    id: h.id || null,
    jid: remoteJid,
    senderJid,
    replyJid,
    timestamp,
    from,
    status: h.status !== undefined && h.status !== null ? h.status : undefined,
    isGroup: isGroupChat,
    groupName: resolvedGroupName,
    profilePicUrl: resolveChatAvatarUrl(remoteJid, isGroupChat, senderJid)
  }
}

function resolveContactName(jid: any, pushName: any = null) {
  if (!jid) return ''

  jid = resolveStandardJid(jid)

  if (jid.endsWith('@lid')) {
    if (waContacts[jid]) {
      return _resolveWaContactDisplayName(waContacts[jid], jid)
    }
    const matched = Object.values<any>(waContacts).find((c: any) => c.lid === jid)
    if (matched) {
      return resolveContactName(matched.id)
    }
  }

  const rawNumber = jid.split('@')[0]
  const digitsOnly = rawNumber.replace(/\D/g, '')

  // Try exact match in contactNames
  const customByJid = _pickContactLabel(contactNames[jid])
  if (customByJid) return customByJid
  const customByNumber = _pickContactLabel(contactNames[rawNumber])
  if (customByNumber) return customByNumber
  const customByDigits = _pickContactLabel(contactNames[digitsOnly])
  if (customByDigits) return customByDigits

  // Try partial digit match in contactNames
  for (const key of Object.keys(contactNames)) {
    const keyDigits = String(key).replace(/\D/g, '')
    if (
      keyDigits &&
      keyDigits.length >= 8 &&
      (digitsOnly.endsWith(keyDigits) || keyDigits.endsWith(digitsOnly))
    ) {
      const matched = _pickContactLabel(contactNames[key])
      if (matched) return matched
    }
  }

  const wc =
    waContacts[jid] || Object.values<any>(waContacts).find((c: any) => c.id.split('@')[0] === rawNumber)
  if (wc) return _resolveWaContactDisplayName(wc, jid)

  for (const [key, contact] of Object.entries<any>(waContacts)) {
    const keyDigits = key.split('@')[0].replace(/\D/g, '')
    if (keyDigits && (digitsOnly.endsWith(keyDigits) || keyDigits.endsWith(digitsOnly))) {
      return _resolveWaContactDisplayName(contact, key)
    }
  }

  // Bridge by push name: group senders often arrive as @lid, which may not map
  // to the saved contact. If a non-lid contact carries the same push name, use
  // its saved label (e.g. address-book "Mãe") instead of the push name.
  if (_isUsableDisplayName(pushName)) {
    const target = String(pushName).trim()
    const match = Object.values<any>(waContacts).find(
      (c: any) =>
        c &&
        c.id &&
        !String(c.id).endsWith('@lid') &&
        !String(c.id).endsWith('@g.us') &&
        (c.notify === target || c.name === target || c.verifiedName === target)
    )
    if (match) return _resolveWaContactDisplayName(match, match.id)
  }

  if (jid.endsWith('@g.us')) return 'Grupo'
  return _formatPhoneLabel(rawNumber)
}

function isProfilePicUrlExpired(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return true
  try {
    const match = url.match(/[?&]oe=([0-9a-fA-F]+)/)
    if (match) {
      const expSec = parseInt(match[1], 16)
      // Expired or expiring within 1 hour: treat as expired
      return Date.now() >= (expSec - 3600) * 1000
    }
  } catch { }
  return false
}

function getStoredAvatarUrl(jid: any) {
  if (!jid) return null
  const direct = waContacts[jid]?.profilePicUrl
  if (direct && !isProfilePicUrlExpired(direct)) return direct
  const standard = resolveStandardJid(jid)
  if (standard && standard !== jid) {
    const fromStandard = waContacts[standard]?.profilePicUrl
    if (fromStandard && !isProfilePicUrlExpired(fromStandard)) return fromStandard
  }
  return direct || null
}

function resolveChatAvatarUrl(jid: string | null | undefined, isGroup?: boolean, senderJid?: string | null) {
  if (!jid) return null
  if (isGroup || jid.endsWith('@g.us')) {
    return getStoredAvatarUrl(jid)
  }
  const direct = getStoredAvatarUrl(jid)
  if (direct) return direct
  const standard = resolveStandardJid(jid)
  if (standard && standard !== jid) {
    const fromStandard = getStoredAvatarUrl(standard)
    if (fromStandard) return fromStandard
  }
  if (senderJid && !senderJid.endsWith('@g.us')) {
    return getStoredAvatarUrl(senderJid)
  }
  return null
}

async function ensureAvatarForJid(jid: any, opts: any = {}) {
  if (!jid) return null

  const standardJid = resolveStandardJid(jid) || jid
  const cached = getStoredAvatarUrl(standardJid) || getStoredAvatarUrl(jid)
  if (!sock || !connected) return cached

  if (!waContacts[jid] && !waContacts[standardJid]) {
    const effectiveJid = standardJid.endsWith('@lid') ? jid : standardJid
    if (effectiveJid.endsWith('@g.us')) {
      waContacts[effectiveJid] = {
        id: effectiveJid,
        name: 'Grupo',
        phone: effectiveJid.split('@')[0]
      }
    } else if (effectiveJid.endsWith('@lid')) {
      // Conversas endereçadas por LID não têm JID de telefone conhecido.
      // Guardar a entrada é o que permite cachear foto/nome dessa conversa.
      waContacts[effectiveJid] = {
        id: effectiveJid,
        name: null,
        notify: null,
        verifiedName: null,
        phone: effectiveJid.split('@')[0].replace(/\D/g, ''),
        lid: null
      }
    } else if (effectiveJid.endsWith('@s.whatsapp.net')) {
      waContacts[effectiveJid] = {
        id: effectiveJid,
        name: resolveContactName(effectiveJid),
        phone: effectiveJid.split('@')[0]
      }
    }
  }

  const entry = waContacts[standardJid] || waContacts[jid]
  const force = opts?.force === true

  // If valid cached avatar exists and signature is not expired, reuse it
  if (!force && entry?.profilePicUrl && !isProfilePicUrlExpired(entry.profilePicUrl)) {
    return entry.profilePicUrl
  }

  const now = Date.now()
  const RETRY_DELAY = 10 * 60 * 1000
  const lastChecked = entry?.profilePicCheckedAt || 0
  const isFailedRecently = !force && (!entry || !entry.profilePicUrl) && now - lastChecked < RETRY_DELAY

  if (isFailedRecently) {
    return entry?.profilePicUrl || cached
  }

  // `profilePictureUrl` aceita JID de telefone, grupo e LID (o mesmo caminho já
  // usado em `messages.upsert` para contatos endereçados por LID). Só não há o
  // que consultar quando nem o JID recebido nem o resolvido são utilizáveis.
  const queryJid = !standardJid.endsWith('@lid')
    ? standardJid
    : (!jid.endsWith('@lid') ? jid : standardJid)
  if (!queryJid || !queryJid.includes('@')) {
    return cached
  }

  try {
    const url = await withTimeout(sock.profilePictureUrl(queryJid, 'image'), 5000)
    if (url) {
      if (entry) {
        entry.profilePicUrl = url
        entry.profilePicCheckedAt = now
      }
      if (waContacts[jid]) {
        waContacts[jid].profilePicUrl = url
        waContacts[jid].profilePicCheckedAt = now
      }
      if (waContacts[standardJid]) {
        waContacts[standardJid].profilePicUrl = url
        waContacts[standardJid].profilePicCheckedAt = now
      }
      _scheduleWaContactsPersist({ emitEvent: false })
      return url
    }
    return cached
  } catch {
    if (entry) entry.profilePicCheckedAt = now
    _scheduleWaContactsPersist({ emitEvent: false })
    return cached
  }
}

function _isContactDisabled(jid: any) {
  const rawNumber = (jid || '').split('@')[0] || jid
  const digitsOnly = rawNumber.replace(/\D/g, '')
  return disabledContacts.some((d: any) => {
    const dDigits = String(d).replace(/\D/g, '')
    return (
      d === jid ||
      d === rawNumber ||
      (dDigits && digitsOnly && (dDigits.endsWith(digitsOnly) || digitsOnly.endsWith(dDigits)))
    )
  })
}

/** Normaliza um contato (nome/número/JID) para um JID canônico para o
 * disabledContacts. Se não resolve, vira `dígitos@s.whatsapp.net`. */
/**
 * Links a LID to a phone JID using only server-authenticated mappings
 * (contact.lid from sync/upsert or chats.phoneNumberShare). Never pushName.
 */
function _linkServerLidMapping(lid: any, jid: any) {
  const lidJid = String(lid || '').trim()
  const rawJid = String(jid || '').trim()
  if (!lidJid.endsWith('@lid') || !rawJid.endsWith('@s.whatsapp.net')) return false
  const phoneJid = `${rawJid.split('@')[0].split(':')[0]}@s.whatsapp.net`
  const lidNorm = `${lidJid.split('@')[0].split(':')[0]}@lid`
  if (!phoneJid.includes('@') || !lidNorm.includes('@')) return false
  const phoneDigits = phoneJid.split('@')[0].replace(/\D/g, '')
  if (!phoneDigits) return false
  const existing = waContacts[phoneJid]
  if (existing) {
    if (existing.lid === lidNorm) return false
    existing.lid = lidNorm
  } else {
    waContacts[phoneJid] = {
      id: phoneJid,
      name: null,
      notify: null,
      verifiedName: null,
      phone: phoneDigits,
      lid: lidNorm,
      addressBook: false
    }
  }
  momai.log(
    `[whatsapp] linked server LID mapping ${_redactJidForLog(lidNorm)} -> ${_redactJidForLog(phoneJid)}`
  )
  return true
}

function _normalizeContactId(raw: any) {
  const resolved = resolveJidForSending(raw)
  if (resolved && resolved.includes('@')) return resolved
  const digits = String(raw).replace(/\D/g, '')
  return digits ? `${digits}@s.whatsapp.net` : String(raw).trim()
}

function _cleanupStaleContacts() {
  let changed = false
  for (const [key, contact] of Object.entries<any>(waContacts)) {
    if (!key.endsWith('@lid')) continue
    // Only merge/remove a duplicate LID entry when the standard contact was
    // linked by a server-provided mapping (contact.lid / phoneNumberShare).
    const standardMatch = Object.values<any>(waContacts).find(
      (c) => c.id && c.id.endsWith('@s.whatsapp.net') && c.lid === key
    )
    // Sem contato padrão equivalente, a entrada @lid é a ÚNICA chave daquela
    // conversa (WhatsApp endereça parte dos DMs por LID). Apagá-la derrubava
    // nome, foto e vínculo até a próxima mensagem — manter o cache é o correto.
    if (!standardMatch) continue
    if (!standardMatch.lid) {
      standardMatch.lid = key
      changed = true
    }
    // Preserva o que a entrada LID tinha de melhor (foto/nome) antes de sair.
    if (!standardMatch.profilePicUrl && contact.profilePicUrl) {
      standardMatch.profilePicUrl = contact.profilePicUrl
      standardMatch.profilePicCheckedAt = contact.profilePicCheckedAt || Date.now()
      changed = true
    }
    if (!standardMatch.name && contact.name) {
      standardMatch.name = contact.name
      changed = true
    }
    if (!standardMatch.notify && contact.notify) {
      standardMatch.notify = contact.notify
      changed = true
    }
    delete waContacts[key]
    changed = true
    delete contactNames[key]
    const rawNumber = key.split('@')[0]
    if (rawNumber) {
      delete contactNames[rawNumber]
    }
  }
  return changed
}

// ---------------------------------------------------------------------------
// Presence (online / visto por último) + privacy policy
// ---------------------------------------------------------------------------

function _getPresencePolicyKey() {
  return _currentPhone ? `${PRESENCE_POLICY_KEY}-${_currentPhone}` : PRESENCE_POLICY_KEY
}

function _getPresenceCacheKey() {
  return _currentPhone ? `${PRESENCE_CACHE_KEY}-${_currentPhone}` : PRESENCE_CACHE_KEY
}

function _getWaPrivacySettingsKey() {
  return _currentPhone ? `${WA_PRIVACY_SETTINGS_KEY}-${_currentPhone}` : WA_PRIVACY_SETTINGS_KEY
}

/**
 * Builds the subject used by the privacy rules. `isContact` mirrors WhatsApp's
 * "Meus contatos": only entries with an address-book name (or a business
 * verified name) count — a push name alone does not.
 */
function _presenceContactCandidates(raw: any, standard: any) {
  const rawIsLid = raw.endsWith('@lid')
  const entries = Object.values<any>(waContacts || {}).filter(Boolean)
  let standardContact: any = null
  if (!rawIsLid) {
    standardContact =
      waContacts[raw] ||
      (standard && standard !== raw ? waContacts[standard] : null) ||
      entries.find(
        (c) =>
          c.id === raw ||
          (standard && c.id === standard) ||
          (c.lid === raw && c.id && !c.id.endsWith('@lid'))
      ) ||
      null
  } else {
    const rawLidBase = raw.includes('@') ? `${raw.split('@')[0].split(':')[0]}@lid` : raw
    standardContact =
      entries.find(
        (c) =>
          c.id &&
          c.id !== raw &&
          c.lid &&
          !c.id.endsWith('@lid') &&
          `${String(c.lid).split('@')[0].split(':')[0]}@lid` === rawLidBase
      ) || null
  }
  const lidEntry = waContacts[raw] && rawIsLid ? waContacts[raw] : null
  const standardJid =
    standardContact?.id && !String(standardContact.id).endsWith('@lid')
      ? String(standardContact.id)
      : standard && standard !== raw && !standard.endsWith('@lid')
        ? standard
        : null
  let phone = ''
  if (!rawIsLid) {
    phone = _normalizePrivacyPhone(standardContact?.phone || standardJid || raw)
  } else {
    // A LID number is an opaque identifier, never a phone number.
    phone = standardContact ? _normalizePrivacyPhone(standardContact.phone || standardJid) : ''
  }
  const lid = rawIsLid
    ? raw
    : String(standardContact?.lid || waContacts[raw]?.lid || lidEntry?.lid || '')
  return { standardContact, lidEntry, standardJid, phone, lid }
}

function _presenceSubjectFor(jid: any) {
  const raw = String(jid || '').trim()
  if (!raw) return { jid: '', phone: '', lid: '', jids: [], phones: [], aliases: [], isContact: false }
  const standard = resolveStandardJid(raw) || raw
  const { standardContact, lidEntry, standardJid, phone, lid } = _presenceContactCandidates(raw, standard)
  const keysForNames = [raw, standard, standardJid, phone, lid]
  const savedName = keysForNames.some((key) => {
    if (!key) return false
    if (contactNames[key]) return true
    const local = String(key).split('@')[0].split(':')[0]
    const digits = local.replace(/\D/g, '')
    return Boolean((local && contactNames[local]) || (digits && contactNames[digits]))
  })
  // "Meus contatos" = user-saved name or an address-book entry from
  // contacts.upsert. Push names, chat names and business verifiedName alone
  // must not classify a stranger as an address-book contact.
  const addressBookContact =
    standardContact?.addressBook === true ||
    (!raw.endsWith('@lid') && waContacts[raw]?.addressBook === true)
  const isContact = Boolean(savedName || addressBookContact)
  const jids = [...new Set([raw, standardJid, lid, standard].filter((v) => typeof v === 'string' && v.includes('@')))]
  const aliases = [...new Set([...jids, lidEntry?.id].filter((v) => typeof v === 'string' && v.includes('@')))]
  return {
    jid: raw,
    phone: phone || null,
    phoneJid: phone ? `${phone}@s.whatsapp.net` : null,
    lid: lid || null,
    standardJid: standardJid || null,
    jids,
    phones: phone ? [phone] : [],
    aliases,
    isContact
  }
}

/**
 * Every key that represents the same conversation: the jid used by the chat,
 * the resolved phone jid and the LID known for that contact. Presence stanzas
 * can arrive under any of them, while the UI asks with the chat jid.
 */
function _presenceAliases(jid: any) {
  const raw = String(jid || '').trim()
  if (!raw) return []
  const subject = _presenceSubjectFor(raw)
  const keys = new Set<string>([raw, ...(subject.jids || []), ...(subject.aliases || [])])
  if (subject.phone) {
    keys.add(String(subject.phone))
    keys.add(`${subject.phone}@s.whatsapp.net`)
  }
  return [...keys].filter((key: any) => typeof key === 'string' && key.includes('@'))
}

/** Finds a stored presence entry by exact jid, alias or resolved subject keys. */
function _findPresenceEntry(jid: any) {
  for (const key of _presenceAliases(jid)) {
    if (presenceState.has(key)) return presenceState.get(key)
  }
  const subject = _presenceSubjectFor(jid)
  const keys = _presenceSubjectKeys(subject)
  for (const [key, entry] of presenceState) {
    const normalized = _normalizePresenceSubjectKey(key)
    if (normalized && keys.has(normalized)) return entry
  }
  return null
}

/**
 * Public shape of a presence entry, re-gated by the CURRENT policy: a rule
 * change hides a field immediately, even for data already in memory.
 */
function _presencePayload(jid: any, now: any = Date.now()) {
  const raw = String(jid || '').trim()
  if (!raw) return null
  const entry = _findPresenceEntry(raw)
  if (!entry) return null
  const subject = _presenceSubjectFor(raw)
  const payload: any = { jid: raw }
  let hasField = false
  if (_presencePolicyAllows(presencePolicy, 'online', subject)) {
    // Sem atualização recente, "online" vira offline: socket morto não deixa
    // contato eternamente verde.
    payload.online = _isPresenceFresh(entry, now, PRESENCE_ONLINE_TTL_MS)
      ? Boolean(entry.online)
      : false
    hasField = true
  }
  if (_presencePolicyAllows(presencePolicy, 'lastSeen', subject)) {
    const lastSeen = Number(entry.lastSeen) || null
    // `lastSeen` vazio só acompanha um payload que já tenha outro campo;
    // sozinho, não vale emitir um evento sem informação.
    if (hasField || lastSeen) payload.lastSeen = lastSeen
    if (lastSeen) hasField = true
  }
  if (!hasField) return null
  payload.updatedAt = Number(entry.updatedAt) || now
  return payload
}

function _emitPresenceUpdate(jid: any) {
  const aliases = _presenceAliases(jid)
  const targets = aliases.length > 0 ? aliases : [jid]
  for (const target of targets) {
    const payload = _presencePayload(target)
    if (payload) momai.sendEvent('presence_update', { ...payload, jid: target })
  }
}

/** Stores only the fields the policy allows; returns false when nothing may be kept. */
function _storePresenceEntry(jid: any, data: any, now: any) {
  const subject = _presenceSubjectFor(jid)
  const gated = _applyPresencePolicy(presencePolicy, subject, data)
  const hasOnline = Object.prototype.hasOwnProperty.call(gated, 'online')
  const hasLastSeen = Object.prototype.hasOwnProperty.call(gated, 'lastSeen')
  const onlineAllowed = _presencePolicyAllows(presencePolicy, 'online', subject)
  const lastSeenAllowed = _presencePolicyAllows(presencePolicy, 'lastSeen', subject)
  if (!hasOnline && !hasLastSeen) {
    presenceState.delete(jid)
    return false
  }
  const previous = presenceState.get(jid) || {}
  const next: any = { updatedAt: now }
  if (onlineAllowed) next.online = hasOnline ? gated.online : Boolean(previous.online)
  if (lastSeenAllowed) next.lastSeen = hasLastSeen ? gated.lastSeen : null
  if (!onlineAllowed) delete next.online
  if (!lastSeenAllowed) delete next.lastSeen
  // Grava também nos JIDs equivalentes (telefone <-> LID) para a conversa
  // encontrar a presença independente de qual chave o servidor usou.
  for (const alias of _presenceAliases(jid)) presenceState.set(alias, next)
  if (!presenceState.has(jid)) presenceState.set(jid, next)
  if (presenceState.size > 500) {
    let oldestKey = null
    let oldestAt = Infinity
    for (const [key, entry] of presenceState) {
      const at = Number(entry?.updatedAt) || 0
      if (at < oldestAt) {
        oldestAt = at
        oldestKey = key
      }
    }
    if (oldestKey) presenceState.delete(oldestKey)
  }
  // Só avisa quando um campo visível mudou: `composing`/`recording` chegam em
  // rajada e mudariam apenas o "frescor" do estado.
  const visibleChanged =
    !previous.updatedAt ||
    (hasOnline && next.online !== Boolean(previous.online)) ||
    (hasLastSeen && next.lastSeen !== (previous.lastSeen || null))
  if (hasLastSeen && next.lastSeen && next.lastSeen !== (previous.lastSeen || null)) {
    _schedulePersistPresenceCache()
  }
  return visibleChanged
}

let _persistPresenceTimer: any = null
function _schedulePersistPresenceCache() {
  if (!_currentPhone) return
  if (_persistPresenceTimer) return
  _persistPresenceTimer = setTimeout(async () => {
    _persistPresenceTimer = null
    if (!_currentPhone) return
    try {
      const now = Date.now()
      const serialized: Record<string, { lastSeen: number; updatedAt: number }> = {}
      for (const [key, entry] of presenceState) {
        if (!entry?.lastSeen) continue
        if (!_isPresenceCacheFresh(entry, now, _PRESENCE_CACHE_TTL_MS)) continue
        // Re-gate at persist time: a denied lastSeen never reaches disk.
        const payload = _presencePayload(key, now)
        if (!payload?.lastSeen) continue
        serialized[key] = {
          lastSeen: Number(payload.lastSeen),
          updatedAt: Number(entry.updatedAt) || now
        }
      }
      await momai.storage.set(_getPresenceCacheKey(), serialized)
    } catch (err: any) {
      momai.log(`[presence] persistPresenceCache failed: ${err?.message || err}`)
    }
  }, 2000)
}

async function _loadPresenceCache() {
  if (!_currentPhone) return
  try {
    const key = _getPresenceCacheKey()
    const saved = await momai.storage.get(key)
    const fresh = _filterPresenceCache(saved, Date.now(), _PRESENCE_CACHE_TTL_MS)
    let loaded = 0
    for (const [jid, entry] of Object.entries<any>(fresh)) {
      const normJid = String(jid).trim()
      if (!normJid || presenceState.has(normJid)) continue
      const subject = _presenceSubjectFor(normJid)
      if (!_presencePolicyAllows(presencePolicy, 'lastSeen', subject)) continue
      presenceState.set(normJid, {
        online: false,
        lastSeen: Number(entry.lastSeen) || null,
        updatedAt: Number(entry.updatedAt) || Date.now()
      })
      loaded++
    }
    if (loaded > 0) momai.log(`[presence] loaded cached presence for ${loaded} contact(s)`)
  } catch (err: any) {
    momai.log(`[presence] loadPresenceCache failed: ${err?.message || err}`)
  }
}

async function _loadWaPrivacySettings() {
  if (!_currentPhone) return
  try {
    const saved = await momai.storage.get(_getWaPrivacySettingsKey())
    if (saved && typeof saved === 'object' && Object.keys(saved).length > 0) {
      waPrivacySettings = saved
      if (!presencePolicy?.customized) {
        presencePolicy = _derivePresencePolicy(saved)
      }
    }
  } catch (err: any) {
    momai.log(`[presence] loadWaPrivacySettings failed: ${err?.message || err}`)
  }
}

/** Re-evaluates everything in memory after a rule change. */
function _replayPresenceForPolicy() {
  for (const jid of [...presenceState.keys()]) {
    if (!_presencePayload(jid)) {
      presenceState.delete(jid)
      continue
    }
    _emitPresenceUpdate(jid)
  }
}

async function _loadPresencePolicy() {
  if (!_currentPhone) {
    if (!presencePolicy?.customized) presencePolicy = _createDefaultPresencePolicy()
    return
  }
  try {
    const stored = await momai.storage.get(_getPresencePolicyKey())
    presencePolicy = stored ? _normalizePresencePolicy(stored) : _createDefaultPresencePolicy()
  } catch (e: any) {
    presencePolicy = _createDefaultPresencePolicy()
    momai.log(`loadPresencePolicy: ${e?.message || e}`)
  }
}

async function _persistPresencePolicy() {
  if (!_currentPhone) return
  try {
    await momai.storage.set(_getPresencePolicyKey(), presencePolicy)
  } catch (e: any) {
    momai.log(`persistPresencePolicy: ${e?.message || e}`)
  }
}

/**
 * Mirrors the account's own WhatsApp privacy categories. When the user never
 * customized the policy, the derived one (all/contacts/except/none) is applied
 * verbatim, so no visibility rule is invented by the extension.
 */
async function _syncAccountPrivacies(force: any) {
  if (!sock || !connected) return false
  try {
    const settings = await withTimeout(sock.fetchPrivacySettings(force === true), 8000)
    if (settings && typeof settings === 'object') {
      waPrivacySettings = settings
      if (_currentPhone) void momai.storage.set(_getWaPrivacySettingsKey(), settings)
      momai.log(
        `[presence] whatsapp privacy: last=${settings.last || '-'} online=${settings.online || '-'} profile=${settings.profile || '-'}`
      )
      if (!presencePolicy?.customized) {
        presencePolicy = _derivePresencePolicy(settings)
        _replayPresenceForPolicy()
        momai.log(
          `[presence] derived policy: online=${presencePolicy.online.mode} lastSeen=${presencePolicy.lastSeen.mode}`
        )
      }
      return true
    }
    throw new Error('invalid privacy settings response')
  } catch (e: any) {
    momai.log(`[presence] fetchPrivacySettings failed: ${e?.message || e}`)
    if (!presencePolicy?.customized) {
      presencePolicy = _createDefaultPresencePolicy()
      _replayPresenceForPolicy()
    }
    return false
  }
}

/** Last conversations seen locally, used to warm the presence subscriptions. */
function _recentPresenceTargets() {
  const targets = []
  const seen = new Set()
  // chatHistory is newest-first; walk from the start so recent chats are warmed.
  for (let i = 0; i < chatHistory.length && targets.length < PRESENCE_RECENT_CONVERSATIONS; i++) {
    const m = chatHistory[i]
    const jid = m?.replyJid || m?.jid
    if (typeof jid !== 'string' || !jid.includes('@')) continue
    if (jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue
    if (seen.has(jid)) continue
    seen.add(jid)
    targets.push(jid)
  }
  return targets
}

/**
 * Subscribes to presence only for subjects the policy allows and that are
 * monitored. `force` re-subscribes even if we already did it this session.
 */
async function _subscribePresence(jids: any, opts: any = {}) {
  if (!sock || !connected) return []
  const force = opts?.force === true
  const limit = Math.max(1, Number(opts?.limit) || PRESENCE_SUBSCRIBE_LIMIT)
  // Sem minAge explícito, não renova: assina uma vez por sessão.
  const minAgeMs = Number.isFinite(Number(opts?.minAgeMs))
    ? Math.max(0, Number(opts.minAgeMs))
    : Infinity
  const deadlineAt = Number.isFinite(Number(opts?.deadlineAt))
    ? Number(opts.deadlineAt)
    : Date.now() + 5000
  const now = Date.now()
  const accepted = []
  const targets = new Set()
  for (const raw of Array.isArray(jids) ? jids : []) {
    if (Date.now() >= deadlineAt) break
    if (typeof raw !== 'string' || !raw.includes('@')) continue
    const jid = raw.trim()
    if (!jid || jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue
    if (_isContactDisabled(jid)) continue
    const subject = _presenceSubjectFor(jid)
    if (!_shouldSubscribePresence(presencePolicy, subject)) continue
    if (accepted.length >= limit) break
    if (!force && now - (presenceSubscribed.get(jid) || 0) < minAgeMs) continue
    accepted.push(jid)
    // A stanza pode chegar pelo JID de telefone mesmo quando a conversa é LID
    // (e vice-versa): assina também a forma equivalente quando conhecida.
    for (const alias of _presenceAliases(jid).slice(0, 3)) {
      if (!force && now - (presenceSubscribed.get(alias) || 0) < minAgeMs) continue
      targets.add(alias)
    }
  }
  if (targets.size === 0) return accepted
  await _mapWithConcurrency([...targets], 3, async (jid: any) => {
    const remaining = deadlineAt - Date.now()
    if (remaining <= 0) return
    try {
      await withTimeout(sock.presenceSubscribe(jid), Math.min(5000, remaining))
      _setBoundedTimestamp(presenceSubscribed, jid, Date.now(), 1000, 30 * 60 * 1000)
    } catch (e: any) {
      momai.log(`presenceSubscribe ${_redactJidForLog(jid)}: ${e?.message || e}`)
    }
  })
  return accepted
}

async function _initPresence() {
  await _loadPresencePolicy()
  let privacySynced = false
  if (Object.keys(waPrivacySettings).length === 0) {
    privacySynced = await _syncAccountPrivacies(true)
  } else {
    privacySynced = await _syncAccountPrivacies(false)
  }
  if (!privacySynced && !presencePolicy?.customized) {
    presencePolicy = _createDefaultPresencePolicy()
  }
  await _loadPresenceCache()
  const targets = privacySynced ? _recentPresenceTargets() : []
  const subscribed = await _subscribePresence(targets)
  momai.log(
    `[presence] init: online=${presencePolicy.online.mode} lastSeen=${presencePolicy.lastSeen.mode} ` +
    `targets=${targets.length} subscribed=${subscribed.length}`
  )
}

async function _loadPerPhoneData() {
  try {
    const creds = await _readActiveAuthCreds()
    if (creds?.me?.id) {
      const phone = creds.me.id.split(':')[0].replace(/\D/g, '')
      if (!phone) return
      _currentPhone = phone
      const dc = await momai.storage.get(_getDisabledContactsKey())
      if (dc) disabledContacts = dc
      const pn = await momai.storage.get(_getContactNamesKey())
      if (pn) contactNames = pn
      const wc = await _loadContacts(momai, {
        sources: [
          { key: _getWaContactsKey(), phone },
          // Legacy unscoped key is migrated once only when the account phone is known.
          { key: WA_CONTACTS_KEY, phone }
        ],
        phone
      })
      if (Object.keys(wc).length > 0) waContacts = wc
      waContactsSnapshot = null
      await _rekeyContacts(momai)
      const st = await momai.storage.get(_getSettingsKey())
      if (st) {
        if (st.notificationsDisabled !== undefined) notificationsDisabled = st.notificationsDisabled
        if (st.statusNotificationsDisabled !== undefined) {
          statusNotificationsDisabled = st.statusNotificationsDisabled
        }
      }
      // Presença: preferências são por telefone (o `_currentPhone` já existe).
      await _loadPresencePolicy()
      await _loadWaPrivacySettings()
      await _loadPresenceCache()

      let storageDirty = false
      if (_cleanupStaleContacts()) storageDirty = true
      if (_sanitizeStoredContactNames()) storageDirty = true
      if (storageDirty) {
        _scheduleWaContactsPersist()
        await momai.storage.set(_getContactNamesKey(), contactNames)
        momai.log('Cleaned up stale or placeholder WhatsApp contacts from phone storage')
      }

      await loadDeletedConversations()
      await loadChatHistory()
    }
  } catch {
    momai.log('_loadPerPhoneData: no creds.json (fresh start)')
  }
}

async function main() {
  // Acquire single instance lock
  await acquireLock()

  // Probe sessionFiles (encrypted auth state when the host supports it) and
  // migrate/restore the legacy local auth dir only when needed.
  await _initAuthStorage()

  // Load message caches only when a saved session exists so a fresh/logged-out
  // boot does not read and parse up to 2,000 cached messages.
  const hasSavedSession = (() => {
    try {
      if (_hasSavedSession()) return true
      if (_authMode !== 'sessionFiles') {
        const fsSync = require('node:fs')
        const pathSync = require('node:path')
        const authDir = pathSync.join(momai.storage.storageDir, 'baileys-auth')
        return fsSync.existsSync(pathSync.join(authDir, 'creds.json.enc'))
      }
      return false
    } catch {
      return false
    }
  })()
  if (hasSavedSession) {
    await loadMessageCaches()
  }

  // Load per-phone data from the active auth backend before any fallback:
  // unscoped legacy keys must never be read into a fresh session.
  await _loadPerPhoneData()
  if (_currentPhone && !chatHistory.length) {
    await loadChatHistory()
  }

  if (_currentPhone && (_cleanupStaleContacts() || _sanitizeStoredContactNames())) {
    _scheduleWaContactsPersist()
    await momai.storage.set(_getContactNamesKey(), contactNames)
    momai.log('Cleaned up stale or placeholder WhatsApp contacts from fallback storage')
  }

  // Signal ready BEFORE connect() — evita travar o Node no pós-install.
  // Antes, o host esperava 10s por 'ready' enquanto connect() fazia Baileys + decrypt.
  // Se connect() falhasse ou demorasse, GET /automations e /llm/providers ficavam presos.
  process.send?.({ type: 'ready' })

  setInterval(() => {
    persistChatHistorySnapshot().catch(() => { })
  }, 30000)

  // Periodic tombstone retention sweep (90d window).
  const tombstonePruneTimer = setInterval(() => {
    if (!_currentPhone) return
    const removed = _pruneAllTombstones()
    if (removed > 0) {
      _persistDeletedConversations().catch(() => { })
      saveDeletedConversationNames().catch(() => { })
    }
  }, 6 * 60 * 60 * 1000)
  if (tombstonePruneTimer.unref) tombstonePruneTimer.unref()

  // Local media housekeeping (item 8): deletes only the extension's own copies
  // (audio/images/stickers/documents/videos), never the user's real WhatsApp.
  // Postponed to run after startup/connection so it doesn't hold disk I/O on boot.
  const pruneMedia = () => {
    try {
      const result = _pruneMediaDirectories(momai.storage.storageDir)
      if (result.removed > 0) {
        momai.log(
          `[whatsapp] media prune: removed ${result.removed} file(s), freed ` +
          `${Math.round(result.freedBytes / 1024 / 1024)}MB`
        )
      }
    } catch (err: any) {
      momai.log(`[whatsapp] media prune failed: ${err?.message || err}`)
    }
  }
  const initialPruneTimer = setTimeout(pruneMedia, 20000)
  if (initialPruneTimer.unref) initialPruneTimer.unref()
  const mediaPruneTimer = setInterval(pruneMedia, 6 * 60 * 60 * 1000)
  if (mediaPruneTimer.unref) mediaPruneTimer.unref()

  // Só auto-conecta se já existe sessão registrada (já escaneou QR antes).
  // Sem sessão, fica dormindo sem carregar Baileys até o usuário pedir QR / Conectar.
  try {
    let shouldAutoConnect = _hasSavedSession()
    if (!shouldAutoConnect && _authMode !== 'sessionFiles') {
      const fsSync = require('node:fs')
      const pathSync = require('node:path')
      const authDir = pathSync.join(momai.storage.storageDir, 'baileys-auth')
      shouldAutoConnect = fsSync.existsSync(pathSync.join(authDir, 'creds.json.enc'))
    }
    if (shouldAutoConnect) {
      loadBaileys()
      connect().catch((err: any) => momai.log(`[fix] connect async failed (não bloqueia ready): ${err.message}`))
    } else {
      momai.log('[whatsapp] Sem sessão salva, aguardando QR (não carrega Baileys no boot)')
    }
  } catch (err: any) {
    momai.log(`[whatsapp] Erro na checagem inicial de creds: ${err.message}`)
  }
  if (chatHistory.length > 0) {
    momai.sendEvent('history_loaded', { count: chatHistory.length })
  }

  // Periodic heartbeat — keeps SSE clients aware of current state
  setInterval(() => {
    momai.sendEvent('connection_status', { status: connected ? 'connected' : 'disconnected' })
  }, 15000)
}

function connect() {
  if (isConnecting) return connectPromise || Promise.resolve()
  const gen = ++connectionGeneration
  isConnecting = true
  _clearReconnectTimer()
  const promise = _connectWithGeneration(gen)
  connectPromise = promise
  promise
    .catch(() => { })
    .finally(() => {
      if (connectPromise === promise) connectPromise = null
    })
  return promise
}

async function _connectWithGeneration(gen: any) {
  const isStale = () => gen !== connectionGeneration
  let mySock: any = null
  loadBaileys()

  try {
    if (sock) {
      try {
        await _closeSocketAndWait(sock)
      } catch (e: any) {
        momai.log(`Error closing old socket: ${e?.message || e}`)
      }
    }
    if (isStale()) return

    const version = await getBaileysVersion()
    if (isStale()) return
    const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
    if (!_authMode) await _initAuthStorage()
    const hasCreds = _hasSavedSession()
    momai.log(`connect: savedSession=${hasCreds}`)
    let authStateResult: any
    if (_authMode === 'sessionFiles') {
      try {
        authStateResult = await _createSessionFilesAuthState({
          sessionFiles: momai.sessionFiles,
          bridge: _sessionAuthBridge,
          prefix: SESSION_AUTH_PREFIX
        })
      } catch (err: any) {
        momai.log(
          `[whatsapp] ERROR: encrypted sessionFiles auth state unavailable: ${err?.message || err}`
        )
        throw err
      }
      _cachedAuthCreds = authStateResult.state?.creds || null
    } else {
      // Decrypt creds.json.enc -> creds.json before Baileys reads it, and
      // migrate any legacy plain creds.json to creds.json.enc on first run.
      const restoredAuth = await restoreAuthVault(authDir)
      if (isStale()) return
      if (restoredAuth.restored > 0) {
        momai.log(`connect: restored ${restoredAuth.restored} auth file(s) from encrypted vault`)
      }
      if (restoredAuth.failed) {
        momai.log('[whatsapp] WARN: auth vault could not be decrypted (safeStorage unavailable?)')
      }
      await migratePlainCredsToEncrypted(authDir)
      if (isStale()) return
      const decrypted = await decryptCredsForBaileys(authDir)
      if (isStale()) return
      // Guard against silent auth loss: if creds.json.enc (or the auth vault)
      // exists but the decrypt call failed, do NOT let useMultiFileAuthState
      // create a fresh creds.json and overwrite the encrypted session.
      const encCredsPath = path.join(authDir, 'creds.json.enc')
      const plainCredsPath = path.join(authDir, 'creds.json')
      const vaultPath = path.join(authDir, 'auth-vault.enc')
      const encCredsExists = await fs.access(encCredsPath).then(
        () => true,
        () => false
      )
      const plainCredsExists = await fs.access(plainCredsPath).then(
        () => true,
        () => false
      )
      const vaultExists = await fs.access(vaultPath).then(
        () => true,
        () => false
      )
      if (
        (encCredsExists || vaultExists || restoredAuth.encryptedPresent || restoredAuth.failed) &&
        !plainCredsExists &&
        !decrypted
      ) {
        momai.log(
          '[whatsapp] ERROR: encrypted credentials could not be decrypted ' +
            '(safeStorage unavailable or ciphertext invalid). Aborting connect; ' +
            'keeping encrypted files intact and waiting for user re-pairing.'
        )
        isConnecting = false
        preventAutoReconnect = true
        momai.sendEvent('authenticated', {
          status: 'logged_out',
          reason: 'credentials_decrypt_failed'
        })
        momai.sendEvent('connection_status', {
          status: 'disconnected',
          error: 'credentials_decrypt_failed'
        })
        return
      }
      if (isStale()) return
      authStateResult = await useMultiFileAuthState(authDir)
      if (isStale()) return
    }
    const { state, saveCreds: rawSaveCreds } = authStateResult
    const saveCreds = () => {
      const pending = Promise.resolve().then(() => rawSaveCreds())
      if (_authMode === 'sessionFiles') {
        pending
          .then(() => {
            _cachedAuthCreds = state.creds
          })
          .catch((err) => {
            momai.log(`[whatsapp] ERROR: failed to save encrypted credentials: ${err?.message || err}`)
          })
      }
      return pending
    }

    // Setup logger with pino or fallback, redirecting warning/error events to momai.log
    let logger
    if (pino) {
      logger = pino(
        {
          level: 'warn',
          // Baileys logs failures as `{ error }` (not `{ err }`). Pino only
          // serializes Error under `err` by default, so `error` reached the
          // worker as `{}` and the real cause was lost (e.g. the "error in
          // handling message" line with reason=meta,enc). Register both keys.
          serializers: {
            err: pino.stdSerializers.err,
            error: pino.stdSerializers.err
          }
        },
        {
          write: (msg: any) => {
            try {
              const parsed = JSON.parse(msg)
              let levelStr = 'WARN'
              if (parsed.level >= 50) levelStr = 'ERROR'
              const rawDetail =
                parsed.err?.message ||
                parsed.error?.message ||
                (typeof parsed.error === 'string' ? parsed.error : '') ||
                (typeof parsed.err === 'string' ? parsed.err : '') ||
                ''
              const msgText = parsed.msg || ''
              // 'init queries (Timed Out)' is benign post-open noise (fetchProps /
              // blocklist / privacy timeout): the connection stays open and the
              // worker refreshes on demand, so drop it to avoid INFO wrapping WARN.
              if (typeof _isBenignBaileysLog === 'function' && _isBenignBaileysLog(msgText, rawDetail)) {
                return
              }
              const enrichedDetail =
                typeof _summarizeBaileysDetail === 'function' ? _summarizeBaileysDetail(parsed) : rawDetail
              const detail = enrichedDetail || rawDetail
              if (!_shouldLogStreamError(msgText)) {
                return
              }
              const jid = parsed.key?.remoteJid
              if (_shouldLogDecryptError(msgText, rawDetail, jid)) {
                momai.log(`[Baileys:${levelStr}] ${parsed.msg} ${detail ? '(' + detail + ')' : ''}`)
              }
              if (parsed.level >= 40) {
                handleLogEvent(parsed)
              }
            } catch {
              momai.log(`[Baileys] ${msg}`)
            }
          }
        }
      )
    } else {
      const makeMockLogger = () => {
        const mock = {
          info: () => { },
          debug: () => { },
          warn: (obj: any, msg: any) => {
            const warnText = msg || obj?.msg || ''
            const warnRaw =
              obj?.err?.message ||
              obj?.error?.message ||
              (typeof obj?.error === 'string' ? obj?.error : '') ||
              ''
            if (typeof _isBenignBaileysLog === 'function' && _isBenignBaileysLog(warnText, warnRaw)) {
              return
            }
            const warnDetail =
              typeof _summarizeBaileysDetail === 'function' ? _summarizeBaileysDetail(obj) || warnRaw : warnRaw
            if (!_shouldLogStreamError(warnText)) {
              return
            }
            momai.log(`[Baileys:WARN] ${msg || warnText || 'event'}${warnDetail ? ' (' + warnDetail + ')' : ''}`)
            handleLogEvent(obj, msg)
          },
          error: (obj: any, msg: any) => {
            const msgText = msg || obj?.msg || ''
            const rawDetail =
              obj?.err?.message ||
              obj?.error?.message ||
              (typeof obj?.error === 'string' ? obj?.error : '') ||
              ''
            if (typeof _isBenignBaileysLog === 'function' && _isBenignBaileysLog(msgText, rawDetail)) {
              return
            }
            const detail =
              typeof _summarizeBaileysDetail === 'function' ? _summarizeBaileysDetail(obj) || rawDetail : rawDetail
            if (!_shouldLogStreamError(msgText)) {
              return
            }
            const jid = obj?.key?.remoteJid
            if (_shouldLogDecryptError(msgText, rawDetail, jid)) {
              const keyMeta = obj?.key
                ? ` [remoteJid=${_redactJidForLog(obj.key.remoteJid || 'unknown')}${obj.key.participant ? ` participant=${_redactJidForLog(obj.key.participant)}` : ''} fromMe=${Boolean(obj.key.fromMe)}${obj.key.id ? ` id=${_redactIdentifier(obj.key.id)}` : ''}]`
                : ''
              momai.log(`[Baileys:ERROR] ${msg || 'event'}${detail ? ' (' + detail + ')' : ''}${keyMeta}`)
            }
            handleLogEvent(obj, msg)
          },
          trace: () => { },
          child: () => mock
        }
        return mock
      }
      logger = makeMockLogger()
    }

    // Cache signal keys in memory to prevent Bad MAC and session desyncs under load
    const authConfig = {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore
        ? makeCacheableSignalKeyStore(state.keys, logger)
        : state.keys
    }

    sock = makeWASocket({
      version,
      auth: authConfig,
      logger,
      printQRInTerminal: false,
      emitOwnEvents: false,
      fireInitQueries: true,
      generateHighQualityLinkPreview: false,
      syncFullHistory: false,
      markOnlineOnConnect: true,
      msgRetryCounterCache,
      browser: ['Windows', 'Chrome', '122.0.0'],
      connectTimeoutMs: 60000,
      keepAliveIntervalMs: 15000,
      defaultQueryTimeoutMs: 60000,
      cachedGroupMetadata: async (jid: any) => {
        const entry = groupMetaCache.get(jid)
        if (entry && Date.now() - entry.fetchedAt < 5 * 60 * 1000) {
          return entry.data
        }
        return undefined
      },
      getMessage: async (key: any) => {
        if (!key?.id) return undefined
        const composite = _messageCacheKey(key)
        if (composite && messageStore.has(composite)) {
          return messageStore.get(composite)
        }
        const cached = sentMessagesCache.get(key.id)
        if (cached) return cached
        // Se a chave contiver um JID com dígito extra (ou sem), tentar fallback por dígitos no messageStore
        if (key.id && key.remoteJid) {
          const targetDigits = key.remoteJid.replace(/[^0-9]/g, '')
          for (const [k, msg] of messageStore.entries()) {
            const [storeJid, storeId] = k.split(':')
            if (storeId === key.id && storeJid) {
              const storeDigits = storeJid.replace(/[^0-9]/g, '')
              if (storeDigits && targetDigits && (storeDigits === targetDigits || storeDigits.endsWith(targetDigits) || targetDigits.endsWith(storeDigits))) {
                return msg
              }
            }
          }
        }
        // Fallback para chatHistory: permite que retries de mensagens enviadas
        // (sendMessagesAgain) após reinício do worker entreguem o texto real em vez
        // de vazio ou falhar permanentemente em "Aguardando mensagem".
        const historyMsg = chatHistory.find((m: any) => m && m.id === key.id)
        if (historyMsg && historyMsg.message) {
          return { conversation: historyMsg.message }
        }
        return undefined
      }
    })
    mySock = sock

    sock.ev.on('creds.update', () => {
      Promise.resolve(saveCreds()).catch((err) =>
        momai.log(`[whatsapp] ERROR: creds.update save failed: ${err?.message || err}`)
      )
      _scheduleReEncrypt()
    })

    // Presença: o servidor só envia o que o contato permite ver. Ainda assim,
    // todo campo passa pelas regras locais antes de virar evento/estado.
    sock.ev.on('presence.update', (update: any) => {
      try {
        const now = Date.now()
        const id = String(update?.id || '').trim()
        const presences = update?.presences && typeof update.presences === 'object' ? update.presences : {}
        for (const [participant, data] of Object.entries(presences)) {
          const jid = String(participant || id || '').trim()
          if (!jid || jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue
          if (!_storePresenceEntry(jid, data as any, now)) {
            if (!presenceGatedLogged.has(jid)) {
              presenceGatedLogged.add(jid)
              momai.log(
                `[presence] gated ${jid} lastKnown=${(data as any)?.lastKnownPresence || '-'} ` +
                `(online=${presencePolicy.online.mode} lastSeen=${presencePolicy.lastSeen.mode})`
              )
            }
            continue
          }
          _emitPresenceUpdate(jid)
        }
      } catch (e: any) {
        momai.log(`presence.update handler: ${e?.message || e}`)
      }
    })

    sock.ev.on('connection.update', async (update: any) => {
      if (sock !== mySock || isStale()) return
      const { qr, connection, lastDisconnect } = update
      momai.log(`conn: qr=${!!qr} ${connection}`)

      if (qr) {
        if (connected) {
          momai.log('[whatsapp] Ignoring spurious QR while already connected')
        } else {
          _emitQrCode(qr)
          momai.log('QR_CODE_EVENT_SENT')
        }
      }

      if (connection === 'open') {
        _clearReconnectTimer()
        isConnecting = false
        lastQr = null
        lastQrAt = 0
        // Nova sessão: atualiza status online anterior (re-valida com a nova conexão)
        // e limpa assinaturas ativas para re-assinar, preservando lastSeen em memória.
        for (const entry of presenceState.values()) {
          if (entry) entry.online = false
        }
        presenceSubscribed.clear()
        // No QR arrives once the session is open: release pending
        // `show_connection_qr` calls so they answer "connected" right away.
        _resolveQrWaiters(null)
        connected = true
        lastConnectAtSec = Math.floor(Date.now() / 1000)
        resetReconnectBackoff()
        groupMetaCache.clear()
        selfLidFailureTracker.clear()
        selfLidRepairBudget.clear()
        selfLidRepairWarned.clear()
        _markSyncingContacts()

        // Diagnóstico (só log, não muda fluxo): sessão com registro incompleto no
        // servidor (creds.registered=false) aceita envios mas NÃO entrega mensagens
        // de grupo (ficam presas no relógio "Aguardando mensagem"). A correção é
        // reconectar o WhatsApp (QR novo) e confirmar no celular.
        const registered = !!sock?.authState?.creds?.registered
        if (!registered) {
          momai.log(
            '[whatsapp] WARN: creds.registered=false — sessão não registrada no servidor. ' +
            'Envio de grupo pode não entregar. Reconecte o WhatsApp (Desconectar → Reconectar) e confirme no celular.'
          )
          // Auto-heal for LID accounts where phone hasn't yet confirmed registration
          // but session is already open and has me.id — mark as registered to prevent
          // Baileys from re-entering QR loop every ~40s
          if (sock?.authState?.creds?.me?.id) {
            try {
              sock.authState.creds.registered = true
              saveCreds()
              momai.log('[whatsapp] Auto-healed creds.registered -> true (me.id present)')
            } catch { }
          }
        }

        // Baileys has loaded credentials. Only the legacy fallback needs a
        // best-effort encrypted backup; sessionFiles is already encrypted.
        if (_authMode !== 'sessionFiles') {
          reEncryptCredsAfterBaileys(authDir).catch((err) =>
            momai.log(`post-connect re-encrypt failed: ${err.message}`)
          )
        }

        // Detect phone number and load per-phone whitelist
        try {
          const phone = (sock?.user?.id || sock?.authState?.creds?.me?.id || '')
            .split(':')[0]
            .replace(/\D/g, '')
          if (phone && phone !== _currentPhone) {
            const switchingAccount = Boolean(_currentPhone)
            if (switchingAccount) _clearAccountScopedMemory()
            _currentPhone = phone

            const dc = await momai.storage.get(_getDisabledContactsKey())
            if (dc) {
              disabledContacts = dc
            } else {
              disabledContacts = []
            }

            const pn = await momai.storage.get(_getContactNamesKey())
            contactNames = pn && typeof pn === 'object' ? pn : {}

            const wc = await _loadContacts(momai, {
              sources: [
                { key: _getWaContactsKey(), phone: _currentPhone },
                { key: WA_CONTACTS_KEY, phone: _currentPhone }
              ],
              phone: _currentPhone
            })
            if (Object.keys(wc).length > 0) {
              waContacts = { ...wc, ...waContacts }
              waContactsSnapshot = null
              _scheduleWaContactsPersist()
            }

            if (_cleanupStaleContacts()) {
              _scheduleWaContactsPersist()
              await momai.storage.set(_getContactNamesKey(), contactNames)
              momai.log('Automatically cleaned up stale @lid contacts on active phone detection')
            }
          }
          if (phone && !chatHistory.length) {
            await loadChatHistory()
          }
          populateContactsFromChatHistory()
          fetchAndStoreGroups().catch(() => { })
          // Retry único: se o fetch de grupos inicial falhou ou veio vazio,
          // tenta de novo em seguida — o envio por NOME de grupo depende do
          // cache populado (a resolução sob demanda do send é o segundo plano).
          setTimeout(() => {
            const hasGroups = Object.values<any>(waContacts).some(
              (c: any) => c && c.id && c.id.endsWith('@g.us')
            )
            if (!hasGroups) fetchAndStoreGroups().catch(() => { })
          }, 10000)
          _notifyContactsUpdated()
        } catch { }
        momai.sendEvent('authenticated', { status: 'connected' })
        momai.sendEvent('connection_status', { status: 'connected' })
        momai.sendEvent('history_loaded', { count: chatHistory.length })
        momai.log('WhatsApp connected')
        // Presença: espelha as categorias de privacidade da conta e assina os
        // contatos que as regras permitem ver (online/visto por último).
        void _initPresence()

        // Notify contacts sync complete without destructively deleting existing contacts
        setTimeout(async () => {
          try {
            const total = Object.values<any>(waContacts).filter(
              (c: any) => c.phone && !c.id.endsWith('@g.us')
            ).length
            momai.sendEvent('contacts_synced', { count: total, isFinal: true })
          } catch (err: any) {
            momai.log(`Error finalizing contact sync event: ${err.message}`)
          }
        }, 3000)
      } else if (connection === 'close') {
        connected = false
        isConnecting = false
        // Sem socket não há como confirmar "online": ninguém fica verde.
        for (const entry of presenceState.values()) {
          if (entry) entry.online = false
        }
        const statusCode = lastDisconnect?.error?.output?.statusCode
        const hasSavedSession = _hasSavedSession()
        // The socket is closed now: clear the reference so the next connect()
        // does not wait on a dead socket and stale events are ignored.
        sock = null
        // Only persist encrypted creds backup when a paired session exists;
        // otherwise an abandoned QR attempt would leave creds.json.enc on disk
        // and trigger auto-connect on the next boot.
        if (hasSavedSession && _authMode !== 'sessionFiles') {
          reEncryptCredsAfterBaileys(authDir).catch((err) =>
            momai.log(`post-close re-encrypt failed: ${err.message}`)
          )
        }
        if (preventAutoReconnect) {
          preventAutoReconnect = false
          momai.sendEvent('authenticated', { status: 'logged_out' })
          momai.sendEvent('connection_status', { status: 'disconnected' })
          return
        }
        const isQrTimeout = statusCode === 408 && !hasSavedSession
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut && !isQrTimeout
        if (shouldReconnect) {
          momai.log(
            `[whatsapp] Connection closed (statusCode=${statusCode}, reason=${lastDisconnect?.error?.message || 'unknown'}). Reconnecting.`
          )
          if (statusCode === 515 || statusCode === DisconnectReason.restartRequired) {
            lastQr = null
            lastQrAt = 0
          }
          momai.sendEvent('connection_status', { status: 'reconnecting' })
          _clearReconnectTimer()
          const delay = (statusCode === 515 || statusCode === DisconnectReason.restartRequired) ? 1000 : nextReconnectDelay()
          reconnectTimer = setTimeout(connect, delay)
        } else if (isQrTimeout) {
          lastQr = null
          lastQrAt = 0
          _resolveQrWaiters(null)
          momai.log(
            `[whatsapp] QR pairing timed out (statusCode=${statusCode}, no saved session). Waiting for user action.`
          )
          momai.sendEvent('connection_status', { status: 'disconnected' })
        } else {
          // LOGGED OUT: Baileys confirmed the stored creds are invalid.
          // Wipe the auth dir immediately and trigger a fresh connection
          // so the user sees a QR without having to navigate to the page
          // (the UI's beginPairing() flow used to do this, but it raced
          // with the page load and wiped prematurely on every open).
          momai.log('WhatsApp logged out - wiping stale auth storage for fresh re-pair')
          await _clearAuthStorage(authDir)
          // Drop the dead session from memory too (contacts, history, socket):
          // otherwise get_stats keeps reporting stale credentials and the UI
          // shows the old contact list while the new QR waits to be scanned.
          _resetSessionState()
          momai.sendEvent('authenticated', { status: 'logged_out' })
          momai.sendEvent('connection_status', { status: 'disconnected' })
          _clearReconnectTimer()
          // Sem QR, espera 5s em vez de 500ms para não segurar thread pool do Node
          setTimeout(() => {
            connect().catch((err: any) => momai.log(`post-loggedout connect failed: ${err.message}`))
          }, 5000)
        }
      }
    })

    sock.ev.on('messaging-history.set', async ({ contacts: syncedContacts, chats: syncedChats, messages: syncedMessages }: any) => {
      _markSyncingContacts()
      const before = Object.keys(waContacts).length
      let added = 0
      let updated = 0
      let lidCount = 0

      if (syncedContacts?.length) {
        momai.log(`History sync: received ${syncedContacts.length} contacts`)

        // Processa o lote em chunks com yield do event loop: sem isso o worker
        // fica "dezenas de segundos" sem processar comandos IPC (send_message
        // pendura e estoura o timeout de 30s do host). (ver _forEachYield)
        await _forEachYield(syncedContacts, (c: any) => {
          if (!c.id) return

          // LID entries from sync never create identity bindings heuristically;
          // only server-provided mappings (contact.lid / phoneNumberShare) link.
          if (c.id.endsWith('@lid')) {
            lidCount++
            return
          }

          const phone = c.id.split('@')[0].replace(/\D/g, '')
          if (!phone) return

          if (!waContacts[c.id]) {
            waContacts[c.id] = {
              id: c.id,
              name: _isUsableDisplayName(c.name) ? String(c.name).trim() : null,
              notify: _isUsableDisplayName(c.notify) ? String(c.notify).trim() : null,
              verifiedName: _isUsableDisplayName(c.verifiedName)
                ? String(c.verifiedName).trim()
                : null,
              phone,
              lid: c.lid || null
            }
            added++
          } else {
            if (_isUsableDisplayName(c.name)) waContacts[c.id].name = String(c.name).trim()
            if (_isUsableDisplayName(c.notify)) waContacts[c.id].notify = String(c.notify).trim()
            if (_isUsableDisplayName(c.verifiedName)) {
              waContacts[c.id].verifiedName = String(c.verifiedName).trim()
            }
            if (c.lid) waContacts[c.id].lid = c.lid
            updated++
          }
        })
      }

      if (syncedChats?.length) {
        momai.log(`History sync: received ${syncedChats.length} chats`)
        await _forEachYield(syncedChats, (c: any) => {
          if (!c.id) return
          if (c.id.endsWith('@g.us')) return
          const phone = c.id.split('@')[0].replace(/\D/g, '')
          if (!phone) return
          const name = _isUsableDisplayName(c.name) ? String(c.name).trim() : null
          if (!waContacts[c.id]) {
            waContacts[c.id] = {
              id: c.id,
              name,
              notify: null,
              verifiedName: null,
              phone,
              lid: null
            }
            added++
          } else if (name && !waContacts[c.id].name) {
            waContacts[c.id].name = name
            updated++
          }
        })
      }

      if (syncedMessages?.length) {
        momai.log(`History sync: received ${syncedMessages.length} messages`)
        await _forEachYield(syncedMessages, (m: any) => {
          const jid = m.key?.remoteJid
          if (!jid || jid.endsWith('@g.us')) return
          const phone = jid.split('@')[0].replace(/\D/g, '')
          if (!phone) return
          const pushName = _isUsableDisplayName(m.pushName) ? String(m.pushName).trim() : null
          if (!waContacts[jid]) {
            waContacts[jid] = {
              id: jid,
              name: null,
              notify: pushName,
              verifiedName: null,
              phone,
              lid: null
            }
            added++
          } else if (pushName && !waContacts[jid].notify && !waContacts[jid].name) {
            waContacts[jid].notify = pushName
            updated++
          }
        })
      }

      const historyAdded = populateContactsFromChatHistory()
      if (added > 0 || updated > 0 || historyAdded > 0) {
        _scheduleWaContactsPersist()
        momai.log(
          `Contacts stored: ${added} new, ${updated} updated, ${historyAdded} from history, ${Object.keys(waContacts).length} total` +
          (lidCount > 0 ? ` (${lidCount} lid)` : '')
        )
      }
      const total = Object.keys(waContacts).length
      if (total > 0) {
        momai.sendEvent('contacts_synced', { count: total, isFinal: false })
        _notifyContactsUpdated()
      }
    })

    sock.ev.on('contacts.upsert', async (contacts: any) => {
      let updated = 0
      await _forEachYield(contacts, (c: any) => {
        if (!c.id) return

        // @lid heuristic matching by name/notify/verifiedName is forbidden:
        // identity links come only from server-provided contact.lid.
        if (c.id.endsWith('@lid')) return

        const phone = c.id.split('@')[0].replace(/\D/g, '')
        if (!phone) return
        const nextName = _isUsableDisplayName(c.name) ? String(c.name).trim() : null
        const nextNotify = _isUsableDisplayName(c.notify) ? String(c.notify).trim() : null
        const nextVerified = _isUsableDisplayName(c.verifiedName)
          ? String(c.verifiedName).trim()
          : null
        waContacts[c.id] = {
          ...waContacts[c.id],
          id: c.id,
          name: nextName || waContacts[c.id]?.name || null,
          notify: nextNotify || waContacts[c.id]?.notify || null,
          verifiedName: nextVerified || waContacts[c.id]?.verifiedName || null,
          phone,
          lid: c.lid || waContacts[c.id]?.lid || null,
          // Address-book provenance: only contacts.upsert marks a contact for
          // presence "Meus contatos" classification.
          addressBook: true
        }
        updated++
      })
      if (updated > 0) {
        _scheduleWaContactsPersist()
        _notifyContactsUpdated()
      }
    })

    sock.ev.on('chats.phoneNumberShare', ({ lid, jid } = {} as any) => {
      try {
        if (_linkServerLidMapping(lid, jid)) {
          _scheduleWaContactsPersist()
          _notifyContactsUpdated()
        }
      } catch (err: any) {
        momai.log(`[whatsapp] phoneNumberShare link failed: ${err?.message || err}`)
      }
    })

    sock.ev.on('contacts.update', async (updates: any) => {
      let changed = 0
      // Índice lid→contato padrão (UMA vez por lote) — evita o O(n²) de
      // Object.values(waContacts).find() por update @lid.
      const byLid = new Map()
      for (const existing of Object.values<any>(waContacts)) {
        if (existing.lid) byLid.set(existing.lid, existing)
      }
      await _forEachYield(updates, (u: any) => {
        if (!u.id) return

        let target = waContacts[u.id]
        if (!target && u.id.endsWith('@lid')) {
          // Find standard contact linked to this LID
          target = byLid.get(u.id)
        }

        if (!target) return

        if (_isUsableDisplayName(u.notify)) {
          target.notify = String(u.notify).trim()
          changed++
        }
        if (_isUsableDisplayName(u.name)) {
          target.name = String(u.name).trim()
          changed++
        }
        if (u.verifiedName) {
          target.verifiedName = u.verifiedName
          changed++
        }
      })
      if (changed > 0) {
        _scheduleWaContactsPersist()
        _notifyContactsUpdated()
      }
    })

    sock.ev.on('groups.upsert', async (groupMetas: any) => {
      if (!groupMetas?.length) return
      let changed = false
      await _forEachYield(groupMetas, (meta: any) => {
        if (!meta.id || !meta.id.endsWith('@g.us')) return
        groupMetaCache.set(meta.id, { data: meta, fetchedAt: Date.now() })
        const subjectName = meta.subject ? String(meta.subject).trim() : null
        const formattedName = _isUsableDisplayName(subjectName) ? subjectName : 'Grupo'
        if (!waContacts[meta.id]) {
          waContacts[meta.id] = {
            id: meta.id,
            name: formattedName,
            notify: null,
            verifiedName: null,
            phone: null,
            lid: null
          }
          changed = true
        } else if (_isUsableDisplayName(subjectName) && waContacts[meta.id].name !== subjectName) {
          waContacts[meta.id].name = subjectName
          changed = true
        }
      })
      if (changed) {
        _scheduleWaContactsPersist()
        _notifyContactsUpdated()
      }
    })

    sock.ev.on('groups.update', async (updates: any) => {
      if (!updates?.length) return
      let changed = false
      await _forEachYield(updates, (u: any) => {
        if (!u.id || !u.id.endsWith('@g.us')) return
        if (u.subject && _isUsableDisplayName(u.subject)) {
          if (!waContacts[u.id]) {
            waContacts[u.id] = {
              id: u.id,
              name: String(u.subject).trim(),
              notify: null,
              verifiedName: null,
              phone: null,
              lid: null
            }
          } else {
            waContacts[u.id].name = String(u.subject).trim()
          }
          changed = true
        }
      })
      if (changed) {
        _scheduleWaContactsPersist()
        _notifyContactsUpdated()
      }
    })

    sock.ev.on('messages.upsert', handleMessagesUpsert)
    sock.ev.on('messages.update', handleMessagesUpdate)
    sock.ev.on('message-receipt.update', handleMessageReceiptUpdate)
    sock.ev.on('call', handleIncomingCalls)
  } catch (err: any) {
    if (isStale()) return
    isConnecting = false
    momai.log(`Connection error: ${err?.message || err}`)
    _clearReconnectTimer()
    const delay = nextReconnectDelay()
    reconnectTimer = setTimeout(connect, delay)
  }
}

async function handleMessagesUpdate(updates: any[]) {
  if (!Array.isArray(updates)) return
  let updatedAny = false
  for (const item of updates) {
    const id = item?.key?.id ? String(item.key.id) : null
    const nextStatus = item?.update?.status
    if (!id || nextStatus === undefined || nextStatus === null) continue
    const numericStatus = typeof nextStatus === 'number' ? nextStatus : Number(nextStatus)
    const validStatus = !isNaN(numericStatus) ? numericStatus : nextStatus

    const target = chatHistory.find((m: any) => m && (m.id === id || String(m.id) === id))
    if (target) {
      const curNum = typeof target.status === 'number' ? target.status : Number(target.status)
      if (isNaN(curNum) || (typeof validStatus === 'number' && validStatus >= curNum) || target.status !== validStatus) {
        target.status = validStatus
        updatedAny = true
      }
    }

    const jid = target?.jid || item?.key?.remoteJid || null
    momai.log(`[whatsapp] message_status (update): id=${_redactIdentifier(id)} status=${validStatus} jid=${_redactJidForLog(jid)}`)
    momai.sendEvent('message_status', {
      id,
      jid,
      status: validStatus
    })
  }
  if (updatedAny) {
    schedulePersistChatHistory()
  }
}

async function handleMessageReceiptUpdate(receiptUpdates: any[]) {
  if (!Array.isArray(receiptUpdates)) return
  let updatedAny = false
  for (const item of receiptUpdates) {
    const id = item?.key?.id ? String(item.key.id) : null
    const receipt = item?.receipt
    if (!id || !receipt) continue
    const newStatus = receipt.readTimestamp ? 4 : receipt.receiptTimestamp ? 3 : null
    if (!newStatus) continue

    const target = chatHistory.find((m: any) => m && (m.id === id || String(m.id) === id))
    if (target) {
      const curNum = typeof target.status === 'number' ? target.status : Number(target.status)
      if (isNaN(curNum) || newStatus >= curNum) {
        target.status = newStatus
        updatedAny = true
      }
    }

    const jid = target?.jid || item?.key?.remoteJid || null
    momai.log(`[whatsapp] message_status (receipt): id=${_redactIdentifier(id)} status=${newStatus} jid=${_redactJidForLog(jid)}`)
    momai.sendEvent('message_status', {
      id,
      jid,
      status: newStatus
    })
  }
  if (updatedAny) {
    schedulePersistChatHistory()
  }
}

async function handleMessagesUpsert({ messages, type }: any) {
  const isHistoryAppend = type && type !== 'notify'
  for (const msg of messages) {
    try {
    const messageId = msg.key?.id ? String(msg.key.id) : null
    const stubType = (msg as any).messageStubType
    if (stubType === 2 || stubType === 'CIPHERTEXT') {
      // CIPHERTEXT stub: Baileys' sendRetryRequest already asks the sender for
      // a pre-key retry. The retry is counted once by handleLogEvent; do not
      // count it here as well or the threshold fires too early.
      continue
    }

    if (messageId && notifiedMessageIds.has(messageId)) continue
    markMessageNotified(messageId)
    // Successful decrypt: a later failure with the same id starts a new count.
    if (messageId) selfLidFailureTracker.reset(messageId)

    if (msg.message && msg.key?.id) {
      cacheMessage(msg.key, msg.message)
    }
    const rawMsg = msg.message
    if (rawMsg?.reactionMessage) {
      const reaction = rawMsg.reactionMessage
      const targetKey = reaction.key
      const targetId = targetKey?.id
      const emoji = reaction.text || ''
      if (targetId) {
        const target = chatHistory.find((m: any) => m.id === targetId)
        if (target) {
          target.reactions = target.reactions || []
          const fromMe = Boolean(msg.key.fromMe)
          const senderJid =
            resolveMessageSenderJid(msg.key.remoteJid, msg.key.participant) ||
            msg.key.participant ||
            msg.key.remoteJid
          const existingIdx = target.reactions.findIndex(
            (r: any) =>
              r.fromMe === fromMe && (fromMe || (r.senderJid && r.senderJid === senderJid))
          )
          if (emoji) {
            if (existingIdx >= 0) {
              target.reactions[existingIdx].text = emoji
            } else {
              target.reactions.push({ text: emoji, fromMe, senderJid })
            }
          } else if (existingIdx >= 0) {
            target.reactions.splice(existingIdx, 1)
          }
          schedulePersistChatHistory()
          momai.sendEvent('message_reaction', {
            messageId: targetId,
            jid: msg.key.remoteJid,
            emoji,
            fromMe
          })
        }
      }
      continue
    }

    const innerMsg =
      rawMsg?.ephemeralMessage?.message ||
      rawMsg?.viewOnceMessage?.message ||
      rawMsg?.viewOnceMessageV2?.message ||
      rawMsg?.documentWithCaptionMessage?.message ||
      rawMsg

    const isSticker = !!innerMsg?.stickerMessage
    const isGif = !!innerMsg?.videoMessage?.gifPlayback
    const isConversation = !!innerMsg?.conversation || !!innerMsg?.extendedTextMessage
    const isAudio = !!innerMsg?.audioMessage
    const isImage =
      typeof _isImageMessage === 'function' ? _isImageMessage(innerMsg) : !!innerMsg?.imageMessage
    const isDocument =
      typeof _isDocumentMessage === 'function' ? _isDocumentMessage(innerMsg) : !!innerMsg?.documentMessage
    const isVideo =
      typeof _isVideoMessage === 'function' ? _isVideoMessage(innerMsg) : !!innerMsg?.videoMessage && !innerMsg?.videoMessage?.gifPlayback

    if (!isConversation && !isSticker && !isGif && !isAudio && !isImage && !isDocument && !isVideo) continue

    const isFromMe = msg.key.fromMe
    const privacyMeta = _classifyMessagePrivacy(rawMsg)
    const isViewOnce = privacyMeta.isViewOnce
    const isEphemeral = privacyMeta.isEphemeral
    let text = ''
    if (isConversation) {
      text = innerMsg.conversation || innerMsg.extendedTextMessage?.text || ''
    } else if (isImage) {
      text =
        typeof _getImageNotificationText === 'function'
          ? _getImageNotificationText(innerMsg)
          : innerMsg.imageMessage?.caption || '📷 Foto'
    } else if (isDocument) {
      text =
        typeof _getDocumentNotificationText === 'function'
          ? _getDocumentNotificationText(innerMsg)
          : innerMsg.documentMessage?.caption || innerMsg.documentMessage?.fileName || '📄 Documento'
    } else if (isVideo) {
      text =
        typeof _getVideoNotificationText === 'function'
          ? _getVideoNotificationText(innerMsg)
          : innerMsg.videoMessage?.caption || '🎥 Vídeo'
    } else if (isSticker) {
      text = '[Sticker]'
    } else if (isGif) {
      text =
        typeof _getGifNotificationText === 'function'
          ? _getGifNotificationText(innerMsg)
          : innerMsg.videoMessage?.caption || '[GIF]'
    } else if (isAudio) {
      text = '🎙️ Áudio'
    }

    if (!text) continue

    // Cheap discard gates run before any media download.
    const remoteJid = msg.key.remoteJid
    if (!remoteJid) continue
    const isStatusMessage =
      typeof _isStatusUpdate === 'function'
        ? _isStatusUpdate(remoteJid)
        : remoteJid === 'status@broadcast'
    const isChannelMessage =
      typeof _isChannelUpdate === 'function'
        ? _isChannelUpdate(remoteJid)
        : remoteJid.endsWith('@newsletter')
    const suppressStatusOrChannelMessage =
      typeof _shouldSuppressStatusOrChannelUpdate === 'function'
        ? _shouldSuppressStatusOrChannelUpdate(remoteJid, statusNotificationsDisabled)
        : (isStatusMessage || isChannelMessage) && statusNotificationsDisabled
    if (suppressStatusOrChannelMessage) continue
    // Guarda a story crua enquanto ela é recente: a resposta do overlay a cita
    // para o WhatsApp renderizar "Nome · Status" com a prévia da mídia.
    if (isStatusMessage) _rememberStatusMessage(msg)

    const isGroup = remoteJid.endsWith('@g.us')
    const senderJid = resolveMessageSenderJid(remoteJid, msg.key.participant)
    if (!senderJid) continue

    // Now resolve standard JID for lookups
    const resolvedSenderJid = resolveStandardJid(senderJid) || senderJid
    const messageTs = toUnixTimestamp(msg.messageTimestamp, Math.floor(Date.now() / 1000))

    const msgId = msg.key?.id
    const isDeleted = isGroup
      ? isMessageFromDeletedConversation(remoteJid, messageTs, msgId)
      : isMessageFromDeletedConversation(remoteJid, messageTs, msgId) ||
      (resolvedSenderJid && isMessageFromDeletedConversation(resolvedSenderJid, messageTs, msgId))
    // Nome também bloqueia (divergência @lid vs @s.whatsapp.net entre delete e reload)
    let nameDeleted = false
    try {
      const grpSubject = isGroup ? groupMetaCache.get(remoteJid)?.data?.subject : null
      nameDeleted = isNameDeleted([msg.pushName, grpSubject], messageTs)
    } catch { }

    if (isDeleted || nameDeleted) {
      continue
    }

    // Ensure group/contact exists in waContacts
    if (isGroup) {
      if (!waContacts[msg.key.remoteJid]) {
        waContacts[msg.key.remoteJid] = {
          id: msg.key.remoteJid,
          name: 'Grupo',
          phone: msg.key.remoteJid.split('@')[0]
        }
        _scheduleWaContactsPersist()
      }
    } else {
      const storeJid = remoteJid.endsWith('@lid') ? remoteJid : resolvedSenderJid
      if (!storeJid.endsWith('@g.us') && !waContacts[storeJid]) {
        const phone = storeJid.split('@')[0].replace(/\D/g, '')
        if (phone) {
          waContacts[storeJid] = {
            id: storeJid,
            name: null,
            notify: _isUsableDisplayName(msg.pushName) ? String(msg.pushName).trim() : null,
            verifiedName: null,
            phone,
            // `lid` só faz sentido num contato de telefone; numa chave @lid o
            // campo apontaria para ela mesma e poluiria resolveStandardJid.
            ...(remoteJid.endsWith('@lid') ? {} : { lid: null })
          }
          _scheduleWaContactsPersist()
        }
      } else if (
        remoteJid.endsWith('@lid') &&
        !storeJid.endsWith('@lid') &&
        waContacts[storeJid] &&
        !waContacts[storeJid].lid
      ) {
        waContacts[storeJid].lid = remoteJid
        _scheduleWaContactsPersist()
      }
    }

    // Download gates mirror the notification/live gates so suppressed,
    // backlog and disabled-contact media is never fetched.
    const _stdRemote = resolveStandardJid(remoteJid)
    const _myJidRaw = sock?.user?.id || sock?.authState?.creds?.me?.id
    const _myJidStd = resolveStandardJid(_myJidRaw)
    const _myLidRaw = sock?.user?.lid || sock?.authState?.creds?.me?.lid
    const _myLidStd =
      _myLidRaw?.includes(':') && _myLidRaw?.includes('@')
        ? _myLidRaw.split('@')[0].split(':')[0] + '@' + _myLidRaw.split('@')[1]
        : _myLidRaw
    const _isNoteToSelf =
      isFromMe &&
      !isGroup &&
      (remoteJid === _myJidRaw ||
        remoteJid === _myLidRaw ||
        remoteJid === _myLidStd ||
        _stdRemote === _myJidStd)
    const _isOld = toUnixTimestamp(msg.messageTimestamp) > 0 && toUnixTimestamp(msg.messageTimestamp) < workerStartTime
    const _isBacklog = messageTs < lastConnectAtSec
    const _senderDisabled = _isContactDisabled(resolvedSenderJid)
    const _remoteDisabled = _isContactDisabled(remoteJid)
    const _shouldNotify =
      !isHistoryAppend &&
      !notificationsDisabled &&
      !_isOld &&
      ((!isFromMe && !_senderDisabled && !_remoteDisabled) || _isNoteToSelf)
    const _shouldOverlay = _shouldNotify && !_isBacklog
    const _shouldEmitLive =
      !isHistoryAppend && !_isOld && !isFromMe && !_senderDisabled && !_remoteDisabled
    const shouldDownloadIncomingMedia =
      !isViewOnce && !isEphemeral && (_shouldOverlay || _shouldEmitLive)

    // Downloads happen only after all discard gates. View-once/ephemeral
    // payloads are never downloaded or persisted as ordinary media.
    let audioFilename = null
    let stickerFilename = null
    let imageFilename = null
    let documentFilename = null
    let documentName = null
    let videoFilename = null
    if (shouldDownloadIncomingMedia) {
      if (isImage) {
        imageFilename = await saveIncomingImage(msg)
      } else if (isDocument) {
        const saved = await saveIncomingDocument(msg)
        documentFilename = saved?.filename || null
        documentName = saved?.displayName || null
      } else if (isVideo) {
        videoFilename = await saveIncomingVideo(msg)
      } else if (isSticker) {
        stickerFilename = await saveIncomingSticker(msg)
      } else if (isGif) {
        videoFilename = await saveIncomingVideo(msg)
      } else if (isAudio) {
        audioFilename = await saveIncomingAudio(msg)
      }
    }

    const now = Date.now()
    const ONE_DAY = 24 * 60 * 60 * 1000
    const RETRY_DELAY = 10 * 60 * 1000 // 10 minutes on failure

    // Fetch group metadata (subject) dynamically if needed
    if (
      sock &&
      connected &&
      isGroup &&
      (!waContacts[msg.key.remoteJid]?.name || waContacts[msg.key.remoteJid]?.name === 'Grupo')
    ) {
      try {
        const meta: any = await withTimeout(sock.groupMetadata(msg.key.remoteJid), 3000)
        if (meta?.subject) {
          waContacts[msg.key.remoteJid].name = meta.subject
          _scheduleWaContactsPersist()
        }
        groupMetaCache.set(msg.key.remoteJid, { data: meta, fetchedAt: Date.now() })
      } catch (err: any) {
        momai.log(`Failed to fetch group metadata: ${err.message}`)
      }
    }

    // Fetch avatar picture (group avatar if group, sender avatar if private)
    // NOTA: Após a primeira sincronização, avatares NÃO são buscados automaticamente.
    // O único caminho para refetch é o botão "Atualizar fotos de perfil" (force).
    // Mantemos apenas a busca na primeira vez (sem URL armazenada) para contatos
    // novos que chegam via mensagem.
    const avatarTarget = isGroup
      ? remoteJid
      : remoteJid.endsWith('@lid')
        ? remoteJid
        : resolvedSenderJid
    if (sock && connected && waContacts[avatarTarget]) {
      const lastChecked = waContacts[avatarTarget].profilePicCheckedAt || 0
      const isFailedRecently =
        !waContacts[avatarTarget].profilePicUrl && now - lastChecked < RETRY_DELAY

      // Só busca se NÃO tem URL e NÃO falhou recentemente
      if (!waContacts[avatarTarget].profilePicUrl && !isFailedRecently) {
        try {
          const url = await withTimeout(sock.profilePictureUrl(avatarTarget, 'image'), 3000)
          if (waContacts[avatarTarget]) {
            waContacts[avatarTarget].profilePicUrl = url
            waContacts[avatarTarget].profilePicCheckedAt = now
            _scheduleWaContactsPersist()
          }
        } catch {
          if (waContacts[avatarTarget]) {
            // Cooldown real: now permite retry após RETRY_DELAY (10 min)
            waContacts[avatarTarget].profilePicCheckedAt = now
            _scheduleWaContactsPersist()
          }
        }
      }
    }

    // Fetch group metadata (announce status)
    let groupAnnounce = false
    if (sock && connected && isGroup) {
      // Re-fetch metadata if we don't have it or if it's potentially stale (60s)
      const cached = groupMetaCache.get(msg.key.remoteJid)
      const isMissingMetadata = !cached || !cached.data?.subject
      const isStale = cached && Date.now() - cached.fetchedAt > 60 * 1000

      if (isMissingMetadata || isStale) {
        try {
          const meta: any = await withTimeout(sock.groupMetadata(msg.key.remoteJid), 5000)
          if (meta) {
            groupAnnounce = !!meta.announce
            groupMetaCache.set(msg.key.remoteJid, { data: meta, fetchedAt: Date.now() })

            // Update the subject in waContacts while we're at it
            if (meta.subject && waContacts[msg.key.remoteJid]) {
              waContacts[msg.key.remoteJid].name = meta.subject
              _scheduleWaContactsPersist()
            }
          }
        } catch (err: any) {
          momai.log(`Failed to fetch fresh group metadata: ${err.message}`)
          // Fallback to cache if exists
          if (cached) groupAnnounce = !!cached.data?.announce
        }
      } else {
        groupAnnounce = !!cached.data?.announce
      }
    }

    const resGroupName = isGroup
      ? resolveContactName(remoteJid) ||
      _pickContactLabel(waContacts[remoteJid]?.name, waContacts[remoteJid]?.verifiedName) ||
      'Grupo'
      : null
    const pushDisplayName = _isUsableDisplayName(msg.pushName) ? String(msg.pushName).trim() : null
    const displayName = isFromMe
      ? resolvedSenderJid.split('@')[0] || resolvedSenderJid
      : resolveContactName(resolvedSenderJid, pushDisplayName) ||
      pushDisplayName ||
      (resolvedSenderJid ? resolvedSenderJid.split('@')[0] : 'Participante')

    if (isGroup && !isFromMe && resolvedSenderJid && pushDisplayName && !waContacts[resolvedSenderJid]) {
      const phone = resolvedSenderJid.split('@')[0].replace(/\D/g, '')
      if (phone) {
        waContacts[resolvedSenderJid] = {
          id: resolvedSenderJid,
          name: null,
          notify: pushDisplayName,
          verifiedName: null,
          phone
        }
      }
    }

    const defaultReplyJid = isGroup ? remoteJid : resolveStandardJid(remoteJid) || remoteJid
    const replyJid = typeof _resolveNotificationReplyJid === 'function'
      ? _resolveNotificationReplyJid(remoteJid, resolvedSenderJid, defaultReplyJid)
      : defaultReplyJid

    const myJidRaw = sock?.user?.id || sock?.authState?.creds?.me?.id
    const myJidStandardized = resolveStandardJid(myJidRaw)

    const extractedQuoted = typeof _extractQuotedMessage === 'function' ? _extractQuotedMessage(innerMsg) : null
    if (extractedQuoted && !extractedQuoted.from) {
      if (extractedQuoted.senderJid) {
        const qSenderStd = resolveStandardJid(extractedQuoted.senderJid) || extractedQuoted.senderJid
        extractedQuoted.from =
          qSenderStd === myJidStandardized
            ? 'Você'
            : resolveContactName(qSenderStd) || qSenderStd.split('@')[0]
      } else if (extractedQuoted.id && Array.isArray(chatHistory)) {
        // Sem `participant` no contextInfo (ex.: resposta à própria mensagem
        // em conversa 1:1): localiza a mensagem citada no histórico local.
        const quotedId = String(extractedQuoted.id)
        const original = chatHistory.find(
          (h: any) => h && (h.id === quotedId || String(h.id || '') === quotedId)
        )
        if (original) {
          extractedQuoted.from =
            original.direction === 'outgoing' ? 'Você' : original.from || displayName
        }
      }
    }

    const historyEntry = enrichHistoryEntry({
      id: msg.key?.id || null,
      rawKey: msg.key ? {
        remoteJid: msg.key.remoteJid,
        id: msg.key.id,
        fromMe: Boolean(msg.key.fromMe),
        participant: msg.key.participant
      } : undefined,
      from: displayName,
      jid: isStatusMessage && resolvedSenderJid ? resolvedSenderJid : remoteJid,
      senderJid,
      replyJid,
      text,
      audio: audioFilename,
      sticker: stickerFilename,
      image: imageFilename,
      document: documentFilename,
      documentName,
      video: videoFilename,
      gif: isGif ? videoFilename : undefined,
      isGif: Boolean(isGif),
      quoted: extractedQuoted || undefined,
      timestamp: toUnixTimestamp(msg.messageTimestamp, Math.floor(Date.now() / 1000)),
      direction: isFromMe ? 'outgoing' : 'incoming',
      status: (msg.status !== undefined && msg.status !== null) ? msg.status : (isFromMe ? 2 : undefined),
      isGroup,
      groupName: resGroupName,
      ...(isViewOnce ? { viewOnce: true } : {}),
      ...(isEphemeral
        ? { ephemeral: true, ephemeralExpiration: privacyMeta.ephemeralExpiration || undefined }
        : {}),
      forceUpdateNames: true
    })
    chatHistory.unshift(historyEntry)
    if (_shouldPersistHistoryEntry(historyEntry)) {
      _trackHistoryMessage(momai, historyEntry, _currentPhone).catch(() => { })
    }
    if (chatHistory.length > MAX_HISTORY) chatHistory.pop()
    totalMessages++
    schedulePersistChatHistory()
    if (isFromMe && replyJid) {
      removeUnreadBadge(replyJid).catch(() => { })
    }
    momai.log(`Message tracked: from=${_redactIdentifier(displayName)} total=${totalMessages}`)
    if (isFromMe && !isHistoryAppend) {
      const recipientStd = resolveStandardJid(remoteJid) || remoteJid
      const recipientLid =
        waContacts[remoteJid]?.lid ||
        waContacts[recipientStd]?.lid ||
        (remoteJid.endsWith('@lid') ? remoteJid : undefined)
      const recipientName = isGroup
        ? resGroupName
        : resolveContactName(remoteJid) || resolveContactName(recipientStd) || displayName
      momai.sendEvent('message_sent', {
        ...historyEntry,
        contact: recipientName,
        contactName: recipientName,
        contactJid: recipientStd,
        recipientJid: remoteJid,
        jid: remoteJid,
        replyJid: historyEntry.replyJid || recipientStd,
        lid: recipientLid,
        altJids: [remoteJid, recipientStd, recipientLid].filter(Boolean),
        id: msg.key?.id || null
      })
    }

    const standardizedRemoteJid = resolveStandardJid(remoteJid)
    const myLidRaw = sock?.user?.lid || sock?.authState?.creds?.me?.lid
    // Strip device suffix from LID manually (resolveStandardJid uses corrupted waContacts mapping)
    const myLidStandardized =
      myLidRaw?.includes(':') && myLidRaw?.includes('@')
        ? myLidRaw.split('@')[0].split(':')[0] + '@' + myLidRaw.split('@')[1]
        : myLidRaw
    // Note to Self: message sent to own number. Compare raw and standardized JIDs.
    const isNoteToSelf =
      isFromMe &&
      !isGroup &&
      (remoteJid === myJidRaw ||
        remoteJid === myLidRaw ||
        remoteJid === myLidStandardized ||
        standardizedRemoteJid === myJidStandardized)

    const isOldMessage = toUnixTimestamp(msg.messageTimestamp) > 0 && toUnixTimestamp(msg.messageTimestamp) < workerStartTime
    const isBacklog = messageTs < lastConnectAtSec


    const senderDisabled = _isContactDisabled(resolvedSenderJid)
    const remoteDisabled = _isContactDisabled(remoteJid)
    const shouldNotify =
      !isHistoryAppend &&
      !notificationsDisabled &&
      !isOldMessage &&
      ((!isFromMe && !senderDisabled && !remoteDisabled) || isNoteToSelf)
    const shouldOverlay = shouldNotify && !isBacklog
    // Canal ao vivo independente do popup: o chat aberto no overlay precisa
    // receber a mensagem mesmo quando o popup é suprimido (backlog pós-
    // reconexão, notificações desativadas ou duplicata recente). Só o
    // `whatsapp_notification` passa pelo gate de popup/dedup abaixo.
    const shouldEmitLive =
      !isHistoryAppend && !isOldMessage && !isFromMe && !senderDisabled && !remoteDisabled

    const finalDisplayName = isGroup ? resGroupName : displayName

    // Every recent photo/document of this chat, so the overlay (which
    // remounts per notification) can show them all with scroll instead of
    // only the latest one. chatHistory is newest first and already holds
    // the current message at this point. Só calcula quando há popup/evento
    // ao vivo: durante a sincronização de histórico nada disso é usado.
    const recentMedia =
      (shouldOverlay || shouldEmitLive) && typeof _getRecentChatMedia === 'function'
        ? _getRecentChatMedia(chatHistory, replyJid, 10)
        : []

    // Contexto que permite responder citando a story (Nome · Status) como no WhatsApp.
    const statusContext = isStatusMessage
      ? { stanzaId: msg.key.id, participant: msg.key.participant || senderJid }
      : undefined

    // Avatar do chat (grupo ou remetente) compartilhado entre popup e evento ao vivo.
    const contactAvatar = resolveChatAvatarUrl(
      isStatusMessage && resolvedSenderJid ? resolvedSenderJid : remoteJid,
      isGroup,
      senderJid
    )

    if (shouldNotify) {
      // Backlog (offline while the app was closed) updates history and the
      // sidebar dot, but never opens the overlay. Only live messages overlay.
      // Chat com overlay aberto está sendo visto ao vivo: sem bolinha/NOVA.
      const seenLive = _isHistoryOverlayOpenFor(historyOverlayPresence, replyJid, Date.now(), _HISTORY_OVERLAY_PRESENCE_TTL_MS)
      if (seenLive) {
        momai.log(`[notif-debug] Skipping unread badge (chat open in overlay): ${_redactJidForLog(replyJid)}`)
      } else {
        await addUnreadBadge(replyJid)
      }
    }
    // Dedup de conteúdo com o timestamp na chave: retransmissão preserva o
    // timestamp original, enquanto duas mensagens reais iguais (ex.: "ok"
    // duas vezes) chegam com timestamps diferentes. Vale para o popup E para
    // o evento ao vivo — evita balão duplicado no chat aberto — sem bloquear
    // backlog nem notificações desativadas.
    const overlayKey = `${replyJid}|${messageTs}|${text || ''}|${audioFilename || ''}|${stickerFilename || ''}|${imageFilename || ''}|${documentName || ''}|${videoFilename || ''}`
    const nowMs = Date.now()
    const isDuplicateOverlay =
      (shouldOverlay || shouldEmitLive) &&
      overlayKey === lastOverlayKey &&
      nowMs - lastOverlayAt < 15000
    if (isDuplicateOverlay) {
      momai.log(`[notif-debug] Suppressing duplicate overlay for: ${_redactJidForLog(replyJid)}`)
    } else if (shouldOverlay || shouldEmitLive) {
      lastOverlayKey = overlayKey
      lastOverlayAt = nowMs
    }

    if (shouldOverlay && !isDuplicateOverlay) {
      // Check if I am admin in this group
      let isMeAdmin = false
      if (isGroup && groupAnnounce) {
        const meta = groupMetaCache.get(remoteJid)?.data
        const myJid = sock?.user?.id || sock?.authState?.creds?.me?.id
        const meId = resolveStandardJid(myJid)

        if (meId && meta?.participants) {
          const meParticipant = meta.participants.find((p: any) => resolveStandardJid(p.id) === meId)
          isMeAdmin = !!(meParticipant?.admin || meParticipant?.isSuperAdmin)

          if (isMeAdmin) {
            momai.log(`Verified: Current user is ADMIN in group ${_redactJidForLog(remoteJid)}`)
          }
        } else {
          momai.log(`Warning: Could not verify admin status for group ${_redactJidForLog(remoteJid)}`)
        }
      }

      // Overlay de contatos aberto (qualquer conversa): não abre overlay de
      // notificação — ele substituiria o chat aberto (host usa `replace`).
      // Mesmo contato: a mensagem entra ao vivo no chat via `whatsapp_message`.
      // Outro contato: só bolinha verde (badge, já enviado acima) + card NOVA.
      const suppressNotification = isAnyHistoryOverlayOpen()
      if (suppressNotification) {
        momai.log(
          `[notif-debug] Skipping whatsapp_notification overlay (history overlay open): contact=${_redactIdentifier(finalDisplayName)} isGroup=${!!isGroup}`
        )
      } else {
        momai.log(
          `[notif-debug] Sending whatsapp_notification event: contact=${_redactIdentifier(finalDisplayName)} isGroup=${!!isGroup} isNoteToSelf=${isNoteToSelf} isStatus=${isStatusMessage}`
        )
      }
      // Note-to-self chats live under the account's own LID; using the phone
      // JID here makes the reply target invalid in LID-migrated sessions.
      const notifContactJid = isNoteToSelf
        ? myLidStandardized || myJidStandardized || replyJid
        : replyJid
      momai.log(`[audio-debug] whatsapp_notification audio=${audioFilename ? 'yes' : 'no'} isGroup=${isGroup} contact=${_redactIdentifier(finalDisplayName)}`)
      // Suprimido quando há overlay de contatos aberto: badge + histórico
      // continuam, só não abre novo overlay. O `whatsapp_message` ao vivo é
      // emitido fora deste bloco, independente do popup.
      if (!suppressNotification) {
        momai.sendEvent('whatsapp_notification', {
          contact: finalDisplayName,
          senderName: isGroup ? displayName : undefined,
          contactJid: notifContactJid,
          senderJid,
          // Stanza id da mensagem: o overlay usa esse id para responder citando
          // a mensagem (sem ele o envio vira mensagem comum no WhatsApp).
          id: msg.key?.id || undefined,
          quoted: extractedQuoted || undefined,
          message: text,
          audio: audioFilename,
          sticker: stickerFilename,
          image: imageFilename,
          document: documentFilename,
          documentName,
          video: videoFilename,
          recentMedia,
          timestamp: toUnixTimestamp(msg.messageTimestamp, messageTs),
          contactAvatar,
          isGroup: !!isGroup,
          isNoteToSelf,
          fromMe: Boolean(msg.key?.fromMe),
          rawKey: msg.key ? {
            remoteJid: msg.key.remoteJid,
            id: msg.key.id,
            fromMe: Boolean(msg.key.fromMe),
            participant: msg.key.participant
          } : undefined,
          isStatus: isStatusMessage,
          statusContext,
          ...(isViewOnce ? { viewOnce: true } : {}),
          ...(isEphemeral ? { ephemeral: true, ephemeralExpiration: privacyMeta.ephemeralExpiration || undefined } : {}),
          groupName: isGroup ? resGroupName : undefined,
          isAdminsOnly: !!groupAnnounce && !isMeAdmin
        })
      }
    }

    if (shouldEmitLive && !isDuplicateOverlay) {
      // Emissão ao vivo fora do gate de popup: independe de backlog e de
      // notificações desativadas. Retransmissões idênticas (mesmo timestamp)
      // continuam suprimidas para não duplicar o balão no chat aberto.
      setTimeout(async () => {
        try {
          const defaultContact = await getDefaultContact()
          momai.sendEvent('whatsapp_message', {
            contact: finalDisplayName,
            senderName: isGroup ? displayName : undefined,
            contactJid: replyJid,
            senderJid,
            // Mesmo contrato do whatsapp_notification: id permite responder
            // citando a mensagem a partir de automações e do chat da página.
            id: msg.key?.id || undefined,
            quoted: extractedQuoted || undefined,
            message: text,
            audio: audioFilename,
            sticker: stickerFilename,
            image: imageFilename,
            document: documentFilename,
            documentName,
            video: videoFilename,
            recentMedia,
            contactAvatar,
            timestamp: toUnixTimestamp(msg.messageTimestamp, messageTs),
            isGroup: !!isGroup,
            isStatus: isStatusMessage,
            statusContext,
            ...(isViewOnce ? { viewOnce: true } : {}),
            ...(isEphemeral ? { ephemeral: true, ephemeralExpiration: privacyMeta.ephemeralExpiration || undefined } : {}),
            groupName: isGroup ? resGroupName : undefined,
            defaultContact: defaultContact || undefined
          })
        } catch (err: any) {
          momai.log(`Error sending delayed whatsapp_message: ${err?.message || err}`)
        }
      }, 500)
    }
    } catch (msgErr: any) {
      momai.log(
        `messages.upsert: failed to process message ${_redactIdentifier(msg?.key?.id || '')}: ${msgErr?.message || msgErr}`
      )
    }
  }
}

async function handleIncomingCalls(calls: any) {
  for (const call of calls) {
    momai.log(
      `[call-debug] Call received: id=${_redactIdentifier(call.id)} status=${call.status} from=${_redactJidForLog(call.from)} isGroup=${call.isGroup}`
    )
    if (call.status === 'offer' && !notificationsDisabled) {
      const callerJid = call.from
      const isGroup = !!call.isGroup
      const groupJid = call.groupJid

      const standardCallerJid = resolveStandardJid(callerJid) || callerJid
      const targetJid = isGroup && groupJid ? groupJid : standardCallerJid

      const displayName = resolveContactName(targetJid) || resolveContactName(callerJid) || callerJid.split('@')[0]
      const groupName = isGroup && groupJid ? resolveContactName(groupJid) || 'Grupo' : null
      const finalDisplayName = isGroup ? groupName : displayName

      momai.log(`[call-debug] Sending call notification for: ${_redactIdentifier(finalDisplayName)}`)

      await addUnreadBadge(targetJid)
      momai.sendEvent('whatsapp_notification', {
        contact: finalDisplayName,
        senderName: isGroup ? displayName : undefined,
        contactJid: targetJid,
        senderJid: standardCallerJid,
        message: '📞Chamada em curso...',
        timestamp: Math.floor(Date.now() / 1000),
        contactAvatar: resolveChatAvatarUrl(targetJid, isGroup, standardCallerJid),
        isGroup,
        isNoteToSelf: false,
        groupName: isGroup ? groupName : undefined,
        isAdminsOnly: false
      })
    }
  }
}

/**
 * Downloads an incoming media message with a declared-size pre-check, a real
 * AbortController timeout and a streaming byte ceiling. Returns null when the
 * sender declares or streams more bytes than `maxBytes` (no full buffer is
 * ever accumulated past the limit).
 */
async function downloadIncomingMediaBuffer(msgToDownload: any, mediaMessage: any, opts: { maxBytes: number; timeoutMs: number; label: string }) {
  const { maxBytes, timeoutMs, label } = opts
  const declaredLength = _getDeclaredMediaLength(mediaMessage)
  if (declaredLength > maxBytes) {
    momai.log(
      `${label} declarado grande demais (${declaredLength} bytes > ${maxBytes}); download ignorado`
    )
    return null
  }
  const baileys = require('@whiskeysockets/baileys')
  const downloadMediaMessage = baileys.downloadMediaMessage || baileys.default?.downloadMediaMessage
  if (!downloadMediaMessage) {
    momai.log(`${label} downloadMediaMessage helper not found in Baileys`)
    return null
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const stream = await downloadMediaMessage(
      msgToDownload,
      'stream',
      { options: { signal: controller.signal } },
      { rekey: false }
    )
    return await _collectStreamWithLimit(stream, maxBytes, label)
  } catch (err: any) {
    if (err?.code === 'MEDIA_TOO_LARGE') {
      momai.log(`${label} stream excedeu o limite de ${maxBytes} bytes; download abortado`)
      return null
    }
    if (timedOut || err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
      throw new Error(`${label} download timeout`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function saveIncomingAudio(msg: any) {
  if (_classifyMessagePrivacy(msg?.message).isViewOnce || _classifyMessagePrivacy(msg?.message).isEphemeral) return null
  try {
    const audioMessage = msg.message?.audioMessage
    if (!audioMessage) return null

    const fsSync = require('fs')
    const audioDir = path.join(momai.storage.storageDir, 'audio')
    if (!fsSync.existsSync(audioDir)) {
      fsSync.mkdirSync(audioDir, { recursive: true })
    }
    const baseName = _mediaDedupeBaseName(msg) || sanitizeMediaFilename(msg.key?.id, String(Date.now()))
    for (const ext of ['.ogg', '.mp3', '.wav', '.m4a', '.flac']) {
      if (fsSync.existsSync(path.join(audioDir, `${baseName}${ext}`))) {
        return `${baseName}${ext}`
      }
    }

    const buffer = await downloadIncomingMediaBuffer(msg, audioMessage, {
      maxBytes: MAX_AUDIO_BYTES,
      timeoutMs: 30000,
      label: '[whatsapp-audio]'
    })

    if (buffer) {
      const ext = _detectAudioExtension(buffer, audioMessage.mimetype)
      const filename = `${baseName}${ext}`
      const filePath = path.join(audioDir, filename)
      fsSync.writeFileSync(filePath, buffer)
      momai.log(`[whatsapp-audio] Saved audio message: ${filename}`)
      return filename
    }
  } catch (err: any) {
    momai.log(`[whatsapp-audio] Failed to download audio: ${err.message}`)
  }
  return null
}

async function saveIncomingSticker(msg: any) {
  if (_classifyMessagePrivacy(msg?.message).isViewOnce || _classifyMessagePrivacy(msg?.message).isEphemeral) return null
  try {
    const rawMsg = msg.message
    const innerMsg =
      rawMsg?.ephemeralMessage?.message ||
      rawMsg?.viewOnceMessage?.message ||
      rawMsg?.viewOnceMessageV2?.message ||
      rawMsg?.documentWithCaptionMessage?.message ||
      rawMsg

    const stickerMessage = innerMsg?.stickerMessage
    if (!stickerMessage) return null

    const fsSync = require('fs')
    const stickerDir = path.join(momai.storage.storageDir, 'stickers')
    if (!fsSync.existsSync(stickerDir)) {
      fsSync.mkdirSync(stickerDir, { recursive: true })
    }

    const baseName = _mediaDedupeBaseName(msg) || sanitizeMediaFilename(msg.key?.id, String(Date.now()))
    const existingFilename = `${baseName}.webp`
    const existingPath = path.join(stickerDir, existingFilename)
    if (fsSync.existsSync(existingPath)) {
      return existingFilename
    }

    const msgToDownload = innerMsg !== rawMsg ? { ...msg, message: innerMsg } : msg
    const buffer = await downloadIncomingMediaBuffer(msgToDownload, stickerMessage, {
      maxBytes: MAX_STICKER_BYTES,
      timeoutMs: 30000,
      label: '[whatsapp-sticker]'
    })

    if (buffer) {
      const duplicateFilename = _findStickerByContent(stickerDir, buffer)
      if (duplicateFilename) {
        return duplicateFilename
      }
      const filename = `${baseName}.webp`
      const filePath = path.join(stickerDir, filename)
      fsSync.writeFileSync(filePath, buffer)
      momai.log(`[whatsapp-sticker] Saved sticker message: ${filename} (${buffer.length} bytes)`)
      return filename
    }
  } catch (err: any) {
    momai.log(`[whatsapp-sticker] Failed to download sticker: ${err.message}`)
  }
  return null
}

const failedImageDecryptIds = new Set<string>()
const MAX_FAILED_IMAGE_DECRYPT_IDS = 500

async function saveIncomingImage(msg: any) {
  if (_classifyMessagePrivacy(msg?.message).isViewOnce || _classifyMessagePrivacy(msg?.message).isEphemeral) return null
  const msgId = String(msg?.key?.id || '').trim()
  if (msgId && failedImageDecryptIds.has(msgId)) {
    return null
  }
  try {
    const rawMsg = msg.message
    const innerMsg =
      rawMsg?.ephemeralMessage?.message ||
      rawMsg?.viewOnceMessage?.message ||
      rawMsg?.viewOnceMessageV2?.message ||
      rawMsg?.documentWithCaptionMessage?.message ||
      rawMsg

    const imageMessage = innerMsg?.imageMessage
    if (!imageMessage) return null

    const fsSync = require('fs')
    const imageDir = path.join(momai.storage.storageDir, 'images')
    if (!fsSync.existsSync(imageDir)) {
      fsSync.mkdirSync(imageDir, { recursive: true })
    }

    const baseName = _mediaDedupeBaseName(msg) || sanitizeMediaFilename(msg.key?.id, String(Date.now()))
    for (const ext of ['.jpg', '.png', '.webp', '.gif']) {
      if (fsSync.existsSync(path.join(imageDir, `${baseName}${ext}`))) {
        return `${baseName}${ext}`
      }
    }

    const msgToDownload = innerMsg !== rawMsg ? { ...msg, message: innerMsg } : msg
    const buffer = await downloadIncomingMediaBuffer(msgToDownload, imageMessage, {
      maxBytes: MAX_IMAGE_BYTES,
      timeoutMs: 30000,
      label: '[whatsapp-image]'
    })

    if (buffer) {
      const ext = _detectImageExtension(buffer, imageMessage.mimetype)
      const filename = `${baseName}${ext}`
      const filePath = path.join(imageDir, filename)
      fsSync.writeFileSync(filePath, buffer)
      momai.log(`[whatsapp-image] Saved image message: ${filename} (${buffer.length} bytes)`)
      return filename
    }
  } catch (err: any) {
    const errMsg = String(err?.message || err || '')
    const isPermanentMediaError =
      errMsg.includes('BAD_DECRYPT') || errMsg.includes('410') || errMsg.includes('404')
    if (isPermanentMediaError && msgId) {
      if (failedImageDecryptIds.size >= MAX_FAILED_IMAGE_DECRYPT_IDS) {
        const oldest = failedImageDecryptIds.values().next().value
        if (oldest) failedImageDecryptIds.delete(oldest)
      }
      failedImageDecryptIds.add(msgId)
      momai.log(`[whatsapp-image] Skipping expired/undecryptable image (${msgId}): ${errMsg}`)
    } else {
      momai.log(`[whatsapp-image] Failed to download image: ${errMsg}`)
    }
  }
  return null
}

async function saveIncomingDocument(msg: any) {
  if (_classifyMessagePrivacy(msg?.message).isViewOnce || _classifyMessagePrivacy(msg?.message).isEphemeral) return null
  try {
    const rawMsg = msg.message
    const innerMsg =
      rawMsg?.ephemeralMessage?.message ||
      rawMsg?.viewOnceMessage?.message ||
      rawMsg?.viewOnceMessageV2?.message ||
      rawMsg?.documentWithCaptionMessage?.message ||
      rawMsg

    const documentMessage = innerMsg?.documentMessage
    if (!documentMessage) return null

    const fsSync = require('fs')
    const documentDir = path.join(momai.storage.storageDir, 'documents')
    if (!fsSync.existsSync(documentDir)) {
      fsSync.mkdirSync(documentDir, { recursive: true })
    }

    const rawName = String(documentMessage.fileName || '').trim()
    const stem = _mediaDedupeBaseName(msg) || sanitizeMediaFilename(msg.key?.id, `doc-${Date.now()}`)

    const msgToDownload = innerMsg !== rawMsg ? { ...msg, message: innerMsg } : msg
    const buffer = await downloadIncomingMediaBuffer(msgToDownload, documentMessage, {
      maxBytes: MAX_DOCUMENT_BYTES,
      timeoutMs: 60000,
      label: '[whatsapp-document]'
    })

    if (buffer) {
      const ext = _resolveSafeDocumentExtension({
        fileName: rawName,
        mimetype: documentMessage.mimetype,
        buffer
      })
      // Identity is chat+sender+message id; the sender's filename is display
      // text only and can never point at another sender's saved file.
      const filename = `${stem}${ext}`
      const filePath = path.join(documentDir, filename)
      if (fsSync.existsSync(filePath)) {
        return { filename, displayName: rawName || filename }
      }
      fsSync.writeFileSync(filePath, buffer)
      if (rawName && path.extname(rawName).toLowerCase() !== ext) {
        momai.log(`[whatsapp-document] Extension normalized from "${rawName}" to "${filename}"`)
      }
      momai.log(`[whatsapp-document] Saved document message: ${filename} (${buffer.length} bytes)`)
      return { filename, displayName: rawName || filename }
    }
  } catch (err: any) {
    momai.log(`[whatsapp-document] Failed to download document: ${err.message}`)
  }
  return null
}

/**
 * Downloads an incoming video message into the extension `videos/` storage
 * dir. Mirrors `saveIncomingImage`: dedupes by message id, caps the size, and
 * picks the container extension from the mimetype. GIFs never reach here
 * (they ride on videoMessage with gifPlayback and keep their own branch).
 */
async function saveIncomingVideo(msg: any) {
  if (_classifyMessagePrivacy(msg?.message).isViewOnce || _classifyMessagePrivacy(msg?.message).isEphemeral) return null
  try {
    const rawMsg = msg.message
    const innerMsg =
      rawMsg?.ephemeralMessage?.message ||
      rawMsg?.viewOnceMessage?.message ||
      rawMsg?.viewOnceMessageV2?.message ||
      rawMsg?.documentWithCaptionMessage?.message ||
      rawMsg

    const videoMessage = innerMsg?.videoMessage
    if (!videoMessage) return null

    const fsSync = require('fs')
    const videoDir = path.join(momai.storage.storageDir, 'videos')
    if (!fsSync.existsSync(videoDir)) {
      fsSync.mkdirSync(videoDir, { recursive: true })
    }

    const baseName = _mediaDedupeBaseName(msg) || sanitizeMediaFilename(msg.key?.id, String(Date.now()))
    for (const ext of ['.mp4', '.3gp', '.mov', '.webm']) {
      if (fsSync.existsSync(path.join(videoDir, `${baseName}${ext}`))) {
        return `${baseName}${ext}`
      }
    }

    const msgToDownload = innerMsg !== rawMsg ? { ...msg, message: innerMsg } : msg
    const buffer = await downloadIncomingMediaBuffer(msgToDownload, videoMessage, {
      maxBytes: MAX_VIDEO_BYTES,
      timeoutMs: 60000,
      label: '[whatsapp-video]'
    })

    if (buffer) {
      const ext = _detectVideoExtension(buffer, videoMessage.mimetype)
      const filename = `${baseName}${ext}`
      const filePath = path.join(videoDir, filename)
      fsSync.writeFileSync(filePath, buffer)
      momai.log(`[whatsapp-video] Saved video message: ${filename} (${buffer.length} bytes)`)
      return filename
    }
  } catch (err: any) {
    momai.log(`[whatsapp-video] Failed to download video: ${err.message}`)
  }
  return null
}

/**
 * Opens a received document with the OS default app (Word for .docx,
 * Acrobat/browser for .pdf), mirroring `open_attachment` in momai-emails.
 * The filename is confined to the extension `documents/` dir.
 */
function openDocumentWithDefaultApp(filename: any) {
  return new Promise<{ ok: boolean; path?: string; error?: string }>((resolve: any) => {
    const resolved =
      typeof _resolveDocumentPath === 'function'
        ? _resolveDocumentPath(momai.storage.storageDir, filename)
        : null
    if (!resolved) {
      return resolve({ ok: false, error: 'Nome de documento inválido.' })
    }
    const fsSync = require('fs')
    if (!fsSync.existsSync(resolved)) {
      return resolve({ ok: false, error: 'Documento não encontrado. Ele pode ter expirado.' })
    }
    try {
      const stat = fsSync.statSync(resolved)
      if (!stat.isFile()) {
        return resolve({ ok: false, error: 'O caminho do documento não é um arquivo.' })
      }
      if (_hasDangerousFileSignature) {
        const fd = fsSync.openSync(resolved, 'r')
        try {
          const head = Buffer.alloc(16)
          fsSync.readSync(fd, head, 0, head.length, 0)
          if (_hasDangerousFileSignature(head)) {
            return resolve({ ok: false, error: 'Arquivo executável ou script bloqueado por segurança.' })
          }
        } finally {
          fsSync.closeSync(fd)
        }
      }
    } catch (err: any) {
      return resolve({ ok: false, error: err?.message || 'Falha ao validar o documento.' })
    }
    // execFile (no shell): the path is passed as an argument, so a filename
    // can never be interpreted as a command (item 16).
    const opener =
      process.platform === 'win32'
        ? { file: 'cmd', args: ['/c', 'start', '', resolved] }
        : process.platform === 'darwin'
          ? { file: 'open', args: [resolved] }
          : { file: 'xdg-open', args: [resolved] }
    require('child_process').execFile(opener.file, opener.args, (err: any) => {
      if (err) {
        momai.log(`[whatsapp-document] Failed to open document: ${err.message}`)
        return resolve({ ok: false, error: err.message || String(err) })
      }
      return resolve({ ok: true, path: resolved })
    })
  })
}

function resolveJidForSending(contact: any) {
  const resolved = _resolveJidForSendingPure(contact, {
    waContacts,
    contactNames,
    resolveDisplayName: _resolveWaContactDisplayName
  })
  if (contact) {
    momai.log(
      `[resolveJidForSending] input=${_redactIdentifier(contact)} output=${_redactJidForLog(resolved)}`
    )
  }
  return resolved
}

function resolveRecipientForSending(contact: any) {
  const result = _resolveRecipientForSendingPure(contact, {
    waContacts,
    contactNames,
    resolveDisplayName: _resolveWaContactDisplayName
  })
  if (result?.jid) {
    const selfPhone = normalizeJidUser(sock?.user?.id || sock?.authState?.creds?.me?.id)
    const selfLid = normalizeJidUser(sock?.user?.lid || sock?.authState?.creds?.me?.lid)
    const targetJid = _rewriteSelfSendJid(result.jid, selfPhone, selfLid)
    if (targetJid !== result.jid) {
      result.jid = targetJid
    }
  }
  if (contact && result?.jid) {
    momai.log(`[resolveRecipientForSending] Input contact="${contact}" -> "${result.jid}"`)
  }
  return result
}

/**
 * Resolve o JID @g.us de um grupo pelo NOME exibido com match exato
 * normalizado — o valor que o usuário digita/seleciona na ação (o JID fica
 * resolvido por trás). Ambiguidade vira erro com candidatos. Primeiro procura
 * no cache waContacts; se o grupo não estiver lá (fetch inicial falhou, grupo
 * criado depois), busca os grupos do WhatsApp sob demanda
 * (groupFetchAllParticipating) com cooldown e tenta de novo.
 */
async function resolveGroupRecipientForSending(name: any) {
  const clean = String(name || '').trim()
  if (!clean) return { ok: false, error: 'Nome de grupo não informado.' }

  const matchInCache = () => _findExactGroupCandidates(waContacts, clean)

  let candidates = matchInCache()
  if (
    candidates.length === 0 &&
    sock &&
    connected &&
    Date.now() - lastGroupFetchTs > GROUP_FETCH_COOLDOWN_MS
  ) {
    lastGroupFetchTs = Date.now()
    await fetchAndStoreGroups()
    candidates = matchInCache()
  }
  if (candidates.length === 1) return { ok: true, jid: candidates[0].jid }
  if (candidates.length > 1) {
    const listed = candidates
      .map((candidate: any) => `${candidate.label} (${candidate.jid})`)
      .join(', ')
    return {
      ok: false,
      ambiguous: true,
      candidates: candidates.map((candidate: any) => candidate.jid),
      error: `Nome de grupo ambíguo "${name}": ${listed}. Use o JID do grupo para escolher.`
    }
  }
  return { ok: false, notFound: true }
}

// Builds the Baileys message content (with image → caption). Implementação em
// worker-utils.ts (validada por testes) e importada no topo deste arquivo.

/**
 * Aguarda o WhatsApp ficar conectado caso uma sessão já pareada esteja em processo
 * de conexão/handshake no boot (evita erro "not connected" se o usuário enviar mensagem
 * logo no primeiro segundo após abrir a MomAI).
 */
async function waitForConnection(maxWaitMs: any = 8000): Promise<boolean> {
  if (connected && sock?.ws?.isOpen) return true
  if (!_hasSavedSession()) return false

  const start = Date.now()
  momai.log(`[whatsapp] Aguardando conexão ativa do WhatsApp antes de enviar (máx ${maxWaitMs / 1000}s)...`)
  while (Date.now() - start < maxWaitMs) {
    if (connected && sock?.ws?.isOpen) {
      momai.log(`[whatsapp] Conexão pronta após ${Date.now() - start}ms`)
      return true
    }
    await new Promise((r: any) => setTimeout(r, 200))
  }
  return Boolean(connected && sock?.ws?.isOpen)
}

async function sendMessage(
  contact: any,
  message: any,
  image: any = null,
  sticker: any = null,
  gif: any = null,
  document: any = null,
  statusContext: any = null,
  quoted: any = null,
  mediaOpts: any = null
) {
  const t0 = Date.now()
  const stage = (label: any, extra: any = '') =>
    momai.log(`[send] ${label}${extra ? ' ' + extra : ''} (t+${Date.now() - t0}ms)`)

  if (!sock || !connected) {
    const ready = await waitForConnection(8000)
    if (!ready || !sock || !connected) {
      throw new Error('WhatsApp not connected')
    }
  }
  stage(
    'enter',
    `to=${_redactIdentifier(contact)} msgChars=${String(message || '').length} image=${image ? 'yes' : 'no'} sticker=${sticker ? 'yes' : 'no'} gif=${gif ? 'yes' : 'no'} document=${document ? 'yes' : 'no'} quoted=${quoted ? 'yes' : 'no'} connected=${connected}`
  )
  _debugLog(`[PERF] sendMessage START contact=${_redactIdentifier(contact)}`)

  if (
    sticker &&
    typeof sticker === 'string' &&
    !sticker.includes('/') &&
    !sticker.includes('\\') &&
    !sticker.startsWith('http') &&
    !sticker.startsWith('data:')
  ) {
    const fsSync = require('fs')
    const stickerPath = path.join(momai.storage.storageDir, 'stickers', sticker)
    if (fsSync.existsSync(stickerPath)) {
      sticker = stickerPath
    }
  }

  // Valida/decodifica conteúdo antes de qualquer retry. Apenas arquivos
  // dentro da pasta da extensão são aceitos por caminho (item 2); a UI envia
  // anexos como data URI/base64 e continua funcionando normalmente.
  // Imagem por caminho de FORA da extensão só é lida quando o host aprovou
  // explicitamente o caminho/pasta para esta chamada (nunca por threadId).
  const content = buildMessageContent(message, image, sticker, gif, document, {
    allowedFileBase: momai.storage.storageDir,
    approvedImagePaths: Array.isArray(mediaOpts?.approvedImagePaths)
      ? mediaOpts.approvedImagePaths
      : []
  })

  // Baileys downloads URL media with axios (maxBodyLength: Infinity). Fetch
  // remote sticker/GIF media ourselves first: DNS + redirect validation on
  // every hop, hard byte ceiling, then hand a bounded Buffer to Baileys.
  if (content.sticker && typeof content.sticker === 'object' && content.sticker.url) {
    const fetched = await _downloadRemoteMediaBuffer(content.sticker.url, MAX_STICKER_BYTES, {
      label: 'sticker remoto'
    })
    content.sticker = fetched.buffer
  }
  if (content.video && typeof content.video === 'object' && content.video.url) {
    const fetched = await _downloadRemoteMediaBuffer(content.video.url, MAX_VIDEO_BYTES, {
      label: 'gif remoto'
    })
    content.video = fetched.buffer
  }
  if (content.document && typeof content.document === 'object' && content.document.url) {
    const fetched = await _downloadRemoteMediaBuffer(content.document.url, MAX_VIDEO_BYTES, {
      label: 'gif remoto'
    })
    content.document = fetched.buffer
  }

  // Resposta a Status: cita a story original para o WhatsApp renderizar
  // "Nome · Status" com a prévia da mídia no destinatário. Sem a story em
  // cache (worker reiniciado), envia normal em vez de citar errado.
  const statusQuoted = _resolveStatusReplyQuoted(
    statusContext,
    statusContext?.stanzaId ? statusMessagesById.get(String(statusContext.stanzaId)) : null
  )
  if (statusQuoted) {
    stage('status_quote', `stanzaId=${statusContext.stanzaId}`)
  }

  // Resolve o JID do destino com retry curto. Logo após uma reconexão o sync de
  // contatos/grupos (messaging-history.set) ainda está populando waContacts; um
  // NOME que não resolve na 1ª tentativa pode resolver segundos depois. Antes,
  // o throw "Não encontrei X" acontecia nesse janela → envio intermitente.
  const MAX_RESOLVE_RETRIES = 3
  let jid = null
  const resolveStart = Date.now()
  _debugLog(`[PERF] sendMessage RESOLVE_JID_START contact=${_redactIdentifier(contact)} time=${Date.now() - t0}ms`)
  for (let attempt = 1; attempt <= MAX_RESOLVE_RETRIES; attempt++) {
    const resolution = resolveRecipientForSending(contact)
    if (!resolution || !resolution.ok) {
      throw new Error(resolution?.error || `Destinatário inválido: "${contact}"`)
    }
    jid = resolution.jid
    _debugLog(`[PERF] sendMessage RESOLVE_JID attempt=${attempt} contact=${_redactIdentifier(contact)} -> ${_redactJidForLog(jid)} time=${Date.now() - t0}ms`)
    if (jid && jid.includes('@')) {
      if (!_isAllowedSendJid(jid)) {
        throw new Error(`JID de destino não permitido: "${contact}"`)
      }
      break
    }

    // Nome cru (sem '@'): pode ser nome de GRUPO ainda não sincronizado. Busca
    // os grupos sob demanda (com cooldown próprio) e resolve por match exato
    // normalizado; ambiguidade falha com candidatos.
    if (jid && !jid.includes('@')) {
      const groupResult = await resolveGroupRecipientForSending(contact)
      if (!groupResult.ok && groupResult.ambiguous) {
        throw new Error(groupResult.error)
      }
      if (groupResult.ok) {
        jid = groupResult.jid
        momai.log(`sendMessage: resolved group by name "${_redactIdentifier(contact)}" -> ${_redactJidForLog(jid)}`)
        break
      }
    }

    if (attempt < MAX_RESOLVE_RETRIES) {
      momai.log(
        `sendMessage: destino ${_redactIdentifier(contact)} ainda não resolvido (tentativa ${attempt}/${MAX_RESOLVE_RETRIES}); ` +
        `aguardando sync de contatos...`
      )
      await new Promise((r: any) => setTimeout(r, attempt * 1500))
    }
  }
  _debugLog(`[PERF] sendMessage RESOLVE_JID_DONE contact=${_redactIdentifier(contact)} -> ${_redactJidForLog(jid)} total=${Date.now() - resolveStart}ms time=${Date.now() - t0}ms`)

  if (!jid) {
    throw new Error(`Invalid contact: "${contact}"`)
  }
  if (!jid.includes('@') && /[a-zA-Z\u00C0-\u024F]/.test(String(contact))) {
    // Nome com letras não resolveu para contato nem grupo mesmo após o retry:
    // melhor dar erro claro do que deixar o onWhatsApp tratar como "número".
    throw new Error(
      `Não encontrei "${contact}" no WhatsApp (nem como contato, nem como grupo). ` +
      `Verifique se o número da sessão participa do grupo e se o nome está correto.`
    )
  }

  if (!_isAllowedSendJid(jid)) {
    throw new Error(`JID de destino não permitido: "${jid}"`)
  }
  const isGroup = jid.endsWith('@g.us')
  if (!_allowSend(jid)) {
    throw new Error('Muitos envios seguidos para este contato. Aguarde alguns segundos.')
  }
  stage('jid', `contact=${_redactIdentifier(contact)} -> ${_redactJidForLog(jid)} group=${isGroup}`)
  momai.log(
    `sendMessage: contact=${_redactIdentifier(contact)} resolved=${_redactJidForLog(jid)} group=${isGroup} msgChars=${String(message || '').length} image=${image ? 'yes' : 'no'}`
  )
  _debugLog(`[PERF] sendMessage RESOLVED_JID jid=${_redactJidForLog(jid)} time=${Date.now() - t0}ms`)

  // Captura o socket ativo. `sock` pode ser nulo/substituído por uma reconexão
  // no meio do fluxo (race com `sock = null` no connect()); re-checar evita
  // TypeError cru em `sock.ws`/`sock.onWhatsApp`.
  let current = sock
  if (!current) throw new Error('WhatsApp reconectando; tente novamente')

  // O flag `connected` é atualizado nos eventos de conexão e pode ficar defasado
  // durante uma reconexão: o Baileys aceita o envio localmente, resolve, mas a
  // mensagem fica presa no relógio "Aguardando mensagem" porque o WebSocket real
  // está morto. Verificar o estado real antes de enviar evita isso.
  const wsOpen =
    current.ws && typeof current.ws.isOpen === 'boolean' ? current.ws.isOpen : 'n/a'
  if (current.ws && typeof current.ws.isOpen === 'boolean' && !current.ws.isOpen) {
    const waitMs = 15000
    const wsWaitStart = Date.now()
    _debugLog(`[PERF] sendMessage WS_WAIT_START jid=${_redactJidForLog(jid)} wsOpen=${wsOpen} time=${Date.now() - t0}ms`)
    momai.log(`[whatsapp] WebSocket closed; waiting for reconnect before sending to ${_redactJidForLog(jid)}`)
    stage('ws_wait', `start wsOpen=${wsOpen}`)
    while (Date.now() - wsWaitStart < waitMs) {
      await new Promise((r: any) => setTimeout(r, 500))
      if (!sock) {
        _debugLog(`[PERF] sendMessage WS_WAIT_ABORT jid=${_redactJidForLog(jid)} sock=null time=${Date.now() - t0}ms`)
        throw new Error(`WhatsApp reconectando; tente novamente em instantes (destino: "${contact}")`)
      }
      if (sock.ws && sock.ws.isOpen) break
    }
    if (!sock || !sock.ws || !sock.ws.isOpen) {
      _debugLog(`[PERF] sendMessage WS_WAIT_TIMEOUT jid=${_redactJidForLog(jid)} time=${Date.now() - t0}ms`)
      throw new Error(`WhatsApp reconectando; tente novamente em instantes (destino: "${contact}")`)
    }
    _debugLog(`[PERF] sendMessage WS_WAIT_DONE jid=${_redactJidForLog(jid)} waited=${Date.now() - wsWaitStart}ms time=${Date.now() - t0}ms`)
    stage('ws_wait_done', `waited=${Date.now() - wsWaitStart}ms wsOpen=true`)
    momai.log(`[whatsapp] WebSocket reconnected; proceeding with send to ${_redactJidForLog(jid)}`)
  } else {
    stage('ws_check', `wsOpen=${wsOpen} (no wait needed)`)
  }
  _debugLog(`[PERF] sendMessage WS_CHECK wsOpen=${wsOpen} time=${Date.now() - t0}ms`)

  // Re-captura após a espera: se o socket foi trocado, usa o novo.
  current = sock
  if (!current) throw new Error('WhatsApp reconectando; tente novamente')

  // Destinatário individual precisa ser um WhatsApp ativo. Sem essa checagem,
  // o Baileys aceita o envio localmente e a mensagem fica presa no relógio
  // "Aguardando mensagem" para sempre quando o número não existe (ex.: número
  // trocado/desativado ou contato sem WhatsApp). A validação é best-effort:
  // se a query falhar por rede, segue tentando enviar (mesmo comportamento de
  // antes) em vez de bloquear o fluxo.
  // A checagem SÓ roda para números crus/desconhecidos: contatos que o app já
  // conhece (waContacts, últimas mensagens, notificação) ou JIDs @lid/@g.us
  // pulam o onWhatsApp — quem mandou mensagem ou está na agenda existe no
  // WhatsApp, e o USync query só adiciona latência (estourava o timeout do
  // painel durante a sync pós-conexão). @lid não é número de telefone: a query
  // por telefone sempre falha ("Número não registrado") mesmo com contato
  // válido; Baileys aceita enviar direto pro @lid. (MOM-XXX)
  const isLidJid = jid.endsWith('@lid')
  const shouldCheck = _shouldCheckWhatsAppExistence(contact, jid, waContacts)
  if (
    !isGroup &&
    !isLidJid &&
    current &&
    typeof current.onWhatsApp === 'function' &&
    shouldCheck
  ) {
    const owaStart = Date.now()
    _debugLog(`[PERF] sendMessage ON_WHATSAPP_START jid=${_redactJidForLog(jid)} time=${Date.now() - t0}ms`)
    try {
      const result = await withTimeout(current.onWhatsApp(jid), 4000, 'onWhatsApp timeout')
      _debugLog(`[PERF] sendMessage ON_WHATSAPP_RESULT jid=${_redactJidForLog(jid)} entries=${Array.isArray(result) ? result.length : 'null'} time=${Date.now() - t0}ms`)
      const jidDigits = jid.replace(/[^0-9]/g, '')
      const entries = Array.isArray(result) ? result : null
      if (entries) {
        // Em sessões LID (Privacy ID), o Baileys pode devolver o JID do contato
        // como @lid — os dígitos do LID NÃO são o telefone, então a comparação
        // por dígitos falhava e mensagens legítimas eram bloqueadas com
        // "Número não registrado". Resolve o LID de volta para o telefone
        // conhecido (waContacts) antes de comparar.
        const entry = entries.find((r: any) => {
          if (!r) return false
          const rJid = String(r.jid || '').replace(/[^0-9]/g, '')
          const rLid = String(r.lid || '').replace(/[^0-9]/g, '')
          const rRaw = String(r.jid || '')
          const rFromLid = rRaw.endsWith('@lid') ? resolveStandardJid(rRaw) : null
          const rResolved =
            rFromLid && rFromLid !== rRaw ? String(rFromLid).replace(/[^0-9]/g, '') : ''
          return Boolean(
            (rJid && jidDigits && (rJid === jidDigits || rJid.endsWith(jidDigits))) ||
            (rResolved && jidDigits && rResolved === jidDigits) ||
            (rLid && jidDigits && (rLid === jidDigits || jidDigits.endsWith(rLid)))
          )
        })
        const anyLidEntry =
          entries.length > 0 && entries.some((r: any) => r && String(r.jid || '').endsWith('@lid'))
        // O Baileys omite números não registrados da resposta, então consulta
        // concluída sem entrada = número inválido — EXCETO durante a janela de
        // sync de contatos (resposta `[]` transiente para números válidos) e
        // quando o servidor devolve apenas o @lid sem mapeamento local: nesses
        // casos não bloqueia o envio (procede como timeout de rede).
        if (!entry && !anyLidEntry) {
          if (syncingContacts) {
            momai.log(
              `sendMessage: onWhatsApp vazio para ${_redactJidForLog(jid)} durante sync de contatos - ` +
              `procedendo (contato pode ainda não estar carregado)`
            )
          } else {
            throw new Error(`Número não registrado no WhatsApp: ${_redactIdentifier(contact)}`)
          }
        }
        if (entry?.jid && entry.jid !== jid) {
          if (!_isAllowedSendJid(entry.jid)) {
            throw new Error(`JID de destino não permitido: "${entry.jid}"`)
          }
          momai.log(
            `sendMessage: updating target JID from ${_redactJidForLog(jid)} to canonical ${_redactJidForLog(entry.jid)}`
          )
          jid = entry.jid
        } else if (!entry && anyLidEntry) {
          momai.log(
            `sendMessage: onWhatsApp returned only LID(s) for ${_redactJidForLog(jid)} without local mapping - proceeding`
          )
        }
      }
    } catch (err: any) {
      if (err && err.message && err.message.includes('não registrado no WhatsApp')) {
        throw err
      }
      momai.log(`sendMessage: onWhatsApp check failed for ${_redactJidForLog(jid)}: ${err.message} - proceeding`)
    }
    _debugLog(`[PERF] sendMessage ON_WHATSAPP_DONE jid=${_redactJidForLog(jid)} time=${Date.now() - t0}ms`)
    stage('onWhatsApp', `done (took ${Date.now() - owaStart}ms)`)
  } else {
    stage(
      'onWhatsApp',
      `skipped (isGroup=${isGroup} isLid=${isLidJid} hasFn=${current && typeof current.onWhatsApp === 'function'} shouldCheck=${shouldCheck})`
    )
  }
  _debugLog(`[PERF] sendMessage BEFORE_SEND time=${Date.now() - t0}ms`)

  if (isGroup) {
    await prepareGroupForSend(jid)
  }

  if (content.image && Buffer.isBuffer(content.image)) {
    momai.log(`sendMessage: media size = ${content.image.length} bytes (${_redactJidForLog(jid)})`)
  }
  if (content.document && Buffer.isBuffer(content.document)) {
    momai.log(`sendMessage: document size = ${content.document.length} bytes (${_redactJidForLog(jid)})`)
  }

  let finalQuoted = statusQuoted
  if (!finalQuoted && quoted) {
    const qId = typeof quoted === 'string' ? quoted : quoted.id || quoted.stanzaId
    const cachedProto = qId ? (sentMessagesCache.get(qId) || null) : null
    finalQuoted = typeof _resolveReplyQuoted === 'function'
      ? _resolveReplyQuoted(quoted, jid, isGroup, cachedProto)
      : null
    if (finalQuoted) {
      stage('reply_quote', `id=${qId}`)
    } else {
      // Sem stanzaId não há como citar: o destinatário receberia mensagem
      // comum enquanto o overlay mostra o balão como resposta. Logar para
      // não repetir o diagnóstico silencioso.
      momai.log(
        `sendMessage: quoted ignorado para ${_redactIdentifier(contact)} (sem id/stanzaId) - enviando como mensagem comum`
      )
    }
  }

  const MAX_RETRIES = isGroup ? 4 : 3
  let lastError
  let sentMessage: any = null
  let wireJid = jid
  let triedLidFallback = false
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const attemptStart = Date.now()
    try {
      _debugLog(`[PERF] sendMessage Baileys START attempt=${attempt} jid=${_redactJidForLog(wireJid)}`)
      const sent = await withTimeout(
        current.sendMessage(wireJid, content, finalQuoted ? { quoted: finalQuoted } : {}),
        15000,
        'send timeout'
      )
      _debugLog(`[PERF] sendMessage Baileys END attempt=${attempt} took=${Date.now() - attemptStart}ms sent=${sent ? 'ok' : 'null'} keys=${sent && sent.key ? sent.key.id : 'n/a'}`)
      stage(`send_ok`, `attempt=${attempt} sock.sendMessage took ${Date.now() - attemptStart}ms`)
      if (sent?.key?.id && sent?.message) {
        cacheMessage(sent.key, sent.message)
      }
      sentMessage = sent
      lastError = null
      break
    } catch (err: any) {
      lastError = err
      if (!triedLidFallback && !isGroup && _isBadRequestSendError(err)) {
        const lidFallback = _resolveLidFallbackJid(jid, waContacts)
        if (lidFallback && lidFallback !== wireJid) {
          momai.log(
            `sendMessage: bad-request for ${_redactJidForLog(jid)}; retrying via LID ${_redactJidForLog(lidFallback)}`
          )
          triedLidFallback = true
          wireJid = lidFallback
          attempt--
          continue
        }
      }
      const classification = classifySendError(err)
      stage(
        `send_fail`,
        `attempt=${attempt} took ${Date.now() - attemptStart}ms err="${err.message}" retryable=${classification.retryable} reason=${classification.reason}`
      )
      momai.log(
        `sendMessage attempt ${attempt}/${MAX_RETRIES} failed: ${err.message} ` +
          `(retryable=${classification.retryable}, reason=${classification.reason})`
      )
      if (err && err.data !== undefined) {
        momai.log(`sendMessage error code/data: ${JSON.stringify(err.data)}`)
      }
      if (err && err.stack && _isDebugLoggingEnabled()) {
        momai.log(
          `sendMessage error stack: ${String(err.stack).split('\n').slice(0, 8).join(' → ')}`
        )
      }

      // Only retry failures known to happen before transmission (e.g. missing
      // pre-key session). Timeouts/unknown errors may already be delivered;
      // retrying them duplicates messages. Permanent errors stop immediately.
      if (!classification.retryable || attempt >= MAX_RETRIES) {
        lastError = err
        break
      }
      if (classification.retryable && attempt < MAX_RETRIES) {
        const delayMs = 1500
        if (isGroup) {
          await resetGroupSenderKeyMemory(jid)
        }
        await new Promise((r: any) => setTimeout(r, delayMs))
      }
    }
  }
  if (lastError) throw lastError

  const displayName = resolveContactName(jid)
  const stickerFilename = sticker && typeof sticker === 'string' ? path.basename(sticker) : null
  let imageFilename = typeof image === 'string' ? image : null
  if (imageFilename && !/^https?:\/\//i.test(imageFilename) && Buffer.isBuffer(content.image)) {
    const looksLikeExternalPath =
      imageFilename.startsWith('data:') || imageFilename.includes('/') || imageFilename.includes('\\')
    if (looksLikeExternalPath) {
      try {
        const fsSync = require('fs')
        const imageDir = path.join(momai.storage.storageDir, 'images')
        if (!fsSync.existsSync(imageDir)) {
          fsSync.mkdirSync(imageDir, { recursive: true })
        }
        const rawExt = !imageFilename.startsWith('data:') ? path.extname(imageFilename).toLowerCase() : ''
        const ext = rawExt === '.png' || rawExt === '.webp' || rawExt === '.jpg' || rawExt === '.jpeg'
          ? rawExt
          : '.jpg'
        const baseSeed = sanitizeMediaFilename(
          sentMessage?.key?.id || (!imageFilename.startsWith('data:') ? path.basename(imageFilename, rawExt) : ''),
          `sent-${Date.now()}`
        )
        const storedName = `${baseSeed}${ext}`
        const destPath = path.join(imageDir, storedName)
        if (!fsSync.existsSync(destPath)) {
          fsSync.writeFileSync(destPath, content.image)
        }
        imageFilename = storedName
      } catch {
        imageFilename = null
      }
    }
  }
  const documentFilename = typeof document === 'string' ? document : null
  const documentDisplayName =
    document && typeof document === 'object' && (document as any).fileName
      ? (document as any).fileName
      : null
  const sentId = sentMessage?.key?.id || null
  // Prevent the socket echo (messages.upsert) of our own send from being
  // tracked/emitted a second time if Baileys delivers it.
  markMessageNotified(sentId)
  const timestamp = Math.floor(Date.now() / 1000)
  const isGroupMsg = Boolean(isGroup)
  const resolvedGroupName = isGroupMsg ? resolveContactName(jid) || 'Grupo' : null
  const historyEntry = enrichHistoryEntry({
    id: sentId,
    rawKey: sentMessage?.key ? {
      remoteJid: sentMessage.key.remoteJid || jid,
      id: sentMessage.key.id || sentId,
      fromMe: true,
      participant: undefined
    } : undefined,
    from: displayName,
    jid: jid,
    senderJid: jid,
    replyJid: jid,
    text: sticker
      ? '[Sticker]'
      : gif
        ? (message || '[GIF]')
        : image
          ? message || '📷 Foto'
          : document
            ? message || '📄 Documento'
            : message || '',
    sticker: stickerFilename,
    image: imageFilename,
    document: documentFilename,
    documentName: documentDisplayName,
    video: gif && typeof gif === 'string' ? gif : null,
    gif: gif && typeof gif === 'string' ? gif : null,
    isGif: Boolean(gif),
    quoted: quoted && typeof quoted === 'object'
      ? {
        id: quoted.id || quoted.stanzaId || null,
        text: quoted.text || quoted.documentName || '',
        from: quoted.from || null,
        senderJid: quoted.senderJid || null,
        timestamp: quoted.timestamp || null,
        image: quoted.image,
        video: quoted.video,
        audio: quoted.audio,
        sticker: quoted.sticker,
        document: quoted.document,
        documentName: quoted.documentName
      }
      : undefined,
    timestamp,
    direction: 'outgoing',
    status: (sentMessage?.status !== undefined && sentMessage?.status !== null) ? sentMessage.status : 2,
    isGroup: isGroupMsg,
    groupName: resolvedGroupName,
    profilePicUrl: resolveChatAvatarUrl(jid, isGroupMsg)
  })
  chatHistory.unshift(historyEntry)
  if (chatHistory.length > MAX_HISTORY) chatHistory.pop()
  totalMessages++
  schedulePersistChatHistory()
  if (jid) {
    removeUnreadBadge(jid).catch(() => { })
  }

  momai.sendEvent('message_sent', {
    ...historyEntry,
    contact: displayName,
    jid,
    id: sentId
  })

  stage('total', `sent to "${jid}" ok in ${Date.now() - t0}ms`)
  _debugLog(`[PERF] sendMessage END OK time=${Date.now() - t0}ms`)
  return { ok: true, id: sentId }
}

async function getPanelData() {
  const validContacts = Object.values<any>(waContacts).filter((c: any) => c.phone && !c.id.endsWith('@g.us') && !c.id.endsWith('@lid'))
  return {
    connected,
    syncedContacts: validContacts.length,
    disabledCount: disabledContacts.length
  }
}

let shuttingDown = false
async function shutdownWorker(reason: any) {
  if (shuttingDown) return
  shuttingDown = true
  try {
    momai.log(`[whatsapp:worker] Shutting down (${reason})...`)
  } catch { }
  _clearReconnectTimer()
  preventAutoReconnect = true
  connectionGeneration += 1
  isConnecting = false
  connectPromise = null
  if (sock) {
    try {
      await _closeSocketAndWait(sock)
    } catch { }
  }
  try {
    const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
    if (_authMode === 'sessionFiles') {
      // Auth records are written encrypted to sessionFiles; ensure no legacy
      // plain credentials remain in the local auth directory.
      try {
        const fsSync = require('fs')
        if (fsSync.existsSync(authDir)) {
          for (const name of fsSync.readdirSync(authDir)) {
            if (name === 'worker.lock') continue
            try {
              fsSync.rmSync(path.join(authDir, name), { recursive: true, force: true })
            } catch { }
          }
        }
      } catch { }
    } else {
      await reEncryptCredsAfterBaileys(authDir).catch(() => { })
      // Clean shutdown: backup auth files into the vault. In dev mode (pnpm run dev,
      // server reload, hot reload), never delete working plain files so Baileys
      // preserves its cryptographic Signal ratchets. Production without
      // MOMAI_IS_DEV=1 must delete plain files.
      const isDev = process.env.MOMAI_IS_DEV === '1'
      await vaultAuthDir(authDir, { deletePlain: !isDev }).catch((err) =>
        momai.log(`[whatsapp:worker] Auth vault failed: ${err.message}`)
      )
    }
  } finally {
    releaseLock()
    try {
      await _persistMessageCaches().catch(() => { })
      await flushPersistedChatHistory().catch(() => { })
      await flushPersistedContacts().catch(() => { })
    } finally {
      process.exit(0)
    }
  }
}

process.on('SIGINT', () => {
  void shutdownWorker('SIGINT')
})
process.on('SIGTERM', () => {
  void shutdownWorker('SIGTERM')
})

// When node-core restarts (dev hot-reload, crash), this worker would otherwise
// keep running as an orphan: it holds worker.lock and the WhatsApp socket, so
// fresh workers spawned by the new node-core retry the lock for seconds and
// messages fail with "No persistent host". Exit and release the lock as soon as
// the IPC channel to the parent closes.
function onParentGone() {
  void shutdownWorker('parent-gone')
}
if (typeof process.send === 'function') {
  process.on('disconnect', onParentGone)
  const parentWatch = setInterval(() => {
    // process.channel is null/undefined once the IPC channel is closed
    // (including when the parent was killed on Windows, where 'disconnect'
    // may not fire reliably).
    if (process.channel == null) {
      clearInterval(parentWatch)
      onParentGone()
    }
  }, 2000)
  parentWatch.unref()
}

/**
 * Per-contact send rate window shared by every sender (LLM tools, automations
 * and the UI). Prevents one command from flooding a chat; the limit is
 * generous enough for multi-attachment sends.
 */
const recentSendsByContact = new Map()
function _allowSend(target: any) {
  // Keyed by the resolved destination JID/phone so aliases and display names
  // share the same budget, and every sender path (message, voice, reaction)
  // goes through the same limiter.
  const key = _normalizeRateLimitKey(target)
  if (!key) return false
  const now = Date.now()
  const windowStart = now - SEND_RATE_WINDOW_MS
  const timestamps = (recentSendsByContact.get(key) || []).filter((ts: any) => ts > windowStart)
  if (timestamps.length >= SEND_RATE_MAX_PER_WINDOW) {
    recentSendsByContact.set(key, timestamps)
    return false
  }
  timestamps.push(now)
  recentSendsByContact.set(key, timestamps)
  if (recentSendsByContact.size > 500) {
    const oldest = recentSendsByContact.keys().next().value
    recentSendsByContact.delete(oldest)
  }
  return true
}

// IPC listener for tool execution from LLM
process.on('message', async (msg: any) => {
  if (msg.type === 'storage-response') {
    try {
      if (_storageResponseListener) _storageResponseListener(msg)
    } catch { }
    return
  }
  if (msg.type === 'shutdown') {
    void shutdownWorker('shutdown-message')
    return
  }
  if (msg.type === 'execute') {
    try {
      let result
      const toolName = msg.payload?.toolName
      switch (toolName) {
        case 'send_message': {
          const args = msg.payload.args || {}
          const cmdStart = Date.now()
          const contactArg = typeof args.contact === 'string' ? args.contact.trim() : ''
          const messageArg = typeof args.message === 'string' ? args.message : ''
          if (!contactArg) {
            result = { ok: false, error: 'Destinatário não informado.' }
            break
          }
          if (messageArg.length > MAX_MESSAGE_CHARS) {
            result = {
              ok: false,
              error: `Mensagem muito longa (máx. ${MAX_MESSAGE_CHARS} caracteres).`
            }
            break
          }
          const statusContext =
            args.statusContext && typeof args.statusContext === 'object'
              ? args.statusContext
              : null
          const quotedParam =
            args.quoted && typeof args.quoted === 'object'
              ? args.quoted
              : args.quotedMessage && typeof args.quotedMessage === 'object'
                ? args.quotedMessage
                : args.quotedMessageId
                  ? { id: args.quotedMessageId }
                  : null
          const sendWithStatus = (
            contact: any,
            text: any,
            image: any = null,
            sticker: any = null,
            gif: any = null,
            document: any = null,
            mediaOpts: any = null
          ) =>
            sendMessage(
              contact,
              text,
              image,
              sticker,
              gif,
              document,
              statusContext,
              quotedParam,
              mediaOpts
            )
          // External image paths require an explicit host-approved list for
          // this call. threadId alone is never consent (prompt injection can
          // carry a threadId into a turn and exfiltrate local images).
          const rawApprovedImagePaths = Array.isArray(msg.payload?.approvedImagePaths)
            ? msg.payload.approvedImagePaths
            : Array.isArray(msg.payload?.approvedPaths)
              ? msg.payload.approvedPaths
              : []
          const mediaOpts = {
            approvedImagePaths: rawApprovedImagePaths.filter(
              (entry: any) => typeof entry === 'string' && entry.trim().length > 0
            )
          }
          try {
            const rawImages = Array.isArray(args.images)
              ? args.images
              : (args.image ? [args.image] : (args.media ? [args.media] : []))
            const rawDocuments = Array.isArray(args.documents)
              ? args.documents
              : (args.document ? [args.document] : [])
            // Bounded fan-out: a single command never blasts an unbounded
            // attachment list at one chat (item 18).
            const documents = rawDocuments.filter(Boolean).slice(0, MAX_ATTACHMENTS_PER_SEND)
            const images = rawImages
              .filter(Boolean)
              .slice(0, Math.max(0, MAX_ATTACHMENTS_PER_SEND - documents.length))

            if (args.sticker) {
              result = await sendWithStatus(contactArg, '', null, args.sticker, null)
            } else if (args.gif) {
              result = await sendWithStatus(contactArg, messageArg, null, null, args.gif)
            } else if (documents.length > 0 || images.length > 0) {
              let captionAssigned = false
              for (let i = 0; i < documents.length; i++) {
                const caption = !captionAssigned ? messageArg : ''
                if (caption) captionAssigned = true
                result = await sendWithStatus(contactArg, caption, null, null, null, documents[i])
              }
              for (let i = 0; i < images.length; i++) {
                const caption = !captionAssigned ? messageArg : ''
                if (caption) captionAssigned = true
                result = await sendWithStatus(contactArg, caption, images[i], null, null, null, mediaOpts)
              }
            } else {
              result = await sendWithStatus(contactArg, messageArg, null)
            }
            momai.log(
              `send_message OK: to=${contactArg} (t+${Date.now() - cmdStart}ms)`
            )
            // No `directResponse` here: it would end the host turn and stop
            // the agent mid-task after every send. Keep the send as a normal
            // tool result so the model can continue or wrap up on its own.
            result = buildSendSuccessResult(result)
          } catch (err: any) {
            momai.log(
              `send_message FAILED: ${err.message} (t+${Date.now() - cmdStart}ms)`
            )
            const friendly = friendlySendError(err.message, contactArg)
            // A disconnected session is fixed by scanning the QR, so the
            // failure itself carries the connection card: the host ends the
            // turn with `directResponse`, and the user must never be left with
            // only a "ask me for the QR" style message.
            const disconnected = /not connected/i.test(String(err.message))
            const card = disconnected ? _connectionQrCardNow() : null
            result = {
              ok: false,
              error: friendly,
              // Only an unconnected session ends the turn (the QR card is the
              // next step). Other failures go back to the model as a tool
              // error so the agent can retry or adapt within the same task.
              ...(disconnected ? { directResponse: `Erro ao enviar: ${friendly}` } : {}),
              ...(card?.structuredResponse ? { structuredResponse: card.structuredResponse } : {})
            }
          }
          break
        }
        case 'send_voice_note': {
          const args = msg.payload?.args || {}
          const contact = String(args.contact || args.jid || '').trim()
          const text = String(args.text || args.message || '').trim()
          const ptt = args.ptt !== false

          if (!contact || !text) {
            result = { ok: false, error: 'Destinatário e texto são obrigatórios.' }
            break
          }
          if (text.length > MAX_TTS_TEXT_CHARS) {
            result = {
              ok: false,
              error: `Texto muito longo para áudio (máx. ${MAX_TTS_TEXT_CHARS} caracteres).`
            }
            break
          }
          if (!sock || !connected) {
            const ready = await waitForConnection(8000)
            if (!ready || !sock || !connected) {
              const card = _connectionQrCardNow()
              result = {
                ok: false,
                error: 'WhatsApp desconectado.',
                directResponse: 'WhatsApp não está conectado. Conecte pelo painel ou escaneie o QR code.',
                ...(card?.structuredResponse ? { structuredResponse: card.structuredResponse } : {})
              }
              break
            }
          }

          // 1. Sintetizar áudio chamando a API de TTS da MomAI
          const rawApiUrl = process.env.MOMAI_API_URL || 'http://127.0.0.1:8050'
          const apiUrl = _normalizeAllowedApiBaseUrl(rawApiUrl)
          if (!apiUrl) {
            result = {
              ok: false,
              error: `MOMAI_API_URL inválida: "${rawApiUrl}" (use https:// ou http:// em loopback).`
            }
            break
          }
          const token = process.env.MOMAI_SESSION_TOKEN || ''
          let audioBuffer: Buffer
          let mimeType = ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'

          try {
            const synthData = (await _fetchWithTimeout(
              fetch,
              `${apiUrl}/voice/tts/synthesize`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  ...(token ? { 'X-Session-Token': token } : {})
                },
                body: JSON.stringify({
                  text,
                  format: ptt ? 'ogg' : 'mp3'
                })
              },
              TTS_SYNTHESIS_TIMEOUT_MS,
              async (synthRes: any) => {
                if (!synthRes.ok) {
                  const errBody = (await _readResponseJsonWithLimit(
                    synthRes,
                    64 * 1024,
                    'erro TTS'
                  ).catch(() => ({}))) as any
                  throw new Error(errBody.error || `HTTP ${synthRes.status}`)
                }
                return await _readResponseJsonWithLimit(
                  synthRes,
                  MAX_TTS_JSON_BYTES,
                  'resposta TTS'
                )
              }
            )) as any

            if (!synthData.audioBase64 || typeof synthData.audioBase64 !== 'string') {
              throw new Error('Retorno do TTS sem áudio.')
            }
            const approxBytes = Math.ceil((synthData.audioBase64.length * 3) / 4)
            if (approxBytes > MAX_AUDIO_BYTES) {
              throw new Error(
                `Áudio TTS muito grande (~${Math.round(approxBytes / 1024 / 1024)}MB, máx. ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)}MB).`
              )
            }
            audioBuffer = Buffer.from(synthData.audioBase64, 'base64')
            if (audioBuffer.length > MAX_AUDIO_BYTES) {
              throw new Error(
                `Áudio TTS muito grande (${Math.round(audioBuffer.length / 1024 / 1024)}MB, máx. ${Math.round(MAX_AUDIO_BYTES / 1024 / 1024)}MB).`
              )
            }
            mimeType = synthData.mimeType || (ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg')
          } catch (err: any) {
            const errMsg =
              err?.name === 'AbortError' || err?.code === 'ABORT_ERR'
                ? 'tempo esgotado na síntese'
                : err.message
            momai.log(`[whatsapp] send_voice_note TTS failed: ${errMsg}`)
            result = {
              ok: false,
              error: `Falha ao sintetizar áudio com TTS: ${errMsg}`,
              directResponse: `Não foi possível gerar a voz da MomAI para o áudio: ${errMsg}`
            }
            break
          }

          // 2. Resolver JID (match exato normalizado, ambiguidade falha)
          const resolution = resolveRecipientForSending(contact)
          if (!resolution || !resolution.ok) {
            result = {
              ok: false,
              error: resolution?.error || `Contato ou grupo "${contact}" não encontrado.`
            }
            break
          }
          let jid = resolution.jid
          if (!jid || !jid.includes('@')) {
            const groupResult = await resolveGroupRecipientForSending(contact)
            if (!groupResult.ok && groupResult.ambiguous) {
              result = { ok: false, error: groupResult.error }
              break
            }
            if (groupResult.ok) jid = groupResult.jid
          }
          if (!jid || !jid.includes('@')) {
            result = { ok: false, error: `Contato ou grupo "${contact}" não encontrado.` }
            break
          }
          if (!_isAllowedSendJid(jid)) {
            result = { ok: false, error: `JID de destino não permitido: "${jid}"` }
            break
          }

          const isGroup = jid.endsWith('@g.us')
          const isLidJid = jid.endsWith('@lid')
          if (isGroup) {
            await prepareGroupForSend(jid)
          } else if (!isLidJid && sock && typeof sock.onWhatsApp === 'function') {
            try {
              const owa = await withTimeout(sock.onWhatsApp(jid), 4000, 'onWhatsApp timeout')
              const entries = Array.isArray(owa) ? owa : null
              const entry = entries?.find((r: any) => r?.jid)
              if (entry?.jid && entry.jid !== jid) {
                if (!_isAllowedSendJid(entry.jid)) {
                  result = { ok: false, error: `JID de destino não permitido: "${entry.jid}"` }
                  break
                }
                momai.log(
                  `[send_voice_note] updating target from ${_redactJidForLog(jid)} to canonical ${_redactJidForLog(entry.jid)}`
                )
                jid = entry.jid
              }
            } catch (err: any) {
              momai.log(`[send_voice_note] onWhatsApp check skipped/failed: ${err.message}`)
            }
          }
          if (!_allowSend(jid)) {
            result = {
              ok: false,
              error: 'Muitos envios seguidos para este contato. Aguarde alguns segundos.'
            }
            break
          }

          // 3. Enviar áudio via Baileys
          try {
            const finalMime = mimeType
            const audioContent = {
              audio: audioBuffer,
              mimetype: finalMime,
              ptt: Boolean(ptt)
            }
            let sent
            try {
              sent = await withTimeout(
                sock.sendMessage(jid, audioContent),
                30000,
                'Tempo esgotado ao enviar áudio'
              )
            } catch (err: any) {
              const lidFallback = _isBadRequestSendError(err)
                ? _resolveLidFallbackJid(jid, waContacts)
                : null
              if (!lidFallback || lidFallback === jid) throw err
              momai.log(
                `send_voice_note: bad-request for ${_redactJidForLog(jid)}; retrying via LID ${_redactJidForLog(lidFallback)}`
              )
              sent = await withTimeout(
                sock.sendMessage(lidFallback, audioContent),
                30000,
                'Tempo esgotado ao enviar áudio'
              )
            }

            // CRÍTICO: Armazena o proto no cache para que o WhatsApp consiga decifrar em retries
            // e evitar travar na tela com "Aguardando mensagem".
            if (sent?.key?.id && sent?.message) {
              cacheMessage(sent.key, sent.message)
            }

            const sentId = sent?.key?.id || `out_${Date.now()}`
            markMessageNotified(sentId)

            // Salvar arquivo de áudio localmente para o painel de chat
            let savedAudioFilename: string | null = null
            try {
              const fsSync = require('fs')
              const audioDir = path.join(momai.storage.storageDir, 'audio')
              if (!fsSync.existsSync(audioDir)) {
                fsSync.mkdirSync(audioDir, { recursive: true })
              }
              const ext = mimeType.includes('ogg') ? 'ogg' : (mimeType === 'audio/wav' ? 'wav' : 'mp3')
              savedAudioFilename = `${sanitizeMediaFilename(sentId, String(Date.now()))}.${ext}`
              fsSync.writeFileSync(path.join(audioDir, savedAudioFilename), audioBuffer)
            } catch (err: any) {
              momai.log(`[whatsapp] Failed to save outgoing audio file: ${err.message}`)
            }

            const displayName = resolveContactName(jid) || contact
            const timestamp = Math.floor(Date.now() / 1000)
            const isGroupMsg = Boolean(isGroup)
            const resolvedGroupName = isGroupMsg ? resolveContactName(jid) || 'Grupo' : null

            const historyEntry = enrichHistoryEntry({
              id: sentId,
              rawKey: sent?.key ? {
                remoteJid: sent.key.remoteJid || jid,
                id: sent.key.id || sentId,
                fromMe: true,
                participant: undefined
              } : undefined,
              from: displayName,
              jid: jid,
              senderJid: jid,
              replyJid: jid,
              text: `🎙️ ${text}`,
              audio: savedAudioFilename,
              timestamp,
              direction: 'outgoing',
              status: (sent?.status !== undefined && sent?.status !== null) ? sent.status : 2,
              isGroup: isGroupMsg,
              groupName: resolvedGroupName,
              profilePicUrl: resolveChatAvatarUrl(jid, isGroupMsg)
            })

            chatHistory.unshift(historyEntry)
            if (chatHistory.length > MAX_HISTORY) chatHistory.pop()
            totalMessages++
            schedulePersistChatHistory()
            removeUnreadBadge(jid).catch(() => { })

            momai.sendEvent('message_sent', {
              ...historyEntry,
              contact: displayName,
              jid,
              id: sentId
            })

            momai.log(`[whatsapp] send_voice_note OK dest=${_redactJidForLog(jid)} bytes=${audioBuffer.length} ptt=${ptt}`)
            result = {
              ok: true,
              contact: displayName,
              jid,
              ptt: Boolean(ptt),
              text,
              instruction: `Áudio com a voz da MomAI enviado com sucesso para ${displayName}.`
            }
          } catch (err: any) {
            momai.log(`[whatsapp] send_voice_note send failed: ${err.message}`)
            result = {
              ok: false,
              error: `Erro ao enviar áudio: ${err.message}`,
              instruction: `Falha ao enviar áudio para ${contact}: ${err.message}`
            }
          }
          break
        }
        case 'panel_send_reaction':
        case 'send_reaction': {
          const args = msg.payload.args || {}
          const contact = String(args.contact || args.jid || '').trim()
          const messageId = String(args.messageId || args.id || '').trim()
          const emoji = typeof args.emoji === 'string' ? args.emoji : ''
          if (!contact || !messageId) {
            result = { ok: false, error: 'Destinatário e ID da mensagem são obrigatórios.' }
            break
          }
          if (!sock || !connected) {
            result = { ok: false, error: 'WhatsApp desconectado.' }
            break
          }
          const resolution = resolveRecipientForSending(contact)
          if (!resolution || !resolution.ok) {
            result = {
              ok: false,
              error: resolution?.error || `Contato "${contact}" não encontrado.`
            }
            break
          }
          let jid = resolution.jid
          if (!jid || !jid.includes('@')) {
            const groupResult = await resolveGroupRecipientForSending(contact)
            if (!groupResult.ok && groupResult.ambiguous) {
              result = { ok: false, error: groupResult.error }
              break
            }
            if (groupResult.ok) jid = groupResult.jid
          }
          if (!jid || !jid.includes('@')) {
            result = { ok: false, error: `Contato "${contact}" não encontrado.` }
            break
          }
          if (!_isAllowedSendJid(jid)) {
            result = { ok: false, error: `JID de destino não permitido: "${jid}"` }
            break
          }
          const isGroup = jid.endsWith('@g.us')
          const myJidRaw = sock?.user?.id || sock?.authState?.creds?.me?.id
          const myJidStandardized = resolveStandardJid(myJidRaw)
          const myLidRaw = (sock?.user as any)?.lid || (sock?.authState?.creds?.me as any)?.lid
          const myLidStandardized = myLidRaw?.includes(':') ? myLidRaw.split(':')[0] + '@lid' : myLidRaw

          const isNoteToSelfChat = Boolean(
            jid && (
              jid === myJidRaw ||
              jid === myJidStandardized ||
              jid === myLidRaw ||
              jid === myLidStandardized ||
              (myJidStandardized && resolveStandardJid(jid) === myJidStandardized)
            )
          )

          const target = chatHistory.find((m: any) => m.id === messageId)

          let isFromMe: boolean
          if (target && typeof target.rawKey?.fromMe === 'boolean') {
            isFromMe = target.rawKey.fromMe
          } else if (isNoteToSelfChat) {
            isFromMe = true
          } else if (target) {
            isFromMe = target.direction === 'outgoing'
          } else {
            isFromMe = Boolean(args.fromMe)
          }

          let participant = isGroup
            ? (target?.rawKey?.participant || target?.senderJid || (args.participant ? String(args.participant) : undefined))
            : undefined

          let destinationJid = jid
          let targetRemoteJid = target?.rawKey?.remoteJid || jid

          if (isNoteToSelfChat) {
            if (target?.rawKey?.remoteJid) {
              destinationJid = target.rawKey.remoteJid
              targetRemoteJid = target.rawKey.remoteJid
            } else if (myLidRaw && (jid.endsWith('@lid') || String(args.contact).includes('@lid'))) {
              destinationJid = myLidRaw
              targetRemoteJid = myLidRaw
            }
          }

          const key: any = {
            remoteJid: targetRemoteJid,
            id: messageId,
            fromMe: isFromMe
          }
          if (participant && !isFromMe) {
            key.participant = participant
          }

          if (!_isAllowedSendJid(destinationJid)) {
            result = { ok: false, error: `JID de destino não permitido: "${destinationJid}"` }
            break
          }
          if (!_allowSend(destinationJid)) {
            result = {
              ok: false,
              error: 'Muitos envios seguidos para este contato. Aguarde alguns segundos.'
            }
            break
          }
          momai.log(`[whatsapp] send_reaction: emoji=${emoji ? 'set' : 'removed'}, msgId=${_redactIdentifier(messageId)}, dest=${_redactJidForLog(destinationJid)}, remote=${_redactJidForLog(targetRemoteJid)}, fromMe=${isFromMe}, participant=${participant ? _redactJidForLog(participant) : 'none'}`)

          try {
            const sent = await sock.sendMessage(destinationJid, {
              react: {
                text: emoji,
                key
              }
            })
            if (sent?.key?.id && sent?.message) {
              cacheMessage(sent.key, sent.message)
            }

            const target = chatHistory.find((m: any) => m.id === messageId)
            if (target) {
              target.reactions = target.reactions || []
              const existingIdx = target.reactions.findIndex((r: any) => r.fromMe)
              if (emoji) {
                if (existingIdx >= 0) {
                  target.reactions[existingIdx].text = emoji
                } else {
                  target.reactions.push({ text: emoji, fromMe: true })
                }
              } else if (existingIdx >= 0) {
                target.reactions.splice(existingIdx, 1)
              }
              schedulePersistChatHistory()
            }

            momai.sendEvent('message_reaction', {
              messageId,
              jid,
              emoji,
              fromMe: true
            })

            result = { ok: true, messageId, emoji }
          } catch (err: any) {
            momai.log(`send_reaction error: ${err?.message || err}`)
            result = { ok: false, error: err?.message || 'Falha ao enviar reação.' }
          }
          break
        }
        case 'set_default_contact': {
          const contact = String(msg.payload.args?.contact || '').trim()
          await momai.storage.set(DEFAULT_CONTACT_KEY, contact)
          result = { ok: true, contact }
          break
        }
        case 'get_default_contact':
          result = { ok: true, contact: await getDefaultContact() }
          break
        case 'list_contacts': {
          const myJid = sock?.user?.id || sock?.authState?.creds?.me?.id
          const meId = resolveStandardJid(myJid)

          const isChannelOrBroadcast = (jid: string) => {
            if (!jid || typeof jid !== 'string') return true
            const lower = jid.toLowerCase()
            return (
              lower.endsWith('@newsletter') ||
              lower.endsWith('@broadcast') ||
              lower === 'status@broadcast' ||
              lower.endsWith('@call') ||
              lower.endsWith('@lid')
            )
          }

          const allContacts = Object.values<any>(waContacts)
            .filter((c: any) => {
              if (!c?.id || typeof c.id !== 'string') return false
              if (c.id.endsWith('@g.us')) return false
              if (isChannelOrBroadcast(c.id)) return false
              return Boolean(c.phone || c.id.endsWith('@s.whatsapp.net'))
            })
            .map((c: any) => ({
              id: c.id,
              name: _resolveWaContactDisplayName(c, c.id),
              phone: c.phone || c.id.split('@')[0],
              monitoring: !_isContactDisabled(c.id),
              profilePicUrl: c.profilePicUrl || resolveChatAvatarUrl(c.id, false) || null,
              isGroup: false,
              canSend: true
            }))

          const allGroups = Object.values<any>(waContacts)
            .filter((c: any) => {
              if (!c?.id || typeof c.id !== 'string') return false
              if (!c.id.endsWith('@g.us')) return false
              if (isChannelOrBroadcast(c.id)) return false

              const meta = groupMetaCache.get(c.id)?.data
              if (meta?.announce) {
                if (meId && Array.isArray(meta.participants)) {
                  const mePart = meta.participants.find(
                    (p: any) => resolveStandardJid(p.id) === meId
                  )
                  const isMeAdmin = Boolean(mePart?.admin || mePart?.isSuperAdmin)
                  if (!isMeAdmin) return false
                }
              }
              return true
            })
            .map((c: any) => {
              const meta = groupMetaCache.get(c.id)?.data
              let canSend = true
              if (meta?.announce) {
                if (meId && Array.isArray(meta.participants)) {
                  const mePart = meta.participants.find(
                    (p: any) => resolveStandardJid(p.id) === meId
                  )
                  canSend = Boolean(mePart?.admin || mePart?.isSuperAdmin)
                }
              }
              return {
                id: c.id,
                name: _resolveWaContactDisplayName(c, c.id) || c.name || meta?.subject || 'Grupo',
                phone: null,
                monitoring: !_isContactDisabled(c.id),
                profilePicUrl: c.profilePicUrl || resolveChatAvatarUrl(c.id, true) || null,
                isGroup: true,
                canSend
              }
            })
            .filter((g: any) => g.canSend)

          result = { contacts: allContacts, groups: allGroups }
          break
        }
        case 'toggle_monitoring': {
          const contactId = msg.payload.args?.contact
          if (!contactId) break
          const isDisabled = _isContactDisabled(contactId)
          if (isDisabled) {
            disabledContacts = disabledContacts.filter((d: any) => {
              const dDigits = String(d).replace(/\D/g, '')
              const cDigits = String(contactId).replace(/\D/g, '')
              return !(
                d === contactId ||
                (dDigits && cDigits && (dDigits.endsWith(cDigits) || cDigits.endsWith(dDigits)))
              )
            })
          } else {
            disabledContacts.push(contactId)
          }
          await momai.storage.set(_getDisabledContactsKey(), disabledContacts)
          result = { ok: true, contact: contactId, monitoring: isDisabled }
          break
        }
        case 'add_contact':
        case 'remove_contact': {
          // Monitoramento = lista de contatos DESABILITADOS (disabledContacts).
          // add_contact tira da lista (volta a notificar); remove_contact coloca.
          const raw = String(msg.payload.args?.contact || '').trim()
          if (!raw) {
            result = { ok: false, error: 'contato vazio' }
            break
          }
          const jid = _normalizeContactId(raw)
          const digits = jid.split('@')[0].replace(/\D/g, '')
          const matches = (d: any) => {
            const dd = String(d).replace(/\D/g, '')
            return d === raw || d === jid || (digits && dd && (dd.endsWith(digits) || digits.endsWith(dd)))
          }

          if (msg.payload.toolName === 'add_contact') {
            const before = disabledContacts.length
            disabledContacts = disabledContacts.filter((d: any) => !matches(d))
            const removedCount = before - disabledContacts.length
            await momai.storage.set(_getDisabledContactsKey(), disabledContacts)
            // Re-adicionar limpa o tombstone de conversa apagada (volta a aparecer)
            try {
              let untombstoned = false
              for (const key of Object.keys(deletedConversations)) {
                if (key.startsWith('msg_')) continue
                if (key === jid || key === raw || _isSameChat(key, jid) || _isSameChat(key, raw)) {
                  delete deletedConversations[key]
                  untombstoned = true
                }
              }
              if (untombstoned) {
                _rebuildTombstoneIndexes()
                await _persistDeletedConversations()
              }
            } catch { }
            result = {
              ok: true,
              contact: raw,
              jid,
              monitoring: true,
              removedFromDisabled: removedCount
            }
          } else {
            if (!disabledContacts.some(matches)) disabledContacts.push(jid)
            await momai.storage.set(_getDisabledContactsKey(), disabledContacts)
            result = { ok: true, contact: raw, jid, monitoring: false }
          }
          break
        }
        case 'get_actions':
          result = { ok: true, actions: await getActionsConfig() }
          break
        case 'set_actions': {
          const incoming = msg.payload.args?.actions
          if (incoming !== undefined && !Array.isArray(incoming)) {
            result = {
              ok: false,
              error: 'payload inválido: "actions" deve ser um array de ações'
            }
            break
          }
          const actions = Array.isArray(incoming)
            ? incoming.filter(
              (a: any) =>
                a &&
                typeof a === 'object' &&
                typeof a.target === 'string' &&
                typeof a.tool === 'string'
            )
            : []
          await saveActionsConfig(actions)
          result = { ok: true, actions: await getActionsConfig() }
          break
        }
        case 'set_contact_name':
          if (msg.payload.args?.contact && msg.payload.args?.name) {
            const rawContact = String(msg.payload.args.contact).trim()
            const name = String(msg.payload.args.name).trim()
            const digits = rawContact.replace(/\D/g, '')

            let canonicalJid = rawContact.includes('@') ? rawContact : `${digits}@s.whatsapp.net`
            let matchedContact = waContacts[rawContact] || waContacts[canonicalJid]
            if (!matchedContact && digits) {
              matchedContact = Object.values<any>(waContacts).find(
                (c: any) => c.phone === digits || c.id?.split('@')[0] === digits || c.lid?.split('@')[0] === digits
              )
            }

            if (matchedContact) {
              if (matchedContact.id) canonicalJid = matchedContact.id
            } else {
              const resolved = resolveJidForSending(rawContact)
              if (resolved) canonicalJid = resolved
            }

            const phone = matchedContact?.phone || (canonicalJid.endsWith('@g.us') ? null : digits)
            const lid = matchedContact?.lid || (canonicalJid.endsWith('@lid') ? canonicalJid : null)
            const rawNumber = canonicalJid.split('@')[0]

            // 1. Store in contactNames under all possible keys
            contactNames[rawContact] = name
            contactNames[canonicalJid] = name
            if (rawNumber) contactNames[rawNumber] = name
            if (phone) contactNames[phone] = name
            if (lid) contactNames[lid] = name
            if (digits) contactNames[digits] = name

            await momai.storage.set(_getContactNamesKey(), contactNames)

            // 2. Update waContacts in-memory and on disk
            if (matchedContact) {
              matchedContact.name = name
            }
            if (waContacts[canonicalJid]) {
              waContacts[canonicalJid].name = name
            }
            if (lid && waContacts[lid]) {
              waContacts[lid].name = name
            }
            if (waContacts[rawContact]) {
              waContacts[rawContact].name = name
            }
            _scheduleWaContactsPersist()

            // 3. Update chatHistory in-memory and persist snapshot
            let historyUpdated = false
            for (const h of chatHistory) {
              const isMatch =
                h.jid === rawContact ||
                h.jid === canonicalJid ||
                h.senderJid === rawContact ||
                h.senderJid === canonicalJid ||
                (lid && (h.jid === lid || h.senderJid === lid)) ||
                (digits && (h.jid?.split('@')[0] === digits || h.senderJid?.split('@')[0] === digits))

              if (isMatch) {
                h.from = name
                h.contactName = name
                if (h.isGroup && (h.jid === canonicalJid || h.jid === rawContact)) {
                  h.groupName = name
                }
                historyUpdated = true
              }
            }

            if (historyUpdated) {
              schedulePersistChatHistory()
            }

            _notifyContactsUpdated()
            result = { ok: true }
          }
          break
        case 'get_stats': {
          const allEntries = Object.values<any>(waContacts)
          const validContacts = allEntries.filter(
            (c: any) => c.phone && !c.id.endsWith('@g.us') && !c.id.endsWith('@lid')
          )
          const syncedContactsCount = validContacts.length
          const monitoredContactsCount = allEntries.filter(
            (c: any) => !_isContactDisabled(c.id)
          ).length

          const hasCredentials = _hasSavedSession()

          result = {
            connected,
            hasCredentials,
            totalMessages,
            syncedContacts: syncedContactsCount,
            disabledCount: disabledContacts.length,
            monitoredCount: monitoredContactsCount
          }
          break
        }
        case 'show_connection_qr': {
          // Tool for the LLM: never return the pairing QR in the tool result
          // (transcripts/logs). The card starts pending and follows qr_code
          // events delivered to the authenticated UI only.
          if (connected) {
            result = _buildConnectionQrCardResult({ connected: true, now: Date.now() })
            break
          }
          _triggerConnectionForQr()
          result = _buildConnectionQrCardResult({ connected: false, now: Date.now() })
          break
        }
        case 'restart':
        case 'request_qr':
        case 'restart_auth': {
          const forcePairing = toolName === 'restart_auth' || Boolean(msg.payload.args?.force)
          if (connected) {
            result = { ok: true, connected: true }
            break
          }
          if (_qrStillValid() && !forcePairing) {
            // Emit the QR only as a live event to the authenticated UI; the
            // command result itself never carries the bearer QR payload.
            _emitQrCode(lastQr)
            result = { ok: true, pending: true, hasCredentials: false }
            break
          }
          // The page polls request_qr (~1s) while waiting for a QR. If a connect
          // is already in flight, tearing the socket down here would restart the
          // connection on every poll, so the QR never appears and the account
          // churns between connecting/disconnected. Let the in-flight attempt run.
          if (isConnecting && !forcePairing) {
            result = { ok: true, pending: true, hasCredentials: false }
            break
          }
          const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
          await _enqueueQrLifecycle(async () => {
            if (forcePairing) {
              momai.log('request_qr: force pairing - clearing saved session')
              // Cancel/wait any in-flight connect BEFORE touching the auth dir,
              // so it cannot create a second socket or write creds after wipe.
              const inFlight = connectPromise
              connectionGeneration += 1
              connectPromise = null
              isConnecting = true
              preventAutoReconnect = true
              _clearReconnectTimer()
              if (sock) {
                try {
                  await _closeSocketAndWait(sock)
                } catch (err: any) {
                  momai.log(`force-pairing socket close failed: ${err?.message || err}`)
                }
              }
              if (inFlight) {
                try {
                  await inFlight
                } catch { }
              }
              try {
                await _clearAuthStorage(authDir)
              } catch (err: any) {
                momai.log(`force-pairing wipe failed: ${err?.message || err}`)
              }
              lastQr = null
              lastQrAt = 0
              _resolveQrWaiters(null)
              preventAutoReconnect = false
              isConnecting = false
              resetReconnectBackoff()
              connect().catch((err) => momai.log(`request_qr connect failed: ${err.message}`))
            } else {
              if (isConnecting || connected) return
              momai.log('request_qr: triggering connect (no wipe; loggedOut handler manages cleanup)')
              _clearReconnectTimer()
              if (sock) {
                try {
                  await _closeSocketAndWait(sock)
                } catch { }
              }
              preventAutoReconnect = false
              resetReconnectBackoff()
              connect().catch((err) => momai.log(`request_qr connect failed: ${err.message}`))
            }
          })
          result = { ok: true, pending: true, hasCredentials: false }
          break
        }
        case 'sync_contacts': {
          momai.log('Manual contacts sync requested')
          const cleaned = _cleanupStaleContacts() || _sanitizeStoredContactNames()
          if (cleaned) {
            _scheduleWaContactsPersist()
            await momai.storage.set(_getContactNamesKey(), contactNames)
          }

          populateContactsFromChatHistory()

          if (sock && connected) {
            await fetchAndStoreGroups()

            const now = Date.now()
            const validContacts = Object.values<any>(waContacts).filter(
              (c: any) => c.phone && !c.id.endsWith('@g.us')
            )

            const promises = validContacts.slice(0, 15).map(async (c: any) => {
              try {
                const url = await withTimeout(sock.profilePictureUrl(c.id, 'image'), 2000)
                if (url && waContacts[c.id]) {
                  waContacts[c.id].profilePicUrl = url
                  waContacts[c.id].profilePicCheckedAt = now
                }
              } catch (err: any) {
                // Ignore profile picture fetch errors
              }
            })
            await Promise.all(promises)
          }

          _scheduleWaContactsPersist()

          const total = Object.values<any>(waContacts).filter(
            (c: any) => c.phone && !c.id.endsWith('@g.us') && !c.id.endsWith('@lid')
          ).length
          momai.sendEvent('contacts_synced', { count: total, isFinal: true })
          _notifyContactsUpdated()

          result = { ok: true, syncedContacts: total }
          break
        }
        case 'get_wa_contacts': {
          result = await _fetchPaginatedWaEntries({
            groupsOnly: false,
            search: msg.payload.args?.search,
            page: msg.payload.args?.page,
            perPage: msg.payload.args?.perPage
          })
          break
        }
        case 'get_wa_groups': {
          result = await _fetchPaginatedWaEntries({
            groupsOnly: true,
            search: msg.payload.args?.search,
            page: msg.payload.args?.page,
            perPage: msg.payload.args?.perPage
          })
          break
        }
        case 'get_group_participants': {
          const groupJid = msg.payload?.args?.groupJid || msg.payload?.args?.jid
          result = await getGroupParticipants(groupJid)
          break
        }
        case 'get_history':
          await loadDeletedConversations()
          if (chatHistory.length === 0) {
            await loadChatHistory()
          }
          const validHistory = chatHistory.filter((m: any) => {
            if (isNameDeleted([m.from, m.groupName, m.senderName], Number(m.timestamp) || 0)) return false
            const isMsgGroup = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
            if (isMsgGroup) {
              return (
                !isMessageFromDeletedConversation(m.jid, Number(m.timestamp) || 0, m.id) &&
                !isMessageFromDeletedConversation((m as any).replyJid, Number(m.timestamp) || 0, m.id)
              )
            }
            return (
              !isMessageFromDeletedConversation(m.jid, Number(m.timestamp) || 0, m.id) &&
              !isMessageFromDeletedConversation(m.senderJid, Number(m.timestamp) || 0, m.id) &&
              !isMessageFromDeletedConversation((m as any).replyJid, Number(m.timestamp) || 0, m.id)
            )
          })
          // Tombstones de conversa (segundos) acompanham o histórico para a UI
          // semear o ledger interno de "últimas mensagens": se o localStorage do
          // page foi limpo, a exclusão continua valendo sem re-sync.
          const conversationTombstones = Object.entries(deletedConversations)
            .filter(([key]: any) => !key.startsWith('msg_'))
            .map(([tombstoneJid, deletedAt]: any) => ({ jid: tombstoneJid, deletedAt: Number(deletedAt) || 0 }))
            .filter((tombstone: any) => tombstone.deletedAt > 0)
          result = {
            history: validHistory.slice(0, 200).map(enrichHistoryEntry),
            deletedConversations: conversationTombstones
          }
          break
        case 'get_conversation': {
          await loadDeletedConversations()
          if (chatHistory.length === 0) {
            await loadChatHistory()
          }
          const rawJid = String(msg.payload?.args?.jid || msg.payload?.args?.contactJid || '').trim()
          if (!rawJid) {
            result = { ok: false, error: 'jid is required' }
            break
          }
          const limit = Math.min(Math.max(Number(msg.payload?.args?.limit) || 100, 1), 200)
          const targetStandard = resolveStandardJid(rawJid) || rawJid
          const rawDigits = rawJid.split('@')[0].replace(/\D/g, '')

          const unDeletedHistory = chatHistory.filter((m: any) => {
            if (isNameDeleted([m.from, m.groupName, m.senderName], Number(m.timestamp) || 0)) return false
            const isMsgGroup = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
            if (isMsgGroup) {
              return (
                !isMessageFromDeletedConversation(m.jid, Number(m.timestamp) || 0, m.id) &&
                !isMessageFromDeletedConversation((m as any).replyJid, Number(m.timestamp) || 0, m.id)
              )
            }
            return (
              !isMessageFromDeletedConversation(m.jid, Number(m.timestamp) || 0, m.id) &&
              !isMessageFromDeletedConversation(m.senderJid, Number(m.timestamp) || 0, m.id) &&
              !isMessageFromDeletedConversation((m as any).replyJid, Number(m.timestamp) || 0, m.id)
            )
          })

          const filtered = rawJid
            ? unDeletedHistory.filter((m: any) => {
              const jid = String(m.jid || '')
              const senderJid = String(m.senderJid || '')
              const replyJid = String(m.replyJid || '')
              if (jid === rawJid || senderJid === rawJid || replyJid === rawJid) return true
              if (jid === targetStandard || senderJid === targetStandard || replyJid === targetStandard) return true
              if (rawJid.endsWith('@g.us')) return _isSameChat(rawJid, jid)
              if (_isSameChat(rawJid, jid) || _isSameChat(rawJid, senderJid) || _isSameChat(rawJid, replyJid)) return true
              if (targetStandard && (_isSameChat(targetStandard, jid) || _isSameChat(targetStandard, senderJid) || _isSameChat(targetStandard, replyJid))) return true
              if (rawDigits.length >= 7) {
                const mDigits = jid.split('@')[0].replace(/\D/g, '')
                const sDigits = senderJid.split('@')[0].replace(/\D/g, '')
                const rDigits = replyJid.split('@')[0].replace(/\D/g, '')
                if (mDigits === rawDigits || sDigits === rawDigits || rDigits === rawDigits) return true
              }
              return false
            })
            : unDeletedHistory
          result = {
            history: filtered.slice(0, limit).map(enrichHistoryEntry)
          }
          break
        }
        case 'mark_conversation_read': {
          const readJid = String(msg.payload?.args?.jid || msg.payload?.args?.contactJid || '').trim()
          if (readJid) {
            const changed = await removeUnreadBadge(readJid)
            if (changed) momai.log(`[whatsapp] mark_conversation_read: ${_redactJidForLog(readJid)}`)
            momai.sendEvent('conversation_read', { contactJid: readJid })
          }
          result = { ok: true }
          break
        }
        case 'history_overlay_presence': {
          // Protocolo interno panel -> worker (não é tool de LLM): o overlay
          // de contatos anuncia opened na montagem, heartbeat a cada 10s e
          // closed na desmontagem. TTL expira sozinho se fechar sem avisar.
          const presenceJid = String(msg.payload?.args?.jid || msg.payload?.args?.contactJid || '').trim()
          const presenceState = String(msg.payload?.args?.state || 'heartbeat').trim()
          if (presenceState === 'closed') {
            if (presenceJid) _removeHistoryOverlayPresence(historyOverlayPresence, presenceJid)
          } else if (presenceJid) {
            _noteHistoryOverlayPresence(historyOverlayPresence, presenceJid, Date.now())
          }
          result = { ok: true, historyOverlayOpen: isAnyHistoryOverlayOpen() }
          break
        }
        case 'get_unread': {
          await loadUnreadBadges()
          result = { unread: [...unreadBadgeJids] }
          break
        }
        case 'get_stickers': {
          const stickerDir = path.join(momai.storage.storageDir, 'stickers')
          const stickersList = _listUniqueStickerFiles(stickerDir)
          result = { ok: true, stickers: stickersList }
          break
        }
        case 'fetch_gifs': {
          const query = (msg.payload?.args?.query || '').trim()
          const limit = Math.min(Number(msg.payload?.args?.limit) || 20, 20)
          // GIPHY is the only source that returns native MP4, which WhatsApp
          // requires for a playable GIF. No API key is bundled: the host may
          // provide MOMAI_GIPHY_API_KEY, sent only via request headers (never
          // in the URL/query string). Without a key we use the keyless Nekos
          // fallback, which returns .gif files delivered as documents.
          const giphyKey = String(process.env.MOMAI_GIPHY_API_KEY || '').trim()
          const USER_AGENT = 'MomAI (https://github.com/WesleyQDev/MomAI)'

          if (giphyKey) {
            try {
              const endpoint = query
                ? `https://api.giphy.com/v1/gifs/search?q=${encodeURIComponent(query)}&limit=${limit}&rating=g`
                : `https://api.giphy.com/v1/gifs/trending?limit=${limit}&rating=g`
              const data = (await _fetchWithTimeout(
                fetch,
                endpoint,
                {
                  headers: {
                    'User-Agent': USER_AGENT,
                    Authorization: `Bearer ${giphyKey}`,
                    'x-api-key': giphyKey
                  }
                },
                8000,
                async (resp: any) => {
                  if (!resp.ok) return null
                  return await _readResponseJsonWithLimit(
                    resp,
                    MAX_GIF_JSON_BYTES,
                    'resposta Giphy'
                  )
                }
              )) as any
              if (data) {
                if (data?.data && Array.isArray(data.data) && data.data.length > 0) {
                  const gifs = data.data
                    .map((item: any) => ({
                      id: item.id || item.images?.fixed_height?.url,
                      title: item.title || 'GIF',
                      source: 'giphy',
                      previewUrl: _sanitizeRemoteMediaUrl(
                        item.images?.fixed_height_small?.url ||
                        item.images?.fixed_height?.url ||
                        item.images?.original?.url
                      ),
                      url: _sanitizeRemoteMediaUrl(
                        item.images?.fixed_height?.url || item.images?.original?.url
                      ),
                      mp4Url: _sanitizeRemoteMediaUrl(
                        item.images?.fixed_height?.mp4 || item.images?.original?.mp4
                      )
                    }))
                    .filter((gif: any) => gif.url)
                  if (gifs.length > 0) {
                    result = { ok: true, gifs }
                    break
                  }
                }
              }
            } catch (err: any) {
              momai.log(`[fetch_gifs] Giphy error: ${err?.message || err}`)
            }
          }

          const categoryMap: Record<string, string> = {
            abraco: 'hug',
            abraço: 'hug',
            hug: 'hug',
            beijo: 'kiss',
            kiss: 'kiss',
            feliz: 'happy',
            happy: 'happy',
            smile: 'smile',
            sorriso: 'smile',
            rir: 'laugh',
            laugh: 'laugh',
            danca: 'dance',
            dança: 'dance',
            dance: 'dance',
            tchau: 'wave',
            wave: 'wave',
            ola: 'wave',
            olá: 'wave',
            choro: 'cry',
            triste: 'cry',
            cry: 'cry',
            carinho: 'cuddle',
            pat: 'pat',
            cafune: 'pat',
            cafuné: 'pat',
            palmas: 'clap',
            clap: 'clap',
            dormir: 'sleep',
            sono: 'sleep',
            sleep: 'sleep',
            joinha: 'thumbsup',
            ok: 'thumbsup',
            thumbsup: 'thumbsup',
            piscar: 'wink',
            piscada: 'wink',
            wink: 'wink',
            bravo: 'angry',
            raiva: 'angry',
            angry: 'angry',
            comendo: 'nom',
            nom: 'nom',
            bocejo: 'yawn',
            yawn: 'yawn',
            soco: 'punch',
            punch: 'punch',
            tapa: 'slap',
            slap: 'slap',
            shrug: 'shrug',
            pensando: 'think',
            think: 'think'
          }

          const qLower = query.toLowerCase()
          const matchedCategory = categoryMap[qLower]
          let fetchUrl = ''
          if (matchedCategory) {
            fetchUrl = `https://nekos.best/api/v2/${matchedCategory}?amount=${limit}`
          } else if (query) {
            fetchUrl = `https://nekos.best/api/v2/search?query=${encodeURIComponent(query)}&type=2&amount=${limit}`
          } else {
            const popular = ['happy', 'dance', 'hug', 'laugh', 'smile', 'wave', 'wink']
            const randomCat = popular[Math.floor(Math.random() * popular.length)]
            fetchUrl = `https://nekos.best/api/v2/${randomCat}?amount=${limit}`
          }

          try {
            const gifResponse = await _fetchWithTimeout(
              fetch,
              fetchUrl,
              { headers: { 'User-Agent': USER_AGENT } },
              8000,
              async (resp: any) => {
                if (!resp.ok) return { status: resp.status, data: null }
                const data = await _readResponseJsonWithLimit(
                  resp,
                  MAX_GIF_JSON_BYTES,
                  'resposta de GIFs'
                )
                return { status: resp.status, data }
              }
            )
            if (gifResponse.data) {
              const data = gifResponse.data as any
              const gifs = (data?.results || [])
                .map((item: any) => {
                  const safeUrl = _sanitizeRemoteMediaUrl(item.url)
                  if (!safeUrl) return null
                  return {
                    id: item.url,
                    title: item.anime_name || 'Anime GIF',
                    source: 'nekos',
                    previewUrl: safeUrl,
                    url: safeUrl,
                    mp4Url: safeUrl
                  }
                })
                .filter(Boolean)
              result = { ok: true, gifs }
            } else {
              result = { ok: false, error: `HTTP ${gifResponse.status}`, gifs: [] }
            }
          } catch (err: any) {
            result = { ok: false, error: err?.message || 'Fetch error', gifs: [] }
          }
          break
        }
        case 'panel_delete_history':
        case 'delete_message': {
          const jid = msg.payload?.args?.jid
          if (!jid) {
            result = { ok: false, error: 'jid is required' }
            break
          }
          const isGroupChat = jid.endsWith('@g.us')
          const cleanJid = jid.includes(':') ? `${jid.split('@')[0].split(':')[0]}@${jid.split('@')[1]}` : jid
          const targetJids = new Set<string>([jid, cleanJid])

          if (!isGroupChat) {
            const standard = resolveStandardJid(jid)
            if (standard) targetJids.add(standard)

            const rawNum = (standard || jid).split('@')[0].replace(/\D/g, '')
            for (const c of Object.values<any>(waContacts)) {
              if (c.id === jid || c.id === standard || c.lid === jid || (c.phone && rawNum && c.phone === rawNum)) {
                if (c.id) targetJids.add(c.id)
                if (c.lid) targetJids.add(c.lid)
                if (c.phone) targetJids.add(`${c.phone}@s.whatsapp.net`)
              }
            }
            if (rawNum) {
              const nowSec = Math.floor(Date.now() / 1000)
              deletedConversations[rawNum] = nowSec
            }
          }

          const nowSec = Math.floor(Date.now() / 1000)
          for (const target of targetJids) {
            deletedConversations[target] = nowSec
          }
          // Tombstones por nome (cobre divergência @lid vs @s.whatsapp.net).
          // Escopo ESTRITO: só o rótulo da própria conversa (subject do grupo
          // ou nome do contato). Nunca nomes de remetentes dentro de outros
          // grupos — isso esconderia conversas alheias.
          try {
            const extraNames: string[] = []
            if (isGroupChat) {
              const meta = groupMetaCache.get(jid)?.data || groupMetaCache.get(cleanJid)?.data
              if (meta?.subject) extraNames.push(String(meta.subject))
              const wc = waContacts[jid] || waContacts[cleanJid]
              if (wc?.name) extraNames.push(String(wc.name))
            } else {
              for (const target of targetJids) {
                const wc = waContacts[target]
                if (wc) {
                  if (wc.name) extraNames.push(String(wc.name))
                  if (wc.notify) extraNames.push(String(wc.notify))
                  if (wc.verifiedName) extraNames.push(String(wc.verifiedName))
                }
              }
              for (const m of chatHistory) {
                // Só mensagens CUJA conversa é o alvo (m.jid), nunca por remetente
                if (m.jid && targetJids.has(String(m.jid)) && !(m.isGroup || String(m.jid).endsWith('@g.us'))) {
                  if (m.from) extraNames.push(String(m.from))
                }
              }
            }
            let namesChanged = false
            for (const n of extraNames) {
              const norm = _normalizeConversationName(n)
              if (norm && norm.length >= 3 && !deletedConversationNames[norm]) {
                deletedConversationNames[norm] = nowSec
                namesChanged = true
              }
            }
            if (namesChanged) saveDeletedConversationNames().catch(() => { })
          } catch { }
          _rebuildTombstoneIndexes()
          await _persistDeletedConversations()


          const before = chatHistory.length
          chatHistory = chatHistory.filter((m: any) => {
            const isMsgGroup = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
            const mJid = m.jid || ''
            const mReply = m.replyJid || ''
            if (isGroupChat || isMsgGroup) {
              if (targetJids.has(mJid) || targetJids.has(mReply)) return false
              if ([...targetJids].some((target: any) => _isSameChat(target, mJid) || _isSameChat(target, mReply))) return false
              return true
            }
            const mSender = m.senderJid || ''
            if (targetJids.has(mJid) || targetJids.has(mSender) || targetJids.has(mReply)) return false
            if ([...targetJids].some((target: any) => _isSameChat(target, mJid) || _isSameChat(target, mSender) || _isSameChat(target, mReply))) return false
            return true
          })
          const deleted = before - chatHistory.length


          // Only the current account's scoped key is migrated/cleaned. The
          // legacy unscoped blob is no longer rewritten on deletes.
          const legacySources = _currentPhone
            ? [{ key: _getChatHistoryKey(), phone: _currentPhone }]
            : []
          await _deleteHistoryMessages(momai, [...targetJids], {
            sources: legacySources,
            phone: _currentPhone || null
          })

          for (const target of targetJids) {
            await removeUnreadBadge(target).catch(() => { })
          }

          result = { ok: true, deleted, remaining: chatHistory.length }
          break
        }
        case 'delete_chat_messages': {
          const rawJid = String(msg.payload?.args?.jid || '').trim()
          const messagesToDelete = Array.isArray(msg.payload?.args?.messages) ? msg.payload.args.messages : []
          const deleteForEveryone = Boolean(msg.payload?.args?.deleteForEveryone)

          if (!rawJid || messagesToDelete.length === 0) {
            result = { ok: false, error: 'jid and messages array required' }
            break
          }

          const targetStandard = resolveStandardJid(rawJid) || rawJid
          const targetSendJid = resolveJidForSending(rawJid) || targetStandard || rawJid

          // 1. If deleteForEveryone, tell Baileys to send revoke protocol message
          if (sock && connected) {
            for (const item of messagesToDelete) {
              let msgId = item.id
              let fromMe = item.fromMe !== false
              let participant = item.participant || item.senderJid

              if (!msgId) {
                const match = chatHistory.find((m: any) => {
                  const isTarget =
                    _isSameChat(m.jid, rawJid) ||
                    _isSameChat(m.senderJid, rawJid) ||
                    _isSameChat(m.jid, targetStandard) ||
                    _isSameChat(m.jid, targetSendJid)
                  if (!isTarget) return false
                  if (item.timestamp && Math.abs((Number(m.timestamp) || 0) - (Number(item.timestamp) || 0)) <= 3) {
                    return true
                  }
                  return false
                })
                if (match) {
                  msgId = match.id || match.key?.id
                  if (match.direction === 'outgoing') fromMe = true
                  if (match.senderJid) participant = match.senderJid
                }
              }

              if (!msgId) {
                momai.log(`[whatsapp] Cannot revoke message without id for ${_redactJidForLog(rawJid)}`)
                continue
              }

              if (deleteForEveryone) {
                try {
                  const deleteKey: any = {
                    remoteJid: targetSendJid,
                    id: msgId,
                    fromMe: fromMe
                  }
                  if (targetSendJid.endsWith('@g.us') && participant) {
                    deleteKey.participant = participant
                  }
                  await sock.sendMessage(targetSendJid, { delete: deleteKey })
                  momai.log(
                    `[whatsapp] Revoked message ${_redactIdentifier(msgId)} for ${_redactJidForLog(targetSendJid)}`
                  )
                } catch (err: any) {
                  momai.log(
                    `[whatsapp] Error revoking message ${_redactIdentifier(msgId)}: ${err?.message || err}`
                  )
                }
              } else {
                try {
                  await sock.chatModify({
                    clear: {
                      messages: [{ id: msgId, fromMe, timestamp: Number(item.timestamp) || Date.now() }]
                    }
                  }, targetSendJid)
                } catch { }
              }
            }
          }

          // 2. Track deleted message keys in deletedConversations so they never resurface
          await loadDeletedConversations()
          const deleteKeys = new Set<string>()
          for (const item of messagesToDelete) {
            if (item.id) deleteKeys.add(item.id)
            if (item.timestamp) {
              deleteKeys.add(`${rawJid}_${item.timestamp}`)
              if (targetStandard) deleteKeys.add(`${targetStandard}_${item.timestamp}`)
            }
          }

          for (const key of deleteKeys) {
            deletedConversations[`msg_${key}`] = Math.floor(Date.now() / 1000)
          }
          _rebuildTombstoneIndexes()
          await _persistDeletedConversations()

          // 3. Remove matching messages from in-memory chatHistory
          const before = chatHistory.length
          chatHistory = chatHistory.filter((m: any) => {
            if (m.id && deleteKeys.has(m.id)) return false
            const mKey = `${m.jid}_${m.timestamp}`
            if (deleteKeys.has(mKey)) return false
            const isTargetChat = _isSameChat(m.jid, rawJid) || _isSameChat(m.senderJid, rawJid) || (targetStandard && (_isSameChat(m.jid, targetStandard) || _isSameChat(m.senderJid, targetStandard)))
            if (isTargetChat) {
              if (messagesToDelete.some((del: any) => (del.id && del.id === m.id) || (del.timestamp && Number(del.timestamp) === Number(m.timestamp)))) {
                return false
              }
            }
            return true
          })

          const deletedCount = before - chatHistory.length
          schedulePersistChatHistory()

          result = { ok: true, deleted: deletedCount, remaining: chatHistory.length }
          break
        }
        case 'flush_history':
          await flushPersistedChatHistory()
          result = { ok: true, count: chatHistory.length }
          break
        case 'flush_credentials':
          try {
            const authDir = path.join(momai.storage.storageDir, 'baileys-auth')
            if (_authMode === 'sessionFiles') {
              await flushPersistedChatHistory()
              result = { ok: true, reEncrypted: false, vaulted: true, encrypted: true, count: chatHistory.length }
              break
            }
            const reEncrypted = await reEncryptCredsAfterBaileys(authDir)
            // Backup only: the plain files stay while the socket may still be
            // writing. The vault that removes them runs on clean shutdown.
            const vaulted = await vaultAuthDir(authDir)
            await flushPersistedChatHistory()
            result = { ok: true, reEncrypted, vaulted, count: chatHistory.length }
          } catch (err: any) {
            momai.log(`flush_credentials failed: ${err.message}`)
            result = { ok: false, error: err.message }
          }
          break
        case 'get_avatars': {
          const jids = Array.isArray(msg.payload.args?.jids) ? msg.payload.args.jids : []
          const force = msg.payload.args?.force === true
          const unique: any[] = [...new Set(jids.filter((j: any) => typeof j === 'string' && j.includes('@')))]
          const avatars: Record<string, string> = {}
          // Bounded parallelism (4): sequential fetches with 300ms pacing
          // turned every page into seconds of phone roundtrips.
          await _mapWithConcurrency(
            unique,
            4,
            async (jid: any) => {
              avatars[jid] = await ensureAvatarForJid(jid, { force })
            }
          )
          result = { avatars }
          break
        }
        case 'get_presence': {
          const args = msg.payload?.args || {}
          const rawJids = Array.isArray(args.jids)
            ? args.jids
            : typeof args.jids === 'string'
              ? [args.jids]
              : typeof args.jid === 'string'
                ? [args.jid]
                : []
          const unique: string[] = [
            ...new Set<string>(
              (rawJids as unknown[]).filter(
                (j: any): j is string =>
                  typeof j === 'string' && j.includes('@') && !j.endsWith('@g.us')
              )
            )
          ]
          // Primeira chamada da sessão: sem as categorias da conta não há como
          // decidir visibilidade. Se não temos cache, sincroniza.
          if (sock && connected && Object.keys(waPrivacySettings).length === 0) {
            await _syncAccountPrivacies(true)
          }
          const subscribed = await _subscribePresence(unique, {
            force: args.force === true,
            minAgeMs: PRESENCE_RESUBSCRIBE_MS
          })
          // Se acabamos de assinar e ainda não temos dados em memória, aguarda brevemente (até 600ms)
          // a chegada da stanza assíncrona do WhatsApp para responder com dados frescos
          if (sock && connected && subscribed.length > 0 && unique.some((jid: any) => !_findPresenceEntry(jid))) {
            const startWait = Date.now()
            while (Date.now() - startWait < 600) {
              if (unique.every((jid: any) => _findPresenceEntry(jid))) break
              await new Promise((r: any) => setTimeout(r, 80))
            }
          }
          const presences: Record<string, { online: any; lastSeen: any }> = {}
          for (const jid of unique) {
            // `_presencePayload` re-applies the rules: nunca devolve campo proibido.
            const payload = _presencePayload(jid)
            if (!payload) continue
            presences[jid] = { online: payload.online, lastSeen: payload.lastSeen ?? null }
          }
          result = {
            ok: true,
            connected,
            presences,
            subscribed,
            policy: presencePolicy,
            whatsappPrivacy: waPrivacySettings
          }
          if (subscribed.length > 0 || process.env.MOMAI_DEBUG_PRESENCE === '1') {
            momai.log(
              `[presence] get requested=${unique.length} subscribed=${subscribed.length} returned=${Object.keys(presences).length}`
            )
          }
          break
        }
        case 'get_group_presence': {
          const args = msg.payload?.args || {}
          const groupJid = String(args.jid || args.groupJid || '').trim()
          if (!groupJid.endsWith('@g.us')) {
            result = { ok: false, error: 'Grupo inválido.' }
            break
          }
          if (!sock || !connected) {
            result = { ok: false, error: 'WhatsApp desconectado.', connected: false }
            break
          }
          if (Object.keys(waPrivacySettings).length === 0) {
            await _syncAccountPrivacies(true)
          }
          let meta: any = null
          const cachedMeta = groupMetaCache.get(groupJid)
          if (cachedMeta?.data && Date.now() - cachedMeta.fetchedAt < 2 * 60 * 1000) {
            meta = cachedMeta.data
          } else {
            try {
              meta = await withTimeout(sock.groupMetadata(groupJid), 5000)
              if (meta) groupMetaCache.set(groupJid, { data: meta, fetchedAt: Date.now() })
            } catch (e: any) {
              momai.log(`[presence] groupMetadata ${_redactJidForLog(groupJid)}: ${e?.message || e}`)
              meta = cachedMeta?.data || null
            }
          }
          const participants: string[] = []
          for (const participant of meta?.participants || []) {
            const jid = String(participant?.id || '')
            if (!jid || !jid.includes('@')) continue
            if (jid.endsWith('@g.us') || jid.endsWith('@newsletter')) continue
            if (!participants.includes(jid)) participants.push(jid)
          }
          // Assina o grupo inteiro e renova as assinaturas periodicamente:
          // assinaturas podem expirar em silêncio e aí a contagem cai.
          const deadlineAt = Date.now() + 5000
          const subscribed = await _subscribePresence(participants, {
            limit: 250,
            minAgeMs: PRESENCE_RESUBSCRIBE_MS,
            deadlineAt
          })
          if (subscribed.length > 0 && participants.some((jid) => !_findPresenceEntry(jid))) {
            const waitUntil = Math.min(deadlineAt, Date.now() + 600)
            while (Date.now() < waitUntil) {
              if (participants.every((jid) => _findPresenceEntry(jid))) break
              await new Promise((r) => setTimeout(r, 80))
            }
          }
          const presences: Record<string, { online?: boolean; lastSeen?: number | null }> = {}
          let online = 0
          for (const jid of participants) {
            const payload = _presencePayload(jid)
            if (!payload) continue
            presences[jid] = { online: payload.online, lastSeen: payload.lastSeen ?? null }
            if (payload.online === true) online++
          }
          result = {
            ok: true,
            groupJid,
            total: participants.length,
            online,
            participants: presences
          }
          momai.log(
            `[presence] group ${_redactJidForLog(groupJid)} total=${participants.length} online=${online} known=${Object.keys(presences).length}`
          )
          break
        }
        case 'get_presence_privacy': {
          if (sock && connected && Object.keys(waPrivacySettings).length === 0) {
            await _syncAccountPrivacies(true)
          }
          result = {
            ok: true,
            policy: presencePolicy,
            whatsappPrivacy: waPrivacySettings
          }
          break
        }
        case 'panel_set_presence_privacy':
        case 'set_presence_privacy': {
          const args = msg.payload?.args || {}
          const features = ['online', 'lastSeen']
          let next: any = presencePolicy
          if (args.reset === true) {
            // Volta a espelhar as categorias do próprio WhatsApp.
            if (sock && connected && Object.keys(waPrivacySettings).length === 0) {
              await _syncAccountPrivacies(true)
            }
            next = _derivePresencePolicy(waPrivacySettings)
          } else if (args.contact && args.feature) {
            const feature = String(args.feature)
            if (!features.includes(feature)) {
              result = { ok: false, error: `Feature de presença inválida: ${feature}` }
              break
            }
            const key = _normalizePresenceSubjectKey(args.contact)
            if (!key) {
              result = { ok: false, error: 'Contato inválido para a regra de presença.' }
              break
            }
            const perContact = { ...(next.perContact || {}) }
            const override = { ...(perContact[key] || {}) }
            if (args.rule === null || args.rule === undefined) {
              delete override[feature]
            } else {
              override[feature] = _normalizePresenceRule(args.rule)
            }
            if (Object.keys(override).length > 0) perContact[key] = override
            else delete perContact[key]
            next = { ...next, perContact }
          } else if (args.feature || args.rule) {
            const feature = String(args.feature || '')
            if (!features.includes(feature)) {
              result = { ok: false, error: `Feature de presença inválida: ${feature}` }
              break
            }
            next = { ...next, [feature]: _normalizePresenceRule(args.rule) }
          } else if (args.policy) {
            next = { ...next, ..._normalizePresencePolicy(args.policy) }
          } else {
            result = { ok: false, error: 'Informe policy, feature+rule ou contact+feature+rule.' }
            break
          }
          presencePolicy = _normalizePresencePolicy({ ...next, customized: args.reset !== true })
          await _persistPresencePolicy()
          presenceSubscribed.clear()
          _replayPresenceForPolicy()
          momai.sendEvent('presence_privacy_updated', { policy: presencePolicy })
          result = { ok: true, policy: presencePolicy, whatsappPrivacy: waPrivacySettings }
          break
        }
        case 'panel_open_document':
        case 'open_document': {
          const filename = msg.payload.args?.filename || msg.payload.args?.document
          const opened = await openDocumentWithDefaultApp(filename)
          if (!opened.ok) {
            result = { ok: false, error: opened.error || 'Não foi possível abrir o documento.' }
          } else {
            const displayName = String(msg.payload.args?.documentName || filename)
            result = {
              ok: true,
              filename,
              instruction: `Documento "${displayName}" aberto no aplicativo padrão do computador.`,
              directResponse: `O documento "${displayName}" foi aberto com o aplicativo padrão do seu computador.`
            }
          }
          break
        }
        case 'disconnect': {
          preventAutoReconnect = true
          connectionGeneration += 1
          isConnecting = false
          connectPromise = null
          connected = false
          lastQr = null
          lastQrAt = 0
          momai.log('WhatsApp disconnect requested')
          if (sock) {
            const oldSock = sock
            try {
              await oldSock.logout?.()
            } catch (e: any) {
              momai.log(`disconnect logout: ${e?.message || e}`)
            }
            try {
              await _closeSocketAndWait(oldSock)
            } catch (e: any) {
              momai.log(`disconnect end: ${e?.message || e}`)
            }
          }
          // Clear active auth storage (sessionFiles ciphertext or legacy dir)
          try {
            await _clearAuthStorage(path.join(momai.storage.storageDir, 'baileys-auth'))
          } catch (err: any) {
            momai.log(`disconnect session wipe failed: ${err?.message || err}`)
          }
          // Reset internal session state (contacts, history, socket refs)
          _resetSessionState()
          momai.sendEvent('authenticated', { status: 'logged_out' })
          momai.sendEvent('connection_status', { status: 'disconnected' })
          result = { ok: true }
          break
        }
        case 'update_settings': {
          const args = msg.payload.args || {}
          if (args.notificationsDisabled !== undefined) {
            notificationsDisabled = args.notificationsDisabled
          }
          if (args.statusNotificationsDisabled !== undefined) {
            statusNotificationsDisabled = args.statusNotificationsDisabled
          }
          await momai.storage.set(_getSettingsKey(), { notificationsDisabled, statusNotificationsDisabled })
          result = { ok: true, notificationsDisabled, statusNotificationsDisabled }
          break
        }
        case 'get_settings': {
          result = { ok: true, settings: { notificationsDisabled, statusNotificationsDisabled } }
          break
        }
        case 'panel':
          result = await getPanelData()
          break
        case 'process_notification': {
          const notifAudio = msg.payload?.args?.audio || null
          const notifSticker = msg.payload?.args?.sticker || null
          const notifImage = msg.payload?.args?.image || null
          const notifDocument = msg.payload?.args?.document || null
          const notifDocumentName = msg.payload?.args?.documentName || null
          const notifVideo = msg.payload?.args?.video || null

          const ttsText =
            typeof _getNotificationTtsText === 'function'
              ? _getNotificationTtsText(msg.payload?.args)
              : ''

          result = {
            // Suggestions are generated contextually in the panel, not here.
            quickReplies: [],
            tts: ttsText,
            audio: notifAudio,
            sticker: notifSticker,
            image: notifImage,
            document: notifDocument,
            documentName: notifDocumentName,
            video: notifVideo
          }
          break
        }
        case 'media_path_policy': {
          // Host hook: decides whether a send_message with a local image path
          // needs the user's confirmation. The host pauses the turn only on
          // `ask`; data URIs and paths inside the extension storage run free.
          const hookArgs = msg.payload?.args
          const targetArgs =
            hookArgs && typeof hookArgs === 'object' && hookArgs.args && typeof hookArgs.args === 'object'
              ? hookArgs.args
              : {}
          const decision = _evaluateMediaPathPolicy(targetArgs, momai.storage.storageDir)
          result = { ok: true, instruction: JSON.stringify(decision) }
          break
        }
        default: {
          // Voice command via "responda": reply to last contact
          const lastIncoming = chatHistory.find((m: any) => m.direction === 'incoming')
          const cmdContent = String(msg.payload?.content || '')
            .toLowerCase()
            .trim()

          if (
            lastIncoming &&
            (cmdContent.startsWith('responda') || cmdContent.startsWith('responde'))
          ) {
            const replyMsg = msg.payload.content.replace(/^(responda|responde)\s+/i, '').trim()
            if (replyMsg) {
              await sendMessage(lastIncoming.jid, replyMsg)
              result = {
                ok: true,
                to: lastIncoming.from,
                message: replyMsg,
                directResponse: `Mensagem enviada para ${lastIncoming.from}`
              }
            } else {
              result = {
                ok: false,
                error: 'mensagem vazia',
                directResponse: 'Fale a mensagem depois de responda'
              }
            }
          } else {
            result = {
              ok: false,
              error: toolName
                ? `Ferramenta desconhecida: ${toolName}`
                : 'Ferramenta não informada.'
            }
          }
          break
        }
      }
      process.send?.({ type: 'response', requestId: msg.requestId, result })
    } catch (err: any) {
      process.send?.({
        type: 'response',
        requestId: msg.requestId,
        result: { ok: false, error: err.message }
      })
    }
  }
})

main().catch((err: any) => {
  momai.log(`Fatal error: ${err.message}`)
  process.exit(1)
})

