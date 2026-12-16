import { defineUiKey } from './uiStorage'
import type { RecentConversationsStore } from './recentConversations'

/** Short-lived caches (history/stats/lists) expire instead of being replayed forever. */
const UI_CACHE_TTL_MS = 24 * 60 * 60 * 1000
/** User preferences survive longer but still expire so stale data is not read forever. */
const UI_PREFERENCE_TTL_MS = 90 * 24 * 60 * 60 * 1000

export interface CachedStats {
  totalMessages: number
  monitoredCount: number
  syncedContacts: number
}

export const UI_STORAGE_KEYS = {
  hasSession: defineUiKey<boolean>({
    sdkKey: 'ui_has_session',
    legacyKey: 'momai_whatsapp_has_session',
    parse: (raw) => (raw === 'true' ? true : raw === 'false' ? false : null)
  }),
  cachedStats: defineUiKey<CachedStats>({
    sdkKey: 'ui_cached_stats',
    legacyKey: 'momai_whatsapp_cached_stats',
    ttlMs: UI_CACHE_TTL_MS
  }),
  cachedHistory: defineUiKey<unknown[]>({
    sdkKey: 'ui_cached_history',
    legacyKey: 'momai_whatsapp_cached_history',
    ttlMs: UI_CACHE_TTL_MS
  }),
  cachedContacts: defineUiKey<unknown[]>({
    sdkKey: 'ui_cached_contacts',
    legacyKey: 'momai_whatsapp_cached_contacts',
    ttlMs: UI_CACHE_TTL_MS
  }),
  cachedGroups: defineUiKey<unknown[]>({
    sdkKey: 'ui_cached_groups',
    legacyKey: 'momai_whatsapp_cached_groups',
    ttlMs: UI_CACHE_TTL_MS
  }),
  deletedJids: defineUiKey<string[]>({
    sdkKey: 'ui_deleted_jids',
    legacyKey: 'momai_whatsapp_deleted_jids'
  }),
  deletedNames: defineUiKey<Record<string, number>>({
    sdkKey: 'ui_deleted_names',
    legacyKey: 'momai_whatsapp_deleted_names'
  }),
  pinnedJids: defineUiKey<string[]>({
    sdkKey: 'ui_pinned_jids',
    legacyKey: 'momai_whatsapp_pinned_jids'
  }),
  starredJids: defineUiKey<string[]>({
    sdkKey: 'ui_starred_jids',
    legacyKey: 'momai_whatsapp_starred_jids'
  }),
  unreadJids: defineUiKey<string[]>({
    sdkKey: 'ui_unread_jids',
    legacyKey: 'momai_whatsapp_unread_jids',
    ttlMs: UI_CACHE_TTL_MS
  }),
  recentConversations: defineUiKey<RecentConversationsStore | null>({
    sdkKey: 'ui_recent_conversations',
    legacyKey: 'momai_whatsapp_recent_conversations_v1',
    ttlMs: UI_PREFERENCE_TTL_MS
  }),
  recentEmojis: defineUiKey<string[]>({
    sdkKey: 'ui_recent_emojis',
    legacyKey: 'momai_whatsapp_recent_emojis',
    ttlMs: UI_PREFERENCE_TTL_MS
  }),
  recentStickers: defineUiKey<string[]>({
    sdkKey: 'ui_recent_stickers',
    legacyKey: 'momai_whatsapp_recent_stickers',
    ttlMs: UI_PREFERENCE_TTL_MS
  }),
  favoriteStickers: defineUiKey<string[]>({
    sdkKey: 'ui_favorite_stickers',
    legacyKey: 'momai_whatsapp_favorite_stickers',
    ttlMs: UI_PREFERENCE_TTL_MS
  }),
  recentReactions: defineUiKey<string[]>({
    sdkKey: 'ui_recent_reactions',
    legacyKey: 'momai_whatsapp_recent_reactions',
    ttlMs: UI_PREFERENCE_TTL_MS
  }),
  historyOverlayPresence: defineUiKey<{ jid?: string; at?: number } | null>({
    sdkKey: 'ui_history_overlay_presence',
    legacyKey: 'momai_wa_history_overlay_open',
    ttlMs: 15 * 1000
  })
} as const

/** Account-scoped keys wiped by the single disconnect/logged-out cleanup routine. */
export const SESSION_CLEANUP_KEYS = [
  UI_STORAGE_KEYS.hasSession,
  UI_STORAGE_KEYS.cachedStats,
  UI_STORAGE_KEYS.cachedHistory,
  UI_STORAGE_KEYS.cachedContacts,
  UI_STORAGE_KEYS.cachedGroups,
  UI_STORAGE_KEYS.deletedJids,
  UI_STORAGE_KEYS.deletedNames,
  UI_STORAGE_KEYS.pinnedJids,
  UI_STORAGE_KEYS.starredJids,
  UI_STORAGE_KEYS.unreadJids,
  UI_STORAGE_KEYS.recentConversations,
  UI_STORAGE_KEYS.historyOverlayPresence
] as const
