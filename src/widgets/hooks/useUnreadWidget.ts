import { useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchAvatars,
  fetchConnection,
  fetchWidgetHistory,
  groupLatestByConversation,
  WIDGET_HISTORY_POLL_MS,
  type WidgetHistoryMessage
} from '../services/widgetApi'
import { mergeHistoryWithServer } from '../../utils/historySync'
import { translateWidget } from '../unreadCustomization'
import { useWidgetLiveMessages } from './useWidgetLiveMessages'
import { useWidgetLiveSignal } from './useWidgetLiveSignal'
import {
  isChatOpenInOverlay,
  useHistoryOverlayPresence
} from '../../hooks/useHistoryOverlayPresence'

export interface UnreadRow {
  message: WidgetHistoryMessage
  avatar: string | null
}

interface UnreadWidgetState {
  loading: boolean
  connected: boolean
  total: number
  rows: UnreadRow[]
  error: string
}

const initialState: UnreadWidgetState = {
  loading: true,
  connected: true,
  total: 0,
  rows: [],
  error: ''
}

/**
 * Loads connection status plus the latest message of each conversation,
 * enriching rows with avatar URLs like the conversation list does.
 * Always live, even in edit mode.
 */
export function useUnreadWidget(limit = 3): UnreadWidgetState {
  const [state, setState] = useState<UnreadWidgetState>(initialState)
  const liveSignal = useWidgetLiveSignal()
  const liveMessages = useWidgetLiveMessages()
  const liveMessagesRef = useRef(liveMessages)
  liveMessagesRef.current = liveMessages
  // Conversa com chat aberto já está sendo vista ao vivo: fora do NOVA.
  const openOverlayJids = useHistoryOverlayPresence()

  useEffect(() => {
    let cancelled = false
    let requestSeq = 0

    async function load(force: boolean): Promise<void> {
      const seq = ++requestSeq
      try {
        const [connection, history] = await Promise.all([
          fetchConnection({ force }),
          fetchWidgetHistory(20, { force })
        ])
        if (cancelled || seq !== requestSeq) return
        const effective = mergeHistoryWithServer(liveMessagesRef.current, history)
        const latest = groupLatestByConversation(effective, limit)
        const missing = latest.filter((item) => !item.profilePicUrl).map((item) => item.jid)
        const avatars = await fetchAvatars(missing, { force }).catch((): Record<string, string> => ({}))
        if (cancelled || seq !== requestSeq) return
        setState({
          loading: false,
          connected: connection.connected,
          total: connection.totalMessages,
          rows: latest.map((message) => ({
            message,
            avatar: message.profilePicUrl ?? avatars[message.jid] ?? null
          })),
          error: ''
        })
      } catch (err) {
        if (cancelled || seq !== requestSeq) return
        console.error('[whatsapp/unread-widget] load failed:', err)
        setState((prev) => ({
          ...prev,
          loading: false,
          error: translateWidget('widget.loadFailed')
        }))
      }
    }

    void load(true)
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void load(false)
    }, WIDGET_HISTORY_POLL_MS)
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void load(true)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      cancelled = true
      clearInterval(timer)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }, [liveSignal, limit])

  // Reativo à abertura/fechamento do chat, sem novo fetch: a conversa aberta
  // está sendo vista ao vivo e não entra no NOVA.
  const visibleRows = useMemo(
    () => state.rows.filter(({ message }) => !isChatOpenInOverlay(openOverlayJids, message.jid)),
    [state.rows, openOverlayJids]
  )

  return { ...state, rows: visibleRows }
}
