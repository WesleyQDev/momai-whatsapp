import { describe, it, expect, vi } from 'vitest'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import utils from '../worker-utils'

const {
  MESSAGES_COLLECTION,
  HISTORY_LIST_LIMIT,
  trackHistoryMessage,
  loadHistoryMessages,
  deleteHistoryMessages,
  pruneHistoryMessages
} = utils as any

function stubMomai(options: { declared?: string[]; legacy?: Record<string, any> } = {}) {
  const declared = new Set(options.declared ?? [MESSAGES_COLLECTION])
  const kv = new Map<string, any>(Object.entries(options.legacy ?? {}))
  const rows: any[] = []
  const log = vi.fn()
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
          if (!declared.has(name)) throw Object.assign(new Error('not declared'), { code: 'permission_denied' })
          const id = rows.length + 1
          rows.push({ ...record, id, _rowId: id })
          return { id }
        },
        list: async (name: string, opts: any = {}) => {
          if (!declared.has(name)) throw Object.assign(new Error('not declared'), { code: 'permission_denied' })
          let out = [...rows].reverse()
          const where = opts?.where
          if (where && typeof where === 'object') {
            out = out.filter((r) => Object.entries(where).every(([f, v]) => r[f] === v))
          }
          const offset = Math.max(Number(opts?.offset) || 0, 0)
          const limit = Math.min(Number(opts?.limit) || HISTORY_LIST_LIMIT, HISTORY_LIST_LIMIT)
          return out.slice(offset, offset + limit)
        },
        remove: async (name: string, id: number) => {
          if (!declared.has(name)) throw Object.assign(new Error('not declared'), { code: 'permission_denied' })
          const idx = rows.findIndex((r) => r.id === id || r._rowId === id)
          if (idx !== -1) rows.splice(idx, 1)
          return { ok: true }
        },
        clear: async (name: string) => {
          if (!declared.has(name)) throw Object.assign(new Error('not declared'), { code: 'permission_denied' })
          const removed = rows.length
          rows.length = 0
          return { removed }
        }
      }
    }
  }
}

const entry = { jid: '5511999999999@s.whatsapp.net', text: 'oi', timestamp: 1788725308 }

describe('trackHistoryMessage', () => {
  it('inserts one row per message instead of rewriting history', async () => {
    const { momai, rows, log } = stubMomai()
    await trackHistoryMessage(momai as any, entry, '5511888888888')
    await trackHistoryMessage(momai as any, { ...entry, text: 'tchau' }, '5511888888888')
    expect(rows).toHaveLength(2)
    expect(rows[0]._phone).toBe('5511888888888')
    expect(log).not.toHaveBeenCalled()
  })

  it('logs instead of throwing when the collection is missing', async () => {
    const { momai, log } = stubMomai({ declared: [] })
    await trackHistoryMessage(momai as any, entry, '5511888888888')
    expect(log).toHaveBeenCalled()
  })

  it('refuses to persist an unscoped row when the phone is unknown', async () => {
    const { momai, rows } = stubMomai()
    await trackHistoryMessage(momai as any, entry, null)
    expect(rows).toHaveLength(0)
  })
})

describe('loadHistoryMessages', () => {
  it('prefers the collection over legacy keys', async () => {
    const { momai, rows } = stubMomai({ legacy: { chat_history: [{ ...entry, text: 'old' }] } })
    rows.push({ ...entry, text: 'new', _phone: '111', id: 1 })
    const loaded = await loadHistoryMessages(momai as any, {
      sources: [{ key: 'chat_history', phone: '111' }],
      phone: '111'
    })
    expect(loaded).toHaveLength(1)
    expect(loaded[0].text).toBe('new')
  })

  it('filters collection rows by phone', async () => {
    const { momai, rows } = stubMomai()
    rows.push({ ...entry, text: 'a', _phone: '111', id: 1 })
    rows.push({ ...entry, text: 'b', _phone: '222', id: 2 })
    const loaded = await loadHistoryMessages(momai as any, { sources: [], phone: '222' })
    expect(loaded.map((m: any) => m.text)).toEqual(['b'])
  })

  it('fails closed when the account phone is unknown', async () => {
    const { momai, rows, kv } = stubMomai({ legacy: { chat_history: [entry] } })
    rows.push({ ...entry, text: 'orphan', _phone: '111', id: 1 })
    expect(await loadHistoryMessages(momai as any, { sources: ['chat_history'], phone: null })).toEqual([])
    expect(kv.get('chat_history')).toBeTruthy()
  })

  it('paginates past the host 500-row list cap', async () => {
    const { momai, rows } = stubMomai()
    for (let i = 0; i < 620; i++) {
      rows.push({ ...entry, text: `m${i}`, _phone: '111', id: i + 1 })
    }
    const loaded = await loadHistoryMessages(momai as any, { sources: [], phone: '111' })
    expect(loaded).toHaveLength(620)
  })

  it('falls back to legacy keys and backfills the collection', async () => {
    const { momai, kv, rows } = stubMomai({ legacy: { chat_history: [entry] } })
    const loaded = await loadHistoryMessages(momai as any, {
      sources: [{ key: 'chat_history', phone: '111' }],
      phone: '111'
    })
    expect(loaded).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]._phone).toBe('111')
    expect(kv.has('chat_history')).toBe(false)
  })

  it('ignores legacy sources scoped to a different phone', async () => {
    const { momai, kv } = stubMomai({ legacy: { chat_history: [entry] } })
    const loaded = await loadHistoryMessages(momai as any, {
      sources: [{ key: 'chat_history', phone: '111' }],
      phone: '222'
    })
    expect(loaded).toEqual([])
    expect(kv.get('chat_history')).toHaveLength(1)
  })

  it('returns empty when neither collection nor legacy has data', async () => {
    const { momai } = stubMomai()
    await expect(
      loadHistoryMessages(momai as any, { sources: [{ key: 'chat_history', phone: null }], phone: null })
    ).resolves.toEqual([])
  })
})

describe('pruneHistoryMessages', () => {
  it('clears records older than the retention window', async () => {
    const { momai, rows } = stubMomai()
    rows.push({ ...entry, id: 1 })
    const cleared = await pruneHistoryMessages(momai as any, 30 * 24 * 3600 * 1000)
    expect(cleared.removed).toBe(1)
  })
})

describe('deleteHistoryMessages', () => {
  it('deletes messages from collection matching target JID across formats and suffixes', async () => {
    const { momai, rows } = stubMomai()
    rows.push({ ...entry, _phone: '111', id: 1, _rowId: 1 })
    rows.push({ jid: '5511999999999:1@s.whatsapp.net', text: 'call', _phone: '111', id: 2, _rowId: 2 })
    rows.push({ jid: '5511888888888@s.whatsapp.net', text: 'other', _phone: '111', id: 3, _rowId: 3 })

    const res = await deleteHistoryMessages(
      momai as any,
      ['5511999999999@s.whatsapp.net'],
      { phone: '111' }
    )
    expect(res.removed).toBe(2)
    expect(rows).toHaveLength(1)
    expect(rows[0].text).toBe('other')
  })

  it('fails closed without a phone and leaves rows untouched', async () => {
    const { momai, rows } = stubMomai()
    rows.push({ ...entry, _phone: '111', id: 1, _rowId: 1 })
    const res = await deleteHistoryMessages(momai as any, ['5511999999999@s.whatsapp.net'])
    expect(res.removed).toBe(0)
    expect(rows).toHaveLength(1)
  })

  it('deletes matching messages from legacy KV storage', async () => {
    const { momai, kv } = stubMomai({
      legacy: {
        'chat_history-111': [
          entry,
          { jid: '5511888888888@s.whatsapp.net', text: 'keep' }
        ]
      }
    })

    const res = await deleteHistoryMessages(momai as any, ['5511999999999@s.whatsapp.net'], {
      sources: [{ key: 'chat_history-111', phone: '111' }],
      phone: '111'
    })
    expect(res.removed).toBe(1)
    expect(kv.get('chat_history-111')).toEqual([{ jid: '5511888888888@s.whatsapp.net', text: 'keep' }])
  })
})

