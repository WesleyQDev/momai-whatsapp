import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('momai:sdk', () => ({
  default: {
    media: {
      url: (extensionId: string, file: string) => `/extensions/${extensionId}/${file}`,
      proxyUrl: (remoteUrl: string) =>
        `https://host.test/media/image-proxy?url=${encodeURIComponent(remoteUrl)}`
    }
  }
}))

import {
  getAudioUrl,
  getImageUrl,
  getStickerUrl,
  getVideoUrl,
  isAllowedExternalGifUrl,
  isGifUrl,
  isSafeMediaFilename,
  resolveGifPreviewUrl,
  resolveGifUrl
} from '../src/utils/mediaUrls'
import { getOnlyEmojiCount } from '../src/utils/messageDisplay'

const BASE = 'https://host.test'
const WORKER_PREFIX = `${BASE}/extensions/momai-whatsapp`

beforeEach(() => {
  vi.stubGlobal('window', {
    api: { getApiBaseUrl: () => BASE }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('worker media URL allowlist (UI-08)', () => {
  it('accepts only single safe file names', () => {
    expect(isSafeMediaFilename('photo.jpg')).toBe(true)
    expect(isSafeMediaFilename('sticker-123.webp')).toBe(true)
    expect(isSafeMediaFilename('true')).toBe(false)
    expect(isSafeMediaFilename('')).toBe(false)
    expect(isSafeMediaFilename('file:///C:/secret.png')).toBe(false)
    expect(isSafeMediaFilename('data:image/png;base64,AAAA')).toBe(false)
    expect(isSafeMediaFilename('https://evil.example/a.png')).toBe(false)
    expect(isSafeMediaFilename('blob:https://host.test/id')).toBe(false)
    expect(isSafeMediaFilename('../secret.png')).toBe(false)
    expect(isSafeMediaFilename('nested/photo.jpg')).toBe(false)
    expect(isSafeMediaFilename('nested\\photo.jpg')).toBe(false)
  })

  it('resolves worker file names through sdk.media.url', () => {
    expect(getImageUrl('photo.jpg')).toBe(`${WORKER_PREFIX}/images/photo.jpg`)
    expect(getVideoUrl('clip.mp4')).toBe(`${WORKER_PREFIX}/videos/clip.mp4`)
    expect(getAudioUrl('voice.ogg')).toBe(`${WORKER_PREFIX}/audio/voice.ogg`)
    expect(getStickerUrl('sticker.webp')).toBe(`${WORKER_PREFIX}/stickers/sticker.webp`)
  })

  it('rejects file:, data: and remote URLs in every media getter', () => {
    const dangerous = [
      'file:///etc/passwd',
      'data:image/png;base64,AAAA',
      'blob:https://host.test/id',
      'https://tracker.example/pixel.png',
      'http://127.0.0.1:8050/admin'
    ]
    for (const value of dangerous) {
      expect(getImageUrl(value)).toBe('')
      expect(getVideoUrl(value)).toBe('')
      expect(getAudioUrl(value)).toBe('')
      expect(getStickerUrl(value)).toBe('')
    }
  })

  it('allows local user attachment data URLs only when explicitly registered and safe', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    const svg = 'data:image/svg+xml;base64,PHN2Zz4='
    const registered = new Set([png, svg])
    expect(getImageUrl(png)).toBe('')
    expect(getImageUrl(png, registered)).toBe(png)
    expect(getImageUrl(svg, registered)).toBe('')
    expect(getImageUrl(png, new Set())).toBe('')
  })
})

describe('GIF URL allowlist (UI-08)', () => {
  it('accepts https GIF/MP4 URLs only from known providers', () => {
    expect(isAllowedExternalGifUrl('https://media.giphy.com/media/abc/giphy.gif')).toBe(true)
    expect(isAllowedExternalGifUrl('https://media1.giphy.com/media/abc/giphy.mp4?cid=1')).toBe(true)
    expect(isAllowedExternalGifUrl('https://media.tenor.com/abc/tenor.mp4')).toBe(true)
    expect(isAllowedExternalGifUrl('https://nekos.best/api/v2/hug/abc.gif')).toBe(true)
  })

  it('rejects http, file:, data:, credentials, unknown hosts and non-gif extensions', () => {
    expect(isAllowedExternalGifUrl('http://media.giphy.com/media/abc/giphy.gif')).toBe(false)
    expect(isAllowedExternalGifUrl('file:///tmp/a.gif')).toBe(false)
    expect(isAllowedExternalGifUrl('data:image/gif;base64,R0lGOD')).toBe(false)
    expect(isAllowedExternalGifUrl('https://evil.example/a.gif')).toBe(false)
    expect(isAllowedExternalGifUrl('https://giphy.com.evil.example/a.gif')).toBe(false)
    expect(isAllowedExternalGifUrl('https://user:pass@media.giphy.com/a.gif')).toBe(false)
    expect(isAllowedExternalGifUrl('https://media.giphy.com/media/abc/page')).toBe(false)
  })

  it('detects GIFs in text only for allowlisted external URLs', () => {
    expect(isGifUrl('https://media.giphy.com/media/abc/giphy.gif')).toBe(true)
    expect(isGifUrl('https://evil.example/a.gif')).toBe(false)
    expect(isGifUrl('file:///tmp/a.gif')).toBe(false)
    expect(isGifUrl('data:image/gif;base64,R0lGOD')).toBe(false)
  })

  it('resolves the gif field from external allowlisted URLs or safe worker names', () => {
    const proxied = (url: string) =>
      `https://host.test/media/image-proxy?url=${encodeURIComponent(url)}`
    expect(resolveGifUrl('https://media.giphy.com/media/abc/giphy.gif')).toBe(
      proxied('https://media.giphy.com/media/abc/giphy.gif')
    )
    expect(resolveGifUrl('https://media.giphy.com/media/abc/giphy.mp4')).toBe(
      'https://media.giphy.com/media/abc/giphy.mp4'
    )
    expect(resolveGifPreviewUrl('https://nekos.best/api/v2/hug/abc.gif')).toBe(
      proxied('https://nekos.best/api/v2/hug/abc.gif')
    )
    expect(resolveGifPreviewUrl('https://evil.example/a.gif')).toBe('')
    expect(resolveGifPreviewUrl('https://media.giphy.com/media/abc/giphy.mp4')).toBe(
      'https://media.giphy.com/media/abc/giphy.mp4'
    )
    expect(resolveGifUrl('gif.mp4')).toBe(`${WORKER_PREFIX}/videos/gif.mp4`)
    expect(resolveGifUrl('gif.gif')).toBe(`${WORKER_PREFIX}/images/gif.gif`)
    expect(resolveGifUrl('https://evil.example/a.gif')).toBe('')
    expect(resolveGifUrl('file:///tmp/a.gif')).toBe('')
    expect(resolveGifUrl('../../etc/passwd')).toBe('')
  })
})

describe('emoji-only detection hoisting (UI-06)', () => {
  it('keeps detecting up to three emoji-only graphemes after hoisting the Segmenter', () => {
    expect(getOnlyEmojiCount('😀')).toBe(1)
    expect(getOnlyEmojiCount('😀😀')).toBe(2)
    expect(getOnlyEmojiCount('😂🤣😅')).toBe(3)
    expect(getOnlyEmojiCount('😀😀😀😀')).toBeNull()
    expect(getOnlyEmojiCount('oi 😀')).toBeNull()
    expect(getOnlyEmojiCount('')).toBeNull()
  })
})
