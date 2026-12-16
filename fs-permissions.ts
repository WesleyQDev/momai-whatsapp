// scripts/skills/packaged/whatsapp/fs-permissions.js
// Mirror of apps/momai/src/main/security/fs-permissions.ts — kept as a plain
// CommonJS module so the worker (which can't load TypeScript) can use it.
// Keep the two implementations in sync; the only difference is the language.

const fs = require('fs')

function secureWriteFileSync(path: any, data: any) {
  // Create/open with 0600 from the start so the file is never world-readable
  // before chmod runs. Existing files still need chmod to tighten their mode.
  const fd = fs.openSync(path, 'w', 0o600)
  try {
    fs.writeFileSync(fd, data)
  } finally {
    try {
      fs.closeSync(fd)
    } catch {}
  }
  try {
    fs.chmodSync(path, 0o600)
  } catch {
    // Windows doesn't honor Unix perms; host ACLs/protected storage cover it.
  }
}

async function secureWriteFile(path: any, data: any) {
  const handle = await fs.promises.open(path, 'w', 0o600)
  try {
    await handle.writeFile(data)
  } finally {
    await handle.close()
  }
  try {
    await fs.promises.chmod(path, 0o600)
  } catch {}
}

module.exports = { secureWriteFileSync, secureWriteFile }
