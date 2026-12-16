// Lista única de arquivos do ZIP da extensão + validações de pacote.
//
// Fonte única (TS-01/TS-03/TS-08/TS-14): o packager local
// (scripts/package-extension.mjs), o release de CI (.github/workflows/release.yml,
// que delega para o packager) e os testes importam daqui. Nenhuma outra lista
// inline pode divergir — foi a divergência que deixou `presence-privacy.ts`
// (exigido no topo de background-worker.ts) fora do ZIP de release.
//
// `node_modules` é gerado no staging (install --prod) e `dist` pelo build.mjs;
// os dois entram no ZIP mas não são copiados como fonte pelo packager.

import fs from 'node:fs'
import path from 'node:path'

export const PACKAGE_FILES = Object.freeze([
  'manifest.json',
  'LICENSE',
  'SKILL.md',
  'package.json',
  'icon.svg',
  'runtime.ts',
  'background-worker.ts',
  'worker-utils.ts',
  'presence-privacy.ts',
  'baileys-cred-migration.ts',
  'session-files-auth.ts',
  'fs-permissions.ts',
  'secure-storage-bridge.ts',
  'dist',
  'locales',
  'node_modules'
])

const GENERATED_ITEMS = new Set(['dist', 'node_modules'])
const REQUIRE_OR_IMPORT_RE =
  /\brequire\(\s*['"](\.[^'"]+)['"]\s*\)|\bfrom\s+['"](\.[^'"]+)['"]|\bimport\(\s*['"](\.[^'"]+)['"]\s*\)/g

function readJsonIfExists(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

function existsIn(rootDir, relPosix) {
  return fs.existsSync(path.join(rootDir, ...relPosix.split('/')))
}

/** Entrada declarada de UI: string (`dist/page.js`) ou objeto com `entry`. */
function declaredEntryPath(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && typeof value.entry === 'string') return value.entry
  return null
}

function outputName(declared, fallback) {
  if (declared && declared.startsWith('dist/') && declared.endsWith('.js')) {
    return declared.slice('dist/'.length, -'.js'.length)
  }
  return fallback
}

/**
 * Caminhos `dist/*` declarados no manifesto (ui.page/panel/share/widgets),
 * em ordem de declaração e sem repetição.
 */
export function extractManifestUiEntries(manifest) {
  const ui = manifest?.ui || {}
  const declared = []
  const push = (value) => {
    const entry = declaredEntryPath(value)
    if (entry && !declared.includes(entry)) declared.push(entry)
  }
  push(ui.page)
  push(ui.panel)
  push(ui.share)
  if (Array.isArray(ui.widgets)) {
    for (const widget of ui.widgets) push(widget?.entry || widget?.file)
  }
  return declared
}

/**
 * Resolve as entradas de UI do manifesto para fontes em `src/`.
 *
 * Usado pelo build.mjs: entrada declarada sem fonte (ou com formato inválido)
 * é erro, nunca um skip silencioso (TS-08). `exists(relPosix)` é injetado para
 * o build usar o disco real e os testes usarem fixtures.
 *
 * @returns {{ entries: { in: string, out: string }[], errors: string[] }}
 */
export function resolveUiEntries(manifest, exists) {
  const ui = manifest?.ui || {}
  const entries = []
  const errors = []

  const expectEntry = (label, declared, fallbackOut, candidates) => {
    if (declared !== null && !(declared.startsWith('dist/') && declared.endsWith('.js'))) {
      errors.push(`${label}: entrada declarada inválida no manifesto (${declared}); esperado dist/<nome>.js`)
      return
    }
    const source = candidates.find((candidate) => exists(candidate))
    if (!source) {
      errors.push(
        `${label}: entrada declarada no manifesto (${declared || `dist/${fallbackOut}.js`}) sem fonte (${candidates.join(' ou ')})`
      )
      return
    }
    entries.push({ in: source, out: outputName(declared, fallbackOut) })
  }

  if (ui.page) expectEntry('ui.page', declaredEntryPath(ui.page), 'page', ['src/page.tsx'])
  if (ui.panel) expectEntry('ui.panel', declaredEntryPath(ui.panel), 'panel', ['src/panel.tsx'])
  if (ui.share) expectEntry('ui.share', declaredEntryPath(ui.share), 'share', ['src/share.tsx'])

  if (Array.isArray(ui.widgets)) {
    for (const widget of ui.widgets) {
      const id = widget?.id
      const declared = widget?.entry || widget?.file || null
      const label = `ui.widgets${id ? ` (${id})` : ''}`
      if (!declared) {
        errors.push(`${label}: widget sem entry/file no manifesto`)
        continue
      }
      if (!id || typeof id !== 'string') {
        errors.push(`ui.widgets: entrada ${declared} sem id para localizar a fonte`)
        continue
      }
      expectEntry(label, declared, id, [`src/widgets/${id}.tsx`, `src/widgets/${id}.ts`])
    }
  }

  return { entries, errors }
}

function resolveRequireTarget(rootDir, fromRelPosix, specifier) {
  const dir = path.posix.dirname(fromRelPosix)
  const base = path.posix.normalize(path.posix.join(dir, specifier))
  if (base.startsWith('../') || base === '..') return base
  const candidates = [base, `${base}.ts`, `${base}.js`, `${base}.json`]
  for (const candidate of candidates) {
    if (existsIn(rootDir, candidate)) return candidate
  }
  return base
}

/**
 * Grafo transitivo de requires/imports relativos a partir dos pontos de
 * entrada de runtime (backgroundScript do manifesto + runtime.ts).
 * Bare imports (baileys, pino, node builtins) são ignorados.
 *
 * @returns {string[]} caminhos posix relativos à raiz, ordenados
 */
export function collectRuntimeRequires(rootDir, manifest) {
  const roots = []
  if (typeof manifest?.backgroundScript === 'string') roots.push(manifest.backgroundScript)
  if (PACKAGE_FILES.includes('runtime.ts')) roots.push('runtime.ts')

  const targets = new Set()
  const visited = new Set()
  const queue = [...new Set(roots)]
  while (queue.length > 0) {
    const current = queue.shift()
    if (visited.has(current)) continue
    visited.add(current)
    const absolute = path.join(rootDir, ...current.split('/'))
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) continue
    if (!/\.(ts|js|mjs|cjs)$/.test(current)) continue
    const source = fs.readFileSync(absolute, 'utf8')
    for (const match of source.matchAll(REQUIRE_OR_IMPORT_RE)) {
      const specifier = match[1] || match[2] || match[3]
      if (!specifier) continue
      const target = resolveRequireTarget(rootDir, current, specifier)
      targets.add(target)
      if (!target.startsWith('../') && target !== '..') queue.push(target)
    }
  }
  return [...targets].sort()
}

function graphErrors(rootDir, manifest) {
  const errors = []
  for (const target of collectRuntimeRequires(rootDir, manifest)) {
    if (target.startsWith('../') || target === '..') {
      errors.push(`require relativo escapa da extensão: ${target}`)
      continue
    }
    if (!PACKAGE_FILES.includes(target)) {
      errors.push(`require interno fora da lista de pacote: ${target} (adicione-o a PACKAGE_FILES em scripts/package-files.mjs)`)
      continue
    }
    if (!existsIn(rootDir, target)) {
      errors.push(`require interno sem arquivo no pacote: ${target}`)
    }
  }
  return errors
}

function versionAndLicenseErrors(rootDir, manifest) {
  const errors = []
  const pkg = readJsonIfExists(path.join(rootDir, 'package.json'))
  if (pkg && manifest && pkg.version !== manifest.version) {
    errors.push(
      `versão divergente: package.json=${pkg.version} manifest.json=${manifest.version}`
    )
  }
  // TS-14: package.json dizia MIT enquanto LICENSE é proprietária.
  const licensePath = path.join(rootDir, 'LICENSE')
  if (pkg && fs.existsSync(licensePath)) {
    const licenseText = fs.readFileSync(licensePath, 'utf8')
    if (/PROPRIETARY/i.test(licenseText) && pkg.license === 'MIT') {
      errors.push('licença contraditória: LICENSE é proprietária mas package.json declara MIT (use UNLICENSED)')
    }
  }
  return errors
}

/**
 * Validação da árvore-fonte (pré-build): itens da lista presentes (exceto os
 * gerados), fontes das entradas de UI declaradas, grafo de requires contido
 * na lista e coerência versão/licença.
 */
export function validateSourceDir(rootDir) {
  const errors = []
  const manifestPath = path.join(rootDir, 'manifest.json')
  const manifest = readJsonIfExists(manifestPath)
  if (!manifest) errors.push('manifest.json ausente ou inválido')

  for (const item of PACKAGE_FILES) {
    if (GENERATED_ITEMS.has(item)) continue
    if (!existsIn(rootDir, item)) errors.push(`item do pacote ausente na fonte: ${item}`)
  }

  if (manifest) {
    const exists = (rel) => existsIn(rootDir, rel)
    errors.push(...resolveUiEntries(manifest, exists).errors)
    errors.push(...graphErrors(rootDir, manifest))
    errors.push(...versionAndLicenseErrors(rootDir, manifest))
  }
  return errors
}

function listFilesRecursive(rootDir, relDir) {
  const absolute = path.join(rootDir, ...relDir.split('/'))
  if (!fs.existsSync(absolute)) return []
  const files = []
  const walk = (dirAbs, dirRel) => {
    for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
      const rel = `${dirRel}/${entry.name}`
      if (entry.isDirectory()) walk(path.join(dirAbs, entry.name), rel)
      else files.push(rel)
    }
  }
  walk(absolute, relDir)
  return files
}

/**
 * Validação do artefato montado (staging do packager ou raiz pós-build):
 * todos os itens da lista presentes, entradas de UI do manifesto geradas,
 * nenhum sourcemap em dist/ e grafo de requires resolvido dentro do pacote.
 */
export function validateStagedDir(rootDir) {
  const errors = []
  const manifest = readJsonIfExists(path.join(rootDir, 'manifest.json'))
  if (!manifest) errors.push('manifest.json ausente ou inválido')

  for (const item of PACKAGE_FILES) {
    if (!existsIn(rootDir, item)) errors.push(`item do pacote ausente no artefato: ${item}`)
  }

  if (manifest) {
    for (const entry of extractManifestUiEntries(manifest)) {
      if (!existsIn(rootDir, entry)) {
        errors.push(`entrada do manifesto não gerada no artefato: ${entry}`)
      }
    }
    errors.push(...graphErrors(rootDir, manifest))
  }

  for (const file of listFilesRecursive(rootDir, 'dist')) {
    if (file.endsWith('.map')) errors.push(`sourcemap não deve ir para o release: ${file}`)
  }
  return errors
}
