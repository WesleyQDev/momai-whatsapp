import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import * as runtimeModule from '../runtime'
import manifest from '../manifest.json'

const runtime = ((runtimeModule as any).default || runtimeModule) as any
const manifestData = manifest as any
const workerSource = fs.readFileSync(
  path.join(process.cwd(), manifestData.backgroundScript || 'background-worker.ts'),
  'utf8'
)

function extractWorkerToolCases(source: string): string[] {
  const start = source.indexOf('switch (toolName)')
  expect(start, 'main tool dispatch switch').toBeGreaterThanOrEqual(0)
  const rest = source.slice(start)
  const defaultIndex = rest.indexOf('\n        default: {')
  const block = defaultIndex >= 0 ? rest.slice(0, defaultIndex) : rest
  return [...block.matchAll(/^\s*case\s+['"]([^'"]+)['"]\s*:/gm)].map((match) => match[1])
}

function toolByName(name: string): any {
  return manifestData.tools.find((tool: any) => tool.name === name)
}

function extractDefaultBlock(source: string): string {
  const start = source.indexOf('\n        default: {')
  expect(start, 'main tool dispatch default').toBeGreaterThanOrEqual(0)
  const end = source.indexOf('\n      }\n      process.send(', start)
  return source.slice(start, end > start ? end : undefined)
}

describe('tool contract (item 10)', () => {
  it('exposes the manifest tools as the single source of truth', () => {
    expect(runtime.tools).toEqual((manifest as any).tools)
  })

  it('keeps names, parameters and required fields aligned with the manifest', () => {
    const manifestTools = (manifest as any).tools as any[]
    for (const tool of manifestTools) {
      const runtimeTool = runtime.tools.find((candidate: any) => candidate.name === tool.name)
      expect(runtimeTool, `runtime tool ${tool.name}`).toBeTruthy()
      expect(Object.keys(runtimeTool.parameters.properties || {}).sort()).toEqual(
        Object.keys(tool.parameters.properties || {}).sort()
      )
      expect([...(runtimeTool.parameters.required || [])].sort()).toEqual(
        [...(tool.parameters.required || [])].sort()
      )
    }
  })

  it('has every worker switch case declared in manifest.tools', () => {
    const workerCases = new Set<string>(extractWorkerToolCases(workerSource))
    const manifestNames = new Set<string>(manifestData.tools.map((tool: any) => tool.name))

    const missingFromManifest = [...workerCases].filter((name) => !manifestNames.has(name))
    const missingFromWorker = [...manifestNames].filter((name) => !workerCases.has(name))

    expect(missingFromManifest).toEqual([])
    expect(missingFromWorker).toEqual([])
  })

  it('removes legacy aliases that were never part of the tool catalog', () => {
    const workerCases = new Set<string>(extractWorkerToolCases(workerSource))
    const manifestNames = new Set<string>(manifestData.tools.map((tool: any) => tool.name))
    for (const alias of ['react_to_message', 'logout']) {
      expect(workerCases.has(alias), alias).toBe(false)
      expect(manifestNames.has(alias), alias).toBe(false)
    }
  })

  it('returns an explicit unknown-tool error instead of falling back to panel data', () => {
    const defaultBlock = extractDefaultBlock(workerSource)
    expect(defaultBlock).toContain('Ferramenta desconhecida: ${toolName}')
    expect(defaultBlock).toContain('Ferramenta não informada.')
    expect(defaultBlock).not.toContain('result = await getPanelData()')
    // Intentional voice command path stays reachable through the default branch.
    expect(defaultBlock).toContain('responda')
    expect(manifestData.tools.some((tool: any) => tool.name === 'panel')).toBe(true)
  })

  it('registers restart_auth and declares its force parameter', () => {
    expect(extractWorkerToolCases(workerSource)).toContain('restart_auth')
    const restartAuth = toolByName('restart_auth')
    expect(restartAuth).toBeTruthy()
    expect(restartAuth.uiOnly).toBe(true)
    expect(restartAuth.parameters.properties.force.type).toBe('boolean')
    const requestQr = toolByName('request_qr')
    expect(requestQr.parameters.properties.force.type).toBe('boolean')
  })

  it('declares every event emitted by the worker in manifest.eventTypes', () => {
    const emitted = new Set(
      [...workerSource.matchAll(/sendEvent\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1])
    )
    for (const eventName of emitted) {
      expect(manifestData.eventTypes, `event ${eventName}`).toHaveProperty(eventName)
    }
    expect(emitted.has('history_updated')).toBe(false)
  })

  it('removes the ghost imageDataUri field/default and declares real message fields', () => {
    expect(JSON.stringify(manifestData)).not.toContain('imageDataUri')
    const fields = manifestData.eventTypes.whatsapp_message.fields
    for (const field of [
      'contact',
      'senderName',
      'contactJid',
      'senderJid',
      'id',
      'quoted',
      'message',
      'audio',
      'sticker',
      'image',
      'document',
      'documentName',
      'video',
      'recentMedia',
      'contactAvatar',
      'timestamp',
      'isGroup',
      'isStatus',
      'statusContext',
      'groupName',
      'defaultContact'
    ]) {
      expect(fields, `whatsapp_message field ${field}`).toHaveProperty(field)
    }
    expect(fields.image.type).toBe('string')
    expect(fields.isGroup.type).toBe('boolean')
    expect(fields.contactJid['x-options-source']).toEqual({ tool: 'list_contacts' })
    const sendMessage = toolByName('send_message')
    expect(sendMessage.parameters.properties.image.default).toBeUndefined()
    expect(sendMessage.parameters.required).not.toContain('message')
  })

  it('declares runtime-read parameters on public tools', () => {
    const sendMessage = toolByName('send_message')
    for (const param of ['statusContext', 'quoted', 'quotedMessage', 'quotedMessageId']) {
      expect(sendMessage.parameters.properties).toHaveProperty(param)
    }
    const voice = toolByName('send_voice_note')
    expect(voice.parameters.properties).toHaveProperty('jid')
    expect(voice.parameters.properties).toHaveProperty('message')
    const reaction = toolByName('send_reaction')
    for (const param of ['jid', 'id', 'fromMe', 'participant']) {
      expect(reaction.parameters.properties).toHaveProperty(param)
    }
    const privacy = toolByName('set_presence_privacy')
    expect(privacy.description).toMatch(/exatamente uma forma/i)
  })

  it('guards get_conversation against a missing jid', () => {
    const start = workerSource.indexOf("case 'get_conversation': {")
    expect(start).toBeGreaterThanOrEqual(0)
    const block = workerSource.slice(start, start + 900)
    expect(block).toContain('if (!rawJid)')
    expect(block).toContain("result = { ok: false, error: 'jid is required' }")
  })

  it('keeps declared routes and automation events wired to manifest tools/events', () => {
    const manifestNames = new Set(manifestData.tools.map((tool: any) => tool.name))
    for (const route of manifestData.routes || []) {
      expect(manifestNames.has(route.tool), `route tool ${route.tool}`).toBe(true)
    }
    for (const eventName of ['message_reaction', 'conversation_read', 'badge_update']) {
      expect(manifestData.eventTypes).toHaveProperty(eventName)
    }
    expect(extractWorkerToolCases(workerSource)).toContain('request_qr')
  })

  it('requires confirmation for destructive/external-effect tools and hides internal hooks', () => {
    for (const name of [
      'delete_message',
      'set_presence_privacy',
      'open_document',
      'send_reaction',
      'send_voice_note'
    ]) {
      const tool = toolByName(name)
      expect(tool.permission, name).toBe('ask')
    }
    for (const name of ['set_default_contact', 'add_contact', 'remove_contact']) {
      expect(toolByName(name).permission, name).toBe('allow')
    }
    const policy = toolByName('media_path_policy')
    expect(policy.uiOnly).toBe(true)
    expect(policy.permission).toBe('allow')
  })

  it('declares internal uiOnly tools with their real schemas', () => {
    const expectedProps: Record<string, string[]> = {
      delete_chat_messages: ['jid', 'messages', 'deleteForEveryone'],
      fetch_gifs: ['query', 'limit'],
      set_actions: ['actions'],
      update_settings: ['notificationsDisabled', 'statusNotificationsDisabled'],
      history_overlay_presence: ['jid', 'contactJid', 'state'],
      toggle_monitoring: ['contact'],
      process_notification: ['audio', 'sticker', 'image', 'document', 'documentName', 'video']
    }
    for (const [name, props] of Object.entries(expectedProps)) {
      const tool = toolByName(name)
      expect(tool, name).toBeTruthy()
      expect(tool.uiOnly, name).toBe(true)
      expect(tool.permission, name).toBe('allow')
      for (const prop of props) {
        expect(tool.parameters.properties, `${name}.${prop}`).toHaveProperty(prop)
      }
    }
  })

  it('gives every panel command an allow or policy permission and keeps ask tools UI-only aliased', () => {
    const srcRoot = path.join(process.cwd(), 'src')
    const sources: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (/\.(ts|tsx)$/.test(entry.name)) sources.push(fs.readFileSync(full, 'utf8'))
      }
    }
    walk(srcRoot)
    const used = new Set<string>()
    for (const source of sources) {
      for (const match of source.matchAll(/toolName:\s*'([A-Za-z0-9_]+)'/g)) {
        used.add(match[1])
      }
    }
    expect(used.size).toBeGreaterThan(10)
    for (const name of used) {
      const tool = toolByName(name)
      expect(tool, `panel tool ${name}`).toBeTruthy()
      expect(tool.permission, `panel tool ${name}`).toBeDefined()
      expect(tool.permission, `panel tool ${name}`).not.toBe('ask')
      if (tool.permission === 'allow' && name.startsWith('panel_')) {
        expect(tool.uiOnly, `panel tool ${name}`).toBe(true)
      }
    }
    for (const [alias, sourceName] of [
      ['panel_send_reaction', 'send_reaction'],
      ['panel_open_document', 'open_document'],
      ['panel_set_presence_privacy', 'set_presence_privacy'],
      ['panel_delete_history', 'delete_message']
    ]) {
      const aliasTool = toolByName(alias)
      const sourceTool = toolByName(sourceName)
      expect(aliasTool.permission, alias).toBe('allow')
      expect(aliasTool.uiOnly, alias).toBe(true)
      expect(aliasTool.parameters, alias).toEqual(sourceTool.parameters)
      expect(sourceTool.permission, sourceName).toBe('ask')
    }
  })

  it('declares real permissions, storage locations and no dead host hooks', () => {
    expect(manifestData.permissions).toEqual(
      expect.arrayContaining(['network', 'filesystem:read', 'filesystem:write', 'process'])
    )
    expect(manifestData.persistOnQuit).toBeUndefined()
    expect(manifestData.voiceHooks).toBeUndefined()
    for (const dir of ['audio/', 'images/', 'stickers/', 'documents/', 'videos/']) {
      expect(manifestData.storage.locations).toContain(dir)
    }
    expect(manifestData.storage.locations).not.toContain('*.json (contatos, settings)')
  })

  it('does not offer the legacy imageDataUri token in the automations UI', () => {
    const pageSource = fs.readFileSync(path.join(process.cwd(), 'src/page.tsx'), 'utf8')
    expect(pageSource).not.toContain('{event.imageDataUri}')
  })
})
