import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const secrets = new Map<string, string | null>()
const values = new Map<string, string | null>()
const fakeBridge = {
  readSecret(key: string) { return secrets.has(key) ? secrets.get(key)! : null },
  writeSecret(key: string, value: string | null) { secrets.set(key, value); return true },
}
const local = {
  getItem(key: string) { return values.has(key) ? values.get(key)! : null },
  setItem(key: string, value: string) { values.set(key, value) },
  removeItem(key: string) { values.delete(key) },
}
Object.defineProperty(globalThis, 'window', { configurable: true, value: { ElsewhereDesktop: fakeBridge } })
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local })

const storage = await import('../src/desktop/secretStorage.js')

describe('Windows desktop secret storage adapter', () => {
  it('migrates old plaintext once, then reads encrypted values', () => {
    local.setItem('legacy-api-key', 'secret-test-value')
    assert.equal(storage.readDesktopSecret('legacy-api-key'), 'secret-test-value')
    assert.equal(local.getItem('legacy-api-key'), null)
    assert.equal(secrets.get('legacy-api-key'), 'secret-test-value')
    assert.equal(storage.readDesktopSecret('legacy-api-key'), 'secret-test-value')
    assert.equal(local.getItem('legacy-api-key'), null)
  })
  it('preserves old data if encryption is unavailable and blocks later overwrite', () => {
    local.setItem('failed-migration', 'keep-me')
    fakeBridge.writeSecret = () => { throw new Error('DPAPI unavailable') }
    assert.equal(storage.readDesktopSecret('failed-migration'), null)
    assert.equal(local.getItem('failed-migration'), 'keep-me')
    assert.match(storage.getSecretError(), /DPAPI unavailable/)
    assert.equal(storage.writeDesktopSecret('failed-migration', 'replace-me'), false)
    assert.equal(local.getItem('failed-migration'), 'keep-me')
  })
  it('keeps writes retryable after a transient encrypted write failure', () => {
    const previous = fakeBridge.writeSecret
    let failOnce = true
    fakeBridge.writeSecret = (key: string, value: string | null) => {
      if (failOnce) {
        failOnce = false
        return false
      }
      secrets.set(key, value)
      return true
    }
    try {
      assert.equal(storage.writeDesktopSecret('retry-key', 'safe-value'), false)
      assert.equal(storage.writeDesktopSecret('retry-key', 'safe-value'), true)
      assert.equal(secrets.get('retry-key'), 'safe-value')
    } finally {
      fakeBridge.writeSecret = previous
    }
  })
  it('surfaces encrypted storage failures instead of writing plaintext', () => {
    assert.equal(storage.writeDesktopSecret('api', 'never-plaintext'), false)
    assert.equal(local.getItem('api'), null)
    assert.match(storage.getSecretError(), /阻止覆盖/)
  })
})
