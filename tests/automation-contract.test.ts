import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import * as runtimeModule from '../runtime'
import manifest from '../manifest.json'

const root = process.cwd()
const worker = fs.readFileSync(path.join(root, 'background-worker.ts'), 'utf8')
const automationDoc = fs.readFileSync(path.join(root, 'AUTOMATION.md'), 'utf8')
const runtime = ((runtimeModule as any).default || runtimeModule) as {
  tools: unknown
  execute(input: {
    content?: string
    context?: unknown
    args?: Record<string, unknown>
    toolName?: string
  }): Promise<Record<string, unknown>>
}

describe('automation contract (item 9)', () => {
  it('exposes the whatsapp_message trigger and send_message action in the manifest', () => {
    const manifestEvents = (manifest as any).eventTypes
    expect(manifestEvents).toHaveProperty('whatsapp_message')
    expect(manifestEvents).toHaveProperty('whatsapp_notification')
    expect(
      ((manifest as any).tools as Array<{ name: string }>).some(
        (tool) => tool.name === 'send_message'
      )
    ).toBe(true)
  })

  it('returns a structured fallback result when executed without the persistent worker', async () => {
    const args = { contact: 'Ana', message: 'oi' }
    const result = await runtime.execute({
      toolName: 'send_message',
      args,
      content: 'enviar',
      context: {}
    })
    expect(result.tool).toBe('send_message')
    expect(JSON.parse(String(result.instruction))).toEqual({
      error: 'Worker not connected',
      toolName: 'send_message',
      args
    })
    expect(String(result.directResponse)).toContain('Extens')
  })

  it('documents the same trigger and payload fields exposed by the manifest', () => {
    expect(automationDoc).toContain('momai-whatsapp.whatsapp_message')
    expect(automationDoc).not.toContain('whatsapp.message_received')
    for (const field of [
      'contact',
      'senderName',
      'contactJid',
      'message',
      'isGroup',
      'timestamp'
    ]) {
      expect(automationDoc).toContain(field)
    }
    expect(automationDoc).toContain('momai-whatsapp.send_message')
  })

  it('does not advertise the ghost imageDataUri payload field', () => {
    expect(automationDoc).not.toContain('imageDataUri')
    expect(JSON.stringify(manifest)).not.toContain('imageDataUri')
    expect(worker).not.toContain("sendEvent('history_updated'")
  })
})
