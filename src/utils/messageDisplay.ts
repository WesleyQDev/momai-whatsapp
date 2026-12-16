import { isGifUrl } from './mediaUrls'
import type { HistoryLine } from '../types/chat'

export { isGifUrl }

// Placeholder texts used for media messages without a caption (both locales).
export const isMediaPlaceholder = (text: string): boolean =>
  text === '🎙️ Áudio' ||
  text === '🎙️ Audio' ||
  text === '📷 Foto' ||
  text === '📷 Photo' ||
  text === '📄 Documento' ||
  text === '📄 Document' ||
  text === '🎥 Vídeo' ||
  text === '🎥 Video' ||
  text === '[GIF]' ||
  text === '[Sticker]'

// Hoisted once at module scope: these were previously recreated for every
// bubble on every parent render (typing/hover), which made long chats janky.
const EMOJI_TEST_RE =
  /(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff]|\p{Extended_Pictographic})/u
const EMOJI_GLOBAL_RE =
  /(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff]|\p{Extended_Pictographic})/gu
const ALNUM_RE = /[a-zA-Z0-9]/i
const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof (Intl as any).Segmenter === 'function'
    ? new (Intl as any).Segmenter('en', { granularity: 'grapheme' })
    : null

export function getOnlyEmojiCount(text?: string | null): number | null {
  if (!text) return null
  const trimmed = text.trim()
  if (!trimmed) return null

  // NOTE: sem flag `g` no teste por grapheme — `RegExp.test` com `g` é
  // stateful (lastIndex avança) e fazia "😀😀" ou "😂🤣😅" retornarem null.
  if (GRAPHEME_SEGMENTER) {
    const graphemes = Array.from(GRAPHEME_SEGMENTER.segment(trimmed))
      .map((s: any) => s.segment.trim())
      .filter(Boolean)
    if (graphemes.length === 0 || graphemes.length > 3) return null

    for (const g of graphemes) {
      if (!EMOJI_TEST_RE.test(g)) return null
      if (ALNUM_RE.test(g) && !g.includes('\u20e3')) return null
    }
    return graphemes.length
  }

  const cleaned = trimmed.replace(/\s+/g, '')
  const matches = cleaned.match(EMOJI_GLOBAL_RE)
  if (!matches) return null
  if (cleaned.replace(EMOJI_GLOBAL_RE, '').length === 0 && matches.length <= 3) {
    return matches.length
  }
  return null
}

export const isGifMessage = (
  line: Pick<HistoryLine, 'isGif' | 'gif' | 'video' | 'image' | 'text'>
): boolean =>
  Boolean(
    line.isGif ||
      line.gif ||
      (line.video && (line.isGif || isGifUrl(line.video) || line.text === '[GIF]')) ||
      (line.image && isGifUrl(line.image)) ||
      isGifUrl(line.text)
  )

export const formatHistoryTime = (ts: number, locale = 'pt-BR') => {
  const ms = ts > 1e12 ? ts : ts * 1000
  return new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

export const isDifferentDay = (ts1: number, ts2: number): boolean => {
  const ms1 = ts1 > 1e12 ? ts1 : ts1 * 1000
  const ms2 = ts2 > 1e12 ? ts2 : ts2 * 1000
  const d1 = new Date(ms1)
  const d2 = new Date(ms2)
  return (
    d1.getFullYear() !== d2.getFullYear() ||
    d1.getMonth() !== d2.getMonth() ||
    d1.getDate() !== d2.getDate()
  )
}
