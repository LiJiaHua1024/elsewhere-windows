'use strict'

const fs = require('node:fs')
const path = require('node:path')

const MAX_SECRET_CHARS = 4 * 1024 * 1024

function createSecretStore(file, safeStorage, allowedKeys) {
  let cache
  let lastError = ''
  const load = () => {
    if (cache) return cache
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密存储不可用，密钥未保存。请检查当前 Windows 账户。')
    try {
      const raw = fs.readFileSync(file)
      const plain = safeStorage.decryptString(raw)
      const parsed = JSON.parse(plain)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid credentials file')
      cache = Object.assign(Object.create(null), parsed)
    } catch (error) {
      if (error.code !== 'ENOENT') {
        lastError = '无法读取 Windows 加密凭据。请确认仍使用原 Windows 账户；不要删除凭据文件。'
        throw new Error(lastError)
      }
      cache = Object.create(null)
    }
    return cache
  }
  const check = (key) => {
    if (typeof key !== 'string' || !allowedKeys.has(key)) throw new Error('Unsupported credentials key')
  }
  return {
    read(key) {
      check(key)
      const value = load()[key]
      return typeof value === 'string' ? value : null
    },
    write(key, value) {
      check(key)
      if (value !== null && (typeof value !== 'string' || value.length > MAX_SECRET_CHARS)) throw new Error('Credentials value is too large')
      const next = Object.assign(Object.create(null), load())
      if (value === null) delete next[key]
      else next[key] = value
      const encrypted = safeStorage.encryptString(JSON.stringify(next))
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const tmp = file + '.pending'
      let fd
      try {
        fd = fs.openSync(tmp, 'w', 0o600)
        fs.writeFileSync(fd, encrypted)
        fs.fsyncSync(fd)
        fs.closeSync(fd)
        fd = undefined
        fs.renameSync(tmp, file)
        cache = next
        lastError = ''
      } finally {
        if (fd !== undefined) fs.closeSync(fd)
        try { fs.unlinkSync(tmp) } catch { /* It was atomically renamed. */ }
      }
      return true
    },
    status() { return { available: safeStorage.isEncryptionAvailable(), error: lastError, backend: process.platform === 'win32' ? 'Windows DPAPI' : 'OS key store' } },
  }
}
module.exports = { createSecretStore }
