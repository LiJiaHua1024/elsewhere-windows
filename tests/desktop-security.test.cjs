'use strict'
const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { isTrustedPage, assetFileUrl, validateRequest, redirectedRequest, assertTrustedSender } = require('../electron/security.cjs')

const request = (patch = {}) => ({ id: '12345678-1234-1234-1234-123456789abc', url: 'https://example.test/api', method: 'POST', headers: [['Authorization', 'Bearer local-test']], ...patch })

describe('desktop security boundary', () => {
  it('trusts only the fixed local origin and the main frame', () => {
    assert.equal(isTrustedPage('app://elsewhere/index.html'), true)
    for (const url of ['https://elsewhere/', 'app://elsewhere.evil/', 'app://elsewhere:12/', 'app://someone@elsewhere/', 'file:///index.html']) assert.equal(isTrustedPage(url), false)
    const frame = { url: 'app://elsewhere/index.html' }
    assert.doesNotThrow(() => assertTrustedSender({ senderFrame: frame, sender: { mainFrame: frame } }))
    assert.throws(() => assertTrustedSender({ senderFrame: { ...frame }, sender: { mainFrame: frame } }))
  })
  it('resolves local assets and refuses encoded traversal or Windows separators', () => {
    const root = path.resolve('dist')
    assert.ok(assetFileUrl('app://elsewhere/', root).endsWith('/dist/index.html'))
    assert.ok(assetFileUrl('app://elsewhere/static/js/main.js', root).endsWith('/dist/static/js/main.js'))
    for (const url of ['app://elsewhere/%2e%2e%2fsecret', 'app://elsewhere/..%5csecret', 'app://elsewhere/x%00.png', 'https://elsewhere/index.html']) assert.throws(() => assetFileUrl(url, root))
  })
  it('accepts WebDAV binary bodies and signed S3 headers without changing the URL', () => {
    const signed = 'https://example.test/a%20b/%E4%B8%AD?x=1&y=2'
    const data = validateRequest(request({ url: signed, method: 'PUT', headers: [['Host', 'example.test'], ['X-Amz-Date', '20261212T000000Z']], body: new Uint8Array([0, 255, 128]).buffer }))
    assert.equal(data.url, signed)
    assert.equal(data.headers['x-amz-date'], '20261212T000000Z')
    assert.equal(data.headers.host, undefined)
    assert.deepEqual([...new Uint8Array(data.body)], [0, 255, 128])
    assert.equal(validateRequest(request({ method: 'MKCOL' })).method, 'MKCOL')
    assert.equal(validateRequest(request({ redirect: 'error' })).redirect, 'error')
    assert.equal(validateRequest(request({ redirect: 'manual' })).redirect, 'manual')
    assert.equal(validateRequest(request()).redirect, 'follow')
    assert.throws(() => validateRequest(request({ redirect: 'unsafe' })))
  })
  it('rejects unsupported schemes, embedded credentials, bad identifiers and injected headers', () => {
    for (const patch of [{ url: 'file:///C:/private' }, { url: 'https://name:password@example.test/' }, { id: '__proto__' }, { method: 'TRACE' }, { headers: [['x-test', 'a\r\nb']] }, { headers: [['Host', 'evil.test']] }, { body: 'not an ArrayBuffer' }]) assert.throws(() => validateRequest(request(patch)))
  })
  it('does not forward browser cookies or origin headers', () => {
    const result = validateRequest(request({ headers: [['Cookie', 'private'], ['Origin', 'app://elsewhere'], ['Authorization', 'Bearer local-test']] }))
    assert.deepEqual(result.headers, { authorization: 'Bearer local-test' })
  })
  it('allows only credential-free public GET redirects across origins', () => {
    const publicGet = validateRequest(request({ method: 'GET', headers: [['Accept', 'text/html']] }))
    const moved = redirectedRequest(publicGet, 'https://www.example.test/article', 301)
    assert.equal(moved.url, 'https://www.example.test/article')
    assert.deepEqual(moved.headers, { accept: 'text/html' })
    const authenticated = validateRequest(request({ method: 'GET', headers: [['X-Api-Key', 'local-test']] }))
    assert.throws(() => redirectedRequest(authenticated, 'https://other.test/', 302))
    const post = validateRequest(request({ method: 'POST', headers: [], body: new ArrayBuffer(1) }))
    assert.throws(() => redirectedRequest(post, 'https://other.test/', 303))
  })
  it('never leaks credentials to a redirect target on another origin', () => {
    const original = validateRequest(request({ body: new ArrayBuffer(1) }))
    assert.throws(() => redirectedRequest(original, 'https://other.test/', 307))
    assert.throws(() => redirectedRequest(original, 'http://example.test/', 302))
    const next = redirectedRequest(original, '/new', 303)
    assert.equal(next.method, 'GET')
    assert.equal(next.body, undefined)
    assert.equal(next.headers.authorization, original.headers.authorization)
    assert.equal(redirectedRequest(original, '/new', 307).method, 'POST')
  })
})
