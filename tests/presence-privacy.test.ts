import { describe, it, expect } from 'vitest'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import privacy from '../presence-privacy'

const {
  normalizeRule,
  normalizePolicy,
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
  filterPresenceCache,
  subjectKeys,
  PRESENCE_CACHE_TTL_MS,
  PRIVACY_MODES
} = privacy as any

const contact = { jid: '5541999999999@s.whatsapp.net', phone: '5541999999999', isContact: true }
const stranger = { jid: '4248494461149@lid', phone: '4248494461149', isContact: false }

describe('presence privacy modes', () => {
  it('exposes exactly the WhatsApp categories', () => {
    expect(PRIVACY_MODES).toEqual(['all', 'contacts', 'except', 'none'])
  })

  it('all allows everyone, none allows nobody', () => {
    expect(ruleAllows({ mode: 'all', exceptions: [] }, stranger)).toBe(true)
    expect(ruleAllows({ mode: 'none', exceptions: [] }, contact)).toBe(false)
  })

  it('contacts only allows address-book contacts', () => {
    expect(ruleAllows({ mode: 'contacts', exceptions: [] }, contact)).toBe(true)
    expect(ruleAllows({ mode: 'contacts', exceptions: [] }, stranger)).toBe(false)
  })

  it('except allows contacts minus the listed ones (jid or digits)', () => {
    const rule = { mode: 'except', exceptions: ['5541999999999'] }
    expect(ruleAllows(rule, contact)).toBe(false)
    expect(ruleAllows(rule, { ...contact, jid: '5541888888888@s.whatsapp.net', phone: '5541888888888' })).toBe(true)
    expect(ruleAllows(rule, stranger)).toBe(false)
    const byJid = { mode: 'except', exceptions: ['5541999999999@s.whatsapp.net'] }
    expect(ruleAllows(byJid, contact)).toBe(false)
  })
})

describe('policy normalization', () => {
  it('falls back to none for unknown modes', () => {
    expect(normalizeRule({ mode: 'everyone' }).mode).toBe('none')
    expect(normalizeRule('contacts').mode).toBe('contacts')
    expect(normalizeRule(null, { mode: 'all', exceptions: [] }).mode).toBe('all')
  })

  it('dedupes exceptions and drops non-strings', () => {
    const rule = normalizeRule({ mode: 'except', exceptions: [' 55 ', '55', 42, ''] })
    expect(rule.exceptions).toEqual(['55'])
  })

  it('keeps per-contact overrides keyed by digits', () => {
    const policy = normalizePolicy({
      online: { mode: 'contacts' },
      lastSeen: { mode: 'none' },
      perContact: { '5541999999999@s.whatsapp.net': { online: { mode: 'all' } } }
    })
    expect(policy.perContact['5541999999999'].online.mode).toBe('all')
    expect(policy.customized).toBe(false)
  })
})

describe('rule resolution and delivery gating', () => {
  const policy = normalizePolicy({
    online: { mode: 'contacts' },
    lastSeen: { mode: 'none' },
    perContact: { '4248494461149': { lastSeen: { mode: 'all' } } }
  })

  it('per-contact override wins over the global rule', () => {
    expect(policyAllows(policy, 'online', stranger)).toBe(false)
    expect(policyAllows(policy, 'lastSeen', stranger)).toBe(true)
    expect(resolveRule(policy, 'lastSeen', stranger).mode).toBe('all')
  })

  it('only subscribes when at least one field is visible', () => {
    expect(shouldSubscribePresence(policy, contact)).toBe(true)
    expect(shouldSubscribePresence(policy, stranger)).toBe(true)
    const closed = normalizePolicy({ online: { mode: 'none' }, lastSeen: { mode: 'none' } })
    expect(shouldSubscribePresence(closed, contact)).toBe(false)
  })

  it('drops denied fields from the payload entirely', () => {
    const payload = applyPresencePolicy(policy, stranger, {
      lastKnownPresence: 'available',
      lastSeen: 1794395000
    })
    expect(payload).toEqual({ lastSeen: 1794395000000 })
    expect('online' in payload).toBe(false)
  })

  it('keeps a legitimately offline status', () => {
    const payload = applyPresencePolicy(policy, contact, { lastKnownPresence: 'unavailable' })
    expect(payload).toEqual({ online: false })
  })

  it('never returns presence when nothing is allowed', () => {
    const closed = normalizePolicy({ online: { mode: 'none' }, lastSeen: { mode: 'none' } })
    expect(applyPresencePolicy(closed, contact, { lastKnownPresence: 'available' })).toEqual({})
  })
})

describe('WhatsApp privacy mirror', () => {
  it('maps every category', () => {
    expect(ruleFromWhatsAppPrivacy('all').mode).toBe('all')
    expect(ruleFromWhatsAppPrivacy('contacts').mode).toBe('contacts')
    expect(ruleFromWhatsAppPrivacy('contact_blacklist').mode).toBe('except')
    expect(ruleFromWhatsAppPrivacy('none').mode).toBe('none')
    expect(ruleFromWhatsAppPrivacy('unknown')).toBeNull()
  })

  it('derives the policy from the account settings', () => {
    const policy = derivePolicyFromWhatsAppPrivacy({ last: 'contacts', online: 'all' })
    expect(policy.lastSeen.mode).toBe('contacts')
    expect(policy.online.mode).toBe('all')
    expect(policy.customized).toBe(false)
  })

  it('does not double-gate online when WhatsApp says match_last_seen', () => {
    const policy = derivePolicyFromWhatsAppPrivacy({ last: 'contact_blacklist', online: 'match_last_seen' })
    // O servidor já aplica a reciprocidade; espelhar aqui esconderia o online
    // de quem não está na agenda mesmo quando o WhatsApp envia a presença.
    expect(policy.online.mode).toBe('all')
    expect(policy.lastSeen.mode).toBe('except')
  })

  it('fails closed to none when the categories are missing or unknown', () => {
    const policy = derivePolicyFromWhatsAppPrivacy({})
    expect(policy.online.mode).toBe('none')
    expect(policy.lastSeen.mode).toBe('none')
    const unknown = derivePolicyFromWhatsAppPrivacy({ last: 'everyone', online: 'mystery' })
    expect(unknown.online.mode).toBe('none')
    expect(unknown.lastSeen.mode).toBe('none')
  })

  it('starts fail-closed until the account categories are known', () => {
    const policy = createDefaultPolicy()
    expect(policy.online.mode).toBe('none')
    expect(policy.lastSeen.mode).toBe('none')
    expect(policy.customized).toBe(false)
  })
})

describe('presence parsing', () => {
  it('converts last seen seconds to milliseconds', () => {
    expect(parsePresenceData({ lastKnownPresence: 'unavailable', lastSeen: 1794395000 })).toEqual({
      online: false,
      lastSeen: 1794395000000
    })
  })

  it('treats a missing last seen as null', () => {
    expect(parsePresenceData({ lastKnownPresence: 'available' })).toEqual({
      online: true,
      lastSeen: null
    })
  })

  it('expires stale online state after the TTL', () => {
    const entry = { online: true, updatedAt: 1_000 }
    expect(isPresenceFresh(entry, 1_500, 1_000)).toBe(true)
    expect(isPresenceFresh(entry, 2_500, 1_000)).toBe(false)
    expect(isPresenceFresh({}, 2_500, 1_000)).toBe(false)
  })
})

describe('presence subject keys for LID aliases (SEC-03)', () => {
  it('matches phone exceptions/overrides for a subject resolved through @lid', () => {
    const lidSubject = {
      jid: '4248494461149@lid',
      lid: '4248494461149@lid',
      phone: '5541999999999',
      phoneJid: '5541999999999@s.whatsapp.net',
      isContact: true
    }
    const policy = normalizePolicy({
      online: { mode: 'except', exceptions: ['5541999999999'] },
      lastSeen: { mode: 'contacts' },
      perContact: { '5541999999999': { online: { mode: 'none' } } }
    })
    expect(policyAllows(policy, 'online', lidSubject)).toBe(false)
    expect(policyAllows(policy, 'lastSeen', lidSubject)).toBe(true)
    const keys = subjectKeys(lidSubject)
    expect(keys.has('5541999999999')).toBe(true)
    expect(keys.has('4248494461149@lid')).toBe(true)
  })

  it('keeps the LID exception key working too', () => {
    const lidSubject = { jid: '4248494461149@lid', phone: null, isContact: true }
    const rule = { mode: 'except', exceptions: ['4248494461149@lid'] }
    expect(ruleAllows(rule, lidSubject)).toBe(false)
  })
})

describe('presence cache TTL and re-gating (SEC-07)', () => {
  it('drops stale entries without a recent timestamp', () => {
    const now = 10_000_000
    const fresh = { lastSeen: 123, updatedAt: now - 1_000 }
    const stale = { lastSeen: 456, updatedAt: now - PRESENCE_CACHE_TTL_MS - 1 }
    expect(isPresenceCacheFresh(fresh, now)).toBe(true)
    expect(isPresenceCacheFresh(stale, now)).toBe(false)
    expect(isPresenceCacheFresh({ lastSeen: 456 }, now)).toBe(false)
    const filtered = filterPresenceCache(
      { a: fresh, b: stale, c: { lastSeen: 0, updatedAt: now } },
      now
    )
    expect(Object.keys(filtered)).toEqual(['a'])
    expect(filtered.a.lastSeen).toBe(123)
  })
})
