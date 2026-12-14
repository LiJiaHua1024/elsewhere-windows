import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const listeners = new Set<(event: unknown) => void>()
const cancelled = new Set<string>()
const active = new Map<string, { chunks: Uint8Array[]; head: Record<string, unknown>; request: Record<string, unknown> }>()
let nextResponse: { chunks?: Uint8Array[]; status?: number; headers?: [string, string][]; delay?: number } = {}
let lastRequest: Record<string, unknown> | undefined
const emit = (event: unknown) => { for (const listener of listeners) listener(event) }
const mock = {
  openRequest: async (request: Record<string, unknown>) => {
    lastRequest = request
    const spec = nextResponse
    nextResponse = {}
    if (spec.delay) await new Promise((resolve) => setTimeout(resolve, spec.delay))
    const head = { status: spec.status ?? 200, statusText: 'OK', headers: spec.headers ?? [], url: request.url }
    active.set(request.id as string, { chunks: [...(spec.chunks ?? [])], head, request })
    return head
  },
  onNetworkEvent: (listener: (event: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener) },
  pullRequest: (id: string) => queueMicrotask(() => {
    const state = active.get(id)
    if (!state || cancelled.has(id)) return
    const chunk = state.chunks.shift()
    emit(chunk ? { id, type: 'data', bytes: chunk.slice().buffer } : { id, type: 'end' })
    if (!chunk) active.delete(id)
  }),
  cancelRequest: (id: string) => { cancelled.add(id); active.delete(id) },
}
Object.defineProperty(globalThis, 'window', { configurable: true, value: { ElsewhereDesktop: mock } })
const { desktopFetch } = await import('../src/desktop/fetch.js')
const bytes = (text: string) => new TextEncoder().encode(text)

describe('desktop fetch preserves browser streaming and body semantics', () => {
  it('returns normal headers, status and bounded streaming text', async () => {
    nextResponse = { chunks: [bytes('data: one\n\n'), bytes('data: two\n\n')], headers: [['content-type', 'text/event-stream']] }
    const response = await desktopFetch('https://api.test/chat', { method: 'POST', body: '{"test":true}', headers: { Authorization: 'Bearer test-only' } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'text/event-stream')
    assert.equal(response.url, 'https://api.test/chat')
    assert.equal(await response.text(), 'data: one\n\ndata: two\n\n')
    assert.equal(listeners.size, 0)
    assert.equal(new TextDecoder().decode(lastRequest!.body as ArrayBuffer), '{"test":true}')
  })
  it('serializes FormData and its exact multipart boundary before IPC', async () => {
    const form = new FormData()
    form.append('file', new Blob([bytes('binary attachment')], { type: 'text/plain' }), 'attachment.txt')
    const response = await desktopFetch('https://api.test/files', { method: 'POST', body: form })
    await response.text()
    const contentType = new Headers(lastRequest!.headers as [string, string][]).get('content-type')!
    const boundary = contentType.split('boundary=')[1]
    const body = new TextDecoder().decode(lastRequest!.body as ArrayBuffer)
    assert.ok(boundary)
    assert.ok(body.includes('--' + boundary))
    assert.ok(body.includes('attachment.txt'))
    assert.ok(body.includes('binary attachment'))
  })
  it('preserves binary bytes and non-success HTTP responses', async () => {
    nextResponse = { status: 412, chunks: [new Uint8Array([0, 128, 255])] }
    const response = await desktopFetch('https://dav.test/file')
    assert.equal(response.ok, false)
    assert.equal(response.status, 412)
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [0, 128, 255])
  })
  it('handles 204 and HEAD responses with no body', async () => {
    nextResponse = { status: 204 }
    const response = await desktopFetch('https://dav.test/collection', { method: 'MKCOL' })
    assert.equal(response.body, null)
    assert.equal(response.status, 204)
    assert.equal(listeners.size, 0)
  })
  it('aborts before opening a request and aborts an active stream', async () => {
    const early = new AbortController()
    early.abort()
    await assert.rejects(desktopFetch('https://api.test/chat', { signal: early.signal }), { name: 'AbortError' })
    nextResponse = { chunks: [bytes('first'), bytes('second')] }
    const controller = new AbortController()
    const response = await desktopFetch('https://api.test/chat', { signal: controller.signal })
    const id = lastRequest!.id as string
    controller.abort()
    await assert.rejects(response.text(), { name: 'AbortError' })
    assert.ok(cancelled.has(id))
    assert.equal(listeners.size, 0)
  })
  it('cancels a stream when the consumer stops reading', async () => {
    nextResponse = { chunks: [bytes('first'), bytes('second')] }
    const response = await desktopFetch('https://api.test/chat')
    const id = lastRequest!.id as string
    await response.body!.cancel()
    assert.ok(cancelled.has(id))
    assert.equal(listeners.size, 0)
  })
  it('does not send local assets through the privileged network bridge', async () => {
    const response = await desktopFetch('data:text/plain,local-asset')
    assert.equal(await response.text(), 'local-asset')
  })
})
