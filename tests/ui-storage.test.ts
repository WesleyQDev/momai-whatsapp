// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sdk from 'momai:sdk'
import {
  defineUiKey,
  hydrateUiValue,
  readUiValue,
  removeUiKeysByPrefix,
  removeUiValue,
  resetUiStorageCache,
  writeUiValue
} from '../src/utils/uiStorage'

interface MockSdkStorage {
  data: Map<string, unknown>
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  delete: ReturnType<typeof vi.fn>
  listKeys: ReturnType<typeof vi.fn>
}

function createMockStorage(): MockSdkStorage {
  const data = new Map<string, unknown>()
  const get = vi.fn(async (key: string) => (data.has(key) ? data.get(key) : null))
  const set = vi.fn(async (key: string, value: unknown) => {
    data.set(key, value)
  })
  const del = vi.fn(async (key: string) => {
    data.delete(key)
  })
  const listKeys = vi.fn(async (opts?: { prefix?: string }) =>
    [...data.keys()].filter((key) => !opts?.prefix || key.startsWith(opts.prefix))
  )
  return { data, get, set, delete: del, listKeys }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const testKey = defineUiKey<{ count: number }>({
  sdkKey: 'ui_test_counter',
  legacyKey: 'momai_whatsapp_test_counter',
  ttlMs: 5000
})

let storage: MockSdkStorage

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetUiStorageCache()
  storage = createMockStorage()
})

afterEach(() => {
  delete (sdk as { storage?: unknown }).storage
  resetUiStorageCache()
  vi.restoreAllMocks()
})

describe('UI storage adapter', () => {
  it('falls back to localStorage safely when the SDK storage surface is absent', () => {
    expect((sdk as { storage?: unknown }).storage).toBeUndefined()

    writeUiValue(testKey, { count: 3 })
    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 3 })
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBe(
      JSON.stringify({ count: 3 })
    )

    removeUiValue(testKey)
    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 0 })
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBeNull()
  })

  it('migrates a legacy localStorage key once with TTL and removes the legacy key', async () => {
    localStorage.setItem('momai_whatsapp_test_counter', JSON.stringify({ count: 7 }))
    ;(sdk as { storage?: unknown }).storage = storage

    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 7 })
    await flushMicrotasks()

    expect(storage.set).toHaveBeenCalledWith(
      'ui_test_counter',
      { count: 7 },
      { ttlMs: 5000 }
    )
    expect(storage.data.get('ui_test_counter')).toEqual({ count: 7 })
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBeNull()
  })

  it('does not overwrite an existing SDK value when cleaning up a leftover legacy key', async () => {
    localStorage.setItem('momai_whatsapp_test_counter', JSON.stringify({ count: 7 }))
    storage.data.set('ui_test_counter', { count: 99 })
    ;(sdk as { storage?: unknown }).storage = storage

    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 7 })
    await flushMicrotasks()

    expect(storage.set).not.toHaveBeenCalled()
    expect(storage.data.get('ui_test_counter')).toEqual({ count: 99 })
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBeNull()
    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 99 })
  })

  it('writes to SDK storage and not localStorage when the surface exists', async () => {
    ;(sdk as { storage?: unknown }).storage = storage

    writeUiValue(testKey, { count: 9 })
    await flushMicrotasks()

    expect(storage.set).toHaveBeenCalledWith(
      'ui_test_counter',
      { count: 9 },
      { ttlMs: 5000 }
    )
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBeNull()
    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 9 })
  })

  it('hydrates an existing SDK storage value asynchronously', async () => {
    storage.data.set('ui_test_counter', { count: 42 })
    ;(sdk as { storage?: unknown }).storage = storage

    await expect(hydrateUiValue(testKey, { count: 0 })).resolves.toEqual({ count: 42 })
  })

  it('deletes both SDK and legacy entries', async () => {
    localStorage.setItem('momai_whatsapp_test_counter', JSON.stringify({ count: 1 }))
    storage.data.set('ui_test_counter', { count: 1 })
    ;(sdk as { storage?: unknown }).storage = storage

    removeUiValue(testKey)
    await flushMicrotasks()

    expect(storage.delete).toHaveBeenCalledWith('ui_test_counter')
    expect(storage.data.has('ui_test_counter')).toBe(false)
    expect(localStorage.getItem('momai_whatsapp_test_counter')).toBeNull()
  })

  it('logs quota errors instead of throwing or losing the in-memory value', async () => {
    ;(sdk as { storage?: unknown }).storage = storage
    storage.set.mockRejectedValueOnce(Object.assign(new Error('quota'), { code: 'quota_exceeded' }))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => writeUiValue(testKey, { count: 11 })).not.toThrow()
    await flushMicrotasks()

    expect(errorSpy).toHaveBeenCalled()
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain('quota_exceeded')
    expect(readUiValue(testKey, { count: 0 })).toEqual({ count: 11 })
  })

  it('removes dynamic keys by prefix from SDK storage and legacy localStorage', async () => {
    ;(sdk as { storage?: unknown }).storage = storage
    storage.data.set('ui_pinned_msgs_abc', [1])
    storage.data.set('ui_pinned_msgs_def', [2])
    storage.data.set('ui_other', [3])
    localStorage.setItem('momai_wa_pinned_msgs_5511@s.whatsapp.net', JSON.stringify([1]))
    localStorage.setItem('momai_wa_unrelated', '[]')

    removeUiKeysByPrefix({
      sdkPrefix: 'ui_pinned_msgs_',
      legacyPrefix: 'momai_wa_pinned_msgs_'
    })
    await flushMicrotasks()

    expect(storage.data.has('ui_pinned_msgs_abc')).toBe(false)
    expect(storage.data.has('ui_pinned_msgs_def')).toBe(false)
    expect(storage.data.has('ui_other')).toBe(true)
    expect(localStorage.getItem('momai_wa_pinned_msgs_5511@s.whatsapp.net')).toBeNull()
    expect(localStorage.getItem('momai_wa_unrelated')).toBe('[]')
  })
})
