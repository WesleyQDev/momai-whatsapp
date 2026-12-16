import { describe, expect, it, vi } from 'vitest'
import {
  buildMessageAiPrompt,
  generateMessageRevision,
  getMessageAiActionInstruction,
  MESSAGE_AI_MAX_TOKENS,
  parseMessageAiText
} from '../src/services/messageAi'

const ctx = {
  draft: 'ola tudo bem com voce',
  contactName: 'Ana',
  isGroup: false,
  history: [
    { direction: 'incoming', from: 'Ana', text: 'Oi, vamos almoçar?' },
    { direction: 'outgoing', text: 'Pode ser!' }
  ],
  language: 'pt-BR'
}

describe('buildMessageAiPrompt', () => {
  it('separates conversation, draft and instruction as delimited data', () => {
    const { system, user } = buildMessageAiPrompt(ctx, getMessageAiActionInstruction('fix'))
    expect(system).toMatch(/JSON/i)
    expect(system).toContain('<conversa>')
    expect(system).toContain('<mensagem>')
    expect(user).toContain('Conversa com: Ana')
    expect(user).toContain('<conversa>')
    expect(user).toContain('Ana: Oi, vamos almoçar?')
    expect(user).toContain('Eu: Pode ser!')
    expect(user).toContain('<mensagem>\nola tudo bem com voce\n</mensagem>')
    expect(user).toContain('<instrucao>\nCorrija apenas erros')
  })

  it('identifies groups and caps long drafts/instructions', () => {
    const { user } = buildMessageAiPrompt(
      { ...ctx, isGroup: true, contactName: 'Time' },
      'x'.repeat(1000)
    )
    expect(user).toContain('Grupo: Time')
    expect(user.length).toBeLessThan(3000)
  })

  it('exposes instructions for every quick action', () => {
    expect(getMessageAiActionInstruction('shorten')).toMatch(/curta/i)
    expect(getMessageAiActionInstruction('translate_en')).toMatch(/inglês/i)
  })
})

describe('parseMessageAiText', () => {
  it('extracts the text field from JSON and fenced JSON', () => {
    expect(parseMessageAiText('{"text":"Olá, tudo bem?"}')).toBe('Olá, tudo bem?')
    expect(parseMessageAiText('```json\n{"text":"Oi"}\n```')).toBe('Oi')
    expect(parseMessageAiText({ text: 'Oi' })).toBe('Oi')
  })

  it('accepts plain revised text and strips wrapping quotes or fences', () => {
    expect(parseMessageAiText('```\nOlá, tudo bem?\n```')).toBe('Olá, tudo bem?')
    expect(parseMessageAiText('"Olá, tudo bem?"')).toBe('Olá, tudo bem?')
    expect(parseMessageAiText('')).toBe('')
  })

  it('supports common alternate keys', () => {
    expect(parseMessageAiText({ suggestion: 'Olá' })).toBe('Olá')
    expect(parseMessageAiText({ message: 'Olá' })).toBe('Olá')
  })
})

describe('generateMessageRevision', () => {
  it('calls llm.complete with JSON mode and returns the parsed revision', async () => {
    const complete = vi.fn().mockResolvedValue({ text: '{"text":"Olá, tudo bem com você?"}' })
    const signal = new AbortController().signal
    const result = await generateMessageRevision(
      { has: () => true, complete },
      ctx,
      getMessageAiActionInstruction('fix'),
      { signal }
    )
    expect(result).toBe('Olá, tudo bem com você?')
    expect(complete).toHaveBeenCalledTimes(1)
    const opts = complete.mock.calls[0][0]
    expect(opts.format).toBe('json')
    expect(opts.maxTokens).toBe(MESSAGE_AI_MAX_TOKENS)
    expect(opts.signal).toBe(signal)
    expect(opts.user).toContain('<mensagem>')
    expect(opts.system).toContain('JSON')
  })

  it('falls back to completeJson and the API route', async () => {
    const completeJson = vi.fn().mockResolvedValue({ data: { text: 'Oi' } })
    const fromJson = await generateMessageRevision(
      { has: (method: string) => method === 'llm.completeJson', completeJson },
      ctx,
      'Deixe curto'
    )
    expect(fromJson).toBe('Oi')

    const post = vi.fn().mockResolvedValue({ data: { text: '{"text":"Olá"}' } })
    const fromApi = await generateMessageRevision(null, ctx, 'Corrigir', { api: { post } })
    expect(fromApi).toBe('Olá')
    expect(post).toHaveBeenCalledWith('/extensions/llm/complete', expect.objectContaining({ format: 'json' }))
  })

  it('throws on empty draft/instruction or unusable response', async () => {
    const complete = vi.fn().mockResolvedValue({ text: '' })
    await expect(
      generateMessageRevision({ has: () => true, complete }, { ...ctx, draft: '   ' }, 'Corrigir')
    ).rejects.toThrow(/empty draft/)
    await expect(
      generateMessageRevision({ has: () => true, complete }, ctx, '   ')
    ).rejects.toThrow(/empty instruction/)
    await expect(
      generateMessageRevision({ has: () => true, complete }, ctx, 'Corrigir')
    ).rejects.toThrow(/messageAi|empty response|timeout/i)
  })
})
