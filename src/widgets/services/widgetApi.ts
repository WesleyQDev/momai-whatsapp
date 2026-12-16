import { api, COMMAND_PATH } from '../../services/api'
import { isSafeAvatarUrl } from '../../utils/mediaUrl'
import type { ExtensionEventData } from '../../hooks/useExtensionEvents'
import { resolveUnreadJid } from '../../utils/chatJid'
import { mergeHistoryWithServer, toUnixSeconds, getDeletedNamesMap, isDeletedByName } from '../../utils/historySync'
import { isMessageHiddenByLedger, loadRecentConversations } from '../../utils/recentConversations'
import { readUiValue } from '../../utils/uiStorage'
import { UI_STORAGE_KEYS } from '../../utils/uiStorageKeys'

export interface WidgetHistoryMessage {
  jid: string
  replyJid?: string
  from: string
  text: string
  timestamp: number
  direction: 'incoming' | 'outgoing'
  isGroup: boolean
  groupName: string | null
  profilePicUrl: string | null
  hasMedia: boolean
}

interface HistoryResponse {
  history?: Array<{
    jid?: string
    from?: string
    contact?: string
    message?: string
    text?: string
    timestamp?: number
    direction?: string
    isGroup?: boolean
    groupName?: string
    senderJid?: string
    replyJid?: string
    profilePicUrl?: string
    imageDataUri?: string
  }>
}

type HistoryItem = NonNullable<HistoryResponse['history']>[number]

interface StatsResponse {
  ok?: boolean
  connected?: boolean
  totalMessages?: number
}

function normalizeDirection(value: unknown): 'incoming' | 'outgoing' {
  return value === 'outgoing' ? 'outgoing' : 'incoming'
}

/**
 * Compares timestamps that may arrive in seconds (worker events) or
 * milliseconds (cached/server history), newest first.
 */
export function compareWidgetTs(a: number, b: number): number {
  const normalize = (ts: number): number => (ts > 1e12 ? ts : ts * 1000)
  return normalize(b) - normalize(a)
}

/**
 * Same local cache the main page reads first, so widgets show exactly what
 * the extension page shows even when the worker answers empty or is slow.
 * Read-only: only the page writes this key.
 */
export function readCachedWidgetHistory(): WidgetHistoryMessage[] {
  try {
    const parsed: unknown = readUiValue<unknown>(UI_STORAGE_KEYS.cachedHistory, [])
    if (!Array.isArray(parsed)) return []
    return (parsed as unknown[])
      .filter((item): item is HistoryItem => {
        if (!item || typeof item !== 'object') return false
        return typeof (item as { jid?: unknown }).jid === 'string'
      })
      .map((item) => mapHistoryItem(item))
  } catch {
    return []
  }
}

/**
 * Widget refresh cadence while visible. Live events remain the primary
 * refresh path; this interval is only a safety net and pauses while hidden.
 */
export const WIDGET_HISTORY_POLL_MS = 30_000

/** Short shared TTL so multiple widgets on the same Home do not duplicate RPCs. */
const WIDGET_SHARED_TTL_MS = 3_000

type WidgetFetchOptions = { force?: boolean }

const sharedValues = new Map<string, { value: unknown; expiresAt: number }>()
const sharedInflight = new Map<string, Promise<unknown>>()

function sharedLoad<T>(
  key: string,
  ttlMs: number,
  options: WidgetFetchOptions | undefined,
  loader: () => Promise<T>
): Promise<T> {
  const inflight = sharedInflight.get(key)
  if (inflight) return inflight as Promise<T>
  if (!options?.force) {
    const hit = sharedValues.get(key)
    if (hit && hit.expiresAt > Date.now()) return Promise.resolve(hit.value as T)
  }
  let promise!: Promise<T>
  promise = Promise.resolve()
    .then(loader)
    .then((value) => {
      sharedValues.set(key, { value, expiresAt: Date.now() + ttlMs })
      return value
    })
    .finally(() => {
      if (sharedInflight.get(key) === promise) sharedInflight.delete(key)
    })
  sharedInflight.set(key, promise)
  return promise
}

export function resetWidgetApiCache(): void {
  sharedValues.clear()
  sharedInflight.clear()
  avatarCache.clear()
  avatarPending.clear()
  avatarInflight = null
}

function safeAvatarUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  return isSafeAvatarUrl(value) ? value : null
}

function mapHistoryItem(item: NonNullable<HistoryResponse['history']>[number]): WidgetHistoryMessage {
  const jid = String(item.jid ?? '')
  return {
    jid,
    replyJid: item.replyJid ? String(item.replyJid) : undefined,
    from: String(item.from ?? item.contact ?? ''),
    text: String(item.message ?? item.text ?? ''),
    timestamp: Number(item.timestamp ?? 0),
    direction: normalizeDirection(item.direction),
    isGroup: Boolean(item.isGroup || jid.endsWith('@g.us')),
    groupName: item.groupName ? String(item.groupName) : null,
    profilePicUrl: safeAvatarUrl(item.profilePicUrl),
    hasMedia: Boolean(item.imageDataUri)
  } satisfies WidgetHistoryMessage
}
/**
 * Loads recent history through the existing command channel.
 * Field mapping mirrors the main page (`Message.from`, `profilePicUrl`)
 * so widgets show the same contact names and photos as the extension.
 */
export async function fetchRecentHistory(
  limit = 20,
  options?: WidgetFetchOptions
): Promise<WidgetHistoryMessage[]> {
  return sharedLoad(`recent_history:${limit}`, WIDGET_SHARED_TTL_MS, options, async () => {
    const res = await api.post(COMMAND_PATH, {
      toolName: 'get_history',
      args: {}
    })
    const data = (res as any)?.data ?? res
    const history = (data?.history ?? []) as NonNullable<HistoryResponse['history']>
    return history
      .map((item) => mapHistoryItem(item))
      .filter((item) => item.jid !== '')
      .sort((a, b) => compareWidgetTs(a.timestamp, b.timestamp))
      .slice(0, limit)
  })
}

/**
 * Loads what the extension page shows: local cache first, merged with the
 * live server history. A stale or empty server answer never wipes what the
 * page already displayed. Throws only when both sources are unavailable.
 */
export async function fetchWidgetHistory(
  limit = 20,
  options?: WidgetFetchOptions
): Promise<WidgetHistoryMessage[]> {
  const cached = readCachedWidgetHistory()
  let server: WidgetHistoryMessage[]
  try {
    server = await fetchRecentHistory(50, options)
  } catch (err) {
    if (cached.length === 0) throw err
    server = []
  }
  const deletedNames = getDeletedNamesMap()
  // Extension-owned ledger: deleted conversations stay out of the widgets even
  // when a WhatsApp history re-sync returns their old messages again.
  const ledger = loadRecentConversations()
  const clean = (list: WidgetHistoryMessage[]) =>
    list
      .filter((m) => !isDeletedByName(m, deletedNames))
      .filter((m) => !isMessageHiddenByLedger(ledger, m))
  return mergeHistoryWithServer(clean(cached), clean(server))
    .sort((a, b) => compareWidgetTs(a.timestamp, b.timestamp))
    .slice(0, limit)
}

/**
 * Resolves the label shown next to the avatar, using the same precedence
 * as the conversation list: push name, group name, phone, generic label.
 * A raw JID is never returned for display.
 */
export function resolveWidgetLabel(
  message: Pick<WidgetHistoryMessage, 'from' | 'jid' | 'isGroup' | 'groupName'>,
  unknownLabel: string,
  groupsLabel: string
): string {
  const from = message.from.trim()
  if (from !== '') return from
  if (message.isGroup) return message.groupName || groupsLabel
  const user = message.jid.split('@')[0] || ''
  const digits = user.split(':')[0].replace(/\D/g, '')
  if (digits !== '' && !message.jid.endsWith('@lid')) return `+${digits}`
  return unknownLabel
}

/**
 * Groups messages by conversation (unifying @lid / @s.whatsapp.net variants
 * of the same 1:1 chat) and returns the latest message of each group,
 * newest groups first.
 */
export function groupLatestByConversation(
  messages: WidgetHistoryMessage[],
  limit: number
): WidgetHistoryMessage[] {
  const latestByKey = new Map<string, WidgetHistoryMessage>()
  for (const message of messages) {
    const key = resolveUnreadJid(message)
    if (key === '') continue
    const current = latestByKey.get(key)
    if (!current || message.timestamp >= current.timestamp) {
      latestByKey.set(key, message)
    }
  }
  return [...latestByKey.values()].sort((a, b) => compareWidgetTs(a.timestamp, b.timestamp)).slice(0, limit)
}

/**
 * Maps a realtime worker event payload to a widget message, using the same
 * fields the main page consumes (`contact`, `contactJid`, `message`,
 * `contactAvatar`). Lets widgets display arrivals immediately, even when
 * the server history answer is stale or empty. Returns null when the
 * payload carries nothing renderable (e.g. `message_sent` has no text).
 */
export function mapEventToWidgetMessage(
  eventType: string,
  data: ExtensionEventData | null | undefined
): WidgetHistoryMessage | null {
  if (!data || typeof data !== 'object') return null
  if (eventType === 'message_sent') return null
  const jid = String(data.contactJid || data.senderJid || data.contact || '')
  if (!jid.includes('@')) return null
  const text = String(data.message ?? data.text ?? '')
  const hasMedia = Boolean(data.audio || data.image || data.document || data.video)
  if (text === '' && !hasMedia) return null
  const isGroup = Boolean(data.isGroup)
  return {
    jid,
    replyJid: jid,
    from: String((isGroup ? data.senderName || data.contact : data.contact || data.senderName) || ''),
    text,
    timestamp: toUnixSeconds(data.timestamp),
    direction: 'incoming',
    isGroup,
    groupName: data.groupName ? String(data.groupName) : null,
    profilePicUrl: safeAvatarUrl(data.contactAvatar),
    hasMedia
  }
}

/**
 * Fetches avatar URLs for conversations without a photo yet,
 * using the same `get_avatars` tool as the main page.
 */
const avatarCache = new Map<string, { url: string; expiresAt: number }>()
const avatarPending = new Set<string>()
let avatarInflight: Promise<void> | null = null

async function fetchAvatarsRemote(jids: string[]): Promise<Record<string, string>> {
  const res = await api.post(COMMAND_PATH, {
    toolName: 'get_avatars',
    args: { jids }
  })
  const data = (res.data ?? res) as { avatars?: Record<string, unknown> }
  const avatars = data?.avatars
  if (!avatars || typeof avatars !== 'object') return {}
  const result: Record<string, string> = {}
  for (const [jid, url] of Object.entries(avatars)) {
    if (typeof url === 'string' && isSafeAvatarUrl(url)) result[jid] = url
  }
  return result
}

export async function fetchAvatars(
  jids: string[],
  options?: WidgetFetchOptions
): Promise<Record<string, string>> {
  const unique = [...new Set(jids.filter((jid) => typeof jid === 'string' && jid.includes('@')))]
  if (unique.length === 0) return {}
  const now = Date.now()
  const need = unique.filter((jid) => {
    if (options?.force) return true
    const hit = avatarCache.get(jid)
    return !hit || hit.expiresAt <= now
  })
  if (need.length > 0) {
    for (const jid of need) avatarPending.add(jid)
    if (!avatarInflight) {
      avatarInflight = Promise.resolve()
        .then(async () => {
          while (avatarPending.size > 0) {
            const batch = [...avatarPending]
            avatarPending.clear()
            const avatars: Record<string, string> = await fetchAvatarsRemote(batch).catch(
              (): Record<string, string> => ({})
            )
            const expiresAt = Date.now() + WIDGET_SHARED_TTL_MS
            for (const jid of batch) {
              const url = avatars[jid]
              if (typeof url === 'string' && isSafeAvatarUrl(url)) {
                avatarCache.set(jid, { url, expiresAt })
              }
            }
          }
        })
        .finally(() => {
          avatarInflight = null
        })
    }
    await avatarInflight
  }
  const result: Record<string, string> = {}
  for (const jid of unique) {
    const hit = avatarCache.get(jid)
    if (hit && hit.url) result[jid] = hit.url
  }
  return result
}

export async function fetchConnection(
  options?: WidgetFetchOptions
): Promise<{ connected: boolean; totalMessages: number }> {
  return sharedLoad('connection', WIDGET_SHARED_TTL_MS, options, async () => {
    const res = await api.post(COMMAND_PATH, {
      toolName: 'get_stats',
      args: {}
    })
    const data = (res as any)?.data ?? res
    const stats = data as StatsResponse
    return {
      connected: Boolean((stats as any)?.connected ?? true),
      totalMessages: Number((stats as any)?.totalMessages ?? 0)
    }
  })
}
