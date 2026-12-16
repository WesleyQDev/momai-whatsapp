import React, { memo } from 'react'
import type { HistoryLine } from '../types/chat'
import { QuotedMessage } from './QuotedMessage'
import MessageStatusIcon from './MessageStatusIcon'
import {
  MediaThumbnail,
  VideoThumbnail,
  GifThumbnail,
  StickerImg,
  DocumentCard,
  CustomAudioPlayer
} from './MessageMedia'
import { renderTextWithLinks } from '../utils/linkify'
import {
  getChatBubbleClasses,
  getChatBubbleStyle,
  getChatBubbleTimeClasses
} from '../utils/chatBubble'
import {
  formatHistoryTime,
  getOnlyEmojiCount,
  isGifMessage,
  isGifUrl,
  isMediaPlaceholder
} from '../utils/messageDisplay'

export type MessageBubbleVariant = 'history' | 'notification'

export type MessageBubbleProps = {
  line: HistoryLine
  messageKey: string
  domId: string
  variant: MessageBubbleVariant
  locale: string
  t: (key: string, vars?: Record<string, string | number>) => string
  youLabel: string
  contactName: string
  fallbackSenderName: string
  fallbackAudio?: string
  isOutgoing: boolean
  showSenderName?: boolean
  isSameSenderAsPrev?: boolean
  senderDisplayName?: string
  isSelectionMode: boolean
  isSelected: boolean
  isPinned: boolean
  isStarred: boolean
  isHighlighted: boolean
  openingFile: string | null
  findLine: (id: string) => { direction: 'incoming' | 'outgoing'; from?: string } | undefined
  getImageUrl: (filename: string) => string
  getVideoUrl: (filename: string) => string
  getStickerUrl: (filename: string) => string
  getAudioUrl: (filename: string) => string
  resolveGifUrl: (raw: unknown) => string
  onToggleSelect: (key: string) => void
  onReply: (line: HistoryLine) => void
  onOpenMessageMenu: (x: number, y: number, line: HistoryLine) => void
  onOpenReactionPicker: (x: number, y: number, line: HistoryLine) => void
  onOpenImage: (url: string) => void
  onOpenVideo: (url: string) => void
  onOpenSticker: (url: string) => void
  onOpenDocument: (line: HistoryLine) => void
  onScrollToQuote: (quoted?: HistoryLine['quoted']) => void
}

const PinIcon = ({ className }: { className: string }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <line x1="12" y1="17" x2="12" y2="22" />
    <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.89A2 2 0 0 1 15 10.77V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.77a2 2 0 0 1-1.11 1.79l-1.78.89A2 2 0 0 0 5 15.24V17z" />
  </svg>
)

const StarIcon = ({ className }: { className: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
  </svg>
)

const ReactionIcon = () => (
  <svg
    className="w-4 h-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="10" />
    <path d="M8 14s1.5 2 4 2 4-2 4-2" />
    <line x1="9" y1="9" x2="9.01" y2="9" strokeWidth="3" />
    <line x1="15" y1="9" x2="15.01" y2="9" strokeWidth="3" />
  </svg>
)

const ChevronIcon = () => (
  <svg
    className="w-3.5 h-3.5"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="6 9 12 15 18 9" />
  </svg>
)

const SelectCheckIcon = () => (
  <svg
    className="w-3.5 h-3.5"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
)

const StickerPlaceholder = () => (
  <div className="flex items-center gap-1.5 text-xs text-text-muted select-none">
    <span className="text-base" aria-hidden="true">
      🏷️
    </span>
    <span>Figurinha</span>
  </div>
)

function MessageBubbleImpl(props: MessageBubbleProps) {
  const {
    line,
    messageKey,
    domId,
    variant,
    locale,
    t,
    youLabel,
    contactName,
    fallbackSenderName,
    fallbackAudio,
    isOutgoing,
    showSenderName,
    isSameSenderAsPrev,
    senderDisplayName,
    isSelectionMode,
    isSelected,
    isPinned,
    isStarred,
    isHighlighted,
    openingFile,
    findLine,
    getImageUrl,
    getVideoUrl,
    getStickerUrl,
    getAudioUrl,
    resolveGifUrl,
    onToggleSelect,
    onReply,
    onOpenMessageMenu,
    onOpenReactionPicker,
    onOpenImage,
    onOpenVideo,
    onOpenSticker,
    onOpenDocument,
    onScrollToQuote
  } = props

  const isGifMsg = isGifMessage(line)
  const gifStr = typeof line.gif === 'string' ? line.gif : ''
  const gifUrlResolved =
    (gifStr ? resolveGifUrl(gifStr) : '') ||
    (line.video && isGifMsg ? getVideoUrl(line.video) : '') ||
    (line.image && isGifMsg ? getImageUrl(line.image) : '') ||
    (isGifUrl(line.text) ? resolveGifUrl(line.text.trim()) : '')

  const videoUrl = typeof line.video === 'string' ? getVideoUrl(line.video) : ''
  const imageUrl = typeof line.image === 'string' ? getImageUrl(line.image) : ''
  const stickerUrl = typeof line.sticker === 'string' ? getStickerUrl(line.sticker) : ''
  const audioSource =
    line.audio ||
    (variant === 'history' &&
    (line.text === '🎙️ Áudio' || line.text === '🎙️ Audio')
      ? fallbackAudio
      : undefined)
  const audioUrl = audioSource ? getAudioUrl(audioSource) : ''

  const onlyEmojiCount =
    !line.quoted &&
    !line.audio &&
    !line.image &&
    !line.video &&
    !line.document &&
    !line.sticker &&
    !line.gif &&
    !line.isGif
      ? getOnlyEmojiCount(line.text)
      : null
  const isOnlyEmojiMsg = Boolean(onlyEmojiCount !== null)
  const isStickerMsg = Boolean(
    line.sticker && !line.quoted && (!line.text || isMediaPlaceholder(line.text))
  )
  const isPureMedia = Boolean(
    !line.quoted &&
    (isStickerMsg ||
      isOnlyEmojiMsg ||
      (isGifMsg && (!line.text || isMediaPlaceholder(line.text) || isGifUrl(line.text))) ||
      (line.video && (!line.text || isMediaPlaceholder(line.text))) ||
      (line.image && (!line.text || isMediaPlaceholder(line.text))))
  )

  const captionText =
    line.text && !isMediaPlaceholder(line.text) && !isGifUrl(line.text) ? line.text : ''
  const mediaCaptionClass =
    variant === 'history'
      ? 'text-xs whitespace-pre-wrap break-words select-text max-w-full'
      : 'text-sm text-text/90 whitespace-pre-wrap break-words select-text max-w-full'
  const mediaCaptionStyle = { wordBreak: 'break-word', overflowWrap: 'anywhere' } as const

  const renderMediaCaption = () =>
    captionText ? (
      <p className={mediaCaptionClass} style={mediaCaptionStyle}>
        {renderTextWithLinks(captionText, isOutgoing)}
      </p>
    ) : null

  const renderContent = () => {
    if (isGifMsg && gifUrlResolved) {
      return (
        <div
          className={
            variant === 'history'
              ? 'flex flex-col gap-1 max-w-full overflow-hidden'
              : 'mt-1 flex flex-col gap-1 max-w-full overflow-hidden'
          }
        >
          <GifThumbnail
            src={gifUrlResolved}
            alt={captionText || 'GIF'}
            timestampOverlay={variant === 'history' ? timestampOverlayNode : undefined}
            onOpen={() => {
              const isVid =
                gifUrlResolved.endsWith('.mp4') ||
                gifUrlResolved.includes('.mp4?') ||
                gifUrlResolved.includes('/mp4') ||
                gifUrlResolved.startsWith('data:video/')
              if (isVid) onOpenVideo(gifUrlResolved)
              else onOpenImage(gifUrlResolved)
            }}
          />
          {renderMediaCaption()}
        </div>
      )
    }

    if (line.video && videoUrl && !isGifMsg) {
      return (
        <div
          className={
            variant === 'history'
              ? 'flex flex-col gap-1 max-w-full overflow-hidden'
              : 'mt-1 flex flex-col gap-1 max-w-full overflow-hidden'
          }
        >
          <VideoThumbnail
            src={videoUrl}
            alt={line.text && !isMediaPlaceholder(line.text) ? line.text : 'Vídeo'}
            timestampOverlay={variant === 'history' ? timestampOverlayNode : undefined}
            onOpen={() => onOpenVideo(videoUrl)}
          />
          {renderMediaCaption()}
        </div>
      )
    }

    if (line.image && imageUrl && !isGifMsg) {
      return (
        <div
          className={
            variant === 'history'
              ? 'flex flex-col gap-1 max-w-full overflow-hidden'
              : 'mt-1 flex flex-col gap-1 max-w-full overflow-hidden'
          }
        >
          <MediaThumbnail
            src={imageUrl}
            alt={line.text && !isMediaPlaceholder(line.text) ? line.text : 'Foto'}
            timestampOverlay={variant === 'history' ? timestampOverlayNode : undefined}
            onOpen={() => onOpenImage(imageUrl)}
          />
          {renderMediaCaption()}
        </div>
      )
    }

    if (line.sticker && stickerUrl && !isGifMsg) {
      if (variant === 'notification') {
        return (
          <>
            <div className="mt-1 flex items-center">
              <StickerImg src={stickerUrl} onOpen={() => onOpenSticker(stickerUrl)} />
            </div>
            {line.text && !isMediaPlaceholder(line.text) && (
              <p className={mediaCaptionClass} style={mediaCaptionStyle}>
                {renderTextWithLinks(line.text, isOutgoing)}
              </p>
            )}
          </>
        )
      }
      return (
        <div className="flex flex-col items-end gap-0.5 group/sticker">
          <StickerImg src={stickerUrl} onOpen={() => onOpenSticker(stickerUrl)} />
          {bubbleTimeNode}
        </div>
      )
    }

    if (variant === 'history') {
      if (line.text === '[Sticker]') return <StickerPlaceholder />
      if (onlyEmojiCount !== null && line.text) {
        const sizeClass =
          onlyEmojiCount === 1
            ? 'text-5xl sm:text-6xl'
            : onlyEmojiCount === 2
              ? 'text-4xl sm:text-5xl'
              : 'text-3xl sm:text-4xl'
        return (
          <div className="flex flex-col items-end gap-0.5 group/emoji select-none">
            <span
              className={`${sizeClass} select-text leading-none drop-shadow-xs tracking-normal self-center`}
            >
              {line.text.trim()}
            </span>
            {bubbleTimeNode}
          </div>
        )
      }
      if (line.text && !isMediaPlaceholder(line.text)) {
        return (
          <p
            className="text-xs whitespace-pre-wrap break-words select-text leading-relaxed max-w-full"
            style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
          >
            {renderTextWithLinks(line.text, isOutgoing)}
          </p>
        )
      }
      return null
    }

    if (
      !isGifMsg &&
      !(line.video && videoUrl) &&
      !(line.image && imageUrl) &&
      !(line.sticker && stickerUrl) &&
      line.text === '[Sticker]'
    ) {
      return <StickerPlaceholder />
    }
    if (
      !isGifMsg &&
      !(line.video && videoUrl) &&
      !(line.image && imageUrl) &&
      line.text &&
      !isMediaPlaceholder(line.text)
    ) {
      return (
        <p
          className="text-sm text-text/90 mt-1 whitespace-pre-wrap break-words select-text max-w-full"
          style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
        >
          {renderTextWithLinks(line.text, isOutgoing)}
        </p>
      )
    }
    return null
  }

  const timestampOverlayNode =
    variant === 'history' && isPureMedia ? (
      <div className="flex items-center gap-1 shrink-0 select-none">
        {isPinned && (
          <span title={t('page.pin')} className="text-white/80 shrink-0">
            <PinIcon className="w-3 h-3" />
          </span>
        )}
        {isStarred && (
          <span title={t('page.favorite')} className="text-amber-400 shrink-0">
            <StarIcon className="w-3 h-3" />
          </span>
        )}
        <span className="text-[10px] select-none font-normal shrink-0 text-white/95 leading-none">
          {formatHistoryTime(line.timestamp, locale)}
        </span>
        {isOutgoing && <MessageStatusIcon status={line.status} colorClass="text-white/90" />}
      </div>
    ) : undefined

  // For sticker/emoji-only messages the timestamp sits BELOW the media (not
  // over it) and uses the bubble colors.
  const bubbleTimeNode = (
    <div
      className={`flex items-center gap-1 shrink-0 select-none px-1.5 py-0.5 rounded-md text-[10px] font-normal ${
        isOutgoing ? getChatBubbleTimeClasses(true) : 'bg-input/80 border border-border/50 text-text'
      }`}
      style={getChatBubbleStyle(isOutgoing)}
    >
      {isPinned && (
        <span
          title={t('page.pin')}
          className={isOutgoing ? 'opacity-80 shrink-0' : 'text-text-muted shrink-0'}
        >
          <PinIcon className="w-3 h-3" />
        </span>
      )}
      {isStarred && (
        <span title={t('page.favorite')} className="text-highlight shrink-0">
          <StarIcon className="w-3 h-3" />
        </span>
      )}
      <span className={`inline-flex items-center gap-1 ${getChatBubbleTimeClasses(isOutgoing)}`}>
        <span>{formatHistoryTime(line.timestamp, locale)}</span>
        {isOutgoing && (
          <MessageStatusIcon status={line.status} colorClass="text-text-muted" />
        )}
      </span>
    </div>
  )

  const quotedBlock = line.quoted ? (
    <QuotedMessage
      quoted={line.quoted}
      isOutgoing={isOutgoing}
      youLabel={youLabel}
      contactName={contactName}
      findLine={findLine}
      replyLabel={t('page.reply')}
      onOpenQuote={() => onScrollToQuote(line.quoted)}
      getImageUrl={getImageUrl}
    />
  ) : null

  const reactionBadge = line.reactions && line.reactions.length > 0 ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        const rect = e.currentTarget.getBoundingClientRect()
        onOpenReactionPicker(rect.left - 40, rect.top - 52, line)
      }}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-card/95 border border-border/70 shadow-xs text-xs select-none backdrop-blur-xs cursor-pointer hover:scale-105 transition-transform"
      title="Reações"
    >
      {Array.from(new Set(line.reactions.map((r) => r.text)))
        .slice(0, 3)
        .map((emoji, idx) => (
          <span key={idx} className="leading-none text-[12px]">
            {emoji}
          </span>
        ))}
      {line.reactions.length > 1 && (
        <span className="text-[10px] text-text-muted font-medium ml-0.5 leading-none">
          {line.reactions.length}
        </span>
      )}
    </button>
  ) : null

  if (variant === 'notification') {
    const lineSender = line.from || (isOutgoing ? youLabel : fallbackSenderName)
    return (
      <div
        className="group/notifrow flex items-center gap-1.5 w-full shrink-0"
        style={{ contentVisibility: 'auto' } as React.CSSProperties}
      >
        {isSelectionMode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggleSelect(messageKey)
            }}
            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              isSelected
                ? 'bg-accent border-accent text-card'
                : 'border-border/60 bg-input/40 hover:border-accent/60'
            }`}
            aria-label="Selecionar mensagem"
          >
            {isSelected && <SelectCheckIcon />}
          </button>
        )}
        <div
          id={domId}
          onClick={() => {
            if (isSelectionMode) onToggleSelect(messageKey)
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            if (!isSelectionMode) onReply(line)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onOpenMessageMenu(e.clientX, e.clientY, line)
          }}
          data-msg-id={line.id || undefined}
          className={`group/bubble relative min-h-[3.6rem] rounded-lg bg-input/40 border p-2 select-text flex flex-col justify-center min-w-0 overflow-hidden flex-1 transition-all ${
            isSelectionMode ? 'cursor-pointer' : ''
          } ${
            isSelected ? 'ring-2 ring-accent/60 bg-accent/20 border-accent/40' : 'border-border/30'
          }`}
        >
          {!isSelectionMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                const rect = e.currentTarget.getBoundingClientRect()
                onOpenMessageMenu(rect.left, rect.bottom + 4, line)
              }}
              className="opacity-0 pointer-events-none group-hover/notifrow:opacity-100 group-hover/notifrow:pointer-events-auto transition-opacity absolute top-1 right-1 p-0.5 rounded-full z-20 cursor-pointer shadow-xs bg-card/90 hover:bg-card text-text border border-border/50"
              title="Opções da mensagem"
              aria-label="Opções da mensagem"
            >
              <ChevronIcon />
            </button>
          )}
          <div className="flex items-center gap-2 pr-5">
            <span className="text-xs font-medium text-text-muted select-text truncate">
              {lineSender}
            </span>
            {line.timestamp && (
              <span className="text-[10px] text-text-muted ml-auto shrink-0 select-none">
                {formatHistoryTime(line.timestamp, locale)}
              </span>
            )}
          </div>

          {quotedBlock && <div className="mt-1.5">{quotedBlock}</div>}

          {renderContent()}

          {line.document ? (
            <DocumentCard
              file={line.document}
              name={line.documentName || line.document}
              opening={openingFile === line.document}
              onOpen={() => onOpenDocument(line)}
            />
          ) : null}

          {line.audio && audioUrl && <CustomAudioPlayer src={audioUrl} />}
        </div>
        {reactionBadge && <div className="flex justify-start ml-1 mt-1 z-10">{reactionBadge}</div>}
        {!isSelectionMode && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              const rect = e.currentTarget.getBoundingClientRect()
              onOpenReactionPicker(rect.left - 180, rect.top - 54, line)
            }}
            className="opacity-0 pointer-events-none group-hover/notifrow:opacity-100 group-hover/notifrow:pointer-events-auto transition-opacity p-1.5 rounded-full bg-card/85 hover:bg-card text-text-muted hover:text-text border border-border/50 shadow-xs cursor-pointer shrink-0 self-center hover:scale-110 active:scale-95"
            title="Reagir com emoji"
            aria-label="Reagir com emoji"
          >
            <ReactionIcon />
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      className={`group/row relative flex items-center gap-2 w-full ${
        isOutgoing ? 'justify-end' : 'justify-start'
      } ${isSameSenderAsPrev ? 'mt-1' : 'mt-2.5'}`}
      style={{ contentVisibility: 'auto' } as React.CSSProperties}
    >
      {isOutgoing && !isSelectionMode && !isStickerMsg && !isOnlyEmojiMsg && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            const rect = e.currentTarget.getBoundingClientRect()
            onOpenReactionPicker(rect.left - 180, rect.top - 54, line)
          }}
          className="opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto transition-opacity p-1 rounded-full bg-card/90 hover:bg-card text-text-muted hover:text-text border border-border/60 shadow-xs cursor-pointer shrink-0 self-center hover:scale-110 active:scale-95"
          title="Reagir com emoji"
          aria-label="Reagir com emoji"
        >
          <ReactionIcon />
        </button>
      )}
      {isSelectionMode && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect(messageKey)
          }}
          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
            isSelected
              ? 'bg-accent border-accent text-card'
              : 'border-border/60 bg-input/40 hover:border-accent/60'
          }`}
          aria-label="Selecionar mensagem"
        >
          {isSelected && <SelectCheckIcon />}
        </button>
      )}
      <div
        className={`flex flex-col ${
          isOutgoing ? 'items-end self-end' : 'items-start self-start'
        } max-w-[85%] min-w-0`}
        style={{ maxWidth: isSelectionMode ? 'calc(85% - 2rem)' : '85%' }}
      >
        {showSenderName && (
          <span className="text-[11px] font-semibold mb-1 px-1 select-text text-accent truncate max-w-full">
            {senderDisplayName}
          </span>
        )}
        <div
          id={domId}
          onClick={() => {
            if (isSelectionMode) onToggleSelect(messageKey)
          }}
          onDoubleClick={(e) => {
            e.stopPropagation()
            if (!isSelectionMode) onReply(line)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onOpenMessageMenu(e.clientX, e.clientY, line)
          }}
          data-msg-id={line.id || undefined}
          className={`group/bubble relative select-text flex flex-col max-w-full min-w-0 transition-all ${
            isStickerMsg || isOnlyEmojiMsg
              ? 'bg-transparent border-transparent shadow-none p-0 overflow-visible'
              : `rounded-lg shadow-xs border overflow-hidden ${
                  isPureMedia ? 'p-[2px] gap-0' : 'px-2.5 py-1.5 gap-1'
                } ${
                  isSelected
                    ? 'ring-2 ring-accent/60 bg-accent/20'
                    : isHighlighted
                      ? 'ring-2 ring-accent shadow-md animate-pulse'
                      : ''
                } ${getChatBubbleClasses(isOutgoing)}`
          }`}
          style={
            isStickerMsg || isOnlyEmojiMsg
              ? { wordBreak: 'break-word', overflowWrap: 'anywhere' }
              : {
                  ...getChatBubbleStyle(isOutgoing),
                  wordBreak: 'break-word',
                  overflowWrap: 'anywhere'
                }
          }
        >
          {!isSelectionMode && !isStickerMsg && !isOnlyEmojiMsg && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                const rect = e.currentTarget.getBoundingClientRect()
                onOpenMessageMenu(rect.left, rect.bottom + 4, line)
              }}
              className={`opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto transition-opacity absolute top-1 right-1.5 p-0.5 rounded-full z-20 cursor-pointer shadow-xs ${
                isOutgoing
                  ? 'bg-black/30 hover:bg-black/50 text-white'
                  : 'bg-card/80 hover:bg-card text-text border border-border/50'
              }`}
              title="Opções da mensagem"
            >
              <ChevronIcon />
            </button>
          )}

          {quotedBlock}

          {renderContent()}

          {line.document ? (
            <DocumentCard
              file={line.document}
              name={line.documentName || line.document}
              opening={openingFile === line.document}
              onOpen={() => onOpenDocument(line)}
            />
          ) : null}

          {audioUrl && <CustomAudioPlayer src={audioUrl} />}

          {!isPureMedia && (
            <div className="flex justify-end items-center gap-1.5 mt-0.5 shrink-0">
              {isPinned && (
                <span title={t('page.pin')} className="text-text-muted shrink-0">
                  <PinIcon className="w-3 h-3" />
                </span>
              )}
              {isStarred && (
                <span title={t('page.favorite')} className="text-highlight shrink-0">
                  <StarIcon className="w-3 h-3" />
                </span>
              )}
              <span
                className={`text-[10px] select-none font-normal shrink-0 inline-flex items-center gap-1 ${getChatBubbleTimeClasses(
                  isOutgoing
                )}`}
              >
                <span>{formatHistoryTime(line.timestamp, locale)}</span>
                {isOutgoing && (
                  <MessageStatusIcon status={line.status} colorClass="opacity-90" />
                )}
              </span>
            </div>
          )}
        </div>
        {reactionBadge && (
          <div
            className={`flex ${isOutgoing ? 'justify-end mr-1' : 'justify-start ml-1'} -mt-1 mb-1 z-10`}
          >
            {reactionBadge}
          </div>
        )}
      </div>
      {!isOutgoing && !isSelectionMode && !isStickerMsg && !isOnlyEmojiMsg && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            const rect = e.currentTarget.getBoundingClientRect()
            onOpenReactionPicker(rect.left - 40, rect.top - 54, line)
          }}
          className="opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto transition-opacity p-1.5 rounded-full bg-card/85 hover:bg-card text-text-muted hover:text-text border border-border/50 shadow-xs cursor-pointer shrink-0 self-center hover:scale-110 active:scale-95"
          title="Reagir com emoji"
          aria-label="Reagir com emoji"
        >
          <ReactionIcon />
        </button>
      )}
    </div>
  )
}

const MessageBubble = memo(MessageBubbleImpl)
MessageBubble.displayName = 'MessageBubble'

export default MessageBubble
