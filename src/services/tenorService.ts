import { api, COMMAND_PATH } from './api'
import { isSafeGifUrl } from '../utils/mediaUrl'

export interface GifItem {
  id: string
  title: string
  previewUrl: string
  url: string
  mp4Url?: string
  /** Origin of the result; drives the GIPHY attribution in the picker. */
  source?: 'giphy' | 'nekos' | string
}

function safeGifUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed && isSafeGifUrl(trimmed) ? trimmed : null
}

export function normalizeGifItem(raw: unknown): GifItem | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const url = safeGifUrl(item.url)
  const previewUrl = safeGifUrl(item.previewUrl) || url
  if (!url || !previewUrl) return null
  const mp4Url = safeGifUrl(item.mp4Url)
  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id : url,
    title: typeof item.title === 'string' && item.title.trim() ? item.title : 'GIF',
    previewUrl,
    url,
    ...(mp4Url ? { mp4Url } : {}),
    ...(typeof item.source === 'string' && item.source.trim()
      ? { source: item.source.trim() }
      : {})
  }
}

export async function fetchTrendingGifs(limit = 20): Promise<GifItem[]> {
  return searchGifs('', limit)
}

/**
 * GIF search. The extension worker is the single source of truth (keyless
 * provider plus optional GIPHY key configured on the host) and the only path
 * that runs with the extension's network permission. There is no direct
 * third-party fallback from the renderer.
 */
export async function searchGifs(query: string, limit = 20): Promise<GifItem[]> {
  try {
    const response: any = await api.post(COMMAND_PATH, {
      toolName: 'fetch_gifs',
      args: { query, limit }
    })
    const data = response?.data ?? response
    if (!data?.ok || !Array.isArray(data.gifs)) return []
    return data.gifs
      .map((item: unknown) => normalizeGifItem(item))
      .filter((item: GifItem | null): item is GifItem => item !== null)
  } catch (err) {
    console.warn('[GifService] Falha ao buscar GIFs:', err instanceof Error ? err.message : err)
    return []
  }
}
