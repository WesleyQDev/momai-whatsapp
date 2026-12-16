import sdk from 'momai:sdk'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/** True for loopback hostnames (IPv4 loopback range, localhost and IPv6 ::1). */
export function isLoopbackHostname(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase()
  if (!host) return false
  if (LOOPBACK_HOSTS.has(host)) return true
  return /^127(?:\.\d{1,3}){3}$/.test(host)
}

/**
 * Validates and normalizes a host-provided API base URL. Only HTTPS origins or
 * plain HTTP on loopback are accepted; anything else (remote HTTP, file:,
 * javascript:, credentials, query/hash) fails explicitly instead of silently
 * falling back to a hardcoded endpoint.
 */
export function validateApiBaseUrl(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) {
    throw new Error('URL base da API indisponivel.')
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('URL base da API invalida.')
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL base da API nao pode conter credenciais.')
  }
  if (parsed.search || parsed.hash) {
    throw new Error('URL base da API nao pode conter query ou fragmento.')
  }
  const isHttps = parsed.protocol === 'https:'
  const isLoopbackHttp = parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)
  if (!isHttps && !isLoopbackHttp) {
    throw new Error('URL base da API deve usar HTTPS ou loopback HTTP.')
  }
  return value.replace(/\/+$/, '')
}

/**
 * Resolves the host API base URL from every surface an extension may run on
 * (page, overlay panel and widgets). There is no hardcoded HTTP fallback: if
 * the host does not provide a valid base URL the call fails explicitly.
 */
export function getApiBaseUrl(): string {
  const fromHost =
    (window as any)?.momaiAPI?.getApiBaseUrl?.() ||
    (window as any)?.api?.getApiBaseUrl?.()
  if (fromHost) return validateApiBaseUrl(fromHost)
  const fromSdk = (sdk as any)?.API_URL
  if (fromSdk) return validateApiBaseUrl(fromSdk)
  throw new Error('URL base da API indisponivel.')
}

/** Same as getApiBaseUrl, but returns null for URL builders that render nothing. */
export function tryGetApiBaseUrl(): string | null {
  try {
    return getApiBaseUrl()
  } catch {
    return null
  }
}
