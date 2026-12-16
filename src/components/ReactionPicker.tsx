import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  MagnifyingGlassIcon,
  XMarkIcon,
  ClockIcon
} from '@heroicons/react/24/outline'
import sdk from 'momai:sdk'
import { EMOJI_CATEGORIES, isFlagEmoji, getEmojiTwemojiUrl } from '../data/emojis'
import { useI18n } from '../hooks/useI18n'
import { hydrateUiValue, readUiValue, writeUiValue } from '../utils/uiStorage'
import { UI_STORAGE_KEYS } from '../utils/uiStorageKeys'
import { renderCategoryIcon } from './EmojiCategoryIcon'

/**
 * Portal target for the picker: the host overlay root when available so the
 * popup follows host transforms/scaling, falling back to `document.body`.
 */
function resolveOverlayRoot(): HTMLElement {
  try {
    const root = (sdk as any)?.ui?.overlayRoot?.()
    if (root instanceof Element) return root as HTMLElement
  } catch {}
  return document.body
}

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏']

const sanitizeReactions = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

export interface ReactionPickerProps {
  x: number
  y: number
  currentReaction?: string
  onSelectReaction: (emoji: string) => void
  onClose: () => void
}

export default function ReactionPicker({
  x,
  y,
  currentReaction,
  onSelectReaction,
  onClose
}: ReactionPickerProps): React.ReactElement | null {
  const { t } = useI18n()
  const categoryLabel = (id: string, fallback: string): string => {
    const key = 'media.category_' + id
    const value = t(key)
    return value === key ? fallback : value
  }
  const containerRef = useRef<HTMLDivElement>(null)
  const portalRoot = useMemo(() => resolveOverlayRoot(), [])

  const [showExtended, setShowExtended] = useState(false)
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('smileys')
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() =>
    sanitizeReactions(readUiValue<unknown>(UI_STORAGE_KEYS.recentReactions, []))
  )
  const [pos, setPos] = useState({ top: y, left: x })

  useEffect(() => {
    let cancelled = false
    void hydrateUiValue<unknown>(UI_STORAGE_KEYS.recentReactions, []).then((saved) => {
      if (cancelled) return
      const list = sanitizeReactions(saved)
      if (list.length > 0) setRecentEmojis(list)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Dialog focus management: focus the picker on open and restore focus to
  // the invoking control on close.
  useEffect(() => {
    const previouslyFocused = document.activeElement
    containerRef.current?.focus({ preventScroll: true })
    return () => {
      if (previouslyFocused instanceof HTMLElement && document.contains(previouslyFocused)) {
        previouslyFocused.focus({ preventScroll: true })
      }
    }
  }, [])

  const handleSelect = (emoji: string) => {
    const nextRecent = [emoji, ...recentEmojis.filter((e) => e !== emoji)].slice(0, 24)
    setRecentEmojis(nextRecent)
    writeUiValue(UI_STORAGE_KEYS.recentReactions, nextRecent)
    onSelectReaction(emoji)
  }

  useLayoutEffect(() => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const padding = 12

    let adjustedX = x
    let adjustedY = y

    if (showExtended) {
      adjustedX = Math.max(padding, Math.min(x - 140, window.innerWidth - 340 - padding))
      adjustedY = Math.max(padding, Math.min(y - 180, window.innerHeight - 380 - padding))
    } else {
      if (adjustedX + rect.width > window.innerWidth - padding) {
        adjustedX = Math.max(padding, window.innerWidth - rect.width - padding)
      }
      if (adjustedX < padding) {
        adjustedX = padding
      }
      if (adjustedY < padding) {
        adjustedY = padding + 40
      } else if (adjustedY + rect.height > window.innerHeight - padding) {
        adjustedY = Math.max(padding, window.innerHeight - rect.height - padding)
      }
    }

    setPos({ top: adjustedY, left: adjustedX })
  }, [x, y, showExtended])

  useEffect(() => {
    let active = true

    const handleClickOutside = (event: MouseEvent) => {
      if (!active) return
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        onClose()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }

    const timer = setTimeout(() => {
      if (!active) return
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('contextmenu', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }, 50)

    return () => {
      active = false
      clearTimeout(timer)
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('contextmenu', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  const filteredEmojis = useMemo(() => {
    if (!search.trim()) return null
    const q = search.toLowerCase().trim()
    const results: { emoji: string; name: string }[] = []
    for (const cat of EMOJI_CATEGORIES) {
      for (const item of cat.emojis) {
        if (
          item.name.toLowerCase().includes(q) ||
          item.keywords.some((k) => k.toLowerCase().includes(q))
        ) {
          results.push(item)
        }
      }
    }
    return results
  }, [search])

  // Only the active category is mounted (UI-16): switching categories swaps
  // the rendered grid instead of scrolling a full-catalog DOM tree.
  const scrollToCategory = (catId: string) => {
    setActiveCategory(catId)
    setSearch('')
  }

  const content = (
    <div
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label="Reações"
      className={`fixed z-[9999] select-none flex flex-col bg-card/95 backdrop-blur-md border border-border/80 shadow-2xl animate-in fade-in zoom-in-95 duration-100 ${
        showExtended ? 'w-[340px] h-[380px] rounded-2xl p-2.5 overflow-hidden' : 'p-1.5 rounded-full'
      }`}
      style={{
        top: `${pos.top}px`,
        left: `${pos.left}px`,
        WebkitAppRegion: 'no-drag'
      } as React.CSSProperties}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Barra de Reações Rápidas */}
      <div className="flex items-center gap-1 justify-between shrink-0">
        <div className="flex items-center gap-1">
          {QUICK_REACTIONS.map((emoji) => {
            const isSelected = currentReaction === emoji
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => handleSelect(emoji)}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-xl cursor-pointer hover:scale-125 active:scale-95 transition-all duration-150 ${
                  isSelected ? 'bg-accent/20 ring-1 ring-accent' : 'hover:bg-card-hover'
                }`}
                title={emoji}
                aria-label={emoji}
              >
                {emoji}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={() => setShowExtended((prev) => !prev)}
          aria-expanded={showExtended}
          className={`w-7 h-7 rounded-full flex items-center justify-center text-text-muted hover:text-text hover:bg-card-hover transition-colors cursor-pointer ml-1 ${
            showExtended ? 'bg-card-hover text-accent' : ''
          }`}
          title={showExtended ? t('reaction.less') : t('reaction.more')}
          aria-label={showExtended ? t('reaction.less') : t('reaction.more')}
        >
          {showExtended ? (
            <XMarkIcon className="w-4 h-4" />
          ) : (
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          )}
        </button>
      </div>

      {/* Painel Estendido Estilo MediaPicker */}
      {showExtended && (
        <div className="flex flex-col flex-1 min-h-0 pt-2 border-t border-border/40 mt-2">
          {/* Campo de Busca */}
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-input border border-border/50 focus-within:border-accent/60 text-xs shrink-0 mb-1.5">
            <MagnifyingGlassIcon className="w-3.5 h-3.5 text-text-muted shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('media.search_emoji')}
              className="w-full bg-transparent text-text placeholder:text-text-muted/60 focus:outline-none text-xs"
              autoFocus
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-text-muted hover:text-text"
              >
                <XMarkIcon className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Categorias */}
          {!search && (
            <div className="flex items-center justify-between gap-1 pb-1.5 overflow-x-auto custom-scrollbar shrink-0 border-b border-border/30 mb-1">
              {recentEmojis.length > 0 && (
                <button
                  type="button"
                  onClick={() => scrollToCategory('recent')}
                  className={`p-1.5 rounded-lg text-sm hover:bg-input transition-all cursor-pointer ${
                    activeCategory === 'recent' ? 'text-accent border-b-2 border-accent' : 'text-text-muted'
                  }`}
                  title={t('media.recents')}
                  aria-label={t('media.recents')}
                  aria-current={activeCategory === 'recent' ? 'true' : undefined}
                >
                  <ClockIcon className="w-3.5 h-3.5" />
                </button>
              )}
              {EMOJI_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => scrollToCategory(cat.id)}
                  className={`p-1 rounded-lg hover:bg-input transition-all cursor-pointer ${
                    activeCategory === cat.id ? 'text-accent border-b-2 border-accent' : 'text-text-muted hover:text-text'
                  }`}
                  title={categoryLabel(cat.id, cat.name)}
                  aria-label={categoryLabel(cat.id, cat.name)}
                  aria-current={activeCategory === cat.id ? 'true' : undefined}
                >
                  {renderCategoryIcon(cat.id)}
                </button>
              ))}
            </div>
          )}

          {/* Grid de Emojis */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar pr-0.5 space-y-2.5">
            {filteredEmojis ? (
              <div>
                <p className="text-[10px] font-semibold text-text-muted mb-1 px-1">
                  {t('media.search_results', { count: filteredEmojis.length })}
                </p>
                {filteredEmojis.length === 0 ? (
                  <p className="text-xs text-text-muted/70 py-6 text-center">
                    {t('media.no_emoji', { query: search })}
                  </p>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: '3px' }}>
                    {filteredEmojis.map((item, idx) => (
                      <button
                        key={`${item.emoji}-${idx}`}
                        type="button"
                        onClick={() => handleSelect(item.emoji)}
                        className="w-8 h-8 flex items-center justify-center text-lg rounded-lg hover:bg-input transition-transform hover:scale-125 cursor-pointer"
                        title={item.name}
                        aria-label={item.name}
                        style={{ contentVisibility: 'auto' } as React.CSSProperties}
                      >
                        {isFlagEmoji(item.emoji) ? (
                          <img
                            src={getEmojiTwemojiUrl(item.emoji)}
                            alt={item.name}
                            className="w-5 h-5 object-contain pointer-events-none"
                            loading="lazy"
                          />
                        ) : (
                          item.emoji
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                {recentEmojis.length > 0 && activeCategory === 'recent' && (
                  <div>
                    <p className="text-[10px] font-semibold text-text-muted mb-1 px-1 flex items-center gap-1">
                      <ClockIcon className="w-3 h-3 text-text-muted" />
                      {t('media.recents')}
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: '3px' }}>
                      {recentEmojis.map((emoji, idx) => (
                        <button
                          key={`${emoji}-${idx}`}
                          type="button"
                          onClick={() => handleSelect(emoji)}
                          className="w-8 h-8 flex items-center justify-center text-lg rounded-lg hover:bg-input transition-transform hover:scale-125 cursor-pointer"
                        >
                          {isFlagEmoji(emoji) ? (
                            <img
                              src={getEmojiTwemojiUrl(emoji)}
                              alt="flag"
                              className="w-5 h-5 object-contain pointer-events-none"
                              loading="lazy"
                            />
                          ) : (
                            emoji
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {EMOJI_CATEGORIES.filter((cat) => cat.id === activeCategory).map((cat) => (
                  <div key={cat.id}>
                    <p className="text-[10px] font-semibold text-text-muted mb-1 px-1">
                      {categoryLabel(cat.id, cat.name)}
                    </p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, minmax(0, 1fr))', gap: '3px' }}>
                      {cat.emojis.map((item, idx) => (
                        <button
                          key={`${item.emoji}-${idx}`}
                          type="button"
                          onClick={() => handleSelect(item.emoji)}
                          className="w-8 h-8 flex items-center justify-center text-lg rounded-lg hover:bg-input transition-transform hover:scale-125 cursor-pointer"
                          title={item.name}
                          aria-label={item.name}
                        >
                          {isFlagEmoji(item.emoji) ? (
                            <img
                              src={getEmojiTwemojiUrl(item.emoji)}
                              alt={item.name}
                              className="w-5 h-5 object-contain pointer-events-none"
                              loading="lazy"
                            />
                          ) : (
                            item.emoji
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )

  return createPortal(content, portalRoot)
}
