import { useEffect, useMemo, useRef } from 'react'
import {
  MESSAGE_AI_ACTION_IDS,
  type MessageAiActionId
} from '../services/messageAi'
import {
  diffText,
  hasTextChanges,
  segmentsForAfter,
  segmentsForBefore,
  type TextDiffSegment
} from '../utils/textDiff'
import type { MessageAiResult } from '../hooks/useMessageAi'

type TranslateFn = (key: string, vars?: Record<string, string | number>) => string

export function SparklesGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3z" />
      <path d="M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14z" />
      <path d="M5 14l.6 1.6L7 16l-1.4.4L5 18l-.6-1.6L3 16l1.4-.4L5 14z" />
    </svg>
  )
}

function DiffText({
  segments,
  side
}: {
  segments: TextDiffSegment[]
  side: 'before' | 'after'
}) {
  const visible = side === 'before' ? segmentsForBefore(segments) : segmentsForAfter(segments)
  return (
    <>
      {visible.map((segment, index) => {
        if (segment.kind === 'equal') {
          return <span key={`${segment.kind}-${index}`}>{segment.text}</span>
        }
        if (/^\s+$/.test(segment.text)) {
          return <span key={`${segment.kind}-${index}`}>{segment.text}</span>
        }
        const isRemoved = segment.kind === 'removed'
        return (
          <span
            key={`${segment.kind}-${index}`}
            className="rounded-sm px-0.5"
            style={{
              backgroundColor: isRemoved
                ? 'rgb(var(--error) / 0.14)'
                : 'rgb(var(--success) / 0.14)',
              color: isRemoved ? 'rgb(var(--error))' : 'rgb(var(--success))',
              textDecoration: isRemoved ? 'line-through' : undefined
            }}
          >
            {segment.text}
          </span>
        )
      })}
    </>
  )
}

export interface MessageAiPanelProps {
  open: boolean
  loading: boolean
  result: MessageAiResult | null
  error: boolean
  instruction: string
  draft: string
  t: TranslateFn
  onInstructionChange: (value: string) => void
  onAction: (actionId: MessageAiActionId) => void
  onCustomInstruction: (instruction: string) => void
  onRetry: () => void
  onApply: () => void
  onCancel: () => void
}

export function MessageAiPanel({
  open,
  loading,
  result,
  error,
  instruction,
  draft,
  t,
  onInstructionChange,
  onAction,
  onCustomInstruction,
  onRetry,
  onApply,
  onCancel
}: MessageAiPanelProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const hasDraft = draft.trim().length > 0

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Close only the assistant section; the overlay window stays open.
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (rootRef.current?.contains(target)) return
      if (target.closest?.('[data-ai-assist-toggle="true"]')) return
      onCancel()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('pointerdown', handlePointerDown, true)
    }
  }, [open, onCancel])

  const segments = useMemo(
    () => (result ? diffText(result.original, result.suggestion) : []),
    [result]
  )
  if (!open) return null

  const changed = result ? hasTextChanges(segments) : false
  const showActions = !loading && !result && !error

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label={t('panel.ai_panel_title')}
      className="w-full flex flex-col max-h-[200px] min-h-0 overflow-hidden bg-card/40 border-b border-border/40 animate-in fade-in duration-150"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pt-2 pb-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <SparklesGlyph className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="text-[11px] font-medium text-text-muted truncate">
            {t('panel.ai_panel_title')}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          title={t('panel.ai_close')}
          aria-label={t('panel.ai_close')}
          className="p-0.5 rounded text-text-muted hover:text-text transition-colors cursor-pointer shrink-0"
        >
          <svg
            className="w-3 h-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="px-3 pt-1 pb-2 min-h-0 flex-1 flex flex-col gap-2 overflow-hidden">
        {loading && (
          <div className="flex items-center gap-2 py-1 text-xs text-text-muted" aria-live="polite">
            <div className="w-3.5 h-3.5 rounded-full border-2 border-accent border-t-transparent animate-spin shrink-0" />
            <span>{t('panel.ai_thinking')}</span>
          </div>
        )}

        {!loading && error && (
          <>
            <div className="flex items-start gap-2 rounded-md border border-error/30 bg-error/10 px-2.5 py-1.5 text-[11px] text-error select-text">
              <svg
                className="w-3.5 h-3.5 mt-0.5 shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v5M12 16.5v.01" />
              </svg>
              <span>{t('panel.ai_error')}</span>
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={onCancel}
                className="px-2 py-1 rounded-md text-[11px] font-medium text-text-muted hover:text-text hover:bg-input/70 transition-colors cursor-pointer"
              >
                {t('panel.ai_cancel')}
              </button>
              <button
                type="button"
                onClick={onRetry}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-accent text-card hover:opacity-90 transition-opacity cursor-pointer"
              >
                {t('panel.ai_retry')}
              </button>
            </div>
          </>
        )}

        {!loading && result && (
          <>
            <div className="flex flex-col gap-2 min-h-0 flex-1 overflow-y-auto custom-scrollbar pr-1">
              <div
                className="pl-2"
                style={{ borderLeft: '2px solid rgb(var(--error) / 0.45)' }}
              >
                <p className="text-[10px] font-medium text-text-muted mb-0.5">
                  {t('panel.ai_original')}
                </p>
                <p className="text-xs leading-relaxed text-text/80 whitespace-pre-wrap break-words select-text">
                  <DiffText segments={segments} side="before" />
                </p>
              </div>
              <div
                className="pl-2"
                style={{ borderLeft: '2px solid rgb(var(--success) / 0.55)' }}
              >
                <p className="text-[10px] font-medium text-text-muted mb-0.5">
                  {t('panel.ai_suggestion')}
                </p>
                <p className="text-xs leading-relaxed text-text whitespace-pre-wrap break-words select-text">
                  <DiffText segments={segments} side="after" />
                </p>
              </div>
              {!changed && (
                <p
                  className="text-[11px] font-medium"
                  style={{ color: 'rgb(var(--success))' }}
                >
                  {t('panel.ai_no_changes')}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={onCancel}
                className="px-2 py-1 rounded-md text-[11px] font-medium text-text-muted hover:text-text hover:bg-input/70 transition-colors cursor-pointer"
              >
                {t('panel.ai_cancel')}
              </button>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={onRetry}
                  className="px-2 py-1 rounded-md text-[11px] font-medium text-text-muted hover:text-text hover:bg-input/70 transition-colors cursor-pointer"
                >
                  {t('panel.ai_retry')}
                </button>
                {changed && (
                  <button
                    type="button"
                    onClick={onApply}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-accent text-card hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    {t('panel.ai_apply')}
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {showActions && (
          <>
            {!hasDraft ? (
              <p className="text-[11px] text-text-muted py-0.5">{t('panel.ai_empty_hint')}</p>
            ) : (
              <div
                className="flex flex-wrap gap-1"
                style={{ marginLeft: '-0.375rem', marginRight: '-0.375rem' }}
              >
                {MESSAGE_AI_ACTION_IDS.map((actionId) => (
                  <button
                    key={actionId}
                    type="button"
                    onClick={() => onAction(actionId)}
                    className="px-2 py-1 rounded-md text-[11px] font-medium text-text/80 hover:text-text hover:bg-input/70 transition-colors cursor-pointer"
                  >
                    {t(`panel.ai_action_${actionId}`)}
                  </button>
                ))}
              </div>
            )}

            <form
              className="flex items-center gap-1.5 border-b border-border/50 focus-within:border-accent/60 px-0.5 pb-1 transition-colors"
              onSubmit={(e) => {
                e.preventDefault()
                const value = instruction.trim()
                if (!value || !hasDraft || loading) return
                onCustomInstruction(value)
              }}
            >
              <input
                type="text"
                value={instruction}
                onChange={(e) => onInstructionChange(e.target.value)}
                disabled={!hasDraft || loading}
                placeholder={t('panel.ai_instruction_placeholder')}
                aria-label={t('panel.ai_instruction_placeholder')}
                className="flex-1 min-w-0 bg-transparent text-xs text-text placeholder:text-text-muted/60 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!hasDraft || !instruction.trim() || loading}
                title={t('panel.ai_instruction_send')}
                aria-label={t('panel.ai_instruction_send')}
                className="p-0.5 rounded text-accent hover:text-text disabled:text-text-muted/40 disabled:cursor-default transition-colors cursor-pointer shrink-0"
              >
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
