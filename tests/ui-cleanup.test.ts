// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sdk from 'momai:sdk'
import { clearUiSessionPersistence } from '../src/services/uiCleanup'
import { writePendingShare, readPendingShare } from '../src/services/share-intent'
import { SESSION_CLEANUP_KEYS } from '../src/utils/uiStorageKeys'
import { resetUiStorageCache } from '../src/utils/uiStorage'

interface MockSdkStorage {
  data: Map<string, unknown>
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  delete: ReturnType<typeof vi.fn>
  listKeys: ReturnType<typeof vi.fn>
}

function createMockStorage(): MockSdkStorage {
  const data = new Map<string, unknown>()
  return {
    data,
    get: vi.fn(async (key: string) => (data.has(key) ? data.get(key) : null)),
    set: vi.fn(async (key: string, value: unknown) => {
      data.set(key, value)
    }),
    delete: vi.fn(async (key: string) => {
      data.delete(key)
    }),
    listKeys: vi.fn(async (opts?: { prefix?: string }) =>
      [...data.keys()].filter((key) => !opts?.prefix || key.startsWith(opts.prefix))
    )
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetUiStorageCache()
})

afterEach(() => {
  delete (sdk as { storage?: unknown }).storage
  resetUiStorageCache()
  vi.restoreAllMocks()
})

describe('clearUiSessionPersistence', () => {
  it('wipes every account-scoped key, tombstones, pending share and panel pins/stars', async () => {
    const storage = createMockStorage()
    ;(sdk as { storage?: unknown }).storage = storage

    for (const key of SESSION_CLEANUP_KEYS) {
      localStorage.setItem(key.legacyKey, JSON.stringify(['legacy-value']))
      storage.data.set(key.sdkKey, ['sdk-value'])
    }
    localStorage.setItem('momai_wa_pinned_msgs_5511999999999@s.whatsapp.net', '[1000]')
    localStorage.setItem('momai_wa_starred_msgs_5511999999999@s.whatsapp.net', '[2000]')
    storage.data.set('ui_pinned_msgs_12345678', [1000])
    storage.data.set('ui_starred_msgs_12345678', [2000])
    writePendingShare('old draft', 'test')

    clearUiSessionPersistence()
    await flushMicrotasks()

    for (const key of SESSION_CLEANUP_KEYS) {
      expect(localStorage.getItem(key.legacyKey)).toBeNull()
      expect(storage.data.has(key.sdkKey)).toBe(false)
    }
    expect(localStorage.getItem('momai_wa_pinned_msgs_5511999999999@s.whatsapp.net')).toBeNull()
    expect(localStorage.getItem('momai_wa_starred_msgs_5511999999999@s.whatsapp.net')).toBeNull()
    expect(storage.data.has('ui_pinned_msgs_12345678')).toBe(false)
    expect(storage.data.has('ui_starred_msgs_12345678')).toBe(false)
    expect(readPendingShare()).toBeNull()
    expect(sessionStorage.length).toBe(0)
  })
})
