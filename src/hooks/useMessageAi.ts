import { useCallback, useEffect, useRef, useState } from 'react'
import {
  generateMessageRevision,
  getMessageAiActionInstruction,
  type MessageAiActionId,
  type MessageAiContext
} from '../services/messageAi'
import { resolveSdkSurfaces } from '../services/sdkSurfaces'

export interface UseMessageAiOptions extends Omit<MessageAiContext, 'draft'> {
  draft: string
  /** Closes and cancels pending requests when the chat/recipient changes. */
  resetKey?: string
}

export interface MessageAiResult {
  original: string
  suggestion: string
  instruction: string
  actionId?: MessageAiActionId
}

export interface MessageAiController {
  open: boolean
  loading: boolean
  result: MessageAiResult | null
  error: boolean
  instruction: string
  setInstruction: (value: string) => void
  openPanel: () => void
  closePanel: () => void
  runAction: (actionId: MessageAiActionId) => void
  runInstruction: (instruction: string) => void
  retry: () => void
  apply: () => { previous: string; next: string } | null
}

export function useMessageAi(options: UseMessageAiOptions): MessageAiController {
  const { draft, resetKey, contactName, isGroup, history, language } = options
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<MessageAiResult | null>(null)
  const [error, setError] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [lastRequest, setLastRequest] = useState<{
    instruction: string
    actionId?: MessageAiActionId
  } | null>(null)

  const generationRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const skipResetRef = useRef(true)

  const cancelPending = useCallback((): number => {
    generationRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    return generationRef.current
  }, [])

  const closePanel = useCallback(() => {
    cancelPending()
    setOpen(false)
    setLoading(false)
    setResult(null)
    setError(false)
    setInstruction('')
    setLastRequest(null)
  }, [cancelPending])

  // Any draft or chat change makes an open suggestion stale; cancel and close
  // so the user never applies a rewrite from a different text.
  useEffect(() => {
    if (skipResetRef.current) {
      skipResetRef.current = false
      return
    }
    closePanel()
  }, [draft, resetKey, closePanel])

  useEffect(() => {
    return () => {
      generationRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const run = useCallback(
    (instructionText: string, actionId?: MessageAiActionId) => {
      const original = draft
      const cleanInstruction = instructionText.trim()
      if (!original.trim() || !cleanInstruction) return

      const generation = cancelPending()
      const controller = new AbortController()
      abortRef.current = controller
      setOpen(true)
      setLoading(true)
      setResult(null)
      setError(false)
      setLastRequest({ instruction: cleanInstruction, actionId })

      const { llm, api } = resolveSdkSurfaces()
      generateMessageRevision(
        llm,
        { draft: original, contactName, isGroup, history, language },
        cleanInstruction,
        { api, signal: controller.signal }
      )
        .then((suggestion) => {
          if (generation !== generationRef.current) return
          abortRef.current = null
          setResult({ original, suggestion, instruction: cleanInstruction, actionId })
          setLoading(false)
        })
        .catch((err) => {
          if (generation !== generationRef.current) return
          if (controller.signal.aborted) return
          abortRef.current = null
          console.warn('[messageAi] failed:', err)
          setError(true)
          setLoading(false)
        })
    },
    [draft, contactName, isGroup, history, language, cancelPending]
  )

  const openPanel = useCallback(() => {
    setOpen(true)
    setError(false)
  }, [])

  const runAction = useCallback(
    (actionId: MessageAiActionId) => {
      run(getMessageAiActionInstruction(actionId), actionId)
    },
    [run]
  )

  const runInstruction = useCallback(
    (value: string) => {
      run(value)
    },
    [run]
  )

  const retry = useCallback(() => {
    if (!lastRequest) return
    run(lastRequest.instruction, lastRequest.actionId)
  }, [lastRequest, run])

  const apply = useCallback(() => {
    if (!result || !result.suggestion.trim()) return null
    const applied = { previous: result.original, next: result.suggestion }
    closePanel()
    return applied
  }, [result, closePanel])

  return {
    open,
    loading,
    result,
    error,
    instruction,
    setInstruction,
    openPanel,
    closePanel,
    runAction,
    runInstruction,
    retry,
    apply
  }
}
