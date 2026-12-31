import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import utils from '../worker-utils'

const {
  withTimeout,
  friendlySendError,
  classifySendError,
  isSafeRetrySendError,
  buildSendSuccessResult,
  buildMessageContent,
  sanitizeMediaFilename,
  mediaDedupeBaseName,
  detectFileSignature,
  detectImageExtension,
  detectVideoExtension,
  resolveSafeDocumentExtension,
  isSafeDocumentExtension,
  hasDangerousFileSignature,
  getDeclaredMediaLength,
  collectStreamWithLimit,
  resolveJidForSending,
  normalizeRecipientName,
  normalizeRateLimitKey,
  rewriteSelfSendJid,
  isAllowedSendJid,
  collectExactContactCandidates,
  findExactGroupCandidates,
  resolveRecipientForSending,
  resolveLidFallbackJid,
  isBadRequestSendError,
  shouldCheckWhatsAppExistence,
  forEachYield,
  isBenignBaileysLog,
  summarizeBaileysDetail,
  isImageMessage,
  getImageNotificationText,
  isDocumentMessage,
  getDocumentNotificationText,
  isVideoMessage,
  getVideoNotificationText,
  isGifMessage,
  getGifNotificationText,
  getRecentChatMedia,
  resolveDocumentPath,
  resolveReplyQuoted,
  extractQuotedMessage,
  toUnixTimestamp,
  GROUP_FETCH_COOLDOWN_MS,
  shouldFetchGroups,
  sanitizeRemoteMediaUrl,
  isPrivateNetworkHost,
  isLoopbackHost,
  normalizeAllowedApiBaseUrl,
  fetchWithTimeout,
  readResponseBufferWithLimit,
  readResponseJsonWithLimit,
  downloadRemoteMediaBuffer,
  isPathApproved,
  pruneMediaDirectories,
  listUniqueStickerFiles,
  findStickerByContent,
  evaluateMediaPathPolicy,
  MAX_ATTACHMENTS_PER_SEND,
  MAX_MESSAGE_CHARS,
  MAX_TTS_TEXT_CHARS,
  MAX_TTS_JSON_BYTES,
  MAX_GIF_JSON_BYTES
} = utils as any

describe('withTimeout', () => {
  it('resolves with the promise value when it wins the race', async () => {
    await expect(withTimeout(Promise.resolve('ok'), 1000)).resolves.toBe('ok')
  })

  it('rejects with the original error when the promise rejects first', async () => {
    await expect(
      withTimeout(Promise.reject(new Error('original')), 1000)
    ).rejects.toThrow('original')
  })

  it('rejects with the timeout error when the promise never settles', async () => {
    const slow = new Promise(() => {})
    await expect(withTimeout(slow, 40, 'boom')).rejects.toThrow('boom')
  })

  it('clears the timer when the promise resolves (no leaked timer)', async () => {
    const clearSpy = vi.spyOn(global, 'clearTimeout')
    await withTimeout(Promise.resolve(1), 500)
    expect(clearSpy).toHaveBeenCalled()
    clearSpy.mockRestore()
  })

  it('clears the timer when the promise rejects (no leaked timer)', async () => {
    const clearSpy = vi.spyOn(global, 'clearTimeout')
    await expect(withTimeout(Promise.reject(new Error('x')), 500)).rejects.toThrow('x')
    expect(clearSpy).toHaveBeenCalled()
    clearSpy.mockRestore()
  })

  it('does not produce an unhandled rejection from a late loser', async () => {
    const unhandled = vi.fn()
    const handler = (err: any) => unhandled(err)
    process.on('unhandledRejection', handler)
    let rejectLate: ((e: Error) => void) | null = null
    try {
      const slow = new Promise((_, rej) => {
        rejectLate = rej
      })
      await expect(withTimeout(slow, 30, 'too slow')).rejects.toThrow('too slow')
    } finally {
      await new Promise((r) => setTimeout(r, 40))
      ;(rejectLate as ((e: Error) => void) | null)?.(new Error('late rejection'))
      await new Promise((r) => setTimeout(r, 40))
      process.removeListener('unhandledRejection', handler)
    }
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('buildSendSuccessResult', () => {
  it('keeps the Baileys result without ending the host turn', () => {
    const out = buildSendSuccessResult({ ok: true, id: 'ABC123' })
    expect(out).toEqual({ ok: true, id: 'ABC123' })
    expect(out.directResponse).toBeUndefined()
  })

  it('still returns ok when the send resolved without a payload', () => {
    expect(buildSendSuccessResult(null)).toEqual({ ok: true })
  })
})

describe('friendlySendError', () => {
  it('translates not-acceptable (grupo) into an actionable message', () => {
    const out = friendlySendError('not-acceptable', 'Familia')
    expect(out).toContain('Familia')
    expect(out).toContain('not-acceptable')
    expect(out).toContain('grupo')
  })

  it('translates bad-request into a reconnect hint', () => {
    const out = friendlySendError('bad-request', 'Paisão')
    expect(out).toContain('Paisão')
    expect(out).toContain('bad-request')
    expect(out).toContain('reconecte')
  })

  it('translates Invalid contact', () => {
    const out = friendlySendError('Invalid contact', 'X')
    expect(out).toContain('Destinatário inválido')
    expect(out).toContain('X')
  })

  it('points disconnected sends to the chat QR instead of the raw English error', () => {
    const out = friendlySendError('WhatsApp not connected', 'Ana')
    expect(out).toContain('desconectado')
    expect(out).toContain('QR')
    expect(out).not.toContain('not connected')
  })

  it('passes through "Número não registrado" (already actionable)', () => {
    const m = 'Número não registrado no WhatsApp: "5555"'
    expect(friendlySendError(m, '5555')).toBe(m)
  })

  it('passes through "Não encontrei ... nem como contato" (already actionable)', () => {
    const m = 'Não encontrei "Zé" no WhatsApp (nem como contato, nem como grupo). Verifique...'
    expect(friendlySendError(m, 'Zé')).toBe(m)
  })

  it('translates raw null-property races (sock race)', () => {
    const out = friendlySendError('Cannot read properties of null (reading \'ws\')', 'Ana')
    expect(out).toContain('reconectou')
    expect(out).toContain('Ana')
  })

  it('translates raw undefined-property races', () => {
    const out = friendlySendError('Cannot read properties of undefined (reading \'isOpen\')', 'Ana')
    expect(out).toContain('reconectou')
  })

  it('passes through the already-friendly "reconectando" error', () => {
    const m = 'WhatsApp reconectando; tente novamente em instantes (destino: "Bia")'
    expect(friendlySendError(m, 'Bia')).toBe(m)
  })

  it('translates timeouts', () => {
    const out = friendlySendError('onWhatsApp timeout', 'Carla')
    expect(out).toContain('timeout')
    expect(out).toContain('Carla')
  })

  it('keeps unknown messages untouched', () => {
    const m = 'some raw error'
    expect(friendlySendError(m, 'Dani')).toBe(m)
  })
})

describe('buildMessageContent (limite de imagem M5)', () => {
  it('returns text-only content when no image', () => {
    expect(buildMessageContent('oi', null)).toEqual({ text: 'oi' })
  })

  it('decodes a data URI image and sets the caption', () => {
    const tiny = Buffer.from('hello').toString('base64')
    const content = buildMessageContent('legenda', `data:image/png;base64,${tiny}`)
    expect(Buffer.isBuffer(content.image)).toBe(true)
    expect(content.image.toString()).toBe('hello')
    expect(content.caption).toBe('legenda')
  })

  it('decodes raw base64', () => {
    const tiny = Buffer.from('abc').toString('base64')
    const content = buildMessageContent('', tiny)
    expect(Buffer.isBuffer(content.image)).toBe(true)
    expect(content.image.toString()).toBe('abc')
  })

  it('accepts a Buffer', () => {
    const buf = Buffer.from('xyz')
    const content = buildMessageContent('m', buf)
    expect(content.image).toBe(buf)
  })

  it('rejects an oversized base64 string (~>10MB)', () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64')
    expect(() => buildMessageContent('m', big)).toThrow(/muito grande/)
  })

  it('rejects an oversized Buffer', () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1)
    expect(() => buildMessageContent('m', big)).toThrow(/muito grande/)
  })

  it('rejects invalid image payloads', () => {
    expect(() => buildMessageContent('m', 'not-a-data-uri!!')).toThrow(/image inválida/)
  })

  it('accepts images right at the limit', () => {
    const big = Buffer.alloc(10 * 1024 * 1024)
    const content = buildMessageContent('m', big)
    expect(content.image.length).toBe(10 * 1024 * 1024)
  })

  it('builds sticker content with Buffer', () => {
    const buf = Buffer.from('sticker-data')
    const content = buildMessageContent('', undefined, buf)
    expect(content.sticker).toBe(buf)
  })

  it('builds sticker content with base64 data URL', () => {
    const dataUrl = 'data:image/webp;base64,' + Buffer.from('sticker-data').toString('base64')
    const content = buildMessageContent('', undefined, dataUrl)
    expect(Buffer.isBuffer(content.sticker)).toBe(true)
    expect(content.sticker.toString()).toBe('sticker-data')
  })

  it('builds gif content with url, gifPlayback: true, and video/mp4 mimetype', () => {
    const gifUrl = 'https://media.tenor.com/test.mp4'
    const content = buildMessageContent('nice gif', undefined, undefined, gifUrl)
    expect(content.video).toEqual({ url: gifUrl })
    expect(content.gifPlayback).toBe(true)
    expect(content.mimetype).toBe('video/mp4')
    expect(content.caption).toBe('nice gif')
  })

  it('sends a real .gif url as a downloadable document instead of a corrupt video', () => {
    const gifUrl = 'https://nekos.best/api/v2/hug/abc.gif'
    const content = buildMessageContent('nice gif', undefined, undefined, gifUrl)
    expect(content.document).toEqual({ url: gifUrl })
    expect(content.mimetype).toBe('image/gif')
    expect(content.fileName).toBe('gif.gif')
    expect(content.video).toBeUndefined()
  })

  it('sends a data:image/gif payload as a document too', () => {
    const b64 = Buffer.from('GIF89a').toString('base64')
    const content = buildMessageContent(
      '',
      undefined,
      undefined,
      `data:image/gif;base64,${b64}`
    )
    expect(Buffer.isBuffer(content.document)).toBe(true)
    expect(content.mimetype).toBe('image/gif')
    expect(content.fileName).toBe('gif.gif')
  })

  it('builds document content with Buffer', () => {
    const buf = Buffer.from('pdf-content')
    const content = buildMessageContent('segue pdf', undefined, undefined, undefined, {
      buffer: buf,
      fileName: 'relatorio.pdf',
      mimetype: 'application/pdf'
    })
    expect(content.document).toBe(buf)
    expect(content.fileName).toBe('relatorio.pdf')
    expect(content.mimetype).toBe('application/pdf')
    expect(content.caption).toBe('segue pdf')
  })

  it('builds document content with base64 data URI', () => {
    const b64 = Buffer.from('my-doc').toString('base64')
    const dataUri = `data:application/pdf;base64,${b64}`
    const content = buildMessageContent('', undefined, undefined, undefined, {
      dataUrl: dataUri,
      fileName: 'doc.pdf'
    })
    expect(Buffer.isBuffer(content.document)).toBe(true)
    expect(content.document.toString()).toBe('my-doc')
    expect(content.fileName).toBe('doc.pdf')
    expect(content.mimetype).toBe('application/pdf')
  })

  it('rejects an oversized document (>25MB)', () => {
    const big = Buffer.alloc(25 * 1024 * 1024 + 1)
    expect(() =>
      buildMessageContent('', undefined, undefined, undefined, {
        buffer: big,
        fileName: 'big.pdf'
      })
    ).toThrow(/documento muito grande/)
  })
})

describe('sanitizeMediaFilename (M9)', () => {
  it('strips path separators and leading dots', () => {
    expect(sanitizeMediaFilename('../../etc/passwd')).toBe('etcpasswd')
    expect(sanitizeMediaFilename('..\\evil')).toBe('evil')
  })

  it('keeps safe alphanumeric, dots, underscores and dashes', () => {
    expect(sanitizeMediaFilename('3A1B_C-2.ogg')).toBe('3A1B_C-2.ogg')
  })

  it('falls back when the input is empty or unsafe', () => {
    expect(sanitizeMediaFilename('')).toBe('media')
    expect(sanitizeMediaFilename('???', 'fallback')).toBe('fallback')
  })
})

describe('resolveJidForSending (mock waContacts)', () => {
  const ctx = {
    waContacts: {
      '5511999990001@s.whatsapp.net': {
        id: '5511999990001@s.whatsapp.net',
        name: 'Maria',
        notify: null,
        verifiedName: null,
        phone: '5511999990001',
        lid: null
      },
      '120363000000000001@g.us': {
        id: '120363000000000001@g.us',
        name: 'Família',
        notify: null,
        verifiedName: null,
        phone: null,
        lid: null
      },
      '5511999990002@lid': {
        id: '5511999990002@lid',
        name: 'João',
        phone: '5511999990002',
        lid: '5511999990002@lid'
      },
      '5511999990002@s.whatsapp.net': {
        id: '5511999990002@s.whatsapp.net',
        name: 'João',
        phone: '5511999990002',
        lid: '5511999990002@lid'
      }
    },
    contactNames: { '5511999990003@s.whatsapp.net': 'Carlos' },
    resolveDisplayName: (c: any) => c.name || c.phone || ''
  }

  it('passes through a valid group JID', () => {
    expect(resolveJidForSending('120363000000000001@g.us', ctx)).toBe(
      '120363000000000001@g.us'
    )
  })

  it('formats a raw number as @s.whatsapp.net', () => {
    expect(resolveJidForSending('5511988887777', ctx)).toBe('5511988887777@s.whatsapp.net')
  })

  it('resolves a display name from waContacts to the phone JID', () => {
    expect(resolveJidForSending('Maria', ctx)).toBe('5511999990001@s.whatsapp.net')
  })

  it('resolves a name via contactNames', () => {
    expect(resolveJidForSending('Carlos', ctx)).toBe('5511999990003@s.whatsapp.net')
  })

  it('resolves an @lid JID back to a phone JID when mapped', () => {
    expect(resolveJidForSending('5511999990002@lid', ctx)).toBe('5511999990002@s.whatsapp.net')
  })

  it('resolves a display name with a LID to the phone JID', () => {
    expect(resolveJidForSending('João', ctx)).toBe('5511999990002@s.whatsapp.net')
  })

  it('falls back to the @lid JID when there is no phone-mapped entry', () => {
    const lidOnly = {
      ...ctx,
      waContacts: {
        '5511999990002@lid': {
          id: '5511999990002@lid',
          name: 'João',
          phone: '5511999990002',
          lid: '5511999990002@lid'
        }
      }
    }
    // Sem entrada por telefone, envia-se para o @lid (MOM-117).
    expect(resolveJidForSending('5511999990002@lid', lidOnly)).toBe('5511999990002@lid')
  })

  it('returns the raw name (no @) when nothing matches — caller decides retry', () => {
    expect(resolveJidForSending('Zé Desconhecido', ctx)).toBe('Zé Desconhecido')
  })

  it('returns null for empty input', () => {
    expect(resolveJidForSending('', ctx)).toBeNull()
    expect(resolveJidForSending(null as any, ctx)).toBeNull()
  })

  it('does partial match via resolveDisplayName', () => {
    expect(resolveJidForSending('mari', ctx)).toBe('5511999990001@s.whatsapp.net')
  })
})

describe('bad-request LID fallback', () => {
  const waContacts = {
    '554196863850@s.whatsapp.net': {
      id: '554196863850@s.whatsapp.net',
      phone: '554196863850',
      lid: '179423064117270@lid'
    }
  }

  it('detects Baileys bad-request errors from message or numeric data', () => {
    expect(isBadRequestSendError({ message: 'bad-request', data: 400 })).toBe(true)
    expect(isBadRequestSendError({ message: 'Bad Request', data: { code: 400 } })).toBe(true)
    expect(isBadRequestSendError({ message: 'timeout' })).toBe(false)
    expect(isBadRequestSendError({ message: 'erro', data: 400 })).toBe(true)
    expect(isBadRequestSendError({ message: 'erro', data: 500 })).toBe(false)
  })

  it('maps a phone JID to the contact LID without touching groups or LIDs', () => {
    expect(resolveLidFallbackJid('554196863850@s.whatsapp.net', waContacts)).toBe(
      '179423064117270@lid'
    )
    expect(resolveLidFallbackJid('179423064117270@lid', waContacts)).toBeNull()
    expect(resolveLidFallbackJid('123@g.us', waContacts)).toBeNull()
    expect(resolveLidFallbackJid('554100000000@s.whatsapp.net', waContacts)).toBeNull()
  })
})

describe('strict send-path recipient resolution (RT-05)', () => {
  const ctx = {
    waContacts: {
      '5511999990001@s.whatsapp.net': {
        id: '5511999990001@s.whatsapp.net',
        name: 'Maria',
        phone: '5511999990001'
      },
      '5511999990002@s.whatsapp.net': {
        id: '5511999990002@s.whatsapp.net',
        name: 'Maria Clara',
        phone: '5511999990002'
      },
      '5511999990003@s.whatsapp.net': {
        id: '5511999990003@s.whatsapp.net',
        name: 'João',
        phone: '5511999990003'
      },
      '120363000000000001@g.us': {
        id: '120363000000000001@g.us',
        name: 'Família'
      }
    },
    contactNames: { '5511999990004@s.whatsapp.net': 'José' },
    resolveDisplayName: (c: any) => c.name || c.phone || ''
  }

  it('matches names exactly after accent/case/whitespace normalization', () => {
    const result = resolveRecipientForSending('  maria  ', ctx)
    expect(result).toMatchObject({ ok: true, jid: '5511999990001@s.whatsapp.net' })
    expect(resolveRecipientForSending('JOAO', ctx)).toMatchObject({
      ok: true,
      jid: '5511999990003@s.whatsapp.net'
    })
    expect(resolveRecipientForSending('familia', ctx)).toMatchObject({
      ok: true,
      jid: '120363000000000001@g.us'
    })
  })

  it('never falls back to substring matching for send', () => {
    const result = resolveRecipientForSending('mari', ctx)
    expect(result.ok).toBe(true)
    expect(result.jid).toBe('mari')
    expect(result.jid).not.toContain('@')
  })

  it('fails with the candidate list when normalized names are ambiguous', () => {
    const ambiguousCtx = {
      ...ctx,
      waContacts: {
        '5511999990001@s.whatsapp.net': { id: '5511999990001@s.whatsapp.net', name: 'Maria' },
        '5511999990002@s.whatsapp.net': { id: '5511999990002@s.whatsapp.net', name: 'MARIA' }
      }
    }
    const result = resolveRecipientForSending('Maria', ambiguousCtx)
    expect(result.ok).toBe(false)
    expect(result.ambiguous).toBe(true)
    expect(result.candidates).toEqual([
      '5511999990001@s.whatsapp.net',
      '5511999990002@s.whatsapp.net'
    ])
    expect(result.error).toContain('5511999990001@s.whatsapp.net')
    expect(result.error).toContain('5511999990002@s.whatsapp.net')
  })

  it('rejects destination JID domains outside the allowlist', () => {
    expect(isAllowedSendJid('5511999990001@s.whatsapp.net')).toBe(true)
    expect(isAllowedSendJid('123@g.us')).toBe(true)
    expect(isAllowedSendJid('123@lid')).toBe(true)
    expect(isAllowedSendJid('status@broadcast')).toBe(false)
    expect(isAllowedSendJid('123@newsletter')).toBe(false)
    expect(isAllowedSendJid('x@evil.example')).toBe(false)
    expect(resolveRecipientForSending('status@broadcast', ctx)).toMatchObject({ ok: false })
    expect(resolveRecipientForSending('x@evil.example', ctx)).toMatchObject({ ok: false })
  })

  it('finds groups by exact normalized name only and reports ambiguity', () => {
    expect(findExactGroupCandidates(ctx.waContacts, 'FAMILIA')).toEqual([
      { jid: '120363000000000001@g.us', label: 'Família' }
    ])
    expect(findExactGroupCandidates(ctx.waContacts, 'Fam')).toEqual([])
    const dup = {
      '1@g.us': { id: '1@g.us', name: 'Time' },
      '2@g.us': { id: '2@g.us', name: 'time' }
    }
    expect(findExactGroupCandidates(dup, 'Time')).toHaveLength(2)
  })

  it('normalizes rate-limit keys by JID and strips device suffix', () => {
    expect(normalizeRateLimitKey('5511999990001:12@s.whatsapp.net')).toBe(
      '5511999990001@s.whatsapp.net'
    )
    expect(normalizeRateLimitKey('5511999990001')).toBe('5511999990001')
    expect(normalizeRateLimitKey('+55 11 99999-0001')).toBe('5511999990001')
  })

  it('collects exact contact candidates without substring matches', () => {
    expect(collectExactContactCandidates('maria', ctx)).toHaveLength(1)
    expect(collectExactContactCandidates('mar', ctx)).toHaveLength(0)
  })

  it('normalizes recipient names', () => {
    expect(normalizeRecipientName('  João   Ávila ')).toBe('joao avila')
  })
})

describe('rewriteSelfSendJid (self-chat target)', () => {
  it('maps the own phone JID to the own LID JID', () => {
    expect(
      rewriteSelfSendJid(
        '554196596620@s.whatsapp.net',
        '554196596620:53@s.whatsapp.net',
        '211093884559589:53@lid'
      )
    ).toBe('211093884559589@lid')
  })

  it('leaves other contacts, groups and unknown inputs unchanged', () => {
    expect(
      rewriteSelfSendJid(
        '554196863850@s.whatsapp.net',
        '554196596620:53@s.whatsapp.net',
        '211093884559589:53@lid'
      )
    ).toBe('554196863850@s.whatsapp.net')
    expect(
      rewriteSelfSendJid(
        '120363046098474271@g.us',
        '554196596620:53@s.whatsapp.net',
        '211093884559589:53@lid'
      )
    ).toBe('120363046098474271@g.us')
    expect(rewriteSelfSendJid('554196596620@s.whatsapp.net', '554196596620', '')).toBe(
      '554196596620@s.whatsapp.net'
    )
  })
})

describe('send retry policy (RT-06)', () => {
  it('never retries timeouts or unknown post-send errors', () => {
    expect(classifySendError(new Error('send timeout'))).toMatchObject({
      retryable: false,
      uncertain: true,
      reason: 'timeout'
    })
    expect(classifySendError(new Error('Timed Out')).retryable).toBe(false)
    expect(isSafeRetrySendError(new Error('Connection Closed'))).toBe(false)
  })

  it('never retries permanent errors', () => {
    expect(classifySendError(new Error('not-acceptable'))).toMatchObject({
      retryable: false,
      permanent: true
    })
    expect(classifySendError({ message: 'boom', data: { statusCode: 403 } }).retryable).toBe(false)
    expect(isSafeRetrySendError(new Error('Invalid contact'))).toBe(false)
  })

  it('retries only known pre-send session failures', () => {
    expect(classifySendError(new Error('No sessions')).retryable).toBe(true)
    expect(classifySendError(new Error('No matching sessions')).retryable).toBe(true)
    expect(isSafeRetrySendError(new Error('No sessions'))).toBe(true)
  })
})

describe('shouldCheckWhatsAppExistence (evita onWhatsApp para destinos conhecidos)', () => {
  const ctx = {
    waContacts: {
      '5511999990001@s.whatsapp.net': {
        id: '5511999990001@s.whatsapp.net',
        name: 'Maria',
        phone: '5511999990001',
        lid: null
      },
      '120363000000000001@g.us': { id: '120363000000000001@g.us', name: 'Família', lid: null }
    }
  }

  it('skips groups (@g.us) — never queried', () => {
    expect(shouldCheckWhatsAppExistence('Família', '120363000000000001@g.us', ctx.waContacts)).toBe(false)
  })

  it('skips @lid JIDs — not phone numbers', () => {
    expect(shouldCheckWhatsAppExistence('5511999990002@lid', '5511999990002@lid', ctx.waContacts)).toBe(false)
  })

  it('skips when the input was already a full JID (recents / contact list / notification)', () => {
    // Vindo de "últimas mensagens": contato NÃO está em waContacts mas o input
    // é o JID da mensagem — quem mandou mensagem existe no WhatsApp.
    expect(
      shouldCheckWhatsAppExistence('5511999990009@s.whatsapp.net', '5511999990009@s.whatsapp.net', ctx.waContacts)
    ).toBe(false)
  })

  it('skips when the jid matches a known waContacts entry by phone digits', () => {
    expect(shouldCheckWhatsAppExistence('5511999990001', '5511999990001@s.whatsapp.net', ctx.waContacts)).toBe(false)
  })

  it('skips when the jid matches a known waContacts entry by id', () => {
    expect(
      shouldCheckWhatsAppExistence('Maria', '5511999990001@s.whatsapp.net', ctx.waContacts)
    ).toBe(false)
  })

  it('skips when the jid matches a waContacts lid digits', () => {
    const withLid = {
      ...ctx.waContacts,
      '5511999990003@s.whatsapp.net': {
        id: '5511999990003@s.whatsapp.net',
        phone: '5511999990003',
        lid: '5511999990003@lid'
      }
    }
    expect(
      shouldCheckWhatsAppExistence('5511999990003@s.whatsapp.net', '5511999990003@s.whatsapp.net', withLid)
    ).toBe(false)
  })

  it('checks unknown raw numbers not present in waContacts', () => {
    expect(shouldCheckWhatsAppExistence('5511988887777', '5511988887777@s.whatsapp.net', ctx.waContacts)).toBe(true)
  })

  it('checks a name resolved to a phone jid not present in waContacts', () => {
    expect(shouldCheckWhatsAppExistence('Zé', '5511988887777@s.whatsapp.net', ctx.waContacts)).toBe(true)
  })

  it('returns false for empty/invalid input', () => {
    expect(shouldCheckWhatsAppExistence('', '', ctx.waContacts)).toBe(false)
    expect(shouldCheckWhatsAppExistence('Maria', '', ctx.waContacts)).toBe(false)
    expect(shouldCheckWhatsAppExistence('Maria', null as any, ctx.waContacts)).toBe(false)
  })

  it('checks unknown raw numbers even when waContacts is empty (no local knowledge)', () => {
    expect(
      shouldCheckWhatsAppExistence('5511988887777', '5511988887777@s.whatsapp.net', undefined)
    ).toBe(true)
  })

  it('does not crash on null/undefined contact entries', () => {
    const messy = { 'x@s.whatsapp.net': null, 'y@s.whatsapp.net': undefined }
    expect(shouldCheckWhatsAppExistence('5511988887777', '5511988887777@s.whatsapp.net', messy)).toBe(true)
  })
})

describe('forEachYield (chunking com yield do event loop)', () => {
  it('calls fn for every item in order with (item, index)', async () => {
    const seen: Array<[any, number]> = []
    await forEachYield(['a', 'b', 'c'], (v: any, i: number) => seen.push([v, i]))
    expect(seen).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2]
    ])
  })

  it('emulates continue via return: skips rest of body but keeps iterating', async () => {
    const calls: number[] = []
    await forEachYield([1, 2, 3, 4, 5, 6], (v: number) => {
      if (v % 2 === 0) return
      calls.push(v)
    })
    expect(calls).toEqual([1, 3, 5])
  })

  it('handles null/empty input without throwing', async () => {
    await expect(forEachYield(null, () => {})).resolves.toBeUndefined()
    await expect(forEachYield(undefined, () => {})).resolves.toBeUndefined()
    await expect(forEachYield([], () => {})).resolves.toBeUndefined()
  })

  it('yields the event loop mid-iteration so a queued macrotask runs (IPC/IPC heartbeat served)', async () => {
    // Um macrotask enfileirado ANTES do loop (simula uma mensagem IPC que chegou
    // enquanto o sync rodava) precisa ser processado entre os chunks. Sem yield
    // (setImmediate), ele só rodaria depois do loop inteiro.
    let queuedRan = false
    let seenMidIteration = false
    setImmediate(() => {
      queuedRan = true
    })
    const items = Array.from({ length: 150 }, (_, i) => i)
    await forEachYield(
      items,
      (_v: number, i: number) => {
        if (queuedRan && i > 0) seenMidIteration = true
      },
      50
    )
    expect(queuedRan).toBe(true)
    expect(seenMidIteration).toBe(true)
  })

  it('does NOT yield for arrays smaller than the chunk size (no overhead on small batches)', async () => {
    let queuedRan = false
    let seenMidIteration = false
    setImmediate(() => {
      queuedRan = true
    })
    await forEachYield([1, 2, 3], (_v: number, i: number) => {
      if (queuedRan && i > 0) seenMidIteration = true
    }, 50)
    // O loop de 3 itens (< chunkSize) não cedeu; o macrotask enfileirado só
    // roda quando o event loop voltar ao check phase (depois do loop terminar).
    expect(seenMidIteration).toBe(false)
    await new Promise((r) => setImmediate(r))
    expect(queuedRan).toBe(true)
  })

  it('exports valid MAX_STICKER_BYTES limit', () => {
    expect(utils.MAX_STICKER_BYTES).toBe(5 * 1024 * 1024)
    expect(utils.MAX_AUDIO_BYTES).toBeGreaterThan(0)
    expect(utils.MAX_IMAGE_BYTES).toBeGreaterThan(0)
  })
})

describe('isBenignBaileysLog (init queries timeout não é Error real)', () => {
  it('marca init queries + Timed Out como benigno', () => {
    expect(isBenignBaileysLog("unexpected error in 'init queries'", 'Timed Out')).toBe(true)
  })

  it('marca presence update timeout como benigno', () => {
    expect(isBenignBaileysLog("unexpected error in 'presence update requests'", 'timeout')).toBe(true)
  })

  it('não marca erro real como benigno', () => {
    expect(isBenignBaileysLog("unexpected error in 'init queries'", 'Connection Closed')).toBe(false)
    expect(isBenignBaileysLog('connection lost', 'Timed Out')).toBe(false)
    expect(isBenignBaileysLog('some other error', 'boom')).toBe(false)
  })
})

describe('summarizeBaileysDetail (stream errored out traz code/reason)', () => {
  it('extracts code and reason from stream error node', () => {
    const detail = summarizeBaileysDetail({
      msg: 'stream errored out',
      node: { tag: 'stream:error', attrs: { code: '440' }, content: [{ tag: 'conflict' }] }
    })
    expect(detail).toContain('code=440')
    expect(detail).toContain('reason=conflict')
  })

  it('prefers err.message when present', () => {
    expect(summarizeBaileysDetail({ err: { message: 'Timed Out' } })).toBe('Timed Out')
  })

  it('returns empty string for unrecognized payloads without throwing', () => {
    expect(summarizeBaileysDetail({})).toBe('')
    expect(summarizeBaileysDetail(null)).toBe('')
    expect(summarizeBaileysDetail({ node: { attrs: {}, content: [] } })).toBe('')
  })
})

describe('incoming photo helpers (image notification reaches overlay)', () => {
  it('detects imageMessage on the unwrapped payload', () => {
    expect(isImageMessage({ imageMessage: {} })).toBe(true)
    expect(
      isImageMessage({ viewOnceMessage: { message: { imageMessage: {} } } })
    ).toBe(false)
    expect(isImageMessage({ conversation: 'hi' })).toBe(false)
    expect(isImageMessage(null)).toBe(false)
  })

  it('keeps the sender caption, falling back to a non-empty placeholder', () => {
    expect(getImageNotificationText({ imageMessage: { caption: 'olha isso' } })).toBe('olha isso')
    expect(getImageNotificationText({ imageMessage: {} })).toBe('📷 Foto')
    expect(getImageNotificationText({ imageMessage: { caption: '  ' } })).toBe('📷 Foto')
    expect(getImageNotificationText(null)).toBe('📷 Foto')
  })
})

describe('incoming document helpers (document notification reaches overlay)', () => {
  it('detects documentMessage on the unwrapped payload', () => {
    expect(isDocumentMessage({ documentMessage: {} })).toBe(true)
    expect(isDocumentMessage({ conversation: 'hi' })).toBe(false)
    expect(isDocumentMessage(null)).toBe(false)
  })

  it('prefers caption, then filename, then placeholder', () => {
    expect(
      getDocumentNotificationText({ documentMessage: { caption: 'segue', fileName: 'a.pdf' } })
    ).toBe('segue')
    expect(getDocumentNotificationText({ documentMessage: { fileName: 'nota.pdf' } })).toBe(
      'nota.pdf'
    )
    expect(getDocumentNotificationText({ documentMessage: {} })).toBe('📄 Documento')
    expect(getDocumentNotificationText(null)).toBe('📄 Documento')
  })

  it('exports a document size cap', () => {
    expect(utils.MAX_DOCUMENT_BYTES).toBe(25 * 1024 * 1024)
  })
})

describe('incoming video helpers (plain videos reach history and overlay)', () => {
  it('detects videoMessage without gifPlayback', () => {
    expect(isVideoMessage({ videoMessage: {} })).toBe(true)
    expect(isVideoMessage({ videoMessage: { caption: 'festa' } })).toBe(true)
  })

  it('keeps GIFs out of the video branch', () => {
    expect(isVideoMessage({ videoMessage: { gifPlayback: true } })).toBe(false)
    expect(isVideoMessage({ conversation: 'hi' })).toBe(false)
    expect(isVideoMessage(null)).toBe(false)
  })

  it('prefers caption, then placeholder', () => {
    expect(getVideoNotificationText({ videoMessage: { caption: 'olha' } })).toBe('olha')
    expect(getVideoNotificationText({ videoMessage: {} })).toBe('🎥 Vídeo')
    expect(getVideoNotificationText({ videoMessage: { caption: '  ' } })).toBe('🎥 Vídeo')
    expect(getVideoNotificationText(null)).toBe('🎥 Vídeo')
  })

  it('exports a video size cap', () => {
    expect(utils.MAX_VIDEO_BYTES).toBe(64 * 1024 * 1024)
  })

  it('includes videos in recent chat media', () => {
    const history = [
      { replyJid: 'a@g.us', video: 'v.mp4', text: '🎥 Vídeo', timestamp: 5 },
      { replyJid: 'a@g.us', image: 'c.jpg', text: '📷 Foto', timestamp: 2 }
    ]
    const media = getRecentChatMedia(history, 'a@g.us')
    expect(media).toHaveLength(2)
    expect(media[0].image).toBe('c.jpg')
    expect(media[1].video).toBe('v.mp4')
  })
})

describe('incoming GIF helpers (GIFs detected with gifPlayback)', () => {
  it('detects videoMessage with gifPlayback', () => {
    expect(isGifMessage({ videoMessage: { gifPlayback: true } })).toBe(true)
    expect(isGifMessage({ videoMessage: { gifPlayback: false } })).toBe(false)
    expect(isGifMessage({ videoMessage: {} })).toBe(false)
    expect(isGifMessage(null)).toBe(false)
  })

  it('prefers caption, then [GIF] placeholder', () => {
    expect(getGifNotificationText({ videoMessage: { caption: 'engraçado' } })).toBe('engraçado')
    expect(getGifNotificationText({ videoMessage: {} })).toBe('[GIF]')
    expect(getGifNotificationText({ videoMessage: { caption: '  ' } })).toBe('[GIF]')
    expect(getGifNotificationText(null)).toBe('[GIF]')
  })
})

describe('resolveDocumentPath (open_document stays inside documents/)', () => {
  const path = require('path')
  const dir = path.join('C:', 'data', 'momai-whatsapp')

  it('resolves plain filenames inside documents/', () => {
    expect(resolveDocumentPath(dir, 'nota.pdf')).toBe(
      path.resolve(dir, 'documents', 'nota.pdf')
    )
  })

  it('rejects traversal, separators and bad input', () => {
    expect(resolveDocumentPath(dir, '../secret.txt')).toBeNull()
    expect(resolveDocumentPath(dir, 'sub/file.pdf')).toBeNull()
    expect(resolveDocumentPath(dir, 'C:\\data\\x.pdf')).toBeNull()
    expect(resolveDocumentPath(dir, '')).toBeNull()
    expect(resolveDocumentPath(dir, null)).toBeNull()
    expect(resolveDocumentPath('', 'nota.pdf')).toBeNull()
  })

  it('only resolves allowlisted safe document extensions (RT-08)', () => {
    for (const unsafe of ['evil.exe', 'run.bat', 'cmd.cmd', 'link.lnk', 'page.hta', 'x.scr', 'a.js', 'a.vbs', 'a.ps1', 'a.msi']) {
      expect(resolveDocumentPath(dir, unsafe)).toBeNull()
    }
    expect(resolveDocumentPath(dir, 'planilha.xlsx')).toBe(
      path.resolve(dir, 'documents', 'planilha.xlsx')
    )
    expect(resolveDocumentPath(dir, 'texto.txt')).toBe(
      path.resolve(dir, 'documents', 'texto.txt')
    )
  })
})

describe('getRecentChatMedia (gallery of one chat, oldest first)', () => {
  const history = [
    { replyJid: 'a@g.us', text: 'hello', timestamp: 3 },
    { replyJid: 'a@g.us', image: 'c.jpg', text: '📷 Foto', timestamp: 2 },
    { replyJid: 'b@s.whatsapp.net', image: 'other.jpg', text: '📷 Foto', timestamp: 4 },
    {
      replyJid: 'a@g.us',
      document: 'doc.pdf',
      documentName: 'nota.pdf',
      text: 'nota.pdf',
      timestamp: 1
    }
  ]

  it('returns only media of the requested chat, oldest first', () => {
    const media = getRecentChatMedia(history, 'a@g.us')
    expect(media).toHaveLength(2)
    expect(media[0].document).toBe('doc.pdf')
    expect(media[1].image).toBe('c.jpg')
  })

  it('caps the number of items', () => {
    const media = getRecentChatMedia(history, 'a@g.us', 1)
    expect(media).toHaveLength(1)
    expect(media[0].image).toBe('c.jpg')
  })

  it('returns empty for unknown chats or bad input', () => {
    expect(getRecentChatMedia(history, 'nobody')).toEqual([])
    expect(getRecentChatMedia(null, 'a@g.us')).toEqual([])
    expect(getRecentChatMedia(history, '')).toEqual([])
  })
})

describe('shouldFetchGroups & GROUP_FETCH_COOLDOWN_MS', () => {
  it('defines a 3-minute cooldown default', () => {
    expect(GROUP_FETCH_COOLDOWN_MS).toBe(180000)
  })

  it('allows fetching on first run when lastFetchTs is 0 or uninitialized', () => {
    expect(shouldFetchGroups(0)).toBe(true)
    expect(shouldFetchGroups(-1)).toBe(true)
    expect(shouldFetchGroups(null as any)).toBe(true)
  })

  it('throttles fetching within cooldown window', () => {
    const now = 1000000
    const lastFetchTs = now - 60000 // 1 minute ago
    expect(shouldFetchGroups(lastFetchTs, GROUP_FETCH_COOLDOWN_MS, now)).toBe(false)
  })

  it('allows fetching once cooldown threshold has passed', () => {
    const now = 1000000
    const lastFetchTs = now - 180000 // 3 minutes ago
    expect(shouldFetchGroups(lastFetchTs, GROUP_FETCH_COOLDOWN_MS, now)).toBe(true)
    expect(shouldFetchGroups(now - 200000, GROUP_FETCH_COOLDOWN_MS, now)).toBe(true)
  })

  it('bypasses cooldown when force flag is set', () => {
    const now = 1000000
    const lastFetchTs = now - 5000 // 5 seconds ago
    expect(shouldFetchGroups(lastFetchTs, GROUP_FETCH_COOLDOWN_MS, now, true)).toBe(true)
  })
})

describe('resolveReplyQuoted (citação enviada ao WhatsApp)', () => {
  const contactJid = '5511999999999@s.whatsapp.net'

  it('returns null without a stanza id (previously sent a plain message silently)', () => {
    expect(resolveReplyQuoted(null, contactJid)).toBeNull()
    expect(resolveReplyQuoted({ text: 'sem id' }, contactJid)).toBeNull()
    expect(resolveReplyQuoted({ id: '' }, contactJid)).toBeNull()
  })

  it('builds the quoted key/proto for an incoming DM text', () => {
    const quoted = resolveReplyQuoted(
      { id: '3EB0ABC', text: 'pergunta', direction: 'incoming' },
      contactJid
    )
    expect(quoted.key).toEqual({
      remoteJid: contactJid,
      fromMe: false,
      id: '3EB0ABC'
    })
    expect(quoted.message).toEqual({ conversation: 'pergunta' })
  })

  it('marks own messages with fromMe so Baileys attributes the participant correctly', () => {
    const quoted = resolveReplyQuoted(
      { id: '3EB0OWN', text: 'minha', direction: 'outgoing' },
      contactJid
    )
    expect(quoted.key.fromMe).toBe(true)
    expect(quoted.key.participant).toBeUndefined()
  })

  it('uses the sender as participant when replying inside a group', () => {
    const groupJid = '120363000000000000@g.us'
    const quoted = resolveReplyQuoted(
      {
        id: '3EB0GRP',
        text: 'no grupo',
        direction: 'incoming',
        senderJid: '5511977777777@s.whatsapp.net'
      },
      groupJid,
      true
    )
    expect(quoted.key.participant).toBe('5511977777777@s.whatsapp.net')
  })

  it('prefers the cached proto when the quoted message was sent by us', () => {
    const cached = { extendedTextMessage: { text: 'original' } }
    const quoted = resolveReplyQuoted(
      { id: '3EB0CACHE', direction: 'outgoing' },
      contactJid,
      false,
      cached
    )
    expect(quoted.message).toBe(cached)
  })
})

describe('extractQuotedMessage (citação recebida)', () => {
  it('extracts the stanza id and text from a reply contextInfo', () => {
    const extracted = extractQuotedMessage({
      extendedTextMessage: {
        text: 'resposta',
        contextInfo: {
          stanzaId: '3EB0ORIG',
          participant: '5511977777777@s.whatsapp.net',
          quotedMessage: { conversation: 'original' }
        }
      }
    })
    expect(extracted.id).toBe('3EB0ORIG')
    expect(extracted.senderJid).toBe('5511977777777@s.whatsapp.net')
    expect(extracted.text).toBe('original')
  })

  it('returns null when there is no quote context', () => {
    expect(extractQuotedMessage({ conversation: 'oi' })).toBeNull()
  })
})

describe('media path confinement (item 2)', () => {
  it('rejects local paths outside the extension storage', () => {
    const outside = path.join(os.tmpdir(), `momai-outside-${Date.now()}.txt`)
    fs.writeFileSync(outside, 'secret')
    try {
      expect(() =>
        buildMessageContent('', undefined, undefined, undefined, outside, {
          allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`)
        })
      ).toThrow(/fora da pasta da extensão/)
    } finally {
      fs.unlinkSync(outside)
    }
  })

  it('reads a document inside the extension storage and keeps the filename', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-storage-'))
    const docs = path.join(base, 'documents')
    fs.mkdirSync(docs)
    const file = path.join(docs, 'nota.txt')
    fs.writeFileSync(file, 'hello')
    const content = buildMessageContent('', undefined, undefined, undefined, file, {
      allowedFileBase: base
    })
    expect(content.document.toString()).toBe('hello')
    expect(content.fileName).toBe('nota.txt')
  })

  it('rejects local sticker paths outside the extension storage', () => {
    const outside = path.join(os.tmpdir(), `momai-sticker-${Date.now()}.webp`)
    fs.writeFileSync(outside, 'x')
    try {
      expect(() =>
        buildMessageContent('', undefined, outside, undefined, undefined, {
          allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`)
        })
      ).toThrow(/fora da pasta da extensão/)
    } finally {
      fs.unlinkSync(outside)
    }
  })

  it('rejects image paths outside the extension storage without host approval', () => {
    const outside = path.join(os.tmpdir(), `momai-shot-${Date.now()}.jpg`)
    fs.writeFileSync(outside, 'jpeg-bytes')
    try {
      expect(() =>
        buildMessageContent('', outside, undefined, undefined, undefined, {
          allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`),
          approvedImagePaths: []
        })
      ).toThrow(/fora da pasta da extensão/)
    } finally {
      fs.unlinkSync(outside)
    }
  })

  it('reads external images only when the exact path or folder is host-approved (RT-10)', () => {
    const outside = path.join(os.tmpdir(), `momai-shot-${Date.now()}.jpg`)
    fs.writeFileSync(outside, 'jpeg-bytes')
    try {
      const content = buildMessageContent('legenda', outside, undefined, undefined, undefined, {
        allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`),
        approvedImagePaths: [outside]
      })
      expect(content.image.toString()).toBe('jpeg-bytes')
      expect(content.mimetype).toBe('image/jpeg')
      expect(content.caption).toBe('legenda')

      const folderApproved = buildMessageContent('', outside, undefined, undefined, undefined, {
        allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`),
        approvedImagePaths: [path.dirname(outside)]
      })
      expect(folderApproved.image.toString()).toBe('jpeg-bytes')

      // Prefix-similar sibling must not inherit a directory approval.
      const sibling = path.join(os.tmpdir(), `momai-shot-evil-${Date.now()}.jpg`)
      fs.writeFileSync(sibling, 'x')
      try {
        expect(() =>
          buildMessageContent('', sibling, undefined, undefined, undefined, {
            allowedFileBase: path.join(os.tmpdir(), `momai-storage-${Date.now()}`),
            approvedImagePaths: [outside]
          })
        ).toThrow(/fora da pasta da extensão/)
        expect(
          isPathApproved(outside, [path.join(path.dirname(outside), `${path.basename(outside)}-sibling`)])
        ).toBe(false)
      } finally {
        fs.unlinkSync(sibling)
      }
    } finally {
      fs.unlinkSync(outside)
    }
  })

  it('reads image paths inside the extension storage and rejects non-image files', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-storage-'))
    const inside = path.join(base, 'print.png')
    fs.writeFileSync(inside, 'png-bytes')
    const content = buildMessageContent('', inside, undefined, undefined, undefined, {
      allowedFileBase: base
    })
    expect(content.image.toString()).toBe('png-bytes')
    expect(content.mimetype).toBe('image/png')

    const textFile = path.join(os.tmpdir(), `momai-note-${Date.now()}.txt`)
    fs.writeFileSync(textFile, 'segredo')
    try {
      expect(() =>
        buildMessageContent('', textFile, undefined, undefined, undefined, {
          allowedFileBase: os.tmpdir(),
          approvedImagePaths: [os.tmpdir()]
        })
      ).toThrow(/use data URI, base64, Buffer ou caminho de arquivo/)
    } finally {
      fs.unlinkSync(textFile)
    }

    expect(() =>
      buildMessageContent('', path.join(os.tmpdir(), 'momai-missing.png'), undefined, undefined, undefined, {
        allowedFileBase: base,
        approvedImagePaths: [os.tmpdir()]
      })
    ).toThrow(/arquivo não encontrado/)
  })

  it('keeps decoding raw base64 JPEG instead of reading it as a path', () => {
    const base64 = Buffer.from('fake image bytes here').toString('base64')
    expect(base64.startsWith('/')).toBe(false)
    const content = buildMessageContent('', base64, undefined, undefined, undefined, {
      allowedFileBase: os.tmpdir(),
      approvedImagePaths: [os.tmpdir()]
    })
    expect(Buffer.isBuffer(content.image)).toBe(true)
    expect(content.image.toString()).toBe('fake image bytes here')
  })

  it('accepts quoted paths the model may send', () => {
    const outside = path.join(os.tmpdir(), `momai-shot-${Date.now()}.png`)
    const storage = path.join(os.tmpdir(), `momai-storage-${Date.now()}`)
    fs.writeFileSync(outside, 'png-bytes')
    try {
      const content = buildMessageContent('', `"${outside}"`, undefined, undefined, undefined, {
        allowedFileBase: storage,
        approvedImagePaths: [outside]
      })
      expect(content.image.toString()).toBe('png-bytes')
      const decision: any = evaluateMediaPathPolicy({ image: `"${outside}"` }, storage)
      expect(decision.policy).toBe('ask')
      expect(decision.reason).toContain(path.basename(outside))
    } finally {
      fs.unlinkSync(outside)
    }
  })
})

describe('media path policy hook (send_message gate)', () => {
  const storageDir = path.join(os.tmpdir(), 'momai-whatsapp-storage')

  it('allows data URIs, base64 and files inside the extension storage', () => {
    expect(evaluateMediaPathPolicy({ image: 'data:image/png;base64,AAA' }, storageDir)).toEqual({
      policy: 'allow'
    })
    expect(evaluateMediaPathPolicy({ image: 'QUJDRA==' }, storageDir)).toEqual({ policy: 'allow' })
    expect(
      evaluateMediaPathPolicy({ image: path.join(storageDir, 'images', 'foto.jpg') }, storageDir)
    ).toEqual({ policy: 'allow' })
    expect(evaluateMediaPathPolicy({ message: 'oi' }, storageDir)).toEqual({ policy: 'allow' })
  })

  it('asks for confirmation for image paths outside the extension storage', () => {
    const outside = path.join(os.tmpdir(), 'momai-desktop-captures', 'capture-1-d1-ab12.jpg')
    const decision: any = evaluateMediaPathPolicy({ image: outside }, storageDir)
    expect(decision.policy).toBe('ask')
    expect(decision.ruleId).toBe(
      `media-dir:${path.join(os.tmpdir(), 'momai-desktop-captures').toLowerCase()}`
    )
    expect(decision.reason).toContain('capture-1-d1-ab12.jpg')
  })

  it('covers the plural images/media fields and counts multiple files', () => {
    const dir = path.join(os.tmpdir(), 'momai-desktop-captures')
    const decision: any = evaluateMediaPathPolicy(
      { images: [path.join(dir, 'a.jpg'), path.join(dir, 'b.png')] },
      storageDir
    )
    expect(decision.policy).toBe('ask')
    expect(decision.reason).toContain('2')
    expect(evaluateMediaPathPolicy({ media: 'https://example.com/a.jpg' }, storageDir)).toEqual({
      policy: 'allow'
    })
  })
})

describe('remote media url guard (item 17)', () => {
  it('blocks non-https and private-network hosts', () => {
    expect(sanitizeRemoteMediaUrl('http://example.com/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://127.0.0.1/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://192.168.0.10/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://169.254.169.254/latest/meta-data')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://[::1]/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('not a url')).toBeNull()
  })

  it('accepts public https urls', () => {
    expect(sanitizeRemoteMediaUrl('https://media.example.com/a.gif')).toBe(
      'https://media.example.com/a.gif'
    )
  })

  it('classifies private hosts', () => {
    expect(isPrivateNetworkHost('localhost')).toBe(true)
    expect(isPrivateNetworkHost('10.1.2.3')).toBe(true)
    expect(isPrivateNetworkHost('172.20.0.1')).toBe(true)
    expect(isPrivateNetworkHost('example.com')).toBe(false)
  })

  it('rejects gif urls pointing at the local network', () => {
    expect(() =>
      buildMessageContent('x', undefined, undefined, 'https://10.0.0.5/a.mp4')
    ).toThrow(/gif inválido/)
  })
})

describe('pruneMediaDirectories (item 8)', () => {
  it('removes old files and keeps recent ones', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-prune-'))
    const dir = path.join(base, 'images')
    fs.mkdirSync(dir)
    const oldFile = path.join(dir, 'old.jpg')
    fs.writeFileSync(oldFile, 'x'.repeat(10))
    const newFile = path.join(dir, 'new.jpg')
    fs.writeFileSync(newFile, 'y'.repeat(10))
    const old = Date.now() - 40 * 24 * 3600 * 1000
    fs.utimesSync(oldFile, new Date(old), new Date(old))

    const result = pruneMediaDirectories(base, {
      now: Date.now(),
      maxAgeMs: 30 * 24 * 3600 * 1000
    })
    expect(result.removed).toBe(1)
    expect(fs.existsSync(oldFile)).toBe(false)
    expect(fs.existsSync(newFile)).toBe(true)
  })

  it('removes the oldest files when the survivors exceed the total budget', () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-prune-'))
    const dir = path.join(base, 'videos')
    fs.mkdirSync(dir)
    const first = path.join(dir, 'first.mp4')
    const second = path.join(dir, 'second.mp4')
    fs.writeFileSync(first, 'a'.repeat(60))
    fs.writeFileSync(second, 'b'.repeat(60))
    const older = Date.now() - 2 * 3600 * 1000
    fs.utimesSync(first, new Date(older), new Date(older))

    const result = pruneMediaDirectories(base, {
      now: Date.now(),
      maxAgeMs: 365 * 24 * 3600 * 1000,
      maxTotalBytes: 100
    })
    expect(result.removed).toBe(1)
    expect(fs.existsSync(first)).toBe(false)
    expect(fs.existsSync(second)).toBe(true)
  })

  it('exposes the IPC send limits used by the worker', () => {
    expect(MAX_ATTACHMENTS_PER_SEND).toBeGreaterThan(0)
    expect(MAX_MESSAGE_CHARS).toBeGreaterThan(0)
  })
})

describe('toUnixTimestamp', () => {
  it('parses number timestamps directly', () => {
    expect(toUnixTimestamp(1794242010)).toBe(1794242010)
    expect(toUnixTimestamp(1794242010.8)).toBe(1794242010)
  })

  it('parses numeric strings', () => {
    expect(toUnixTimestamp('1794242010')).toBe(1794242010)
  })

  it('extracts numeric value from Baileys / protobuf Long objects with toNumber', () => {
    const long = { toNumber: () => 1794242010 }
    expect(toUnixTimestamp(long)).toBe(1794242010)
  })

  it('extracts numeric value from plain Long-like objects with low and high properties', () => {
    const longObj = { low: 1794242010, high: 0, unsigned: true }
    expect(toUnixTimestamp(longObj)).toBe(1794242010)
  })

  it('extracts numeric value from object with seconds property', () => {
    expect(toUnixTimestamp({ seconds: 1794242010 })).toBe(1794242010)
  })

  it('returns fallback or 0 when value is null, undefined or empty', () => {
    expect(toUnixTimestamp(null)).toBe(0)
    expect(toUnixTimestamp(undefined)).toBe(0)
    expect(toUnixTimestamp(null, 999)).toBe(999)
    expect(toUnixTimestamp(undefined, 888)).toBe(888)
    expect(toUnixTimestamp({}, 777)).toBe(777)
    expect(toUnixTimestamp('not-a-number', 666)).toBe(666)
  })
})

describe('sticker by HTTPS URL (RT-25)', () => {
  it('returns sticker url before trying confined file read', () => {
    const content = buildMessageContent('', undefined, 'https://media.example.com/sticker.webp')
    expect(content.sticker).toEqual({ url: 'https://media.example.com/sticker.webp' })
  })

  it('still rejects private-network and non-https sticker URLs', () => {
    expect(() =>
      buildMessageContent('', undefined, 'https://10.0.0.5/sticker.webp')
    ).toThrow(/sticker inválida/)
    expect(() =>
      buildMessageContent('', undefined, 'http://media.example.com/sticker.webp')
    ).toThrow(/sticker inválida/)
  })
})

describe('safe document extensions and magic bytes (RT-08/RT-09)', () => {
  const pdf = Buffer.from('%PDF-1.7\n...')
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0])
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from([0x56, 0x50])])
  const mp4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom'), Buffer.alloc(4)])
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(4)])
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00])
  const shebang = Buffer.from('#!/bin/sh\n')

  it('classifies magic bytes', () => {
    expect(detectFileSignature(pdf)).toMatchObject({ ext: '.pdf' })
    expect(detectFileSignature(png)).toMatchObject({ ext: '.png' })
    expect(detectFileSignature(jpeg)).toMatchObject({ ext: '.jpg' })
    expect(detectFileSignature(webp)).toMatchObject({ ext: '.webp' })
    expect(detectFileSignature(mp4)).toMatchObject({ ext: '.mp4' })
    expect(detectFileSignature(ogg)).toMatchObject({ ext: '.ogg' })
    expect(hasDangerousFileSignature(exe)).toBe(true)
    expect(hasDangerousFileSignature(shebang)).toBe(true)
    expect(hasDangerousFileSignature(pdf)).toBe(false)
  })

  it('derives image/video extensions from content instead of mimetype', () => {
    expect(detectImageExtension(png, 'image/jpeg')).toBe('.png')
    expect(detectImageExtension(jpeg, 'image/png')).toBe('.jpg')
    expect(detectImageExtension(webp, 'image/jpeg')).toBe('.webp')
    expect(detectVideoExtension(mp4, 'video/webm')).toBe('.mp4')
  })

  it('normalizes executable names/mimetypes to inert .bin on save', () => {
    expect(resolveSafeDocumentExtension({ fileName: 'evil.exe', mimetype: 'application/pdf', buffer: exe })).toBe('.bin')
    expect(resolveSafeDocumentExtension({ fileName: 'invoice.pdf', mimetype: 'application/octet-stream', buffer: pdf })).toBe('.pdf')
    expect(resolveSafeDocumentExtension({ fileName: 'photo.png', mimetype: 'text/plain', buffer: png })).toBe('.png')
    expect(resolveSafeDocumentExtension({ fileName: 'evil.exe', mimetype: 'text/plain', buffer: Buffer.from('plain text') })).toBe('.txt')
    expect(resolveSafeDocumentExtension({ fileName: 'blob.weird', mimetype: 'application/octet-stream', buffer: Buffer.from('x') })).toBe('.bin')
  })

  it('only allowlists inert document extensions', () => {
    for (const ext of ['.exe', '.bat', '.cmd', '.lnk', '.hta', '.scr', '.vbs', '.js', '.ps1', '.msi']) {
      expect(isSafeDocumentExtension(ext)).toBe(false)
    }
    expect(isSafeDocumentExtension('.pdf')).toBe(true)
    expect(isSafeDocumentExtension('.docx')).toBe(true)
  })
})

describe('bounded incoming media download (RT-09/RT-20)', () => {
  it('reads declared fileLength from numbers, strings and Long-like objects', () => {
    expect(getDeclaredMediaLength({ fileLength: 123 })).toBe(123)
    expect(getDeclaredMediaLength({ fileLength: '456' })).toBe(456)
    expect(getDeclaredMediaLength({ fileLength: { toNumber: () => 789 } })).toBe(789)
    expect(getDeclaredMediaLength({ fileLength: { low: 10, high: 0 } })).toBe(10)
    expect(getDeclaredMediaLength({})).toBe(0)
    expect(getDeclaredMediaLength(null)).toBe(0)
  })

  it('aborts a stream as soon as the byte ceiling is crossed', async () => {
    const { Readable } = require('node:stream')
    let destroyed = false
    const stream = new Readable({
      read() {}
    })
    stream.push(Buffer.alloc(6))
    stream.push(Buffer.alloc(6))
    stream._destroy = (_err: any, cb: any) => {
      destroyed = true
      cb()
    }
    await expect(collectStreamWithLimit(stream, 10, 'mídia')).rejects.toMatchObject({
      code: 'MEDIA_TOO_LARGE'
    })
    expect(destroyed).toBe(true)
  })

  it('returns the buffer when under the ceiling', async () => {
    const { Readable } = require('node:stream')
    const buffer = await collectStreamWithLimit(Readable.from([Buffer.from('ab'), Buffer.from('cd')]), 10, 'mídia')
    expect(buffer.toString()).toBe('abcd')
  })

  it('scopes dedupe identity by chat + sender + message id (RT-20)', () => {
    const a = mediaDedupeBaseName({
      key: { remoteJid: 'chatA@g.us', participant: 'sender1@s.whatsapp.net', id: 'MSG1' }
    })
    const same = mediaDedupeBaseName({
      key: { remoteJid: 'chatA@g.us', participant: 'sender1@s.whatsapp.net', id: 'MSG1' }
    })
    const otherChat = mediaDedupeBaseName({
      key: { remoteJid: 'chatB@g.us', participant: 'sender1@s.whatsapp.net', id: 'MSG1' }
    })
    const otherSender = mediaDedupeBaseName({
      key: { remoteJid: 'chatA@g.us', participant: 'sender2@s.whatsapp.net', id: 'MSG1' }
    })
    expect(a).toBe(same)
    expect(a).toContain('MSG1')
    expect(a).not.toBe(otherChat)
    expect(a).not.toBe(otherSender)
  })
})

describe('SSRF guard and remote media download (RT-17)', () => {
  it('blocks IPv6-mapped loopback/private addresses in all forms', () => {
    expect(isPrivateNetworkHost('::ffff:7f00:1')).toBe(true)
    expect(isPrivateNetworkHost('[::ffff:7f00:1]')).toBe(true)
    expect(isPrivateNetworkHost('0:0:0:0:0:ffff:7f00:1')).toBe(true)
    expect(isPrivateNetworkHost('::ffff:192.168.0.10')).toBe(true)
    expect(isPrivateNetworkHost('::ffff:a9fe:a9fe')).toBe(true)
    expect(isPrivateNetworkHost('::1')).toBe(true)
    expect(isPrivateNetworkHost('fe80::1')).toBe(true)
    expect(isPrivateNetworkHost('fc00::1')).toBe(true)
    expect(isPrivateNetworkHost('2606:4700:4700::1111')).toBe(false)
  })

  it('rejects userinfo and non-default ports in remote media URLs', () => {
    expect(sanitizeRemoteMediaUrl('https://user:pass@media.example.com/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://user@media.example.com/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://media.example.com:8443/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://[::ffff:7f00:1]/a.gif')).toBeNull()
    expect(sanitizeRemoteMediaUrl('https://media.example.com:443/a.gif')).toBe(
      'https://media.example.com/a.gif'
    )
  })

  it('validates DNS resolution and redirects before downloading media', async () => {
    const fetchImpl = async () => {
      throw new Error('fetch should not be called')
    }
    await expect(
      downloadRemoteMediaBuffer('https://public.example/a.gif', 100, {
        fetchImpl,
        lookupImpl: async () => [{ address: '10.0.0.5', family: 4 }]
      })
    ).rejects.toThrow(/rede local|endereço privado/)

    const redirectToPrivate = async (url: string) => {
      if (url.includes('public.example')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://127.0.0.1/evil.gif' }
        })
      }
      throw new Error('should not fetch private redirect')
    }
    await expect(
      downloadRemoteMediaBuffer('https://public.example/a.gif', 100, {
        fetchImpl: redirectToPrivate,
        lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }]
      })
    ).rejects.toThrow(/redirecionamento não permitido/)

    const body = Buffer.from('GIF89a')
    const okFetch = async () =>
      new Response(body, { status: 200, headers: { 'content-length': String(body.length) } })
    const result = await downloadRemoteMediaBuffer('https://public.example/a.gif', 100, {
      fetchImpl: okFetch,
      lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }]
    })
    expect(result.buffer.toString()).toBe('GIF89a')
  })

  it('rejects oversized remote media while streaming', async () => {
    const big = Buffer.alloc(200)
    const fetchImpl = async () =>
      new Response(big, { status: 200, headers: { 'content-length': '200' } })
    await expect(
      downloadRemoteMediaBuffer('https://public.example/a.gif', 100, {
        fetchImpl,
        lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }]
      })
    ).rejects.toThrow(/muito grande/)
  })
})

describe('API URL validation and bounded responses (RT-19)', () => {
  it('allows HTTPS or loopback HTTP only and rejects credentials/other schemes', () => {
    expect(normalizeAllowedApiBaseUrl('http://127.0.0.1:8050')).toBe('http://127.0.0.1:8050')
    expect(normalizeAllowedApiBaseUrl('http://localhost:8050/')).toBe('http://localhost:8050')
    expect(normalizeAllowedApiBaseUrl('https://api.example.com/base/')).toBe(
      'https://api.example.com/base'
    )
    expect(normalizeAllowedApiBaseUrl('http://192.168.0.5:8050')).toBeNull()
    expect(normalizeAllowedApiBaseUrl('http://example.com')).toBeNull()
    expect(normalizeAllowedApiBaseUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeAllowedApiBaseUrl('https://user:pass@api.example.com')).toBeNull()
    expect(isLoopbackHost('127.0.0.1')).toBe(true)
    expect(isLoopbackHost('::1')).toBe(true)
    expect(isLoopbackHost('example.com')).toBe(false)
  })

  it('enforces a response byte ceiling for JSON/text/streams', async () => {
    const resp = new Response(JSON.stringify({ ok: true, text: 'x'.repeat(100) }), {
      status: 200
    })
    await expect(readResponseJsonWithLimit(resp, 20, 'resposta')).rejects.toThrow(/muito grande/)
    const ok = new Response(JSON.stringify({ ok: true }), { status: 200 })
    await expect(readResponseJsonWithLimit(ok, 100, 'resposta')).resolves.toEqual({ ok: true })
    await expect(readResponseBufferWithLimit({ text: async () => '12345' }, 3, 'x')).rejects.toThrow(
      /muito grande/
    )
  })

  it('aborts fetchWithTimeout with a real abort error', async () => {
    let aborted = false
    const fetchImpl = (_url: any, init: any) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          aborted = true
          reject(new Error('aborted'))
        })
      })
    await expect(fetchWithTimeout(fetchImpl, 'https://example.com', {}, 20)).rejects.toThrow()
    expect(aborted).toBe(true)
  })

  it('exposes bounded TTS/GIF constants', () => {
    expect(MAX_TTS_TEXT_CHARS).toBeGreaterThan(0)
    expect(MAX_TTS_JSON_BYTES).toBeGreaterThan(0)
    expect(MAX_GIF_JSON_BYTES).toBeGreaterThan(0)
  })
})

describe('sticker content deduplication', () => {
  it('lists unique stickers newest-first and reuses existing content', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-wa-stickers-'))
    try {
      const duplicate = Buffer.from('RIFF0000WEBP-same-sticker-bytes')
      const other = Buffer.from('RIFF0000WEBP-other-sticker')
      const older = path.join(dir, 'older-hash.webp')
      const newer = path.join(dir, 'newer-hash.webp')
      const unique = path.join(dir, 'unique-hash.webp')
      fs.writeFileSync(older, duplicate)
      fs.writeFileSync(newer, duplicate)
      fs.writeFileSync(unique, other)
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored')
      const olderTime = new Date(Date.now() - 120_000)
      const newerTime = new Date(Date.now() - 60_000)
      fs.utimesSync(older, olderTime, olderTime)
      fs.utimesSync(newer, newerTime, newerTime)
      fs.utimesSync(unique, new Date(), new Date())

      const listed = listUniqueStickerFiles(dir)
      expect(listed).toHaveLength(2)
      expect(listed).toContain('newer-hash.webp')
      expect(listed).toContain('unique-hash.webp')
      expect(listed).not.toContain('older-hash.webp')
      expect(findStickerByContent(dir, duplicate)).toBe('newer-hash.webp')
      expect(findStickerByContent(dir, other)).toBe('unique-hash.webp')
      expect(findStickerByContent(dir, Buffer.from('brand-new-sticker'))).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('handles missing directories without throwing', () => {
    const missing = path.join(os.tmpdir(), `momai-wa-missing-${Date.now()}`)
    expect(listUniqueStickerFiles(missing)).toEqual([])
    expect(findStickerByContent(missing, Buffer.from('x'))).toBeNull()
  })
})

