import { COMMAND_PATH } from './api'

export type QrRequestOutcome =
  | { status: 'ready'; qr: string; expiresIn?: number }
  | { status: 'pending' }
  | { status: 'connected' }
  | { status: 'error'; messageKey: string; detail?: string }

export interface QrCommandData {
  qr?: unknown
  connected?: unknown
  pending?: unknown
  expiresIn?: unknown
  ok?: unknown
  error?: unknown
}

export interface QrCommandResponse {
  ok?: unknown
  error?: unknown
  data?: QrCommandData | null
}

function toDetail(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (value instanceof Error && value.message) return value.message
  return undefined
}

/**
 * Maps a request_qr command round-trip to a UI outcome. Every branch returns
 * an explicit state so a failed pairing can never resolve to silence.
 */
export function resolveQrRequestOutcome(
  response: QrCommandResponse | null | undefined,
  requestError?: unknown
): QrRequestOutcome {
  if (requestError) {
    return { status: 'error', messageKey: 'page.reconnect_failed', detail: toDetail(requestError) }
  }
  const data = response?.data
  if (data && typeof data.qr === 'string' && data.qr.trim()) {
    const expiresIn = Number(data.expiresIn)
    return {
      status: 'ready',
      qr: data.qr,
      ...(Number.isFinite(expiresIn) && expiresIn > 0 ? { expiresIn } : {})
    }
  }
  if (data && data.connected === true) {
    return { status: 'connected' }
  }
  if (data && data.pending === true) {
    return { status: 'pending' }
  }
  if (data && data.ok === false) {
    return { status: 'error', messageKey: 'page.reconnect_failed', detail: toDetail(data.error) }
  }
  if (response && response.ok === false) {
    return { status: 'error', messageKey: 'page.reconnect_failed', detail: toDetail(response.error) }
  }
  return { status: 'error', messageKey: 'page.reconnect_failed', detail: toDetail(data) }
}

/**
 * Single-flight wrapper: while a call is in progress every caller awaits the
 * same promise (including callers asking for different options). Once it
 * settles the next call starts a fresh request.
 */
export function createSingleFlight<TArgs extends unknown[], TResult>(
  loader: (...args: TArgs) => Promise<TResult>
): (...args: TArgs) => Promise<TResult> {
  let inFlight: Promise<TResult> | null = null
  return (...args: TArgs) => {
    if (inFlight) return inFlight
    let loaded: Promise<TResult>
    try {
      loaded = Promise.resolve(loader(...args))
    } catch (err) {
      loaded = Promise.reject(err)
    }
    let promise!: Promise<TResult>
    promise = loaded.finally(() => {
      if (inFlight === promise) inFlight = null
    })
    inFlight = promise
    return promise
  }
}

/**
 * Sends request_qr and maps every result (including transport failures) to an
 * explicit outcome. Never throws and never returns null.
 */
export async function fetchQrOutcome(
  post: (path: string, body: unknown) => Promise<QrCommandResponse>,
  force: boolean
): Promise<QrRequestOutcome> {
  try {
    const response = await post(COMMAND_PATH, {
      toolName: 'request_qr',
      args: { force }
    })
    return resolveQrRequestOutcome(response ?? null)
  } catch (err) {
    return resolveQrRequestOutcome(null, err)
  }
}
