import { describe, it, expect, vi } from 'vitest'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import utils from '../worker-utils'

const { createIpcMomai } = utils as any

function loopbackTransport() {
  const listeners: Array<(msg: any) => void> = []
  let seq = 0
  const send = vi.fn((msg: any) => {
    if (msg.type !== 'storage-request') return
    const id = (msg.requestId || `r${seq++}`).toString()
    queueMicrotask(() => {
      for (const fn of listeners) {
        fn({ type: 'storage-response', requestId: id, result: { ok: true, value: `v:${msg.method}` } })
      }
    })
  })
  const onResponse = (fn: (msg: any) => void) => {
    listeners.push(fn)
  }
  return { send, onResponse }
}

describe('createIpcMomai', () => {
  it('routes storage calls over IPC and unwraps values', async () => {
    const { send, onResponse } = loopbackTransport()
    const momai = createIpcMomai({ send, onResponse, storageDir: '/data/ext' })
    expect(momai.storage.storageDir).toBe('/data/ext')
    await expect(momai.storage.get('k')).resolves.toBe('v:storage.get')
    await expect(momai.collections.list('messages')).resolves.toBe('v:collections.list')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][0]).toMatchObject({ type: 'storage-request', method: 'storage.get' })
  })

  it('rejects with the host error code', async () => {
    const listeners: Array<(msg: any) => void> = []
    const send = vi.fn((msg: any) => {
      queueMicrotask(() => {
        for (const fn of listeners) {
          fn({
            type: 'storage-response',
            requestId: msg.requestId,
            result: { ok: false, error: 'nope', errorCode: 'permission_denied' }
          })
        }
      })
    })
    const momai = createIpcMomai({ send, onResponse: (fn: (msg: any) => void) => listeners.push(fn), storageDir: '/d' })
    const failure = await momai.collections.insert('other', {}).catch((err: any) => err)
    expect(failure.code).toBe('permission_denied')
  })

  it('times out instead of hanging forever', async () => {
    const momai = createIpcMomai({ send: vi.fn(), onResponse: () => {}, storageDir: '/d', timeoutMs: 20 })
    await expect(momai.storage.get('k')).rejects.toThrow(/timeout/)
  })
})
