import sdk from 'momai:sdk'
import { getApiBaseUrl } from './apiBase'

export type WorkerMediaKind = 'audio' | 'stickers' | 'images' | 'videos'

const MEDIA_URL_MAX_LENGTH = 2048
const LOCAL_DATA_URL_MAX_LENGTH = 12 * 1024 * 1024

const LOCAL_IMAGE_DATA_URL_RE =
  /^data:image\/(?:png|jpe?g|webp|gif|bmp);base64,[a-z0-9+/=\s]+$/i
const LOCAL_VIDEO_DATA_URL_RE =
  /^data:video\/(?:mp4|webm);base64,[a-z0-9+/=\s]+$/i

const ALLOWED_EXTERNAL_GIF_HOSTS = [
  /^media\d*\.giphy\.com$/i,
  /^media\d*\.tenor\.com$/i,
  /^(?:www\.)?tenor\.com$/i,
  /^nekos\.best$/i
]

/**
 * A worker media reference must be a single file name stored under one of
 * the extension's media folders. URLs/schemes and path traversal are rejected
 * so `sdk.media.url` can never be tricked into loading `file:`, `data:` or a
 * remote origin from message/event payloads.
 */
export const isSafeMediaFilename = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const name = value.trim()
  if (!name || name === 'true') return false
  if (name.length > 512) return false
  if (name === '.' || name === '..' || name.includes('..')) return false
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false
  if (/[\u0000-\u001f\u007f]/.test(name)) return false
  // Reject any scheme-like prefix (`data:`, `file:`, `http:`, `blob:`, ...).
  if (/^[a-z][a-z0-9+.-]*:/i.test(name)) return false
  return true
}

export const isAllowedExternalGifUrl = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  const raw = value.trim()
  if (!raw || raw.length > MEDIA_URL_MAX_LENGTH || /\s/.test(raw)) return false
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_EXTERNAL_GIF_HOSTS.some((pattern) => pattern.test(host))) return false
  return /\.(?:gif|mp4)$/i.test(parsed.pathname)
}

export const isGifUrl = (text?: unknown): boolean => {
  if (typeof text !== 'string' || !text) return false
  return isAllowedExternalGifUrl(text.trim())
}

export const isAllowedLocalAttachmentDataUrl = (
  value: unknown,
  localUrls?: Set<string>
): value is string => {
  if (typeof value !== 'string') return false
  if (!localUrls || !localUrls.has(value)) return false
  if (value.length > LOCAL_DATA_URL_MAX_LENGTH) return false
  return LOCAL_IMAGE_DATA_URL_RE.test(value) || LOCAL_VIDEO_DATA_URL_RE.test(value)
}

const getWorkerMediaUrl = (kind: WorkerMediaKind, filename: unknown): string => {
  if (!isSafeMediaFilename(filename)) return ''
  const name = filename.trim()
  const base = getApiBaseUrl()
  return `${base}${sdk.media.url('momai-whatsapp', `${kind}/${encodeURIComponent(name)}`)}`
}

export const getAudioUrl = (filename: unknown): string =>
  getWorkerMediaUrl('audio', filename)

export const getStickerUrl = (filename: unknown): string =>
  getWorkerMediaUrl('stickers', filename)

export const getImageUrl = (filename: unknown, localUrls?: Set<string>): string => {
  if (isAllowedLocalAttachmentDataUrl(filename, localUrls)) return filename
  return getWorkerMediaUrl('images', filename)
}

export const getVideoUrl = (filename: unknown, localUrls?: Set<string>): string => {
  if (isAllowedLocalAttachmentDataUrl(filename, localUrls)) return filename
  return getWorkerMediaUrl('videos', filename)
}

const isGifVideoFilename = (name: string): boolean =>
  /\.mp4(?:\?.*)?$/i.test(name) || name.includes('/mp4')

/**
 * Resolves the `gif` field from a message: either a known external HTTPS GIF
 * host (GIPHY/Tenor/Nekos) or a safe worker filename served via `sdk.media.url`.
 */
export const resolveGifUrl = (raw: unknown): string => {
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (!value || value === 'true') return ''
  if (isAllowedExternalGifUrl(value)) {
    return isGifVideoFilename(value) ? value : resolveGifPreviewUrl(value)
  }
  if (!isSafeMediaFilename(value)) return ''
  return isGifVideoFilename(value) ? getVideoUrl(value) : getImageUrl(value)
}

/**
 * Builds a display URL for an allowlisted external GIF image. The renderer
 * CSP does not allow third-party image origins and Nekos rejects browser
 * user-agents, so previews go through the host's authenticated image proxy
 * (`sdk.media.proxyUrl`) when available; the raw URL stays the send target.
 */
export const resolveGifPreviewUrl = (raw: unknown): string => {
  if (typeof raw !== 'string') return ''
  const value = raw.trim()
  if (!isAllowedExternalGifUrl(value)) return ''
  if (isGifVideoFilename(value)) return value
  const media = (sdk as any)?.media
  if (media && typeof media.proxyUrl === 'function') {
    try {
      const proxied = String(media.proxyUrl(value) || '').trim()
      if (proxied) return proxied
    } catch {
      // Proxy helper unavailable; still return the validated URL.
    }
  }
  return value
}
