// Packager único e versionado desta extensão (TS-03).
//
// O script `package` do package.json e o CI de release
// (.github/workflows/release.yml) chamam este arquivo — não há lista de
// arquivos inline no workflow nem prune no node_modules do desenvolvedor:
// o build roda em produção (minificado, sem sourcemaps) e as dependências
// de produção são instaladas num staging temporário com
// `pnpm install --prod --frozen-lockfile` (node-linker=hoisted), de onde o
// ZIP é montado a partir da lista única de scripts/package-files.mjs.
//
// Decisão sobre o packager genérico externo (`../package-extension.mjs`,
// fora deste repositório): ele NÃO é usado por este repositório. Ele copia
// um conjunto mais amplo (READMEs, patches/, runtime-shim etc.) e instala
// sem `--frozen-lockfile`, então delegar para ele reintroduziria a
// divergência entre artefato local e artefato de CI. Se um dia o genérico
// passar a aceitar uma lista explícita versionada pela extensão, esta
// chamada pode ser reconsiderada.
//
// Uso:
//   node scripts/package-extension.mjs                # build + ZIP + SHA256
//   node scripts/package-extension.mjs --validate-only  # só valida fonte/lista (CI/smoke)

import { execSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PACKAGE_FILES, validateSourceDir, validateStagedDir } from './package-files.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

// Arquivos de instalação copiados ao staging apenas para o
// `pnpm install --prod --frozen-lockfile` resolver igual ao CI. Não entram
// no ZIP: o Compress-Archive usa somente PACKAGE_FILES.
const INSTALL_ONLY_FILES = ['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'patches', '.npmrc']

function assertValid(errors, label) {
  if (errors.length === 0) return
  console.error(`[package] ❌ ${label}:`)
  for (const error of errors) console.error(`  - ${error}`)
  throw new Error(label)
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src)
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const child of fs.readdirSync(src)) {
      copyRecursive(path.join(src, child), path.join(dest, child))
    }
  } else {
    fs.copyFileSync(src, dest)
  }
}

// dist/ vai sem sourcemaps mesmo se um build antigo os tiver deixado (TS-05).
function copyDistWithoutMaps(srcDist, destDist) {
  fs.mkdirSync(destDist, { recursive: true })
  for (const child of fs.readdirSync(srcDist)) {
    const src = path.join(srcDist, child)
    if (fs.statSync(src).isDirectory()) {
      copyDistWithoutMaps(src, path.join(destDist, child))
    } else if (!child.endsWith('.map')) {
      fs.copyFileSync(src, path.join(destDist, child))
    }
  }
}

function zipFromStaging(stagingDir, zipPath) {
  const items = PACKAGE_FILES.map((item) => `'${item.replace(/'/g, "''")}'`).join(',')
  const dest = zipPath.replace(/'/g, "''")
  const psCmd = `Compress-Archive -Path ${items} -DestinationPath '${dest}' -Force`
  execSync(`powershell -NoProfile -Command "${psCmd}"`, { cwd: stagingDir, stdio: 'inherit' })
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

function main() {
  const validateOnly = process.argv.includes('--validate-only')
  const pkg = readJson(path.join(rootDir, 'package.json'))
  const manifest = readJson(path.join(rootDir, 'manifest.json'))
  const version = pkg.version
  const zipName = `momai-whatsapp-v${version}.zip`
  const zipOldName = `momai-whatsapp-extension-v${version}.zip`

  if (validateOnly) {
    assertValid(validateSourceDir(rootDir), 'validação da fonte falhou')
    console.log('[package] ✅ Fonte válida: lista de pacote, requires internos, entradas de UI e licença coerentes.')
    return
  }

  console.log(`[package] Empacotando MomAI WhatsApp v${version}...`)

  // 1. Build de UI em produção (minificado, sem sourcemap — TS-05).
  console.log('[package] Buildando UI (NODE_ENV=production)...')
  execSync('node build.mjs', {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production' }
  })

  // 2. Validação pós-build da raiz: entradas do manifesto geradas, sem
  //    sourcemaps em dist/ e grafo de requires dentro da lista (TS-01/TS-08).
  assertValid(validateSourceDir(rootDir), 'validação da fonte falhou')
  assertValid(validateStagedDir(rootDir), 'validação pós-build falhou')

  // 3. Staging temporário: copia a lista única e instala só produção nele,
  //    sem nunca podar/instalar sobre o node_modules do desenvolvedor (TS-03).
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momai-whatsapp-package-'))
  try {
    console.log('[package] Montando staging...')
    for (const item of PACKAGE_FILES) {
      if (item === 'node_modules') continue // gerado pelo install abaixo
      const src = path.join(rootDir, item)
      const dest = path.join(stagingDir, item)
      if (item === 'dist') copyDistWithoutMaps(src, dest)
      else copyRecursive(src, dest)
    }
    for (const item of INSTALL_ONLY_FILES) {
      if (item === '.npmrc') continue
      const src = path.join(rootDir, item)
      if (fs.existsSync(src)) copyRecursive(src, path.join(stagingDir, item))
    }
    // ZIP flat sem symlinks: o descompactador do Windows não preserva junctions.
    // pnpm >= 12 ignora `node-linker` em .npmrc, então gravamos `nodeLinker: hoisted`
    // no pnpm-workspace.yaml do staging E passamos --config.node-linker=hoisted.
    fs.writeFileSync(path.join(stagingDir, '.npmrc'), 'node-linker=hoisted\n', 'utf8')
    const stagingWsPath = path.join(stagingDir, 'pnpm-workspace.yaml')
    if (fs.existsSync(stagingWsPath)) {
      const wsContent = fs.readFileSync(stagingWsPath, 'utf8')
      if (!/^\s*nodeLinker\s*:/m.test(wsContent)) {
        fs.writeFileSync(stagingWsPath, `${wsContent.trimEnd()}\nnodeLinker: hoisted\n`, 'utf8')
      }
    } else {
      fs.writeFileSync(stagingWsPath, 'nodeLinker: hoisted\n', 'utf8')
    }

    console.log('[package] Instalando dependências de produção no staging (pnpm install --prod --frozen-lockfile --config.node-linker=hoisted)...')
    execSync('pnpm install --prod --frozen-lockfile --config.node-linker=hoisted', {
      cwd: stagingDir,
      stdio: 'inherit'
    })

    // Garante layout hoisted real (sem symlinks/junctions perdidos pelo Compress-Archive).
    const depErrors = []
    for (const dep of Object.keys(pkg.dependencies || {})) {
      const depDir = path.join(stagingDir, 'node_modules', ...dep.split('/'))
      const depPkg = path.join(depDir, 'package.json')
      if (!fs.existsSync(depPkg)) {
        depErrors.push(`dependência de produção ausente no staging: ${dep}`)
        continue
      }
      if (fs.lstatSync(depDir).isSymbolicLink()) {
        depErrors.push(`dependência de produção é symlink/junction (não hoisted): ${dep}`)
      }
    }
    assertValid(depErrors, 'validação de dependências hoisted falhou')

    for (const item of INSTALL_ONLY_FILES) {
      fs.rmSync(path.join(stagingDir, item), { recursive: true, force: true })
    }

    // 4. Smoke do artefato final antes de compactar.
    assertValid(validateStagedDir(stagingDir), 'validação do staging falhou')

    // 5. ZIP a partir do staging usando somente a lista única.
    console.log('[package] Compactando ZIP final...')
    zipFromStaging(stagingDir, path.join(rootDir, zipName))
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true })
  }

  fs.copyFileSync(path.join(rootDir, zipName), path.join(rootDir, zipOldName))

  const zipBuf = fs.readFileSync(path.join(rootDir, zipName))
  const hash = crypto.createHash('sha256').update(zipBuf).digest('hex')
  const sizeMB = (zipBuf.length / (1024 * 1024)).toFixed(2)
  fs.writeFileSync(path.join(rootDir, `${zipName}.sha256`), `${hash}  ${zipName}\n`, 'ascii')

  // Contrato com o release.yml (upload de artefato/release): nomes via GITHUB_ENV.
  if (process.env.GITHUB_ENV) {
    fs.appendFileSync(process.env.GITHUB_ENV, `ZIP_NAME=${zipName}\nZIP_OLD_NAME=${zipOldName}\n`, 'utf8')
  }

  console.log(`\n✅ Pacote gerado com sucesso!`)
  console.log(`📦 Arquivo:  ${zipName}`)
  console.log(`📊 Tamanho:  ${sizeMB} MB`)
  console.log(`🔒 SHA256:   ${hash}\n`)
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  try {
    main()
  } catch (err) {
    console.error(`[package] Erro: ${err.message}`)
    process.exit(1)
  }
}
