import { useCallback, useEffect, useRef, useState } from 'react'
import sdk from 'momai:sdk'
import { isSameChat } from '../utils/chatJid'
import { EXTENSION_ID } from '../services/api'
import { hydrateUiValue, readUiValue, removeUiValue, writeUiValue } from '../utils/uiStorage'
import { UI_STORAGE_KEYS } from '../utils/uiStorageKeys'

function loadStored(): string[] {
  const parsed = readUiValue<unknown>(UI_STORAGE_KEYS.unreadJids, [])
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
}

function clearSidebarBadge(): void {
  try {
    ;(sdk as any)?.badge?.clear?.(EXTENSION_ID)
  } catch {}
}

/**
 * Tracks conversations with unseen incoming messages.
 * Persisted through the SDK UI storage contract so the "nova" badge survives
 * reloads. The sidebar dot is cleared through the host badge contract once read.
 */
export function useUnreadConversations() {
  const [unreadJids, setUnreadJids] = useState<string[]>(loadStored)
  const mutationRef = useRef(0)

  useEffect(() => {
    const startedAtMutation = mutationRef.current
    let cancelled = false
    void hydrateUiValue<unknown>(UI_STORAGE_KEYS.unreadJids, []).then((stored) => {
      if (cancelled || mutationRef.current !== startedAtMutation) return
      const next = Array.isArray(stored)
        ? stored.filter((v): v is string => typeof v === 'string')
        : []
      setUnreadJids((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next))
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (unreadJids.length === 0) {
      clearSidebarBadge()
    }
  }, [unreadJids])

  const markUnread = useCallback((jid: string) => {
    if (!jid || typeof jid !== 'string' || !jid.includes('@')) return
    mutationRef.current += 1
    setUnreadJids((prev) => {
      if (prev.includes(jid)) return prev
      const next = [...prev, jid]
      writeUiValue(UI_STORAGE_KEYS.unreadJids, next)
      return next
    })
  }, [])

  const markRead = useCallback((jid: string) => {
    if (!jid) return
    mutationRef.current += 1
    setUnreadJids((prev) => {
      if (!prev.some((item) => isSameChat(item, jid))) return prev
      const next = prev.filter((item) => !isSameChat(item, jid))
      writeUiValue(UI_STORAGE_KEYS.unreadJids, next)
      return next
    })
  }, [])

  const clearUnread = useCallback(() => {
    mutationRef.current += 1
    setUnreadJids([])
    removeUiValue(UI_STORAGE_KEYS.unreadJids)
    clearSidebarBadge()
  }, [])

  const isUnread = useCallback(
    (jid: string) => unreadJids.some((item) => isSameChat(item, jid)),
    [unreadJids]
  )

  return { unreadJids, markUnread, markRead, clearUnread, isUnread }
}
