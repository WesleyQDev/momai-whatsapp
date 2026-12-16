import sdk from 'momai:sdk'

/**
 * UI persistence adapter for the extension renderer.
 *
 * Persists through the SDK storage contract (`momai.storage`/`sdk.storage`)
 * when the host exposes it, migrating the legacy `localStorage` keys once.
 * Older hosts that do not expose the storage surface keep the previous
 * `localStorage` behaviour as a safe fallback. Legacy keys are removed only
 * after the SDK write succeeds.
 */

export interface UiStorageKey<T> {
  sdkKey: string
  legacyKey: string
  ttlMs?: number
  parse: (raw: string) => T | null
  serialize: (value: T) => string
}

interface SdkStorageLike {
  get?: (key: string, opts?: { version?: string }) => unknown
  set?: (key: string, value: unknown, opts?: { version?: string; ttlMs?: number }) => unknown
  delete?: (key: string, opts?: { version?: string }) => unknown
  listKeys?: (opts?: { prefix?: string; limit?: number }) => unknown
}

type AnyUiKey = UiStorageKey<any>

export interface DefineUiKeyOptions<T> {
  sdkKey: string
  legacyKey: string
  ttlMs?: number
  parse?: (raw: string) => T | null
  serialize?: (value: T) => string
}

export function defineUiKey<T>(options: DefineUiKeyOptions<T>): UiStorageKey<T> {
  return {
    sdkKey: options.sdkKey,
    legacyKey: options.legacyKey,
    ttlMs: options.ttlMs,
    parse: options.parse ?? defaultParse,
    serialize: options.serialize ?? ((value: T) => JSON.stringify(value))
  }
}

function defaultParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

let boundStorage: SdkStorageLike | null | undefined = undefined
const memory = new Map<string, unknown>()
const loadedKeys = new Set<string>()
const revisions = new Map<string, number>()
const hydratePromises = new Map<string, Promise<void>>()
const hydratedKeys = new Set<string>()
const listeners = new Map<string, Set<(value: unknown) => void>>()

function resolveSdkStorage(): SdkStorageLike | null {
  const candidates = [
    (globalThis as { momai?: { storage?: SdkStorageLike } }).momai?.storage,
    (sdk as { storage?: SdkStorageLike } | undefined)?.storage
  ]
  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate.get === 'function' &&
      typeof candidate.set === 'function'
    ) {
      return candidate
    }
  }
  return null
}

function currentStorage(): SdkStorageLike | null {
  const next = resolveSdkStorage()
  if (next !== boundStorage) {
    boundStorage = next
    memory.clear()
    loadedKeys.clear()
    hydratedKeys.clear()
    hydratePromises.clear()
    revisions.clear()
  }
  return next
}

function logStorageError(operation: string, key: string, err: unknown): void {
  const code =
    (err as { code?: unknown })?.code ??
    (err as { errorCode?: unknown })?.errorCode ??
    (err as { cause?: { code?: unknown } })?.cause?.code
  const suffix = typeof code === 'string' && code ? ` (${code})` : ''
  console.error(`[whatsapp] ui storage ${operation} failed${suffix}: ${key}`)
}

function ttlOptions(key: AnyUiKey): { ttlMs: number } | undefined {
  return typeof key.ttlMs === 'number' && key.ttlMs > 0 ? { ttlMs: key.ttlMs } : undefined
}

function readLegacyRaw(legacyKey: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(legacyKey)
  } catch {
    return null
  }
}

function removeLegacyKey(legacyKey: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.removeItem(legacyKey)
  } catch {}
}

function writeLegacyKey(legacyKey: string, raw: string): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(legacyKey, raw)
  } catch (err) {
    logStorageError('write', legacyKey, err)
  }
}

function bumpRevision(sdkKey: string): number {
  const next = (revisions.get(sdkKey) ?? 0) + 1
  revisions.set(sdkKey, next)
  return next
}

function callStorageSet(
  storage: SdkStorageLike,
  key: AnyUiKey,
  value: unknown
): Promise<void> {
  try {
    return Promise.resolve(storage.set?.(key.sdkKey, value, ttlOptions(key))).then(() => {})
  } catch (err) {
    return Promise.reject(err)
  }
}

function callStorageDelete(storage: SdkStorageLike, sdkKey: string): Promise<void> {
  try {
    if (typeof storage.delete === 'function') {
      return Promise.resolve(storage.delete(sdkKey)).then(() => {})
    }
    if (typeof storage.set === 'function') {
      return Promise.resolve(storage.set(sdkKey, null)).then(() => {})
    }
    return Promise.resolve()
  } catch (err) {
    return Promise.reject(err)
  }
}

function callStorageGet(storage: SdkStorageLike, sdkKey: string): Promise<unknown> {
  try {
    return Promise.resolve(storage.get?.(sdkKey))
  } catch (err) {
    return Promise.reject(err)
  }
}

function notifyHydrated(key: AnyUiKey, value: unknown): void {
  const set = listeners.get(key.sdkKey)
  if (!set) return
  for (const listener of set) {
    try {
      listener(value)
    } catch {}
  }
}

function ensureHydrated(key: AnyUiKey, storage: SdkStorageLike): Promise<void> {
  const existing = hydratePromises.get(key.sdkKey)
  if (existing) return existing
  const revision = revisions.get(key.sdkKey) ?? 0
  const promise = callStorageGet(storage, key.sdkKey)
    .then((value) => {
      hydratedKeys.add(key.sdkKey)
      if (value === null || value === undefined) return
      if ((revisions.get(key.sdkKey) ?? 0) !== revision) return
      memory.set(key.sdkKey, value)
      loadedKeys.add(key.sdkKey)
      notifyHydrated(key, value)
    })
    .catch((err) => {
      logStorageError('read', key.sdkKey, err)
    })
    .finally(() => {
      if (hydratePromises.get(key.sdkKey) === promise) {
        hydratePromises.delete(key.sdkKey)
      }
    })
  hydratePromises.set(key.sdkKey, promise)
  return promise
}

function scheduleLegacyMigration(
  key: AnyUiKey,
  value: unknown,
  storage: SdkStorageLike
): void {
  const revision = revisions.get(key.sdkKey) ?? 0
  // A leftover legacy key must never overwrite data already migrated into the
  // SDK storage by an earlier session; only seed when the SDK key is empty.
  callStorageGet(storage, key.sdkKey)
    .then(async (stored) => {
      const changedDuringRead = (revisions.get(key.sdkKey) ?? 0) !== revision
      if (!changedDuringRead && stored !== null && stored !== undefined) {
        memory.set(key.sdkKey, stored)
        loadedKeys.add(key.sdkKey)
        notifyHydrated(key, stored)
        removeLegacyKey(key.legacyKey)
        return
      }
      const toWrite = changedDuringRead ? memory.get(key.sdkKey) : value
      await callStorageSet(storage, key, toWrite)
      removeLegacyKey(key.legacyKey)
      if ((revisions.get(key.sdkKey) ?? 0) !== revision) {
        const current = memory.get(key.sdkKey)
        if (current !== toWrite) await callStorageSet(storage, key, current)
      }
    })
    .catch((err) => {
      logStorageError('migrate', key.sdkKey, err)
    })
}

/**
 * Synchronous read. When the SDK storage is unavailable it reads/writes the
 * legacy `localStorage` key directly. With SDK storage, the first read seeds
 * from the legacy key and migrates it asynchronously; later reads come from
 * the in-memory mirror hydrated by the SDK storage.
 */
export function readUiValue<T>(key: UiStorageKey<any>, fallback: T): T {
  const storage = currentStorage()
  if (!storage) {
    const raw = readLegacyRaw(key.legacyKey)
    if (raw === null) return fallback
    const parsed = key.parse(raw)
    return parsed === null ? fallback : parsed
  }

  if (loadedKeys.has(key.sdkKey)) {
    return memory.has(key.sdkKey) ? (memory.get(key.sdkKey) as T) : fallback
  }

  const legacyRaw = readLegacyRaw(key.legacyKey)
  if (legacyRaw !== null) {
    const parsed = key.parse(legacyRaw)
    if (parsed !== null) {
      memory.set(key.sdkKey, parsed)
      loadedKeys.add(key.sdkKey)
      scheduleLegacyMigration(key, parsed, storage)
      return parsed
    }
    removeLegacyKey(key.legacyKey)
  }

  loadedKeys.add(key.sdkKey)
  if (!hydratedKeys.has(key.sdkKey)) {
    void ensureHydrated(key, storage)
  }
  return fallback
}

export function writeUiValue<T>(key: UiStorageKey<any>, value: T): void {
  const storage = currentStorage()
  if (!storage) {
    writeLegacyKey(key.legacyKey, key.serialize(value))
    return
  }
  bumpRevision(key.sdkKey)
  memory.set(key.sdkKey, value)
  loadedKeys.add(key.sdkKey)
  callStorageSet(storage, key, value)
    .then(() => {
      removeLegacyKey(key.legacyKey)
    })
    .catch((err) => {
      logStorageError('write', key.sdkKey, err)
    })
}

export function removeUiValue(key: UiStorageKey<any>): void {
  const storage = currentStorage()
  bumpRevision(key.sdkKey)
  memory.delete(key.sdkKey)
  loadedKeys.add(key.sdkKey)
  removeLegacyKey(key.legacyKey)
  if (!storage) return
  callStorageDelete(storage, key.sdkKey).catch((err) => {
    logStorageError('delete', key.sdkKey, err)
  })
}

/**
 * Async hydration for React mounts: resolves the value currently stored in
 * the SDK storage (or the legacy fallback) without overwriting newer writes.
 */
export async function hydrateUiValue<T>(
  key: UiStorageKey<any>,
  fallback: T
): Promise<T> {
  const storage = currentStorage()
  if (!storage) return readUiValue(key, fallback)
  if (memory.has(key.sdkKey)) return memory.get(key.sdkKey) as T

  const legacyRaw = readLegacyRaw(key.legacyKey)
  if (legacyRaw !== null && !loadedKeys.has(key.sdkKey)) {
    return readUiValue(key, fallback)
  }
  if (!hydratedKeys.has(key.sdkKey)) {
    await ensureHydrated(key, storage)
  }
  return memory.has(key.sdkKey) ? (memory.get(key.sdkKey) as T) : fallback
}

export function subscribeUiValue<T>(
  key: UiStorageKey<T>,
  listener: (value: T) => void
): () => void {
  const set = listeners.get(key.sdkKey) ?? new Set()
  const wrapped = (value: unknown) => listener(value as T)
  set.add(wrapped)
  listeners.set(key.sdkKey, set)
  return () => {
    set.delete(wrapped)
    if (set.size === 0) listeners.delete(key.sdkKey)
  }
}

export function clearUiStorageKeys(keys: Array<UiStorageKey<any>>): void {
  for (const key of keys) removeUiValue(key)
}

export function removeUiKeysByPrefix(options: {
  sdkPrefix: string
  legacyPrefix: string
}): void {
  const storage = currentStorage()
  for (const sdkKey of [...memory.keys()]) {
    if (sdkKey.startsWith(options.sdkPrefix)) {
      memory.delete(sdkKey)
      loadedKeys.add(sdkKey)
      bumpRevision(sdkKey)
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const toRemove: string[] = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (key && key.startsWith(options.legacyPrefix)) toRemove.push(key)
      }
      for (const key of toRemove) removeLegacyKey(key)
    }
  } catch {}

  if (!storage) return
  if (typeof storage.listKeys === 'function') {
    try {
      Promise.resolve(storage.listKeys({ prefix: options.sdkPrefix }))
        .then((keys) => {
          if (!Array.isArray(keys)) return
          for (const key of keys) {
            if (typeof key !== 'string') continue
            memory.delete(key)
            loadedKeys.add(key)
            bumpRevision(key)
            callStorageDelete(storage, key).catch((err) => {
              logStorageError('delete', key, err)
            })
          }
        })
        .catch((err) => logStorageError('listKeys', options.sdkPrefix, err))
    } catch (err) {
      logStorageError('listKeys', options.sdkPrefix, err)
    }
  }
}

export function hashStorageSegment(value: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

export function resetUiStorageCache(): void {
  boundStorage = undefined
  memory.clear()
  loadedKeys.clear()
  hydratedKeys.clear()
  hydratePromises.clear()
  revisions.clear()
  listeners.clear()
}
