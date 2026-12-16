import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const worker = fs.readFileSync(path.join(root, 'background-worker.ts'), 'utf8')
const migration = fs.readFileSync(path.join(root, 'baileys-cred-migration.ts'), 'utf8')

describe('worker credential lifecycle guards (RT-02 / RT-03 / RT-04 / SEC-18)', () => {
  it('only degrades safeStorage on a real failure, not on noop', () => {
    expect(worker).toContain("if (status === 'failed')")
    expect(worker).toContain('_noteSafeStorageFailure')
    expect(worker).toContain('_noteSafeStorageSuccess')
    expect(worker).toContain('safeStorageRetryAt')
    expect(worker).toContain('safeStorage degraded')
    expect(worker).not.toContain('if (!result) {\n    // Check if there was an enc file')
  })

  it('treats only MOMAI_IS_DEV=1 as development for plain deletion on shutdown', () => {
    expect(worker).toContain("const isDev = process.env.MOMAI_IS_DEV === '1'")
    expect(worker).not.toContain("process.env.MOMAI_IS_DEV === '1' || process.env.NODE_ENV !== 'production'")
  })

  it('aborts connect before creating fresh creds when encrypted creds cannot be decrypted', () => {
    const abortMarker = worker.indexOf('Aborting connect')
    const useAuthMarker = worker.indexOf('await useMultiFileAuthState(authDir)')
    expect(abortMarker).toBeGreaterThan(-1)
    expect(useAuthMarker).toBeGreaterThan(-1)
    expect(abortMarker).toBeLessThan(useAuthMarker)
    const abortBlock = worker.slice(abortMarker, useAuthMarker)
    expect(abortBlock).toContain('return')
    expect(abortBlock).toContain("sendEvent('authenticated'")
    expect(abortBlock).toContain("sendEvent('connection_status'")
    expect(abortBlock).toContain('credentials_decrypt_failed')
  })
})

describe('worker single-instance lock (RT-11)', () => {
  it('creates the lock atomically with exclusive open and never overrides a live PID', () => {
    expect(worker).toContain("fsSync.openSync(lockFile, 'wx', 0o600)")
    expect(worker).toContain('_lockOwnerState')
    expect(worker).toContain('Worker lock held by live instance')
    expect(worker).not.toContain('overriding stale lock')
    expect(worker).toContain("fsSync.openSync(lockFile, 'wx'")
  })

  it('only releases the lock token owned by this worker', () => {
    expect(worker).toMatch(/content === myLockToken\) \{\s+fsSync\.unlinkSync\(lockFile\)/)
  })
})

describe('worker auth lifecycle serialization (RT-14)', () => {
  it('closes and waits for the old socket before forced pairing wipes the auth dir', () => {
    expect(worker).toContain('connectionGeneration')
    expect(worker).toContain('_closeSocketAndWait')
    expect(worker).toContain('_enqueueQrLifecycle')
    const forceStart = worker.indexOf('request_qr: force pairing')
    const forceBlock = worker.slice(forceStart, worker.indexOf('} else {', forceStart))
    const closeIdx = forceBlock.indexOf('await _closeSocketAndWait(sock)')
    const inFlightIdx = forceBlock.indexOf('await inFlight')
    const wipeIdx = forceBlock.indexOf('await _clearAuthStorage(authDir)')
    const connectIdx = forceBlock.indexOf('connect().catch')
    expect(closeIdx).toBeGreaterThan(-1)
    expect(inFlightIdx).toBeGreaterThan(-1)
    expect(wipeIdx).toBeGreaterThan(closeIdx)
    expect(wipeIdx).toBeGreaterThan(inFlightIdx)
    expect(connectIdx).toBeGreaterThan(wipeIdx)
  })

  it('ignores events from stale sockets/generations', () => {
    expect(worker).toContain('if (sock !== mySock || isStale()) return')
    expect(worker).toContain('if (isStale()) return')
  })
})

describe('vault deletion and restoration safety (RT-22 / SEC-20)', () => {
  it('only deletes plain files after verifying ciphertext and only after socket close on shutdown', () => {
    expect(migration).toContain('vault ciphertext verification failed')
    expect(migration).toContain('fs.renameSync(tmpPath, encPath)')
    expect(migration).not.toContain('if (fs.existsSync(encPath)) fs.unlinkSync(encPath)')
    expect(worker).toContain('deletePlain blocked while socket is live')
    const shutdownStart = worker.indexOf('async function shutdownWorker')
    const shutdown = worker.slice(shutdownStart, worker.indexOf('process.on(\'SIGINT\'', shutdownStart))
    expect(shutdown.indexOf('await _closeSocketAndWait(sock)')).toBeGreaterThan(-1)
    expect(shutdown.indexOf('vaultAuthDir(authDir')).toBeGreaterThan(
      shutdown.indexOf('await _closeSocketAndWait(sock)')
    )
  })

  it('validates vault names, payload version/checksum and restores partial state by identity', () => {
    expect(migration).toContain('SAFE_VAULT_NAME_RE')
    expect(migration).toContain('_checksumFiles')
    expect(migration).toContain('_sameCredsIdentity')
    expect(migration).toContain('VAULT_FORMAT_VERSION')
  })
})
