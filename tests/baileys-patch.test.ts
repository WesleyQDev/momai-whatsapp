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
    // TS-02: pnpm >= 11 no longer reads the "pnpm" field in package.json;
    // overrides/patchedDependencies live in pnpm-workspace.yaml.
    expect(pkg.pnpm).toBeUndefined()
    expect(pkg.packageManager).toBe('pnpm@12.29.0')
    expect(workspace).toContain(
      "'@whiskeysockets/baileys': patches/@whiskeysockets__baileys.patch"
    )
    expect(workspace).toContain('axios: 1.20.0')
    expect(workspace).toContain('follow-redirects: 1.16.2')
    // SEC-23: Baileys' floating github: tarball deps stay pinned to the
    // commits recorded in the lockfile, with sha512 integrity in the lock.
    expect(workspace).toContain(
      'libsignal: https://codeload.github.com/WhiskeySockets/libsignal-node/tar.gz/bcea72df9ec34d9d9140ab30619cf479c7c144c7'
    )
  })

  it('declares react and react-dom as devDependencies (TS-13)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    for (const name of ['react', 'react-dom', '@types/react-dom']) {
      expect(pkg.devDependencies[name], name).toMatch(/^\^19\./)
    }
    expect(pkg.peerDependencies.react).toMatch(/^\^19\./)
    expect(pkg.peerDependencies['react-dom']).toMatch(/^\^19\./)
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

  it('keeps own-device LID encoding valid when the device server is implicit', () => {
    const patch = fs.readFileSync(
      path.join(root, 'patches/@whiskeysockets__baileys.patch'),
      'utf8'
    )
    expect(patch).toContain("const server = devServer || (isLid ? 'lid' : 's.whatsapp.net');")
    expect(patch).toContain("isMe && server === 'lid' ? meLidUser || user : user")
    const installed = fs.readFileSync(
      path.join(root, 'node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js'),
      'utf8'
    )
    expect(installed).toContain("const server = devServer || (isLid ? 'lid' : 's.whatsapp.net');")
    expect(installed).toContain("isMe && server === 'lid' ? meLidUser || user : user")
    expect(installed).not.toContain("isMe && devServer === 'lid' ? meLidUser || user : user")
  })

  it('uses bounded parallel batches instead of sequential per-JID encryption', () => {
    const patch = fs.readFileSync(
      path.join(root, 'patches/@whiskeysockets__baileys.patch'),
      'utf8'
    )
    expect(patch).toContain('Promise.allSettled')
    expect(patch).toContain('MAX_GROUP_ENCRYPT_CONCURRENCY')
    expect(patch).toContain('runLimited')
  })

  it('fails the group send instead of reporting success when nobody can decrypt', () => {
    const patch = fs.readFileSync(
      path.join(root, 'patches/@whiskeysockets__baileys.patch'),
      'utf8'
    )
    expect(patch).not.toContain('group send will not deliver')
    expect(patch).toContain('no participant device could be encrypted')
    expect(patch).toContain('no reachable participant sessions')
    expect(patch).toContain('partial group sender-key distribution')
  })
})
