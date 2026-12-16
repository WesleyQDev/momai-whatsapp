import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()

describe('baileys dependency pin (item 22)', () => {
  it('pins the exact baileys version with the group-send patch applied', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    expect(pkg.dependencies['@whiskeysockets/baileys']).toBe('6.17.16')
    // TS-02: pnpm >= 11 no longer reads the "pnpm" field in package.json;
    // overrides/patchedDependencies live in pnpm-workspace.yaml.
    expect(pkg.pnpm).toBeUndefined()
    expect(pkg.packageManager).toBe('pnpm@12.29.0')
    const workspace = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8')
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

  it('keeps the lockfile specifier and patch hash in sync with the pin', () => {
    const lock = fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
    expect(lock).toContain('specifier: 6.17.16')
    expect(lock).toContain('patch_hash=')
  })

  it('keeps the per-JID assertSessions patch for group sends', () => {
    const patch = fs.readFileSync(
      path.join(root, 'patches/@whiskeysockets__baileys.patch'),
      'utf8'
    )
    expect(patch).toContain('messages-send.js')
    expect(patch).toContain('assertSessions')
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

  it('keeps LID device servers in the direct-send path', () => {
    const patch = fs.readFileSync(
      path.join(root, 'patches/@whiskeysockets__baileys.patch'),
      'utf8'
    )
    const patchedLoops = patch.match(
      /for \(const \{ user, device, server: devServer \} of devices\)/g
    )
    expect(patchedLoops?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(patch).toContain("devServer || (isLid ? 'lid' : 's.whatsapp.net')")
    expect(patch).toContain('const meLidUser = authState.creds?.me?.lid?.split')
    expect(patch).toContain('user === meUser || (!!meLidUser && user === meLidUser)')
    expect(patch).toContain("devServer === 'lid' ? meLidUser || user")
  })
})
