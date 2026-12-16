// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  isSafeAvatarUrl,
  isSafeDataMediaUrl,
  isSafeGifUrl,
  isSafeMediaUrl,
  isSafeTwemojiUrl
} from '../src/utils/mediaUrl'

beforeEach(() => {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getApiBaseUrl: () => 'http://127.0.0.1:8050',
      getSessionToken: () => 'session-token'
    }
  })
})

describe('renderer media URL allowlist', () => {
  it('accepts proven image/video data URLs only', () => {
    expect(isSafeDataMediaUrl('data:image/png;base64,AAAA')).toBe(true)
    expect(isSafeDataMediaUrl('data:image/webp;base64,AAAA')).toBe(true)
    expect(isSafeDataMediaUrl('data:video/mp4;base64,AAAA')).toBe(true)
    expect(isSafeDataMediaUrl('data:image/svg+xml;base64,AAAA')).toBe(false)
    expect(isSafeDataMediaUrl('data:text/html;base64,AAAA')).toBe(false)
    expect(isSafeDataMediaUrl('data:image/png;base64,')).toBe(false)
    expect(isSafeDataMediaUrl('data:image/png,not-base64!')).toBe(false)
  })

  it('blocks file, blob, javascript and plain HTTP to remote hosts', () => {
    expect(isSafeMediaUrl('file:///C:/secret.png')).toBe(false)
    expect(isSafeMediaUrl('blob:http://127.0.0.1:8050/abc')).toBe(false)
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeMediaUrl('http://example.com/a.png')).toBe(false)
    expect(isSafeMediaUrl('https://example.com/a.png')).toBe(true)
    expect(isSafeMediaUrl('http://127.0.0.1:8050/extensions/momai-whatsapp/images/a.png')).toBe(true)
    expect(isSafeMediaUrl('http://127.0.0.1:9999/a.png')).toBe(false)
  })

  it('honors an explicit host allowlist', () => {
    expect(isSafeMediaUrl('https://pps.whatsapp.net/a.jpg', { allowedHosts: ['*.whatsapp.net'] })).toBe(true)
    expect(isSafeMediaUrl('https://evil.example/a.jpg', { allowedHosts: ['*.whatsapp.net'] })).toBe(false)
  })

  it('restricts avatars to WhatsApp hosts, data images and the local API origin', () => {
    expect(isSafeAvatarUrl('https://pps.whatsapp.net/a.jpg')).toBe(true)
    expect(isSafeAvatarUrl('https://mmg.whatsapp.net/a.jpg')).toBe(true)
    expect(isSafeAvatarUrl('https://example.com/tracker.jpg')).toBe(false)
    expect(isSafeAvatarUrl('http://pps.whatsapp.net/a.jpg')).toBe(false)
    expect(isSafeAvatarUrl('file:///a.jpg')).toBe(false)
    expect(isSafeAvatarUrl('data:image/png;base64,AAAA')).toBe(true)
    expect(isSafeAvatarUrl('http://127.0.0.1:8050/extensions/momai-whatsapp/avatars/a.jpg')).toBe(true)
  })

  it('restricts GIFs to known providers and Twemoji to its fixed path', () => {
    expect(isSafeGifUrl('https://media.giphy.com/media/abc/giphy.mp4')).toBe(true)
    expect(isSafeGifUrl('https://media.tenor.com/abc.mp4')).toBe(true)
    expect(isSafeGifUrl('https://nekos.best/api/v2/hug/abc.gif')).toBe(true)
    expect(isSafeGifUrl('https://cdn.nekos.best/abc.gif')).toBe(true)
    expect(isSafeGifUrl('https://example.com/evil.gif')).toBe(false)
    expect(isSafeGifUrl('http://media.tenor.com/abc.mp4')).toBe(false)

    expect(
      isSafeTwemojiUrl('https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/1f600.svg')
    ).toBe(true)
    expect(isSafeTwemojiUrl('https://cdn.jsdelivr.net/gh/evil/pkg/1f600.svg')).toBe(false)
    expect(isSafeTwemojiUrl('http://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/svg/1f600.svg')).toBe(false)
  })
})
