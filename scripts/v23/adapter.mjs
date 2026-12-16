import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { dist, ip, files, abs } from './config.mjs'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
}
export const apiPath = (p) => p.startsWith('/api/v1/') || /^\/student\/(session|command|sync)$/.test(p)
const copy = [
  'origin',
  'cookie',
  'authorization',
  'content-type',
  'content-length',
  'content-encoding',
  'x-an-binh',
  'sec-fetch-site',
  'sec-fetch-dest',
  'referer',
  'x-request-id',
  'user-agent',
  'accept',
  'x-client-version',
  'idempotency-key',
  'x-idempotency-key',
]
export function handler(c, buildId) {
  const assets = new Map(
    files(dist).map((f) => ['/' + path.relative(dist, abs(f)).replaceAll('\\', '/'), abs(f)]),
  )
  const host = new URL(c.origin).host
  return (req, res) => {
    const fail = (code) => {
      if (res.headersSent || res.destroyed) return
      const requestId = randomUUID()
      res.writeHead(code, {
        'X-Request-Id': requestId,
        'Content-Type': 'application/json; charset=utf-8',
      })
      res.end(
        JSON.stringify({
          requestId,
          code: 'HT_' + code,
          message:
            code === 503 ? 'Dịch vụ đang gián đoạn. Vui lòng thử lại.' : 'Không thể thực hiện yêu cầu.',
        }),
      )
    }
    res.setHeader('x-build-id', buildId)
    res.setHeader('x-an-binh-version', '2.3')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const p = req.url.split('?')[0]
    if (
      req.headers.host !== host ||
      Object.keys(req.headers).some((k) => /^x-forwarded-|^forwarded$/.test(k))
    )
      return fail(403)
    if (!/^\/(?!\/)/.test(p) || /[\\:%\x00-\x1f]/.test(p) || /(^|\/)\./.test(p)) return fail(404)
    if (apiPath(p)) {
      const headers = { host: ip + ':' + c.port }
      for (const h of copy) if (req.headers[h] !== undefined) headers[h] = req.headers[h]
      const upstream = http.request(
        { host: ip, port: c.port, method: req.method, path: req.url, headers, timeout: 16500 },
        (r) => {
          if (res.destroyed) {
            r.resume()
            return
          }
          if (r.headers.location || !r.headers['content-type']?.startsWith('application/json')) {
            r.resume()
            return fail(502)
          }
          const safe = {}
          for (const h of [
            'set-cookie',
            'server-timing',
            'content-type',
            'x-request-id',
            'x-an-binh-version',
            'x-build-id',
            'retry-after',
          ])
            if (r.headers[h] !== undefined) safe[h] = r.headers[h]
          res.writeHead(r.statusCode, safe)
          r.once('aborted', () => res.destroy())
          r.pipe(res)
        },
      )
      upstream.once('error', () => fail(503))
      upstream.once('timeout', () => upstream.destroy())
      res.once('close', () => {
        if (!res.writableFinished) upstream.destroy()
      })
      req.pipe(upstream)
      return
    }
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405)
    if (
      /^\/(metrics|readyz|livez|api|student|tools|scripts|emulator|emulators|v1|config|__|private|firebase|node_modules|_admin|artifacts)(\/|$)/i.test(
        p,
      )
    )
      return fail(404)
    const file = assets.get(p) || (!path.extname(p) ? assets.get('/index.html') : null)
    const type = file && types[path.extname(file)]
    if (!type) return fail(404)
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; object-src 'none'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    )
    if (/^\/assets\/.+-[\w-]{8,}\.\w+$/.test(p))
      res.setHeader('Cache-Control', 'public,max-age=31536000,immutable')
    res.setHeader('Content-Type', type)
    const stream = fs.createReadStream(file)
    stream.on('error', () => fail(404))
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  }
}
export async function adapter(c, id) {
  const server = http.createServer({ requestTimeout: 20000, headersTimeout: 10000 }, handler(c, id))
  await new Promise((ok, bad) => server.once('error', bad).listen(c.front, ip, ok))
  return { close: () => new Promise((ok) => server.close(ok)) }
}
