import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error -- legacy CommonJS module uses module.exports, not ES exports
import * as runtimeModule from '../runtime'
import manifest from '../manifest.json'

const runtime = ((runtimeModule as any).default || runtimeModule) as any
const originalEnv = {
  MOMAI_DATA_DIR: process.env.MOMAI_DATA_DIR,
  MOMAI_NODE_CORE_DATA_DIR: process.env.MOMAI_NODE_CORE_DATA_DIR,
  MOMAI_EXTENSION_STORAGE_DIR: process.env.MOMAI_EXTENSION_STORAGE_DIR
}

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'wa-runtime-uninstall-'))
}

function restoreEnv() {
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

afterEach(() => {
  restoreEnv()
})

describe('uninstall path hardening (SEC-22 / MF-15)', () => {
  it('sanitizes extId and removes both canonical storage variants only', async () => {
    const dataDir = makeTempDir()
    const extensions = path.join(dataDir, 'extensions')
    const canonical = path.join(extensions, 'momai-whatsapp')
    const short = path.join(extensions, 'whatsapp')
    const other = path.join(extensions, 'momai-other')
    for (const dir of [canonical, short, other]) {
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'data.txt'), 'x')
    }
    process.env.MOMAI_DATA_DIR = dataDir
    delete process.env.MOMAI_EXTENSION_STORAGE_DIR

    await runtime.hooks.onUninstall({ extId: 'momai-whatsapp' })

    expect(fs.existsSync(canonical)).toBe(false)
    expect(fs.existsSync(short)).toBe(false)
    expect(fs.existsSync(other)).toBe(true)
  })

  it('removes MOMAI_EXTENSION_STORAGE_DIR when its basename matches the extension id', async () => {
    const dataDir = makeTempDir()
    const envStorage = path.join(dataDir, 'custom', 'momai-whatsapp')
    fs.mkdirSync(envStorage, { recursive: true })
    fs.writeFileSync(path.join(envStorage, 'auth.enc'), 'x')
    process.env.MOMAI_DATA_DIR = dataDir
    process.env.MOMAI_EXTENSION_STORAGE_DIR = envStorage

    await runtime.hooks.onUninstall({ extId: 'whatsapp' })

    expect(fs.existsSync(envStorage)).toBe(false)
  })

  it('refuses traversal/unsafe ids without touching sibling directories', async () => {
    const root = makeTempDir()
    const dataDir = path.join(root, 'data')
    const victim = path.join(root, 'victim')
    fs.mkdirSync(path.join(dataDir, 'extensions'), { recursive: true })
    fs.mkdirSync(victim, { recursive: true })
    fs.writeFileSync(path.join(victim, 'keep.txt'), 'keep')
    process.env.MOMAI_DATA_DIR = dataDir
    process.env.MOMAI_EXTENSION_STORAGE_DIR = victim

    await runtime.hooks.onUninstall({ extId: '../victim' })
    await runtime.hooks.onUninstall({ extId: 'a/b' })
    await runtime.hooks.onUninstall({ extId: 'UPPER' })

    expect(fs.existsSync(victim)).toBe(true)
    expect(fs.existsSync(path.join(victim, 'keep.txt'))).toBe(true)
  })
})

describe('manifest storage and permission declarations (SEC-12 / MF-13)', () => {
  it('uses the declared sessionFiles contract and declares real worker permissions', () => {
    const m = manifest as any
    expect(m.storage?.sessionFiles).toBe(true)
    expect(m.permissions).toEqual(
      expect.arrayContaining(['network', 'filesystem:read', 'filesystem:write', 'process'])
    )
  })
})
