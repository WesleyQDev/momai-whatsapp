import React, { useEffect, useRef, useState } from 'react'
import { PlayIcon, PauseIcon } from '@heroicons/react/24/solid'
import { useI18n } from '../hooks/useI18n'

export function MediaThumbnail({
  src,
  alt,
  size = 'md',
  onOpen,
  timestampOverlay
}: {
  src: string
  alt: string
  size?: 'md' | 'sm'
  onOpen: () => void
  timestampOverlay?: React.ReactNode
}) {
  const { t } = useI18n()
  const imgClass =
    size === 'sm'
      ? 'w-20 h-20 object-cover rounded-[11px] drop-shadow-sm select-none pointer-events-auto hover:scale-105 transition-transform cursor-pointer'
      : 'w-40 h-40 sm:w-48 sm:h-48 object-cover rounded-[13px] drop-shadow-sm select-none pointer-events-auto hover:scale-[1.02] transition-transform cursor-pointer'
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('panel.photo_click')}
      aria-label={alt}
      className="relative shrink-0 group/thumb block p-0 text-left cursor-pointer rounded-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <img src={src} alt={alt} className={imgClass.replace('cursor-pointer', '')} loading="lazy" />
      {timestampOverlay && (
        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/50 backdrop-blur-xs text-[10px] font-normal text-white/95 flex items-center gap-1 shadow-xs pointer-events-none select-none z-10">
          {timestampOverlay}
        </div>
      )}
    </button>
  )
}

export function VideoThumbnail({
  src,
  alt,
  size = 'md',
  onOpen,
  timestampOverlay
}: {
  src: string
  alt: string
  size?: 'md' | 'sm'
  onOpen: () => void
  timestampOverlay?: React.ReactNode
}) {
  const { t } = useI18n()
  const containerClass =
    size === 'sm'
      ? 'w-20 h-20 rounded-[11px] drop-shadow-sm select-none pointer-events-auto hover:scale-105 transition-transform cursor-pointer'
      : 'w-40 h-40 sm:w-48 sm:h-48 rounded-[13px] drop-shadow-sm select-none pointer-events-auto hover:scale-[1.02] transition-transform cursor-pointer'
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('panel.video_click')}
      aria-label={alt}
      className="relative shrink-0 group/thumb block p-0 text-left cursor-pointer rounded-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <video
        src={src}
        preload="metadata"
        muted
        playsInline
        className={`${containerClass} object-cover rounded-[inherit]`}
      />
      <div className="absolute inset-0 flex items-center justify-center bg-black/30 rounded-[inherit] opacity-80 group-hover/thumb:opacity-100 transition-opacity pointer-events-none">
        <svg className="w-10 h-10 text-white drop-shadow-lg" viewBox="0 0 24 24" fill="currentColor">
          <path d="M8 5v14l11-7z" />
        </svg>
      </div>
      {timestampOverlay && (
        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/50 backdrop-blur-xs text-[10px] font-normal text-white/95 flex items-center gap-1 shadow-xs pointer-events-none select-none z-10">
          {timestampOverlay}
        </div>
      )}
    </button>
  )
}

export function GifThumbnail({
  src,
  alt = 'GIF',
  size = 'md',
  onOpen,
  timestampOverlay
}: {
  src: string
  alt?: string
  size?: 'md' | 'sm'
  onOpen: () => void
  timestampOverlay?: React.ReactNode
}) {
  const isVideo =
    src.endsWith('.mp4') ||
    src.includes('.mp4?') ||
    src.includes('/mp4') ||
    src.startsWith('data:video/')
  const containerClass =
    size === 'sm'
      ? 'w-24 h-24 sm:w-28 sm:h-28 rounded-[11px] drop-shadow-xs select-none pointer-events-auto hover:scale-105 transition-transform cursor-pointer relative overflow-hidden bg-black/10'
      : 'w-44 h-44 sm:w-52 sm:h-52 rounded-[13px] drop-shadow-xs select-none pointer-events-auto hover:scale-[1.01] transition-transform cursor-pointer relative overflow-hidden bg-black/10'

  const { t } = useI18n()
  return (
    <button
      type="button"
      className={`${containerClass} block p-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60`}
      onClick={onOpen}
      title={t('panel.gif_click')}
      aria-label={alt}
    >
      {isVideo ? (
        <video
          src={src}
          autoPlay
          loop
          muted
          playsInline
          className="w-full h-full object-cover rounded-[inherit]"
        />
      ) : (
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="w-full h-full object-cover rounded-[inherit]"
        />
      )}
      <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/60 backdrop-blur-xs text-[10px] font-bold text-white uppercase tracking-wider select-none pointer-events-none shadow-xs z-10">
        GIF
      </div>
      {timestampOverlay && (
        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/50 backdrop-blur-xs text-[10px] font-normal text-white/95 flex items-center gap-1 shadow-xs pointer-events-none select-none z-10">
          {timestampOverlay}
        </div>
      )}
    </button>
  )
}

export function StickerImg({
  src,
  onOpen
}: {
  src: string
  onOpen: () => void
}) {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [src])
  if (!src || failed) {
    return (
      <button
        type="button"
        className="w-28 h-28 sm:w-36 sm:h-36 flex flex-col items-center justify-center gap-1 rounded-xl bg-input/40 border border-border/40 select-none cursor-pointer hover:scale-105 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        onClick={onOpen}
        title="Figurinha indisponível — clique para tentar ampliar"
      >
        <span className="text-4xl leading-none" aria-hidden="true">
          🏷️
        </span>
        <span className="text-[10px] text-text-muted font-medium">Figurinha</span>
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      title={t('panel.sticker_click')}
      className="block p-0 cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <img
        src={src}
        alt="Sticker"
        className="w-28 h-28 sm:w-36 sm:h-36 object-contain drop-shadow-sm select-none pointer-events-auto hover:scale-105 transition-transform"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    </button>
  )
}


export function DocumentCard({
  file,
  name,
  opening,
  onOpen
}: {
  file: string
  name: string
  opening: boolean
  onOpen: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={opening}
      className="mt-1 flex items-center gap-2 max-w-full w-full rounded-lg bg-input/80 border border-border/40 px-3 py-2 hover:bg-white/10 transition-colors text-left cursor-pointer disabled:opacity-60 min-w-0 overflow-hidden"
      title={t('panel.document_click')}
    >
      <span className="text-lg shrink-0" aria-hidden="true">
        📄
      </span>
      <span className="flex-1 min-w-0 overflow-hidden">
        <span className="block text-xs font-medium text-text truncate max-w-full" title={name}>
          {name}
        </span>
        <span className="block text-[10px] text-text-muted">
          {opening ? t('panel.opening') : t('panel.document_click')}
        </span>
      </span>
    </button>
  )
}

const formatSeconds = (sec: number) => {
  if (isNaN(sec) || !isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

export function CustomAudioPlayer({ src }: { src: string }) {
  const { t } = useI18n()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)

  useEffect(() => {
    const audio = audioRef.current
    // A new voice note reuses the same <audio> node: reset playback UI and
    // element state instead of showing the previous audio's time/rate/playing.
    setIsPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setPlaybackRate(1)
    if (audio) {
      try {
        audio.pause()
        audio.currentTime = 0
        audio.playbackRate = 1
      } catch { }
    }
    if (!audio) return

    const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
    const handleLoadedMetadata = () => setDuration(audio.duration || 0)
    const handleEnded = () => {
      setIsPlaying(false)
      setCurrentTime(0)
    }
    const handlePause = () => setIsPlaying(false)
    const handlePlay = () => setIsPlaying(true)

    audio.addEventListener('timeupdate', handleTimeUpdate)
    audio.addEventListener('loadedmetadata', handleLoadedMetadata)
    audio.addEventListener('durationchange', handleLoadedMetadata)
    audio.addEventListener('ended', handleEnded)
    audio.addEventListener('pause', handlePause)
    audio.addEventListener('play', handlePlay)

    return () => {
      audio.removeEventListener('timeupdate', handleTimeUpdate)
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
      audio.removeEventListener('durationchange', handleLoadedMetadata)
      audio.removeEventListener('ended', handleEnded)
      audio.removeEventListener('pause', handlePause)
      audio.removeEventListener('play', handlePlay)
    }
  }, [src])

  const togglePlay = () => {
    const audio = audioRef.current
    if (!audio) return
    if (isPlaying) {
      audio.pause()
    } else {
      audio.play().catch((err) => console.warn('[CustomAudioPlayer] play error:', err))
    }
  }

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current
    if (!audio) return
    const newTime = Number(e.target.value)
    audio.currentTime = newTime
    setCurrentTime(newTime)
  }

  const toggleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation()
    const nextRate = playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1
    setPlaybackRate(nextRate)
    if (audioRef.current) {
      audioRef.current.playbackRate = nextRate
    }
  }

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0

  return (
    <div className="w-full max-w-full min-w-0 mt-1 flex flex-col gap-1.5 p-2 rounded-lg bg-input border border-border/50 select-none overflow-hidden">
      <audio ref={audioRef} src={src} preload="metadata" />
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={togglePlay}
          className="p-1 rounded-md text-text hover:text-accent active:scale-95 transition-colors shrink-0 cursor-pointer focus:outline-none"
          title={isPlaying ? t('media.pause_audio') : t('media.play_audio')}
          aria-label={isPlaying ? t('media.pause_audio') : t('media.play_audio')}
        >
          {isPlaying ? <PauseIcon className="w-5 h-5" /> : <PlayIcon className="w-5 h-5 ml-0.5" />}
        </button>

        <div className="flex-1 flex flex-col justify-center gap-1.5 min-w-0">
          <div className="relative w-full flex items-center h-3">
            <input
              type="range"
              min={0}
              max={duration || 1}
              step={0.1}
              value={currentTime}
              onChange={handleSeek}
              className="w-full h-1 rounded-full appearance-none bg-text/15 cursor-pointer accent-text focus:outline-none"
              style={{
                background: `linear-gradient(to right, rgb(var(--text-primary)) ${progress}%, rgb(var(--text-primary) / 0.15) ${progress}%)`
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-text-muted font-medium px-0.5 leading-none">
            <span>{formatSeconds(currentTime)}</span>
            <span>{formatSeconds(duration)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleSpeed}
          className="text-[10px] px-1.5 py-0.5 rounded font-bold text-text-muted hover:text-text bg-text/5 hover:bg-text/10 transition-colors shrink-0 cursor-pointer"
          title={t('media.playback_speed')}
        >
          {playbackRate}x
        </button>
      </div>
    </div>
  )
}
