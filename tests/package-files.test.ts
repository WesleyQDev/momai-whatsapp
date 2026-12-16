import { describe, it, expect, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// @ts-expect-error -- plain JS helper module has no type declarations
import { PACKAGE_FILES, collectRuntimeRequires, extractManifestUiEntries, resolveUiEntries, validateSourceDir, validateStagedDir } from '../scripts/package-files.mjs'

const root = process.cwd()
const tempDirs: string[] = []

function makeFixture(overrides: Record<string, string> = {}, omit: string[] = []): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-whatsapp-fixture-'))
  tempDirs.push(dir)
  const files: Record<string, string> = {
    'manifest.json': JSON.stringify({
      id: 'momai-whatsapp',
      version: '0.0.0',
      backgroundScript: 'background-worker.ts',
      ui: { page: 'dist/page.js' }
    }),
    'package.json': JSON.stringify({ name: 'momai-whatsapp', version: '0.0.0', license: 'UNLICENSED' }),
    LICENSE: 'PROPRIETARY SOFTWARE LICENSE AGREEMENT',
    'SKILL.md': '# skill',
    'icon.svg': '<svg/>',
    'runtime.ts': "const manifest = require('./manifest.json')\nmodule.exports = {}",
    'background-worker.ts':
      "require('./presence-privacy.ts')\nrequire('./worker-utils.ts')\nrequire('./baileys-cred-migration.ts')",
    'worker-utils.ts': 'module.exports = {}',
    'presence-privacy.ts': 'module.exports = {}',
    'baileys-cred-migration.ts': "require('./secure-storage-bridge.ts')\nrequire('./fs-permissions.ts')",
    'session-files-auth.ts': "require('./secure-storage-bridge.ts')",
    'fs-permissions.ts': 'module.exports = {}',
    'secure-storage-bridge.ts': 'module.exports = {}',
    'src/page.tsx': 'export default function Page() {}',
    'locales/pt-BR.json': '{}'
  }
  Object.assign(files, overrides)
  for (const name of omit) delete files[name]
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, ...rel.split('/'))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('package list (TS-01/TS-14)', () => {
  it('includes presence-privacy.ts and LICENSE exactly once', () => {
    expect(PACKAGE_FILES).toContain('presence-privacy.ts')
    expect(PACKAGE_FILES).toContain('LICENSE')
    expect(new Set(PACKAGE_FILES).size).toBe(PACKAGE_FILES.length)
  })

  it('validates the real extension source', () => {
    expect(validateSourceDir(root)).toEqual([])
  })

  it('declares UNLICENSED coherently with the proprietary LICENSE', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    expect(pkg.license).toBe('UNLICENSED')
    expect(PACKAGE_FILES).toContain('LICENSE')
  })
})

describe('runtime require graph (TS-01/TS-08)', () => {
  it('collects the transitive relative requires of the worker', () => {
    const dir = makeFixture()
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
    const targets = collectRuntimeRequires(dir, manifest)
    expect(targets).toContain('presence-privacy.ts')
    expect(targets).toContain('worker-utils.ts')
    expect(targets).toContain('baileys-cred-migration.ts')
    expect(targets).toContain('secure-storage-bridge.ts')
    expect(targets).toContain('fs-permissions.ts')
    expect(targets).toContain('manifest.json')
  })

  it('fails when a required runtime file is missing from the package', () => {
    const dir = makeFixture({}, ['presence-privacy.ts'])
    expect(validateSourceDir(dir).some((e: any) => e.includes('presence-privacy.ts'))).toBe(true)
  })

  it('fails when a required runtime file is outside the package list', () => {
    const dir = makeFixture({
      'background-worker.ts': "require('./extra-helper.ts')",
      'extra-helper.ts': 'module.exports = {}'
    })
    const errors = validateSourceDir(dir)
    expect(errors.some((e: any) => e.includes('extra-helper.ts') && e.includes('fora da lista'))).toBe(true)
  })

  it('fails on contradictory MIT package.json under a proprietary LICENSE', () => {
    const dir = makeFixture({
      'package.json': JSON.stringify({ name: 'momai-whatsapp', version: '0.0.0', license: 'MIT' })
    })
    expect(validateSourceDir(dir).some((e: any) => e.includes('licença contraditória'))).toBe(true)
  })
})

describe('manifest UI entries (TS-08)', () => {
  it('extracts declared dist entries in order without duplicates', () => {
    const manifest = {
      ui: {
        page: 'dist/page.js',
        panel: 'dist/panel.js',
        share: { entry: 'dist/share.js' },
        widgets: [
          { id: 'a', entry: 'dist/widget-a.js' },
          { id: 'b', file: 'dist/widget-b.js' },
          { id: 'a2', entry: 'dist/widget-a.js' }
        ]
      }
    }
    expect(extractManifestUiEntries(manifest)).toEqual([
      'dist/page.js',
      'dist/panel.js',
      'dist/share.js',
      'dist/widget-a.js',
      'dist/widget-b.js'
    ])
  })

  it('resolves widget sources by id', () => {
    const manifest = { ui: { widgets: [{ id: 'unread', entry: 'dist/widget-unread.js' }] } }
    const { entries, errors } = resolveUiEntries(manifest, (rel: any) => rel === 'src/widgets/unread.tsx')
    expect(errors).toEqual([])
    expect(entries).toEqual([{ in: 'src/widgets/unread.tsx', out: 'widget-unread' }])
  })

  it('errors when a declared entry has no source instead of skipping it', () => {
    const manifest = {
      ui: { page: 'dist/page.js', widgets: [{ id: 'unread', entry: 'dist/widget-unread.js' }] }
    }
    const { entries, errors } = resolveUiEntries(manifest, () => false)
    expect(entries).toEqual([])
    expect(errors).toHaveLength(2)
    expect(errors.some((e: any) => e.includes('dist/page.js'))).toBe(true)
    expect(errors.some((e: any) => e.includes('dist/widget-unread.js'))).toBe(true)
  })

  it('errors on malformed declared widget entry', () => {
    const manifest = { ui: { widgets: [{ id: 'unread', entry: 'widget-unread.js' }] } }
    const { errors } = resolveUiEntries(manifest, () => true)
    expect(errors.some((e: any) => e.includes('inválida'))).toBe(true)
  })
})

describe('staged artifact validation (TS-05/TS-08)', () => {
  function makeStagedReady(dir: string) {
    fs.mkdirSync(path.join(dir, 'dist'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'dist', 'page.js'), 'export {}\n')
    fs.mkdirSync(path.join(dir, 'node_modules', 'pino'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', 'pino', 'package.json'), '{}')
  }

  it('accepts a complete staged artifact', () => {
    const dir = makeFixture()
    makeStagedReady(dir)
    expect(validateStagedDir(dir)).toEqual([])
  })

  it('fails when a declared manifest entry was not generated', () => {
    const dir = makeFixture()
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true })
    const errors = validateStagedDir(dir)
    expect(errors.some((e: any) => e.includes('dist/page.js') && e.includes('não gerada'))).toBe(true)
  })

  it('fails when sourcemaps leak into dist/', () => {
    const dir = makeFixture()
    makeStagedReady(dir)
    fs.writeFileSync(path.join(dir, 'dist', 'page.js.map'), '{}')
    expect(validateStagedDir(dir).some((e: any) => e.includes('page.js.map'))).toBe(true)
  })
})

describe('workflow wiring (TS-03/TS-11/TS-12)', () => {
  const readWorkflow = (name: string) =>
    fs.readFileSync(path.join(root, '.github', 'workflows', name), 'utf8')

  it('release validates the tag as a blocking first job and delegates packaging', () => {
    const release = readWorkflow('release.yml')
    expect(release).toContain('validate-tag:')
    expect(release).toContain('needs: validate-tag')
    expect(release).toContain('scripts/package-extension.mjs')
    expect(release).toContain('MOMAI_REF')
    expect(release).not.toContain('Compress-Archive')
    expect(fs.existsSync(path.join(root, '.github', 'workflows', 'validate-release-tag.yml'))).toBe(false)
  })

  it('ci runs on push/PR with frozen install, typecheck, tests and package validation', () => {
    const ci = readWorkflow('ci.yml')
    expect(ci).toContain('pull_request:')
    expect(ci).toContain('pnpm install --frozen-lockfile')
    expect(ci).toContain('pnpm typecheck')
    expect(ci).toContain('pnpm test')
    expect(ci).toContain('--validate-only')
  })
})
