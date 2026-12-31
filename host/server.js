/**
 * Loopback-only HTTP surface used by the independent Session Window page.
 *
 * The page is served from here (not from a file:// path) so it can poll the
 * view state and submit answers.  Every data route requires a per-process
 * random token that only the window URL carries.  The listener binds to
 * 127.0.0.1 on an ephemeral port.
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { MEDIA_ANY_PATTERN, MEDIA_MIME } from './media-types.js'

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"

export class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.statusCode = status
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function sendText(res, status, contentType, body) {
  res.writeHead(status, {
    'content-type': contentType,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...(contentType.startsWith('text/html') ? { 'content-security-policy': CSP } : {}),
  })
  res.end(body)
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new RequestError(413, '请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text.trim() === '' ? {} : JSON.parse(text))
      } catch {
        reject(new RequestError(400, '请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

export function createLocalServer({
  pluginDir,
  mediaDir,
  log = console.error,
  getTheme,
  getViewState,
  submitAnswers,
  saveDraft,
  rateReview,
  resolvePending,
  windowClosed,
  exportView,
  resolveLocalFile,
}) {
  const token = randomBytes(24).toString('hex')
  const webDir = path.join(pluginDir, 'web')
  let server
  let port = 0

  function tokenMatches(value) {
    if (typeof value !== 'string' || value.length !== token.length) return false
    try { return timingSafeEqual(Buffer.from(value, 'utf8'), Buffer.from(token, 'utf8')) } catch { return false }
  }

  function authorized(url) {
    return tokenMatches(url.searchParams.get('token') ?? '')
  }

  function serveFile(res, file, mime, range) {
    let stat
    try { stat = fs.statSync(file); if (!stat.isFile()) return sendText(res, 404, 'text/plain', 'not found') } catch { return sendText(res, 404, 'text/plain', 'not found') }
    const headers = {
      'content-type': mime || 'application/octet-stream', 'cache-control': 'private, max-age=31536000, immutable',
      'content-security-policy': "default-src 'none'", 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes',
    }
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim())
      if (!match) { res.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}` }); res.end(); return }
      let start, end
      if (match[1] === '' && match[2] !== '') {
        const suffix = Number(match[2])
        start = Math.max(0, stat.size - suffix); end = stat.size - 1
      } else {
        start = Number(match[1]); end = match[2] === '' ? stat.size - 1 : Math.min(stat.size - 1, Number(match[2]))
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= stat.size) {
        res.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}` }); res.end(); return
      }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 })
      fs.createReadStream(file, { start, end }).pipe(res)
      return
    }
    res.writeHead(200, { ...headers, 'content-length': stat.size })
    fs.createReadStream(file).pipe(res)
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname
    const method = req.method ?? 'GET'

    if (pathname === '/window') {
      if (method !== 'GET') return sendText(res, 405, 'text/plain', 'method not allowed')
      if (!authorized(url)) return sendText(res, 403, 'text/plain', 'forbidden')
      const html = fs.readFileSync(path.join(webDir, 'window.html'), 'utf8')
      return sendText(res, 200, 'text/html; charset=utf-8', html)
    }
    const assetNames = {
      '/assets/window.css': 'window.css',
      '/assets/window.js': 'window.js',
      '/assets/data-ops.js': 'data-ops.js',
      '/assets/mathml-allowlist.js': 'mathml-allowlist.js',
    }
    if (Object.prototype.hasOwnProperty.call(assetNames, pathname)) {
      if (method !== 'GET') return sendText(res, 405, 'text/plain', 'method not allowed')
      const name = assetNames[pathname]
      const type = name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'
      const content = fs.readFileSync(path.join(webDir, name))
      res.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-length': content.length,
      })
      res.end(content)
      return
    }
    if (pathname.startsWith('/media/')) {
      if (method !== 'GET') return sendText(res, 405, 'text/plain', 'method not allowed')
      if (!authorized(url)) return sendText(res, 403, 'text/plain', 'forbidden')
      const name = pathname.slice('/media/'.length)
      if (!mediaDir || !MEDIA_ANY_PATTERN.test(name)) return sendText(res, 404, 'text/plain', 'not found')
      const file = path.join(mediaDir, name)
      const ext = name.slice(name.lastIndexOf('.') + 1)
      return serveFile(res, file, MEDIA_MIME[ext] || 'application/octet-stream', req.headers && (req.headers.range || req.headers.Range))
    }
    if (pathname.startsWith('/localfile/')) {
      if (method !== 'GET') return sendText(res, 405, 'text/plain', 'method not allowed')
      if (!authorized(url)) return sendText(res, 403, 'text/plain', 'forbidden')
      const id = pathname.slice('/localfile/'.length)
      let file = null
      if (/^[A-Za-z0-9_-]{8,}$/.test(id)) {
        try {
          const decoded = Buffer.from(id, 'base64url').toString('utf8')
          if (decoded && path.isAbsolute(decoded)) {
            const probeExt = path.extname(decoded).slice(1).toLowerCase()
            const probeMime = MEDIA_MIME[probeExt]
            if (probeMime && (probeMime.startsWith('video/') || probeMime.startsWith('audio/'))) {
              try { if (fs.statSync(decoded).isFile()) file = decoded } catch {}
            }
          }
        } catch {}
      }
      if (!file && /^[a-f0-9]{24}$/.test(id) && typeof resolveLocalFile === 'function') file = resolveLocalFile(id)
      if (!file) return sendText(res, 404, 'text/plain', 'not found')
      const ext = path.extname(file).slice(1).toLowerCase()
      return serveFile(res, file, MEDIA_MIME[ext] || 'application/octet-stream', req.headers && (req.headers.range || req.headers.Range))
    }
    if (pathname === '/api/state') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      const session = url.searchParams.get('session') ?? ''
      const viewName = url.searchParams.get('view') ?? ''
      const found = getViewState(session, viewName)
      if (!found) return sendJson(res, 404, { ok: false, error: 'view not found', gone: true })
      return sendJson(res, 200, { ok: true, view: found.view, theme: getTheme(), awaiting: found.awaiting })
    }
    if (pathname === '/api/submit') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
      }
      const body = await readBody(req)
      const result = await submitAnswers(body)
      return sendJson(res, 200, { ok: true, ...result })
    }
    if (pathname === '/api/export') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
      }
      const session = url.searchParams.get('session') ?? ''
      const viewName = url.searchParams.get('view') ?? ''
      const body = await readBody(req, 256 * 1024)
      if (typeof exportView !== 'function') return sendJson(res, 501, { ok: false, error: 'export is not available' })
      const result = await exportView(session, viewName, body)
      return sendJson(res, 200, { ok: true, ...result })
    }
    if (pathname === '/api/window-closed') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      const body = await readBody(req, 16384)
      windowClosed(body)
      return sendJson(res, 200, { ok: true })
    }
    if (pathname === '/api/draft') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
      }
      const body = await readBody(req)
      const result = saveDraft(body)
      return sendJson(res, 200, { ok: true, ...result })
    }
    if (pathname === '/api/review-rate') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
      }
      const body = await readBody(req, 16384)
      const result = await rateReview(body)
      return sendJson(res, 200, { ok: true, ...result })
    }
    if (pathname === '/api/resolve-pending') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      if (!authorized(url)) return sendJson(res, 403, { ok: false, error: 'forbidden' })
      if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
        return sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
      }
      const body = await readBody(req, 16384)
      const result = resolvePending(body)
      return sendJson(res, 200, { ok: true, ...result })
    }
    return sendText(res, 404, 'text/plain; charset=utf-8', 'not found')
  }

  return {
    token,
    get port() { return port },
    get origin() { return `http://127.0.0.1:${port}` },
    async start() {
      if (server) return port
      server = http.createServer((req, res) => {
        handle(req, res).catch((error) => {
          if (res.headersSent) { try { res.end() } catch {} ; return }
          const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400
          if (status >= 500) log('session-window: local server error:', error)
          sendJson(res, status, { ok: false, error: String(error?.message ?? error) })
        })
      })
      await new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          port = server.address().port
          resolve()
        })
      })
      return port
    },
    async stop() {
      if (!server) return
      const closing = server
      server = undefined
      await new Promise((resolve) => closing.close(() => resolve()))
    },
  }
}
