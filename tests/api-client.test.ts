// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sdkMocks = vi.hoisted(() => ({
  post: vi.fn(),
  get: vi.fn(),
  del: vi.fn()
}))

vi.mock('momai:sdk', () => ({
  default: {
    api: {
      post: (...args: unknown[]) => sdkMocks.post(...args),
      get: (...args: unknown[]) => sdkMocks.get(...args),
      delete: (...args: unknown[]) => sdkMocks.del(...args)
    },
    i18n: { getLocale: () => 'pt-BR' },
    media: { url: (extensionId: string, file: string) => `/extensions/${extensionId}/${file}` }
  }
}))

import {
  COMMAND_PATH,
  EXTENSION_ID,
  api,
  fetchCommand,
  getSessionToken
} from '../src/services/api'
import { getApiBaseUrl, validateApiBaseUrl } from '../src/utils/apiBase'

function setHostApi(value: unknown): void {
  Object.defineProperty(window, 'api', { configurable: true, value })
}

beforeEach(() => {
  sdkMocks.post.mockReset().mockResolvedValue({ ok: true, data: {} })
  sdkMocks.get.mockReset().mockResolvedValue({ ok: true, data: {} })
  sdkMocks.del.mockReset().mockResolvedValue({ ok: true })
  vi.unstubAllGlobals()
  setHostApi({
    getApiBaseUrl: () => 'http://127.0.0.1:8050',
    getSessionToken: () => 'session-token'
  })
})

describe('api base URL validation', () => {
  it('uses the canonical extension id and command path', () => {
    expect(EXTENSION_ID).toBe('momai-whatsapp')
    expect(COMMAND_PATH).toBe('/extensions/momai-whatsapp/command')
  })

  it('accepts only HTTPS or loopback HTTP base URLs', () => {
    expect(validateApiBaseUrl('https://api.example.com/')).toBe('https://api.example.com')
    expect(validateApiBaseUrl('http://127.0.0.1:8050/')).toBe('http://127.0.0.1:8050')
    expect(validateApiBaseUrl('http://localhost:8050')).toBe('http://localhost:8050')
    expect(validateApiBaseUrl('http://[::1]:8050')).toBe('http://[::1]:8050')

    expect(() => validateApiBaseUrl('http://example.com')).toThrow()
    expect(() => validateApiBaseUrl('http://192.168.0.10:8050')).toThrow()
    expect(() => validateApiBaseUrl('file:///tmp/api')).toThrow()
    expect(() => validateApiBaseUrl('javascript:alert(1)')).toThrow()
    expect(() => validateApiBaseUrl('https://user:pass@example.com')).toThrow()
    expect(() => validateApiBaseUrl('https://example.com/?x=1')).toThrow()
    expect(() => validateApiBaseUrl('')).toThrow()
  })

  it('fails explicitly when the host provides no or an invalid base URL', () => {
    setHostApi(undefined)
    expect(() => getApiBaseUrl()).toThrow()

    setHostApi({ getApiBaseUrl: () => 'http://example.com' })
    expect(() => getApiBaseUrl()).toThrow()
  })
})

describe('validated API client', () => {
  it('rejects missing session tokens without calling the SDK', async () => {
    setHostApi({ getApiBaseUrl: () => 'http://127.0.0.1:8050', getSessionToken: () => '' })
    expect(() => getSessionToken()).toThrow()
    await expect(api.post(COMMAND_PATH, { toolName: 'get_stats' })).rejects.toThrow()
    expect(sdkMocks.post).not.toHaveBeenCalled()
  })

  it('rejects an invalid base URL before sending the token', async () => {
    setHostApi({
      getApiBaseUrl: () => 'http://example.com',
      getSessionToken: () => 'session-token'
    })
    await expect(api.post(COMMAND_PATH, { toolName: 'get_stats' })).rejects.toThrow()
    expect(sdkMocks.post).not.toHaveBeenCalled()
  })

  it('forwards valid requests through sdk.api with a single canonical path', async () => {
    await api.post(COMMAND_PATH, { toolName: 'get_stats', args: {} })
    expect(sdkMocks.post).toHaveBeenCalledWith('/extensions/momai-whatsapp/command', {
      toolName: 'get_stats',
      args: {}
    })
  })

  it('falls back to the authenticated command route when the overlay window is rejected by IPC', async () => {
    sdkMocks.post.mockResolvedValue({
      ok: false,
      error: 'Untrusted IPC sender',
      errorCode: 'unauthorized'
    })
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, gifs: [{ id: 'g1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await api.post(COMMAND_PATH, { toolName: 'fetch_gifs', args: {} })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8050/extensions/momai-whatsapp/command')
    expect(init.method).toBe('POST')
    expect(init.headers?.['X-Session-Token']).toBe('session-token')
    expect(JSON.parse(init.body)).toEqual({ toolName: 'fetch_gifs', args: {} })
    expect(result).toEqual({ ok: true, data: { ok: true, gifs: [{ id: 'g1' }] } })
  })

  it('keeps ordinary command failures and non-command SDK calls off the HTTP fallback', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    sdkMocks.post.mockResolvedValue({ ok: false, error: 'approval_required' })

    await expect(
      api.post(COMMAND_PATH, { toolName: 'send_reaction', args: {} })
    ).resolves.toEqual({ ok: false, error: 'approval_required' })
    expect(fetchMock).not.toHaveBeenCalled()

    sdkMocks.post.mockResolvedValue({
      ok: false,
      error: 'Untrusted IPC sender',
      errorCode: 'unauthorized'
    })
    await expect(api.post('/extensions/llm/complete', { prompt: 'oi' })).resolves.toEqual({
      ok: false,
      error: 'Untrusted IPC sender',
      errorCode: 'unauthorized'
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetchCommand sends the validated base, token, canonical path and keepalive', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await fetchCommand({ toolName: 'history_overlay_presence' }, { keepalive: true })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8050/extensions/momai-whatsapp/command')
    expect(init.method).toBe('POST')
    expect(init.keepalive).toBe(true)
    expect(init.headers['X-Session-Token']).toBe('session-token')
    expect(JSON.parse(init.body)).toEqual({ toolName: 'history_overlay_presence' })
  })

  it('fetchCommand fails explicitly when token or base is missing', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    setHostApi({ getApiBaseUrl: () => 'http://127.0.0.1:8050', getSessionToken: () => '' })
    await expect(fetchCommand({ toolName: 'x' })).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
