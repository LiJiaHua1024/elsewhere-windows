import { desktop } from './bridge.js'

export type AppFetch = (input: string, init?: RequestInit) => Promise<Response>
const browserFetch = globalThis.fetch as unknown as AppFetch
const MAX_REQUEST_BYTES = 64 * 1024 * 1024

/** Only application-owned HTTP calls use the bridge; assets keep normal browser semantics. */
export const desktopFetch: AppFetch = async (input, init) => {
  const bridge = desktop
  if (!bridge) {return browserFetch(input, init)}
  const request = new Request(input, init)
  if (!['http:', 'https:'].includes(new URL(request.url).protocol)) {return browserFetch(input, init)}
  const signal = request.signal
  const abortReason = () => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError')
  if (signal.aborted) {throw abortReason()}
  const id = crypto.randomUUID()
  let body: ArrayBuffer | undefined
  if (request.body && request.method !== 'GET' && request.method !== 'HEAD') {
    // Let Request encode FormData and its matching Content-Type boundary together.
    body = await request.arrayBuffer()
    if (body.byteLength > MAX_REQUEST_BYTES) {throw new Error('附件或请求超过 Windows 版单次 64 MB 的限制。')}
  }
  if (signal.aborted) {throw abortReason()}
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined
  let finished = false
  let unsubscribe: (() => void) | undefined
  let opened = false
  let pendingPull = false
  let rejectEarly: (reason: unknown) => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => { rejectEarly = reject })
  const cleanup = () => {
    signal.removeEventListener('abort', onAbort)
    unsubscribe?.()
    unsubscribe = undefined
  }
  const onAbort = () => {
    if (finished) {return}
    finished = true
    rejectEarly(abortReason())
    bridge.cancelRequest(id)
    controller?.error(abortReason())
    cleanup()
  }
  const stream = new ReadableStream<Uint8Array>({
    start(value) { controller = value },
    pull() {
      if (finished) {return}
      if (opened) {bridge.pullRequest(id)}
      else {pendingPull = true}
    },
    cancel() {
      if (finished) {return}
      finished = true
      bridge.cancelRequest(id)
      cleanup()
    },
  }, { highWaterMark: 0 })
  unsubscribe = bridge.onNetworkEvent((event) => {
    if (event.id !== id || finished) {return}
    if (event.type === 'data') {controller?.enqueue(new Uint8Array(event.bytes))}
    else {
      finished = true
      if (event.type === 'end') {controller?.close()}
      else {controller?.error(new Error(event.message))}
      cleanup()
    }
  })
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    if (signal.aborted) {throw abortReason()}
    const metadata = await Promise.race([bridge.openRequest({
      id,
      url: request.url,
      method: request.method,
      headers: [...request.headers.entries()],
      redirect: request.redirect,
      ...(body === undefined ? {} : { body }),
    }), aborted])
    if (signal.aborted) {throw abortReason()}
    opened = true
    const noBody = request.method === 'HEAD' || [204, 205, 304].includes(metadata.status)
    if (noBody) {
      if (!finished) {
        finished = true
        bridge.cancelRequest(id)
        controller?.close()
      }
      cleanup()
    } else if (pendingPull && !finished) {bridge.pullRequest(id)}
    const response = new Response(noBody ? null : stream, {
      status: metadata.status,
      statusText: metadata.statusText,
      headers: metadata.headers,
    })
    Object.defineProperties(response, {
      url: { value: metadata.url },
      redirected: { value: metadata.redirected ?? false },
    })
    return response
  } catch (error) {
    finished = true
    bridge.cancelRequest(id)
    cleanup()
    throw error
  }
}

export const appFetch: AppFetch = (input, init) => desktopFetch(input, init)
