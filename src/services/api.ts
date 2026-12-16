import sdk from 'momai:sdk'
import { getApiBaseUrl } from '../utils/apiBase'

/** Canonical extension id. Every route/media URL uses this single constant. */
export const EXTENSION_ID = 'momai-whatsapp'

/** Canonical command endpoint for this extension. */
export const COMMAND_PATH = `/extensions/${EXTENSION_ID}/command`

/** Reads the host session token, failing explicitly when it is missing. */
export function getSessionToken(): string {
  const host = (window as any)?.api || (window as any)?.momaiAPI
  const raw = typeof host?.getSessionToken === 'function' ? host.getSessionToken() : ''
  const token = typeof raw === 'string' ? raw.trim() : ''
  if (!token) {
    throw new Error('Sessao da API indisponivel (token ausente).')
  }
  return token
}

/**
 * Validates both the API base URL (HTTPS or loopback HTTP) and the session
 * token before any command leaves the renderer. Missing/invalid configuration
 * fails explicitly instead of sending an unauthenticated request.
 */
export function assertApiReady(): { baseUrl: string; token: string } {
  return {
    baseUrl: getApiBaseUrl(),
    token: getSessionToken()
  }
}

function assertSdkClient(): void {
  if (typeof (sdk as any)?.api?.post !== 'function') {
    throw new Error('Cliente da API indisponivel.')
  }
}

async function sdkPost(path: string, body?: any): Promise<any> {
  assertApiReady()
  assertSdkClient()
  return sdk.api.post(path, body)
}

async function sdkGet(path: string): Promise<any> {
  assertApiReady()
  if (typeof (sdk as any)?.api?.get !== 'function') {
    throw new Error('Cliente da API indisponivel.')
  }
  return sdk.api.get(path)
}

async function sdkDelete(path: string): Promise<any> {
  assertApiReady()
  if (typeof (sdk as any)?.api?.delete !== 'function') {
    throw new Error('Cliente da API indisponivel.')
  }
  return sdk.api.delete(path)
}

export interface CommandFetchOptions {
  keepalive?: boolean
  signal?: AbortSignal
}

/**
 * Raw fetch variant of the command channel, shared by surfaces that need a raw
 * Response (delete/send error status) or keepalive. Uses the same validated
 * base URL, token and canonical path as `api.post`.
 */
export async function fetchCommand(
  body: unknown,
  options: CommandFetchOptions = {}
): Promise<Response> {
  const { baseUrl, token } = assertApiReady()
  const init: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Session-Token': token
    },
    body: JSON.stringify(body)
  }
  if (options.keepalive) init.keepalive = true
  if (options.signal) init.signal = options.signal
  return fetch(`${baseUrl}${COMMAND_PATH}`, init)
}

export const api = {
  get: (path: string) => sdkGet(path),
  post: (path: string, body?: any) => sdkPost(path, body),
  patch: (path: string, body?: any) => sdkPost(path, body),
  delete: (path: string) => sdkDelete(path)
}
