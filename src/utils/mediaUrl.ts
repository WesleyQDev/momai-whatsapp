import { tryGetApiBaseUrl } from './apiBase'

const SAFE_DATA_MEDIA_RE =
  /^data:(image\/(?:png|jpe?g|gif|webp|bmp|avif)|video\/(?:mp4|webm))(?:\.[a-z0-9.+-]+)?;base64,[A-Za-z0-9+/=\s]+$/i

const AVATAR_HOST_ALLOWLIST = [
  'pps.whatsapp.net',
  'mmg.whatsapp.net',
  'scontent.whatsapp.net',
  '*.whatsapp.net',
  '*.whatsapp.com',
  '*.fbcdn.net',
  '*.cdninstagram.com'
] as const

const GIF_HOST_ALLOWLIST = [
  'giphy.com',
  '*.giphy.com',
  'tenor.com',
  '*.tenor.com',
  'nekos.best',
  '*.nekos.best'
] as const

const TWEMOJI_HOST = 'cdn.jsdelivr.net'
const TWEMOJI_PATH_PREFIX = '/gh/twitter/twemoji@14.0.2/assets/svg/'

export function hostMatchesAllowlist(hostname: string, allowlist: readonly string[]): boolean {
  const host = String(hostname || '').toLowerCase()
  if (!host) return false
  return allowlist.some((entry) => {
    const pattern = entry.toLowerCase()
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1)
      return host.endsWith(suffix) && host.length > suffix.length
    }
    return host === pattern
  })
}

export function isSafeDataMediaUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  const value = url.trim()
  if (!value.startsWith('data:')) return false
  if (!SAFE_DATA_MEDIA_RE.test(value)) return false
  const comma = value.indexOf(',')
  return comma > 0 && value.length > comma + 1
}

function parseHttpUrl(value: string): URL | null {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    if (parsed.username || parsed.password) return null
    return parsed
  } catch {
    return null
  }
}

function isApiOrigin(parsed: URL): boolean {
  const base = tryGetApiBaseUrl()
  if (!base) return false
  try {
    return new URL(base).origin === parsed.origin
  } catch {
    return false
  }
}

function isSafeHttpUrl(value: string, allowedHosts?: readonly string[]): boolean {
  const parsed = parseHttpUrl(value)
  if (!parsed) return false
  if (isApiOrigin(parsed)) return true
  if (parsed.protocol !== 'https:') return false
  if (allowedHosts && !hostMatchesAllowlist(parsed.hostname, allowedHosts)) return false
  return true
}

export interface SafeMediaUrlOptions {
  allowedHosts?: readonly string[]
  allowData?: boolean
}

/**
 * Single renderer-side media URL gate. Accepts proven base64 image/video data
 * URLs, HTTPS URLs (optionally restricted to an allowlist) and URLs served by
 * the validated host API origin. Rejects file:, blob:, javascript:, plain HTTP
 * to non-loopback hosts and malformed URLs.
 */
export function isSafeMediaUrl(url: unknown, options: SafeMediaUrlOptions = {}): boolean {
  if (typeof url !== 'string') return false
  const value = url.trim()
  if (!value) return false
  if (value.startsWith('data:')) {
    return options.allowData !== false && isSafeDataMediaUrl(value)
  }
  return isSafeHttpUrl(value, options.allowedHosts)
}

export function isSafeAvatarUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  const value = url.trim()
  if (!value) return false
  if (value.startsWith('data:')) return isSafeDataMediaUrl(value)
  const parsed = parseHttpUrl(value)
  if (!parsed) return false
  if (isApiOrigin(parsed)) return true
  if (parsed.protocol !== 'https:') return false
  return hostMatchesAllowlist(parsed.hostname, AVATAR_HOST_ALLOWLIST)
}

export function isSafeGifUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  const value = url.trim()
  if (!value) return false
  if (value.startsWith('data:')) return isSafeDataMediaUrl(value)
  return isSafeHttpUrl(value, GIF_HOST_ALLOWLIST)
}

export function isSafeTwemojiUrl(url: unknown): boolean {
  if (typeof url !== 'string') return false
  const parsed = parseHttpUrl(url.trim())
  if (!parsed) return false
  return (
    parsed.protocol === 'https:' &&
    parsed.hostname.toLowerCase() === TWEMOJI_HOST &&
    parsed.pathname.startsWith(TWEMOJI_PATH_PREFIX) &&
    parsed.pathname.endsWith('.svg')
  )
}

export const MEDIA_HOST_ALLOWLISTS = {
  avatars: AVATAR_HOST_ALLOWLIST,
  gifs: GIF_HOST_ALLOWLIST,
  twemoji: [TWEMOJI_HOST]
} as const
