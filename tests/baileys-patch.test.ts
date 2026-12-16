import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const root = process.cwd()
const nodeRequire = createRequire(import.meta.url)

interface ExtractedDeviceJid {
  user: string
  device?: number
  server?: string
}

describe('baileys patched behavior (item 22)', () => {
  it('pins the exact baileys version with the patch configured in workspace settings', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const workspace = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8')
    expect(pkg.dependencies['@whiskeysockets/baileys']).toBe('6.17.16')
    expect(workspace).toContain('@whiskeysockets/baileys')
    expect(workspace).toContain('patches/@whiskeysockets__baileys.patch')
  })

  it('installed signal module preserves the LID server on device JIDs', () => {
    const signal = nodeRequire('@whiskeysockets/baileys/lib/Utils/signal.js') as {
      extractDeviceJids(
        result: Array<{ id: string; devices?: { deviceList?: Array<{ id: number; keyIndex?: number }> } }>,
        myJid: string,
        excludeZeroDevices: boolean
      ): ExtractedDeviceJid[]
    }

    const extracted = signal.extractDeviceJids(
      [
        { id: '111@lid', devices: { deviceList: [{ id: 0 }, { id: 2, keyIndex: 1 }] } },
        { id: '222@s.whatsapp.net', devices: { deviceList: [{ id: 0 }] } }
      ],
      '999:1@s.whatsapp.net',
      false
    )

    expect(extracted).toEqual([
      { user: '111', device: 0, server: 'lid' },
      { user: '111', device: 2, server: 'lid' },
      { user: '222', device: 0, server: 's.whatsapp.net' }
    ])
  })

  it('excludes the current device while keeping the patched server field', () => {
    const signal = nodeRequire('@whiskeysockets/baileys/lib/Utils/signal.js') as {
      extractDeviceJids(
        result: Array<{ id: string; devices?: { deviceList?: Array<{ id: number; keyIndex?: number }> } }>,
        myJid: string,
        excludeZeroDevices: boolean
      ): ExtractedDeviceJid[]
    }

    const extracted = signal.extractDeviceJids(
      [
        {
          id: '999@s.whatsapp.net',
          devices: { deviceList: [{ id: 0 }, { id: 1, keyIndex: 1 }, { id: 2, keyIndex: 2 }] }
        }
      ],
      '999:1@s.whatsapp.net',
      false
    )

    expect(extracted).toEqual([
      { user: '999', device: 0, server: 's.whatsapp.net' },
      { user: '999', device: 2, server: 's.whatsapp.net' }
    ])
  })
})
