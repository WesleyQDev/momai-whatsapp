// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

interface FakeSocket {
  ev: {
    on(event: string, handler: (...args: any[]) => void): FakeSocket['ev']
    removeAllListeners(event: string): FakeSocket['ev']
    emit(event: string, ...args: any[]): void
  }
  end: ReturnType<typeof vi.fn>
  ws: { close: ReturnType<typeof vi.fn> }
  user: { id: string; lid: string }
  authState: { creds: Record<string, unknown>; keys: Record<string, unknown> }
  sendMessage: ReturnType<typeof vi.fn>
  groupMetadata: ReturnType<typeof vi.fn>
  profilePictureUrl: ReturnType<typeof vi.fn>
  presenceSubscribe: ReturnType<typeof vi.fn>
}

const baileysMock = vi.hoisted(() => ({
  sockets: [] as FakeSocket[],
  createSocket(options: any): FakeSocket {
    const handlers = new Map<string, Set<(...args: any[]) => void>>()
    const ev: FakeSocket['ev'] = {
      on(event, handler) {
        if (!handlers.has(event)) handlers.set(event, new Set())
        handlers.get(event)!.add(handler)
        return ev
      },
      removeAllListeners(event) {
        handlers.delete(event)
        return ev
      },
      emit(event, ...args) {
        for (const handler of handlers.get(event) ?? []) handler(...args)
      }
    }
    const socket: FakeSocket = {
      ev,
      end: vi.fn(),
      ws: { close: vi.fn() },
      user: { id: '5541888888888:1@s.whatsapp.net', lid: '211093884559589:1@lid' },
      authState: options.auth,
      sendMessage: vi.fn(async (jid: string, content: unknown) => ({
        key: { id: 'SENT-1', remoteJid: jid, fromMe: true },
        message: content,
        status: 2
      })),
      groupMetadata: vi.fn(async () => ({ subject: 'Grupo Teste', participants: [] })),
      profilePictureUrl: vi.fn(async () => null),
      presenceSubscribe: vi.fn(async () => undefined)
    }
    baileysMock.sockets.push(socket)
    return socket
  }
}))

const fakeBaileys = {
  makeWASocket: (options: any) => baileysMock.createSocket(options),
  BufferJSON: {
    replacer: (_key: string, value: unknown) => value,
    reviver: (_key: string, value: unknown) => value
  },
  initAuthCreds: () => ({
    registrationId: 123,
    registered: true,
    me: { id: '5541888888888:1@s.whatsapp.net' },
    accountSettings: { unarchiveChats: false }
  }),
  proto: { Message: { AppStateSyncKeyData: { fromObject: (value: unknown) => value } } },
  useMultiFileAuthState: async () => ({
    state: {
      creds: {
        me: { id: '5541888888888:1@s.whatsapp.net' },
        registered: true,
        registrationId: 123
      },
      keys: {}
    },
    saveCreds: vi.fn()
  }),
  DisconnectReason: { loggedOut: 401, restartRequired: 515 },
  fetchLatestBaileysVersion: async () => ({ version: [2, 3000, 0] }),
  makeCacheableSignalKeyStore: (keys: unknown) => keys
}
const fakeBaileysExports = { ...fakeBaileys, default: fakeBaileys }
type WorkerMessage = {
  type: string
  [key: string]: any
}

const storage = new Map<string, unknown>()
const sessionFilesStore = new Map<string, string>()
const messages: WorkerMessage[] = []
const pendingResponses = new Map<string, (result: any) => void>()
let requestSeq = 0
let tempDir = ''
let originalSend: typeof process.send
let originalEnv: NodeJS.ProcessEnv

function storageRequest(msg: WorkerMessage): unknown {
  const [area, method] = msg.method.split('.')
  const args = msg.args ?? []
  if (area === 'storage') {
    switch (method) {
      case 'get':
        return storage.has(String(args[0])) ? storage.get(String(args[0])) : null
      case 'set':
        storage.set(String(args[0]), args[1])
        return true
      case 'delete':
        storage.delete(String(args[0]))
        return true
      case 'getMany':
        return (args[0] as string[]).map((key) => (storage.has(key) ? storage.get(key) : null))
      case 'setMany': {
        const entries = args[0] as Array<[string, unknown]>
        for (const [key, value] of entries) storage.set(key, value)
        return true
      }
      case 'listKeys':
        return [...storage.keys()]
      case 'migrate':
        return true
    }
  }
  if (area === 'collections') {
    switch (method) {
      case 'list':
      case 'search':
        return []
      case 'count':
        return 0
      case 'insert':
      case 'upsert':
        return { id: 1 }
      case 'upsertMany':
        return { upserted: (args[1] as unknown[])?.length ?? 0 }
      case 'remove':
      case 'clear':
        return true
    }
  }
  if (area === 'sessionFiles') {
    switch (method) {
      case 'list':
        return [...sessionFilesStore.keys()]
          .filter((key) => key.startsWith(String(args[0] || '')))
          .sort()
      case 'read': {
        const file = String(args[0] || '')
        if (!sessionFilesStore.has(file)) {
          throw Object.assign(new Error('not found'), { code: 'not_found' })
        }
        return { text: sessionFilesStore.get(file) }
      }
      case 'write':
        sessionFilesStore.set(String(args[0]), String(args[1]))
        return true
      case 'remove':
        sessionFilesStore.delete(String(args[0]))
        return true
    }
  }
  return null
}

async function waitFor<T>(
  predicate: () => T | undefined | null | false,
  timeoutMs = 3000
): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const result = predicate()
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for worker condition')
}

function emitIpc(message: unknown): void {
  ;(process.emit as (event: string, ...args: unknown[]) => boolean)('message', message)
}

function sendCommand(payload: Record<string, unknown>): Promise<any> {
  const requestId = `req-${++requestSeq}`
  const promise = new Promise<any>((resolve) => {
    pendingResponses.set(requestId, resolve)
  })
  emitIpc({ type: 'execute', requestId, payload })
  return promise
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-wa-worker-'))
  originalSend = process.send
  originalEnv = { ...process.env }
  process.env.MOMAI_EXTENSION_STORAGE_DIR = tempDir
  process.env.MOMAI_EXTENSION_ID = 'momai-whatsapp'
  process.env.MOMAI_DATA_DIR = tempDir
  process.send = ((msg: WorkerMessage) => {
    messages.push(msg)
    if (msg.type === 'storage-request') {
      let result: any
      try {
        result = { ok: true, value: storageRequest(msg) }
      } catch (err: any) {
        result = { ok: false, error: err?.message || String(err), errorCode: err?.code }
      }
      queueMicrotask(() => {
        emitIpc({
          type: 'storage-response',
          requestId: msg.requestId,
          result
        })
      })
    } else if (msg.type === 'secure-storage:encrypt') {
      queueMicrotask(() => {
        emitIpc({
          type: 'secure-storage:encrypt-result',
          requestId: (msg as any).requestId,
          ack: { ok: true, encrypted: Buffer.from(String((msg as any).payload?.plain ?? '')).toString('base64') }
        })
      })
    } else if (msg.type === 'response') {
      pendingResponses.get(msg.requestId)?.(msg.result)
      pendingResponses.delete(msg.requestId)
    }
    return true
  }) as typeof process.send

  const nodeRequire = createRequire(import.meta.url)
  const baileysEntry = nodeRequire.resolve('@whiskeysockets/baileys')
  nodeRequire.cache[baileysEntry] = {
    id: baileysEntry,
    filename: baileysEntry,
    loaded: true,
    exports: fakeBaileysExports,
    children: [],
    paths: []
  } as unknown as NodeModule
  const workerEntry = pathToFileURL(path.join(process.cwd(), 'background-worker.ts')).href
  await import(/* @vite-ignore */ workerEntry)
  await waitFor(() => messages.some((msg) => msg.type === 'ready'))
})

afterAll(() => {
  process.send = originalSend
  process.env = originalEnv
  if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
})

describe('worker integration (mocked Baileys + IPC storage)', () => {
  it('boots, acquires the single-instance lock and answers settings/stats handlers', async () => {
    expect(fs.existsSync(path.join(tempDir, 'baileys-auth', 'worker.lock'))).toBe(true)

    const stats = await sendCommand({ toolName: 'get_stats', args: {} })
    expect(stats).toMatchObject({ connected: false, hasCredentials: false, totalMessages: 0 })

    const initial = await sendCommand({ toolName: 'get_settings', args: {} })
    expect(initial).toEqual({
      ok: true,
      settings: { notificationsDisabled: false, statusNotificationsDisabled: true }
    })

    const updated = await sendCommand({
      toolName: 'update_settings',
      args: { notificationsDisabled: true }
    })
    expect(updated).toMatchObject({ ok: true, notificationsDisabled: true })
    const storedSettings = [...storage.entries()].find(([key]) => key.includes('settings'))
    expect(storedSettings?.[1]).toMatchObject({ notificationsDisabled: true })
  })

  it('lists only unique sticker contents from get_stickers', async () => {
    const stickerDir = path.join(tempDir, 'stickers')
    fs.mkdirSync(stickerDir, { recursive: true })
    const duplicate = Buffer.from('RIFF0000WEBP-duplicate-sticker')
    const unique = Buffer.from('RIFF0000WEBP-unique-sticker')
    const older = path.join(stickerDir, 'dup-old.webp')
    const newer = path.join(stickerDir, 'dup-new.webp')
    const other = path.join(stickerDir, 'other.webp')
    fs.writeFileSync(older, duplicate)
    fs.writeFileSync(newer, duplicate)
    fs.writeFileSync(other, unique)
    fs.utimesSync(older, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))

    const result = await sendCommand({ toolName: 'get_stickers', args: {} })
    expect(result).toMatchObject({ ok: true })
    expect(result.stickers).toHaveLength(2)
    expect(result.stickers).toContain('dup-new.webp')
    expect(result.stickers).toContain('other.webp')
    expect(result.stickers).not.toContain('dup-old.webp')
  })

  it('validates and persists automation actions and default contact', async () => {
    const invalid = await sendCommand({
      toolName: 'set_actions',
      args: { actions: 'not-an-array' }
    })
    expect(invalid.ok).toBe(false)

    const actions = [
      { target: 'momai-biblia', tool: 'send_verse', args: { book: 'John' }, when: { contains: 'ora' } },
      { target: 'broken' }
    ]
    const saved = await sendCommand({ toolName: 'set_actions', args: { actions } })
    expect(saved).toMatchObject({
      ok: true,
      actions: [actions[0]]
    })
    const listed = await sendCommand({ toolName: 'get_actions', args: {} })
    expect(listed.actions).toEqual([actions[0]])

    await sendCommand({ toolName: 'set_default_contact', args: { contact: 'Ana' } })
    const defaultContact = await sendCommand({ toolName: 'get_default_contact', args: {} })
    expect(defaultContact).toEqual({ ok: true, contact: 'Ana' })
  })

  it('returns notification payloads and media path policy decisions', async () => {
    const notification = await sendCommand({
      toolName: 'process_notification',
      args: { contact: 'Ana', message: 'Oi', image: 'foto.jpg' }
    })
    expect(notification).toMatchObject({
      quickReplies: [],
      audio: null,
      image: 'foto.jpg'
    })
    expect(String(notification.tts)).toContain('Ana')

    const allowed = await sendCommand({
      toolName: 'media_path_policy',
      args: { args: { image: 'data:image/png;base64,AAAA' } }
    })
    expect(JSON.parse(allowed.instruction)).toEqual({ policy: 'allow' })

    const ask = await sendCommand({
      toolName: 'media_path_policy',
      args: { args: { image: 'C:\\temp\\foto.png' } }
    })
    expect(JSON.parse(ask.instruction)).toMatchObject({ policy: 'ask' })
  })

  it('uses mocked Baileys to trigger pairing QR and emits qr_code / connection events', async () => {
    const pending = sendCommand({ toolName: 'show_connection_qr', args: {} })
    const socket = await waitFor(() => baileysMock.sockets[0])
    socket.ev.emit('connection.update', { qr: 'login-qr-data' })

    const result = await pending
    expect(result).toMatchObject({
      ok: true,
      pending: true,
      structuredResponse: {
        type: 'whatsapp-connection-qr',
        data: {
          state: 'pending',
          generatedAt: expect.any(Number)
        }
      }
    })
    // SEC-09: the bearer QR is never returned to the tool transcript; it is
    // delivered only through the authenticated qr_code event.
    expect(JSON.stringify(result)).not.toContain('login-qr-data')
    await waitFor(() =>
      messages.find(
        (msg) => msg.type === 'event' && msg.eventType === 'qr_code' && msg.data?.qr === 'login-qr-data'
      )
    )
  })

  it('tracks an incoming Baileys message and emits the whatsapp_message automation event', async () => {
    const socket = await waitFor(() => baileysMock.sockets[0])
    const futureSec = Math.floor(Date.now() / 1000) + 2
    socket.ev.emit('messages.upsert', {
      type: 'notify',
      messages: [
        {
          key: {
            id: 'IN-1',
            remoteJid: '5511999999999@s.whatsapp.net',
            fromMe: false
          },
          pushName: 'Ana',
          message: { conversation: 'Olá, tudo bem?' },
          messageTimestamp: futureSec
        }
      ]
    })

    const event = await waitFor(
      () =>
        messages.find(
          (msg) =>
            msg.type === 'event' &&
            msg.eventType === 'whatsapp_message' &&
            (msg.data as any)?.id === 'IN-1'
        ) ?? false,
      4000
    )
    expect(event.data).toMatchObject({
      contact: 'Ana',
      contactJid: '5511999999999@s.whatsapp.net',
      message: 'Olá, tudo bem?',
      isGroup: false,
      timestamp: futureSec,
      id: 'IN-1'
    })
    expect(event.data).toHaveProperty('senderName')
  })
})
