import { describe, it, expect } from 'vitest'
import manifest from '../manifest.json'
import ptBR from '../locales/pt-BR.json'
import enUS from '../locales/en-US.json'
import esLoc from '../locales/es.json'
import frLoc from '../locales/fr.json'
import deLoc from '../locales/de.json'
import itLoc from '../locales/it.json'

const LOCALES: Record<string, unknown> = {
  'pt-BR': ptBR,
  'en-US': enUS,
  es: esLoc,
  fr: frLoc,
  de: deLoc,
  it: itLoc
}

function flatKeys(obj: unknown, prefix = '', out = new Set<string>()): Set<string> {
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (v && typeof v === 'object' && !Array.isArray(v)) flatKeys(v, key, out)
      else out.add(key)
    }
  }
  return out
}

describe('locale parity (MF-20/MF-17)', () => {
  it('keeps identical flattened key sets across the 6 locales', () => {
    const base = flatKeys(LOCALES['pt-BR'])
    for (const [lang, dict] of Object.entries(LOCALES)) {
      const keys = flatKeys(dict)
      const missing = [...base].filter((k) => !keys.has(k))
      const extra = [...keys].filter((k) => !base.has(k))
      expect(missing, `${lang} missing keys`).toEqual([])
      expect(extra, `${lang} extra keys`).toEqual([])
    }
  })

  it('does not contain removed dead keys', () => {
    const keys = flatKeys(LOCALES['pt-BR'])
    expect(keys.has('media.recentes')).toBe(false)
    expect([...keys].some((k) => k.startsWith('media_status.'))).toBe(false)
    expect(keys.has('media_status')).toBe(false)
    expect(keys.has('notification.message_from')).toBe(false)
    expect(keys.has('notification.dismiss')).toBe(false)
    expect(keys.has('notification.reply')).toBe(false)
    expect(keys.has('panel.whitelist')).toBe(false)
  })

  it('contains the new share/panel/page/media/reaction/widget keys', () => {
    const keys = flatKeys(LOCALES['pt-BR'])
    for (const k of [
      'share.send',
      'share.error_no_contact',
      'panel.status_read',
      'panel.react_emoji',
      'page.conversation_deleted',
      'page.generate_qr',
      'media.gif',
      'media.category_smileys',
      'reaction.more',
      'widget.loadFailed'
    ]) {
      expect(keys.has(k), k).toBe(true)
    }
  })

  it('declares opt-out privacy copy (no whitelist/allow-only wording)', () => {
    const pt = ptBR as any
    expect(pt.readme.privacy.description).not.toContain('autorizar expressamente')
    expect(pt.readme.privacy.description).toContain('Por padrão')
    expect(pt.readme.privacy.description).toContain('são monitorados')
    const en = enUS as any
    expect(en.readme.privacy.description).not.toContain('whitelist')
    expect(en.readme.privacy.description).toContain('monitored')
  })
})

describe('manifest locales completeness (MF-17)', () => {
  const m = manifest as any
  const toolNames = (m.tools as any[]).map((t) => t.name)
  const eventNames = Object.keys(m.eventTypes)

  it('localizes every tool in all 6 locales', () => {
    for (const lang of Object.keys(LOCALES)) {
      const tools = m.locales?.[lang]?.tools || {}
      for (const name of toolNames) {
        expect(tools[name]?.label, `${lang} tool ${name} label`).toBeTruthy()
        expect(tools[name]?.description, `${lang} tool ${name} description`).toBeTruthy()
      }
      expect(Object.keys(tools).length).toBe(toolNames.length)
    }
  })

  it('localizes every event type in all 6 locales', () => {
    for (const lang of Object.keys(LOCALES)) {
      const events = m.locales?.[lang]?.eventTypes || {}
      for (const name of eventNames) {
        expect(events[name]?.label, `${lang} event ${name} label`).toBeTruthy()
      }
      expect(Object.keys(events).length).toBe(eventNames.length)
    }
  })

  it('localizes widgets and gallery previews in all 6 locales', () => {
    const widgetIds = (m.ui.widgets as any[]).map((w) => w.id)
    for (const lang of Object.keys(LOCALES)) {
      const widgets = m.locales?.[lang]?.widgets || {}
      for (const id of widgetIds) {
        expect(widgets[id]?.name, `${lang} widget ${id} name`).toBeTruthy()
        expect(widgets[id]?.description, `${lang} widget ${id} description`).toBeTruthy()
        expect(Array.isArray(widgets[id]?.galleryPreview), `${lang} widget ${id} galleryPreview`).toBe(true)
      }
    }
  })
})
