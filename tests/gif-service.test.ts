// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('../src/services/api', () => ({
  api: { post: (...args: unknown[]) => apiMock.post(...args) },
  COMMAND_PATH: '/extensions/momai-whatsapp/command'
}))

import { fetchTrendingGifs, normalizeGifItem, searchGifs } from '../src/services/tenorService'

beforeEach(() => {
  apiMock.post.mockReset()
})

describe('GIF service (worker-only)', () => {
  it('routes searches through the validated API client with the canonical command', async () => {
    apiMock.post.mockResolvedValue({
      ok: true,
      data: {
        ok: true,
        gifs: [
          {
            id: 'g1',
            title: 'Hug',
            previewUrl: 'https://media.giphy.com/media/g1/giphy.webp',
            url: 'https://media.giphy.com/media/g1/giphy.mp4',
            source: 'giphy'
          },
          {
            id: 'bad',
            title: 'Tracker',
            previewUrl: 'https://evil.example/track.gif',
            url: 'https://evil.example/track.gif'
          }
        ]
      }
    })

    const results = await searchGifs('hug', 5)

    expect(apiMock.post).toHaveBeenCalledWith('/extensions/momai-whatsapp/command', {
      toolName: 'fetch_gifs',
      args: { query: 'hug', limit: 5 }
    })
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ id: 'g1', source: 'giphy' })
  })

  it('returns an empty list on failure without falling back to a direct fetch', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    apiMock.post.mockRejectedValue(new Error('offline'))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(await fetchTrendingGifs(3)).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()

    warnSpy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('never returns unsafe URLs from worker responses', async () => {
    apiMock.post.mockResolvedValue({
      data: {
        ok: true,
        gifs: [
          { id: 'x', title: 'X', previewUrl: 'file:///secret.gif', url: 'file:///secret.gif' },
          { id: 'y', title: 'Y', previewUrl: 'http://media.tenor.com/y.mp4', url: 'http://media.tenor.com/y.mp4' }
        ]
      }
    })

    expect(await searchGifs('x')).toEqual([])
  })

  it('normalizes valid items and drops invalid ones', () => {
    expect(
      normalizeGifItem({
        id: 'n1',
        title: 'Anime',
        previewUrl: 'https://nekos.best/api/v2/hug/a.gif',
        url: 'https://nekos.best/api/v2/hug/a.gif',
        source: 'nekos'
      })
    ).toEqual({
      id: 'n1',
      title: 'Anime',
      previewUrl: 'https://nekos.best/api/v2/hug/a.gif',
      url: 'https://nekos.best/api/v2/hug/a.gif',
      source: 'nekos'
    })
    expect(normalizeGifItem({ url: 'javascript:alert(1)', previewUrl: 'javascript:alert(1)' })).toBeNull()
  })
})
