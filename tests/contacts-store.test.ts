import { describe, it, expect, vi } from 'vitest'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import utils from '../worker-utils'

const {
  CONTACTS_COLLECTION,
  loadContacts,
  syncContacts,
  rekeyContacts,
  fetchContactPage,
  searchContacts,
  mapWithConcurrency
} = utils as any

function stubMomai(options: { declared?: string[]; legacy?: Record<string, any>; rows?: any[] } = {}) {
  const declared = new Set(options.declared ?? [CONTACTS_COLLECTION])
  const kv = new Map<string, any>(Object.entries(options.legacy ?? {}))
  const rows: any[] = (options.rows ?? []).map((r, i) => ({ ...r, _rowId: i + 1 }))
  let seq = rows.length
  const log = vi.fn()
  const table = (name: string) => {
    if (!declared.has(name)) throw Object.assign(new Error('not declared'), { code: 'permission_denied' })
    return rows
  }
  return {
    log,
    kv,
    rows,
    momai: {
      log,
      storage: {
        get: async (key: string) => kv.get(key) ?? null,
        set: async (key: string, value: any) => {
          kv.set(key, value)
        },
        delete: async (key: string) => {
          kv.delete(key)
        }
      },
      collections: {
        insert: async (name: string, record: any) => {
          table(name)
          seq += 1
          rows.push({ ...record, _rowId: seq })
          return { id: seq }
        },
        list: async (name: string, opts?: any) => {
          let out = [...table(name)]
          const where = opts?.where
          if (where && typeof where === 'object') {
            out = out.filter((r) => Object.entries(where).every(([f, v]) => r[f] === v))
          }
          const orderBy = opts?.orderBy ?? 'id'
          out.sort((a, b) => {
            const av = orderBy === 'id' ? a._rowId : a[orderBy]
            const bv = orderBy === 'id' ? b._rowId : b[orderBy]
            if (av === bv) return 0
            return (av < bv ? -1 : 1) * (opts?.order === 'asc' ? 1 : -1)
          })
          const offset = Math.max(opts?.offset || 0, 0)
          const limit = opts?.limit ?? 50
          return out.slice(offset, offset + limit)
        },
        count: async (name: string, opts?: any) => {
          let out = [...table(name)]
          const where = opts?.where
          if (where && typeof where === 'object') {
            out = out.filter((r) => Object.entries(where).every(([f, v]) => r[f] === v))
          }
          return { count: out.length }
        },
        search: async (name: string, query: string, opts?: any) => {
          let out = [...table(name)]
          const where = opts?.where
          if (where && typeof where === 'object') {
            out = out.filter((r) => Object.entries(where).every(([f, v]) => r[f] === v))
          }
          const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
          if (words.length === 0) return []
          out = out.filter((r) => {
            const hay = JSON.stringify(r).toLowerCase()
            return words.every((w) => hay.includes(w))
          })
          const limit = opts?.limit ?? 50
          return out.slice(0, limit)
        },
        remove: async (name: string, id: number) => {
          const all = table(name)
          const index = all.findIndex((r) => r._rowId === id)
          if (index >= 0) all.splice(index, 1)
          return { ok: true }
        },
        upsert: async (name: string, record: any) => {
          const all = table(name)
          const index = all.findIndex((r) => r._key === record._key)
          if (index >= 0) {
            all[index] = { ...record, _rowId: all[index]._rowId }
            return { id: all[index]._rowId, updated: true }
          }
          seq += 1
          all.push({ ...record, _rowId: seq })
          return { id: seq, updated: false }
        },
        upsertMany: async (name: string, records: any[]) => {
          const all = table(name)
          for (const record of records) {
            const index = all.findIndex((r) => r._key === record._key)
            if (index >= 0) all[index] = { ...record, _rowId: all[index]._rowId }
            else {
              seq += 1
              all.push({ ...record, _rowId: seq })
            }
          }
          return { upserted: records.length }
        }
      }
    }
  }
}

const ana = { id: 'ana@s.whatsapp.net', name: 'Ana' }
const bia = { id: 'bia@s.whatsapp.net', name: 'Bia' }

describe('loadContacts', () => {
  it('rebuilds the map from collection rows filtered by phone', async () => {
    const { momai } = stubMomai({
      rows: [
        { ...ana, _phone: '111' },
        { ...bia, _phone: '222' }
      ]
    })
    const map = await loadContacts(momai as any, { sources: [], phone: '111' })
    expect(Object.keys(map)).toEqual(['ana@s.whatsapp.net'])
    expect(map['ana@s.whatsapp.net'].name).toBe('Ana')
  })

  it('falls back to legacy keys and backfills stamped rows', async () => {
    const legacy = { 'wa_contacts-111': { [ana.id]: ana } }
    const { momai, kv, rows } = stubMomai({ legacy })
    const map = await loadContacts(momai as any, {
      sources: [{ key: 'wa_contacts-111', phone: '111' }],
      phone: '111'
    })
    expect(Object.keys(map)).toEqual([ana.id])
    expect(rows).toHaveLength(1)
    expect(rows[0]._key).toBe('111:ana@s.whatsapp.net')
    expect(kv.has('wa_contacts-111')).toBe(false)
  })

  it('returns empty when nothing is stored anywhere', async () => {
    const { momai } = stubMomai()
    await expect(loadContacts(momai as any, { sources: [], phone: '111' })).resolves.toEqual({})
  })

  it('fails closed when the phone is unknown', async () => {
    const { momai, kv, rows } = stubMomai({
      legacy: { wa_contacts: { [ana.id]: ana } },
      rows: [{ ...ana, _phone: '111' }]
    })
    await expect(loadContacts(momai as any, { sources: ['wa_contacts'], phone: null })).resolves.toEqual({})
    expect(rows).toHaveLength(1)
    expect(kv.has('wa_contacts')).toBe(true)
  })

  it('paginates contacts past the host 500-row list cap', async () => {
    const rows = Array.from({ length: 530 }, (_, i) => ({
      id: `55${String(i).padStart(10, '0')}@s.whatsapp.net`,
      name: `C${i}`,
      _phone: '111'
    }))
    const { momai } = stubMomai({ rows })
    const map = await loadContacts(momai as any, { sources: [], phone: '111' })
    expect(Object.keys(map)).toHaveLength(530)
  })
})

describe('syncContacts', () => {
  it('upserts only changed contacts and removes deleted ones', async () => {
    const { momai, rows } = stubMomai({
      rows: [
        { ...ana, name: 'Ana Old', _phone: '111', _key: '111:ana@s.whatsapp.net' },
        { ...bia, _phone: '111', _key: '111:bia@s.whatsapp.net' }
      ]
    })
    const previous = {
      [ana.id]: JSON.stringify({ ...ana, name: 'Ana Old' }),
      [bia.id]: JSON.stringify({ ...bia })
    }
    const map = { [ana.id]: ana, [`new@s.whatsapp.net`]: { id: 'new@s.whatsapp.net', name: 'New' } }
    const result = await syncContacts(momai as any, {
      phone: '111',
      map,
      snapshot: JSON.stringify(previous)
    })
    expect(rows).toHaveLength(2)
    expect(rows.find((r) => r._key === '111:ana@s.whatsapp.net').name).toBe('Ana')
    expect(result.stats).toEqual({ upserted: 2, removed: 1 })
    expect(result.snapshot).toBeTruthy()
  })

  it('does nothing when the map is unchanged', async () => {
    const { momai, rows } = stubMomai({
      rows: [{ ...ana, _phone: '111', _key: '111:ana@s.whatsapp.net' }]
    })
    const map = { [ana.id]: { ...ana } }
    const first = await syncContacts(momai as any, { phone: '111', map, snapshot: null })
    const second = await syncContacts(momai as any, { phone: '111', map, snapshot: first.snapshot })
    expect(second.stats).toEqual({ upserted: 0, removed: 0 })
    expect(rows).toHaveLength(1)
  })

  it('rekeys unscoped rows once the phone is known', async () => {
    const { momai, rows } = stubMomai({
      rows: [{ ...ana, _phone: null, _key: ':ana@s.whatsapp.net' }]
    })
    await expect(rekeyContacts(momai as any)).resolves.toEqual({ removed: 1 })
    expect(rows).toHaveLength(0)
  })

  it('refuses to persist contacts when the phone is unknown', async () => {
    const { momai, rows } = stubMomai()
    const result = await syncContacts(momai as any, { phone: null, map: { [ana.id]: ana } })
    expect(result.stats).toEqual({ upserted: 0, removed: 0 })
    expect(rows).toHaveLength(0)
  })
})

describe('fetchContactPage', () => {
  it('returns only the requested window, newest sort first', async () => {
    const { momai } = stubMomai({
      rows: [
        { ...ana, sortKey: 'ana', isGroup: false, _phone: '111' },
        { ...bia, sortKey: 'bia', isGroup: false, _phone: '111' },
        { id: 'g@g.us', sortKey: 'grupo', isGroup: true, _phone: '111' }
      ]
    })
    const page = await fetchContactPage(momai as any, { phone: '111', groupsOnly: false, limit: 1, offset: 1 })
    expect(page?.contacts.map((c: any) => c.sortKey)).toEqual(['bia'])
    expect(page?.total).toBe(2)
  })

  it('returns null without an account phone so memory fallback is used', async () => {
    const { momai } = stubMomai({ rows: [{ ...ana, _phone: '111', sortKey: 'ana' }] })
    await expect(fetchContactPage(momai as any, { phone: null })).resolves.toBeNull()
  })

  it('returns null without collections so callers use memory', async () => {
    const { momai } = stubMomai({ declared: [] })
    await expect(fetchContactPage(momai as any, { phone: '111' })).resolves.toBeNull()
  })
})

describe('searchContacts', () => {
  it('finds contacts by text scoped to the phone', async () => {
    const { momai } = stubMomai({
      rows: [
        { ...ana, name: 'Ana Beatriz', _phone: '111' },
        { ...bia, name: 'Bia', _phone: '111' },
        { ...ana, name: 'Ana Beatriz', _phone: '222' }
      ]
    })
    const found = await searchContacts(momai as any, { phone: '111', query: 'ana bea' })
    expect(found?.map((c: any) => c.name)).toEqual(['Ana Beatriz'])
  })

  it('returns null without an account phone so callers use memory', async () => {
    const { momai } = stubMomai({ rows: [{ ...ana, name: 'Ana', _phone: '111' }] })
    await expect(searchContacts(momai as any, { phone: null, query: 'ana' })).resolves.toBeNull()
  })

  it('returns null without collections so callers use memory', async () => {
    const { momai } = stubMomai({ declared: [] })
    await expect(searchContacts(momai as any, { phone: '111', query: 'ana' })).resolves.toBeNull()
  })
})

describe('mapWithConcurrency', () => {
  it('runs bounded parallel tasks preserving order', async () => {
    let running = 0
    let peak = 0
    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n: number) => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((resolve) => setTimeout(resolve, 10))
      running -= 1
      return n * 2
    })
    expect(results).toEqual([2, 4, 6, 8, 10])
    expect(peak).toBeLessThanOrEqual(2)
  })
})
