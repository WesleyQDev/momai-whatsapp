import { useEffect, useRef, useState } from 'react'
import {
  fetchAvatars,
  fetchWidgetHistory,
  WIDGET_HISTORY_POLL_MS,
  type WidgetHistoryMessage
} from '../services/widgetApi'
import { mergeHistoryWithServer } from '../../utils/historySync'
import { translateWidget } from '../unreadCustomization'
import { useWidgetLiveMessages } from './useWidgetLiveMessages'
import { useWidgetLiveSignal } from './useWidgetLiveSignal'

interface LastMessageState {
  loading: boolean
  error: string
  last: WidgetHistoryMessage | null
  avatar: string | null
}

/**
 * Loads the single most recent message with its sender photo,
 * mirroring the conversation list resolution.
 */
export function useLastMessageWidget(): LastMessageState {
  const [state, setState] = useState<LastMessageState>({
    loading: true,
    error: '',
    last: null,
    avatar: null
  })
  const liveSignal = useWidgetLiveSignal()
  const liveMessages = useWidgetLiveMessages()
  const liveMessagesRef = useRef(liveMessages)
  liveMessagesRef.current = liveMessages

  useEffect(() => {
    let cancelled = false
    let requestSeq = 0

    async function load(force: boolean): Promise<void> {
      const seq = ++requestSeq
      try {
        const items = await fetchWidgetHistory(5, { force })
        if (cancelled || seq !== requestSeq) return
        const effective = mergeHistoryWithServer(liveMessagesRef.current, items)
        const last = effective[0] ?? null
        let avatar: string | null = last?.profilePicUrl ?? null
        if (last && !avatar) {
          const avatars = await fetchAvatars([last.jid], { force }).catch(
            (): Record<string, string> => ({})
          )
          avatar = avatars[last.jid] ?? null
        }
        if (cancelled || seq !== requestSeq) return
        setState({ loading: false, error: '', last, avatar })
      } catch (err) {
        if (cancelled || seq !== requestSeq) return
        console.error('[whatsapp/last-message-widget] load failed:', err)
        setState({
          loading: false,
          error: translateWidget('widget.loadFailed'),
          last: null,
          avatar: null
        })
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
  }, [liveSignal])

  return state
}
