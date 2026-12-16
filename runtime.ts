// scripts/skills/packaged/whatsapp/runtime.js
// LLM tools for WhatsApp
// Execution is routed to background-worker.js via sendToPersistent in registry.js

// Tool declarations come from manifest.json (single source of truth) so the
// runtime and the manifest can never drift (item 10).
const manifest = require('./manifest.json')

const VALID_EXT_ID = /^[a-z0-9-]+$/

function _storageIdVariants(extId: any) {
  const id = String(extId || '').trim()
  if (!VALID_EXT_ID.test(id)) return []
  const canonical = id.startsWith('momai-') ? id.slice('momai-'.length) : id
  const prefixed = `momai-${canonical}`
  return [...new Set([id, canonical, prefixed].filter((value) => VALID_EXT_ID.test(value)))]
}

function _isInsideDir(rootDir: any, candidate: any) {
  const path = require('node:path')
  const root = path.resolve(rootDir)
  const resolved = path.resolve(candidate)
  return resolved === root || resolved.startsWith(root + path.sep)
}

module.exports = {
  tools: manifest.tools,

  async execute({
    content,
    context,
    args,
    toolName
  }: {
    content?: unknown
    context?: unknown
    args?: Record<string, unknown>
    toolName?: string
  }) {
    // This is a fallback — for background skills, registry.js routes to sendToPersistent.
    // The background-worker.js handles tool execution and returns structured responses.
    // If this executes directly (no persistent worker), return a fallback error.
    return {
      tool: toolName || 'unknown',
      instruction: JSON.stringify({ error: 'Worker not connected', toolName, args }),
      directResponse: 'Extensão WhatsApp não está ativa. Verifique a conexão no painel.'
    }
  },

  hooks: {
    async onUninstall({ extId }: { extId?: unknown } = {}) {
      const rawId = String(extId ?? '').trim()
      if (!rawId || !VALID_EXT_ID.test(rawId)) {
        console.error(`[whatsapp] Refusing uninstall cleanup for invalid extension id`)
        return
      }
      const path = require('node:path')
      const fs = require('node:fs')
      const variants = _storageIdVariants(rawId)
      const targets = new Set()

      const envStorage = process.env.MOMAI_EXTENSION_STORAGE_DIR
      if (envStorage && typeof envStorage === 'string') {
        const resolvedEnv = path.resolve(envStorage)
        const baseName = path.basename(resolvedEnv).toLowerCase()
        if (variants.includes(baseName)) targets.add(resolvedEnv)
      }

      const dataDir = process.env.MOMAI_DATA_DIR || process.env.MOMAI_NODE_CORE_DATA_DIR
      if (dataDir) {
        const extensionsRoot = path.resolve(dataDir, 'extensions')
        for (const variant of variants) {
          const candidate = path.resolve(extensionsRoot, variant)
          if (!_isInsideDir(extensionsRoot, candidate)) continue
          if (path.dirname(candidate) !== extensionsRoot) continue
          targets.add(candidate)
        }
      }

      for (const storageDir of targets) {
        if (!fs.existsSync(storageDir)) continue
        try {
          fs.rmSync(storageDir, { recursive: true, force: true })
          console.log(`[whatsapp] Cleaned up storage directory on uninstall: ${storageDir}`)
        } catch (err) {
          console.error(
            `[whatsapp] Failed to clean up storage directory: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }
    }
  }
}
