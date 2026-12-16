// scripts/skills/packaged/whatsapp/fs-permissions.js
// Mirror of apps/momai/src/main/security/fs-permissions.ts — kept as a plain
// CommonJS module so the worker (which can't load TypeScript) can use it.
// Keep the two implementations in sync; the only difference is the language.

const fs = require('fs')

function secureWriteFileSync(filePath, data) {
  // Create with 0600 from the start (instead of write-then-chmod) so there is
  // no window where the file is world/group-readable on POSIX.
  fs.writeFileSync(filePath, data, { mode: 0o600 })
  try {
    fs.chmodSync(filePath, 0o600)
  } catch {
    // Windows doesn't honor Unix perms; rely on ACLs
  }
}

async function secureWriteFile(filePath, data) {
  await fs.promises.writeFile(filePath, data, { mode: 0o600 })
  try {
    await fs.promises.chmod(filePath, 0o600)
  } catch {
    // Windows doesn't honor Unix perms; rely on ACLs
  }
}

module.exports = { secureWriteFileSync, secureWriteFile }
