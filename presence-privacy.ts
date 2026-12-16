'use strict'

// Presence privacy rules that mirror WhatsApp's visibility categories:
// Todos (all), Meus contatos (contacts), Meus contatos exceto... (except) and
// Ninguém (none). Pure module: no I/O, no timers, so the worker and the tests
// share the exact same decision logic.
//
// The worker never delivers a presence field that the rules do not allow:
// `applyPresencePolicy` is the single gate used by both the `presence_update`
// event stream and the `get_presence` tool, so a field omitted there can never
// leak through another path.

const PRIVACY_MODES = ['all', 'contacts', 'except', 'none']
const MAX_EXCEPTIONS = 500
// Cached last-seen values expire; presence is historical but not permanent.
const PRESENCE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * @typedef {'all' | 'contacts' | 'except' | 'none'} PrivacyMode
 *
 * @typedef {{ mode: PrivacyMode, exceptions: string[] }} PrivacyRule
 *
 * @typedef {{ jid: string, phone?: string | null, isContact?: boolean }} PresenceSubject
 *
 * @typedef {{ online?: boolean, lastSeen?: number | null, updatedAt?: number }} PresenceSnapshot
 *
 * @typedef {{
 *   online: PrivacyRule,
 *   lastSeen: PrivacyRule,
 *   perContact: Record<string, { online?: PrivacyRule, lastSeen?: PrivacyRule }>,
 *   customized: boolean
 * }} PresencePrivacyPolicy
 */

/** @returns {boolean} whether `value` is one of the supported rule modes */
function isPrivacyMode(value: unknown): boolean {
  return typeof value === 'string' && PRIVACY_MODES.includes(value)
}

/** Keeps only digits so exceptions can be compared across jid/phone formats. */
function normalizePhone(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '')
}

/** Normalizes a single rule; invalid input falls back to the safe `none`. */
function normalizeRule(raw: any, fallback?: any): any {
  const base = fallback && isPrivacyMode(fallback.mode) ? fallback : { mode: 'none', exceptions: [] }
  if (raw === undefined || raw === null) {
    return { mode: base.mode, exceptions: [...(base.exceptions || [])] }
  }
  const mode = typeof raw === 'string' ? raw : raw.mode
  if (!isPrivacyMode(mode)) {
    return { mode: base.mode, exceptions: [...(base.exceptions || [])] }
  }
  const list = Array.isArray(raw?.exceptions) ? raw.exceptions : []
  const exceptions: string[] = []
  for (const item of list) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    if (exceptions.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) continue
    exceptions.push(trimmed)
    if (exceptions.length >= MAX_EXCEPTIONS) break
  }
  return { mode, exceptions }
}

/** Normalizes a full policy, preserving valid fields and defaulting the rest. */
function normalizePolicy(raw: any): any {
  const source = raw && typeof raw === 'object' ? raw : {}
  const perContact: Record<string, any> = {}
  const rawPerContact = source.perContact && typeof source.perContact === 'object' ? source.perContact : {}
  for (const [key, value] of Object.entries<any>(rawPerContact)) {
    const normalizedKey = normalizeSubjectKey(key)
    if (!normalizedKey || !value || typeof value !== 'object') continue
    const override: Record<string, any> = {}
    if (value.online !== undefined) override.online = normalizeRule(value.online)
    if (value.lastSeen !== undefined) override.lastSeen = normalizeRule(value.lastSeen)
    if (Object.keys(override).length > 0) perContact[normalizedKey] = override
  }
  return {
    online: normalizeRule(source.online),
    lastSeen: normalizeRule(source.lastSeen),
    perContact,
    customized: source.customized === true
  }
}

/** Normalizes a contact key (`jid`, `phone` or bare digits) to digits when possible. */
function normalizeSubjectKey(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text) return ''
  const digits = normalizePhone(text)
  return digits || text.toLowerCase()
}

/** Candidate keys of a subject, used to match per-contact overrides/exceptions. */
function subjectKeys(subject: any): Set<string> {
  const keys = new Set<string>()
  const addValue = (value: unknown) => {
    if (value === null || value === undefined) return
    const raw = String(value).trim().toLowerCase()
    if (!raw) return
    keys.add(raw)
    const local = raw.split('@')[0].split(':')[0]
    if (local) {
      keys.add(local)
      const digits = normalizePhone(local)
      if (digits) keys.add(digits)
    }
    const fullDigits = normalizePhone(raw)
    if (fullDigits) keys.add(fullDigits)
  }
  addValue(subject?.jid)
  addValue(subject?.lid)
  addValue(subject?.phoneJid)
  addValue(subject?.standardJid)
  addValue(subject?.phone)
  for (const list of [subject?.jids, subject?.aliases, subject?.phones]) {
    if (Array.isArray(list)) for (const value of list) addValue(value)
  }
  return keys
}

function matchesExceptions(exceptions: string[], subject: any): boolean {
  if (!Array.isArray(exceptions) || exceptions.length === 0) return false
  const keys = subjectKeys(subject)
  return exceptions.some((entry) => {
    const normalized = normalizeSubjectKey(entry)
    if (!normalized) return false
    if (keys.has(normalized)) return true
    const digits = normalizePhone(entry)
    return Boolean(digits) && keys.has(digits)
  })
}

/**
 * Evaluates one rule against a subject.
 *
 * @param {PrivacyRule} rule
 * @param {PresenceSubject} subject
 * @returns {boolean}
 */
function ruleAllows(rule: any, subject: any): boolean {
  const mode = rule?.mode
  if (mode === 'all') return true
  if (mode === 'none') return false
  const isContact = subject?.isContact === true
  if (mode === 'contacts') return isContact
  if (mode === 'except') return isContact && !matchesExceptions(rule?.exceptions || [], subject)
  return false
}

/**
 * Resolves the rule that applies to a feature for a subject: per-contact
 * override first, then the policy-wide rule for that feature.
 */
function resolveRule(policy: any, feature: any, subject: any): any {
  const keys = subjectKeys(subject)
  const overrides = policy?.perContact || {}
  for (const key of keys) {
    const override = overrides[key]
    if (override && override[feature]) return override[feature]
  }
  return policy?.[feature] || { mode: 'none', exceptions: [] }
}

/** Convenience wrapper used by the worker and the tests. */
function policyAllows(policy: any, feature: any, subject: any): boolean {
  return ruleAllows(resolveRule(policy, feature, subject), subject)
}

/**
 * Maps a WhatsApp privacy category value to a rule. `contact_blacklist` has no
 * server-side readable list, so the exceptions stay local to the policy.
 *
 * @param {unknown} value e.g. `all`, `contacts`, `contact_blacklist`, `none`
 * @returns {PrivacyRule | null} null when the value is unknown
 */
function ruleFromWhatsAppPrivacy(value: unknown): any {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === 'all') return { mode: 'all', exceptions: [] }
  if (text === 'contacts') return { mode: 'contacts', exceptions: [] }
  if (text === 'contact_blacklist') return { mode: 'except', exceptions: [] }
  if (text === 'none') return { mode: 'none', exceptions: [] }
  return null
}

/**
 * Builds the default policy from the account's own WhatsApp privacy choices so
 * the extension never invents a visibility rule.
 *
 * `online: match_last_seen` deliberately maps to `all` instead of mirroring the
 * last-seen rule: WhatsApp already applies that reciprocity server-side, so
 * mirroring it again here would hide "online" from anyone who is not in the
 * address book — even when the server sent the presence. The local rules stay
 * fully configurable by the user.
 *
 * Unknown categories and missing settings fail closed to `none`: before the
 * account categories are known the extension must not expose online/last-seen.
 *
 * @param {Record<string, string>} settings result of `fetchPrivacySettings()`
 */
function derivePolicyFromWhatsAppPrivacy(settings: any): any {
  const source = settings && typeof settings === 'object' ? settings : {}
  const lastSeen = ruleFromWhatsAppPrivacy(source.last) || { mode: 'none', exceptions: [] }
  const onlineRaw = String(source.online ?? '').trim().toLowerCase()
  const online =
    onlineRaw === 'match_last_seen'
      ? { mode: 'all', exceptions: [] }
      : ruleFromWhatsAppPrivacy(onlineRaw) || { mode: 'none', exceptions: [] }
  return {
    online,
    lastSeen,
    perContact: {},
    customized: false
  }
}

/**
 * Fail-closed policy used before the account categories are known and whenever
 * a sync fails: no presence field is exposed until visibility is known.
 */
function createDefaultPolicy(): any {
  return {
    online: { mode: 'none', exceptions: [] },
    lastSeen: { mode: 'none', exceptions: [] },
    perContact: {},
    customized: false
  }
}

/** A subscription is only worth it when at least one field may be exposed. */
function shouldSubscribePresence(policy: any, subject: any): boolean {
  return policyAllows(policy, 'online', subject) || policyAllows(policy, 'lastSeen', subject)
}

/**
 * Normalizes a Baileys `presence.update` entry. `lastSeen` arrives in seconds.
 *
 * @param {{ lastKnownPresence?: string, lastSeen?: number }} data
 * @returns {{ online: boolean, lastSeen: number | null }}
 */
function parsePresenceData(data: any): any {
  const online = data?.lastKnownPresence === 'available'
  const raw = Number(data?.lastSeen)
  const lastSeen = Number.isFinite(raw) && raw > 0 ? Math.round(raw * 1000) : null
  return { online, lastSeen }
}

/**
 * Applies the policy to a raw presence entry. Fields the subject may not see
 * are omitted from the result, so callers can expose the object as-is.
 *
 * @param {PresencePrivacyPolicy} policy
 * @param {PresenceSubject} subject
 * @param {{ lastKnownPresence?: string, lastSeen?: number }} data
 * @returns {{ online?: boolean, lastSeen?: number }}
 */
function applyPresencePolicy(policy: any, subject: any, data: any): any {
  const parsed = parsePresenceData(data)
  const result: any = {}
  if (policyAllows(policy, 'online', subject)) result.online = parsed.online
  if (policyAllows(policy, 'lastSeen', subject) && parsed.lastSeen) result.lastSeen = parsed.lastSeen
  return result
}

/**
 * Drops cached "online" after the TTL so a dead/silent socket does not keep a
 * contact shown as online forever. Last seen is historical and never expires.
 */
function isPresenceFresh(entry: any, now: number, ttlMs: number): boolean {
  const updatedAt = Number(entry?.updatedAt) || 0
  return Boolean(updatedAt) && Number(now) - updatedAt <= Number(ttlMs)
}

/** True when a cached presence entry is recent enough to keep using. */
function isPresenceCacheFresh(entry: any, now: number, ttlMs: number = PRESENCE_CACHE_TTL_MS): boolean {
  return isPresenceFresh(entry, now, ttlMs)
}

/**
 * Drops invalid/expired entries from a persisted presence cache map. The
 * caller still re-gates lastSeen against the current privacy policy.
 */
function filterPresenceCache(raw: any, now: number, ttlMs: number = PRESENCE_CACHE_TTL_MS): Record<string, any> {
  const out: Record<string, any> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [jid, entry] of Object.entries<any>(raw)) {
    const key = String(jid || '').trim()
    if (!key || !entry || typeof entry !== 'object') continue
    const lastSeen = Number(entry.lastSeen)
    if (!Number.isFinite(lastSeen) || lastSeen <= 0) continue
    if (!isPresenceCacheFresh(entry, now, ttlMs)) continue
    out[key] = {
      lastSeen,
      updatedAt: Number(entry.updatedAt) || now
    }
  }
  return out
}

module.exports = {
  PRIVACY_MODES,
  MAX_EXCEPTIONS,
  PRESENCE_CACHE_TTL_MS,
  isPrivacyMode,
  normalizePhone,
  normalizeSubjectKey,
  normalizeRule,
  normalizePolicy,
  subjectKeys,
  ruleAllows,
  resolveRule,
  policyAllows,
  ruleFromWhatsAppPrivacy,
  derivePolicyFromWhatsAppPrivacy,
  createDefaultPolicy,
  shouldSubscribePresence,
  parsePresenceData,
  applyPresencePolicy,
  isPresenceFresh,
  isPresenceCacheFresh,
  filterPresenceCache
}
