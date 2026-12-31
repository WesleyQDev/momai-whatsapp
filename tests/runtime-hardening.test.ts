import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const worker = fs.readFileSync(path.join(root, 'background-worker.ts'), 'utf8')

describe('runtime messaging hardening (RT-05/06/07/08/09/10/18/19/SEC-19)', () => {
  it('uses exact normalized recipient resolution and JID domain allowlist in send paths', () => {
    expect(worker).toContain('resolveRecipientForSending(contact)')
    expect(worker).toContain('resolveGroupRecipientForSending(contact)')
    expect(worker).toContain('_isAllowedSendJid(jid)')
    expect(worker).not.toContain('function _groupNameMatches')
    expect(worker).not.toContain('.includes(clean) || clean.includes(')
  })

  it('stops send retries on timeout/permanent/uncertain errors (RT-06)', () => {
    expect(worker).toContain('classifySendError(err)')
    expect(worker).toContain('if (!classification.retryable || attempt >= MAX_RETRIES)')
  })

  it('downloads incoming media as bounded stream with declared-length pre-check (RT-09)', () => {
    expect(worker).toContain('_getDeclaredMediaLength(mediaMessage)')
    expect(worker).toMatch(/downloadMediaMessage\(\s*msgToDownload,\s*'stream'/)
    expect(worker).toContain('_collectStreamWithLimit(stream, maxBytes, label)')
    expect(worker).not.toMatch(/downloadMediaMessage\(\s*msgToDownload,\s*'buffer'/)
  })

  it('never derives external image consent from threadId (RT-10)', () => {
    expect(worker).not.toContain('allowExternalImagePaths: Boolean(msg.threadId')
    expect(worker).not.toContain('allowExternalImagePaths')
    expect(worker).toContain('msg.payload?.approvedImagePaths')
    expect(worker).toContain('approvedImagePaths: rawApprovedImagePaths')
  })

  it('limits documents to safe extensions and blocks dangerous signatures (RT-08)', () => {
    expect(worker).toContain('_resolveSafeDocumentExtension({')
    expect(worker).toContain('_hasDangerousFileSignature(head)')
    expect(worker).toContain('Arquivo executável ou script bloqueado por segurança.')
  })

  it('deduplicates media by scoped message identity, not sender filename (RT-20)', () => {
    expect(worker).toContain('_mediaDedupeBaseName(msg)')
    expect(worker).not.toContain('const safeBase = sanitizeMediaFilename(rawName.replace')
    expect(worker).toContain('// Identity is chat+sender+message id; the sender\'s filename is display')
  })

  it('routes send_message, voice and reaction through the resolved-JID limiter (RT-18)', () => {
    expect(worker).toContain('if (!_allowSend(jid))')
    expect(worker).toContain('if (!_allowSend(destinationJid))')
    expect(worker).not.toContain('if (!_allowSend(contactArg))')
    expect(worker).toContain('_normalizeRateLimitKey(target)')
  })

  it('routes note-to-self and own-number sends through the own LID JID', () => {
    expect(worker).toContain('_rewriteSelfSendJid(result.jid, selfPhone, selfLid)')
    expect(worker).toContain('myLidStandardized || myJidStandardized || replyJid')
  })

  it('bounds TTS/GIF fetches, validates API URL and caps audio/text (RT-19)', () => {
    expect(worker).toContain('MAX_TTS_TEXT_CHARS')
    expect(worker).toContain('_normalizeAllowedApiBaseUrl(rawApiUrl)')
    expect(worker).toContain('_fetchWithTimeout(')
    expect(worker).toContain('_readResponseJsonWithLimit(')
    expect(worker).toContain('audioBuffer.length > MAX_AUDIO_BYTES')
    expect(worker).toContain('MAX_GIF_JSON_BYTES')
    expect(worker).toContain('const TTS_SYNTHESIS_TIMEOUT_MS = 90000')
    expect(worker).toContain('TTS_SYNTHESIS_TIMEOUT_MS,')
  })

  it('retries a bad-request direct send through the contact LID', () => {
    expect(worker).toContain('_resolveLidFallbackJid(jid, waContacts)')
    expect(worker).toContain('_isBadRequestSendError(err)')
    expect(worker).toContain('retrying via LID')
  })

  it('does not ship a Giphy example key and sends host key via headers only (SEC-19)', () => {
    expect(worker).not.toContain('GIPHY_EXAMPLE_KEY')
    expect(worker).not.toContain('sXpGFDGZs0Dv1mmNFvYaGUvYwKX0PWIh')
    expect(worker).not.toContain('api_key=')
    expect(worker).toContain('MOMAI_GIPHY_API_KEY')
    expect(worker).toContain('Authorization: `Bearer ${giphyKey}`')
  })
})
