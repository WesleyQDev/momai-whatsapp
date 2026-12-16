/**
 * Generic incoming share-intent contract. Another extension may store a
 * pending share in sessionStorage under PENDING_SHARE_KEY and/or dispatch the
 * SHARE_EVENT CustomEvent, then ask the host to open this tab. When the user
 * selects a contact or conversation, the page consumes the pending share
 * exactly once and passes it as `initialDraft` to the chat overlay, which
 * pre-fills the composer.
 *
 * Payloads are bounded and short-lived: stale entries are discarded, text is
 * capped and the producer id (`source`) must be a valid extension id. The
 * host share API (`sdk.share`) remains the preferred channel for new flows.
 */
export const PENDING_SHARE_KEY = 'momai_whatsapp_pending_share'
export const SHARE_EVENT = 'momai_whatsapp_share'
export const PENDING_SHARE_MAX_AGE_MS = 5 * 60 * 1000
export const MAX_SHARE_TEXT_LENGTH = 10_000
const MAX_FUTURE_SKEW_MS = 60 * 1000
const SOURCE_PATTERN = /^momai-[a-z0-9][a-z0-9-]{0,55}$/

export interface PendingShare {
  text: string
  source?: string
  at: number
}

export function isValidShareSource(source: unknown): source is string {
  return typeof source === 'string' && SOURCE_PATTERN.test(source)
}

function isFreshTimestamp(at: unknown, now: number): at is number {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return false
  if (at - now > MAX_FUTURE_SKEW_MS) return false
  return now - at <= PENDING_SHARE_MAX_AGE_MS
}

function normalizeShare(
  detail: unknown,
  now: number,
  requireTimestamp: boolean
): PendingShare | null {
  if (!detail || typeof detail !== 'object') return null
  const { text, source, at } = detail as Record<string, unknown>
  if (typeof text !== 'string' || !text.trim()) return null
  if (text.length > MAX_SHARE_TEXT_LENGTH) return null
  if (source !== undefined && !isValidShareSource(source)) return null
  if (requireTimestamp) {
    if (!isFreshTimestamp(at, now)) return null
  } else if (at !== undefined && !isFreshTimestamp(at, now)) {
    return null
  }
  return {
    text,
    source,
    at: typeof at === 'number' ? at : now
  }
}

function parsePayload(raw: string | null | undefined, now: number): PendingShare | null {
  if (!raw) return null
  try {
    return normalizeShare(JSON.parse(raw), now, true)
  } catch {
    return null
  }
}

export function parseShareDetail(detail: unknown, now = Date.now()): PendingShare | null {
  return normalizeShare(detail, now, true)
}

export function readPendingShare(now = Date.now()): PendingShare | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const raw = sessionStorage.getItem(PENDING_SHARE_KEY)
    if (!raw) return null
    const parsed = parsePayload(raw, now)
    if (!parsed) sessionStorage.removeItem(PENDING_SHARE_KEY)
    return parsed
  } catch {
    return null
  }
}

export function writePendingShare(text: string, source?: string): boolean {
  try {
    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > MAX_SHARE_TEXT_LENGTH
    ) {
      return false
    }
    if (source !== undefined && !isValidShareSource(source)) return false
    if (typeof sessionStorage === 'undefined') return false
    sessionStorage.setItem(
      PENDING_SHARE_KEY,
      JSON.stringify({ text, source, at: Date.now() })
    )
    return true
  } catch {
    // The live CustomEvent path still delivers the share.
    return false
  }
}

export function clearPendingShare(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(PENDING_SHARE_KEY)
  } catch {
    // Best effort only.
  }
}
