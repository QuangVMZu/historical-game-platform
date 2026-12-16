import fs from 'node:fs'
import net from 'node:net'
import { fork } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  abs,
  root,
  dist,
  built,
  requireOk,
  readPrivate,
  random,
  ip,
  environment,
  SafeError,
  issue,
  get,
  write,
  configFile,
} from './config.mjs'
import { snapshot, hub, verified, init } from './data.mjs'
const key = (c, t) => createHmac('sha256', fs.readFileSync(c.control)).update(t).digest('hex')
const exists = (pid) => {
  if (!Number.isInteger(pid) || pid < 1) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code !== 'ESRCH'
  }
}
export async function busy(c) {
  const ports = []
  for (const p of c.ports)
    await new Promise((resolve) => {
      const s = net.createServer()
      s.once('error', () => {
        ports.push(p)
        resolve()
      }).listen(p, ip, () => s.close(resolve))
    })
  return ports
}
export async function idle(c) {
  const p = await busy(c)
  requireOk(
    !p.length,
    'Cổng đang được sử dụng ' + p.join(', ') + '. Chạy pnpm.cmd v23:inventory. Không tự dừng chủ cổng.',
  )
}
export async function probe(c, id, web = true) {
  const check = async (url, k) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(7500), redirect: 'error' })
    const body = (await res.json()).data
    requireOk(
      res.ok && res.headers.get('x-build-id') === id && k(body),
      'Sai phiên bản hoặc dịch vụ chưa sẵn sàng.',
    )
  }
  await check(
    'http://' + ip + ':' + c.port + '/readyz',
    (b) => b.ready && b.projectId === c.projectId && b.buildId === id,
  )
  if (web)
    await check(
      c.origin + '/api/v1/auth/session',
      (b) => b.projectId === c.projectId && b.browserOrigin === c.origin,
    )
}
export async function control(c, action = 'status') {
  if (!fs.existsSync(c.control)) return null
  const nonce = random()
  const request = JSON.stringify({ action, nonce })
  return new Promise((ok, bad) => {
    const s = net.connect(c.pipe)
    s.once('error', (e) => {
      if (['ENOENT', 'ECONNREFUSED'].includes(e.code)) ok(null)
      else bad(e)
    })
    s.setTimeout(150000, () => s.destroy(Error('timeout')))
    s.once('connect', () => s.write(JSON.stringify({ request, sig: key(c, request) }) + '\n'))
    let buf = ''
    s.on('data', (b) => {
      buf += b
      if (buf.length > 16000) s.destroy(Error())
    })
    s.once('end', () => {
      try {
        const { reply, sig } = JSON.parse(buf)
        requireOk(sig === key(c, nonce + reply), 'Sai chữ ký tiến trình.')
        const result = JSON.parse(reply)
        requireOk(!result.error, result.error)
        ok(result)
      } catch (e) {
        bad(e)
      }
    })
  })
}
export async function stopped(c) {
  const v = await control(c)
  if (v) return false
  if (fs.existsSync(c.lock)) {
    const owner = get(c.lock)
    requireOk(!exists(owner.pid), 'Đang mở hoặc PID đã dùng lại. Kiểm tra v23:inventory.')
  }
  await idle(c)
  return true
}
export async function start(c, apiOnly = false) {
  const existing = await control(c)
  if (existing) {
    requireOk(
      existing.projectId === c.projectId && existing.buildId === built(),
      'Bản khác đang chạy. Xem v23:status.',
    )
    console.log(existing.state, existing.origin)
    return
  }
  readPrivate(c)
  const buildId = built()
  requireOk(await stopped(c), 'Một phiên khác đang mở.')
  if (fs.existsSync(c.lock)) fs.renameSync(c.lock, c.lock + '.stale-' + Date.now())
  const info = {
    profile: c.profile,
    projectId: c.projectId,
    origin: c.origin,
    buildId,
    ports: c.ports,
    pid: process.pid,
    started: new Date().toISOString(),
    executable: process.execPath,
    root,
    apiOnly,
    state: 'STARTING',
    children: {},
  }
  fs.writeFileSync(c.lock, JSON.stringify({ pid: info.pid, started: info.started }), { flag: 'wx' })
  const record = () => write(c.state, info)
  const children = {}
  let stopping = false,
    stopRequest,
    booting = true,
    initialized = false,
    done = false,
    failed = false
  const closeChild = async (role) => {
    const ref = children[role]
    if (!ref) return
    ref.expected = true
    if (ref.process.connected) ref.process.send('stop', () => {})
    const code = await Promise.race([ref.exit, sleep(65000, false, { ref: false })])
    requireOk(code !== false, 'Chưa xác nhận đóng ' + role + '. Xem v23:inventory.')
    delete children[role]
    info.children[role].ended = new Date().toISOString()
    info.children[role].exit = code
    record()
  }
  const open = async (role) => {
    const output = fs.openSync(c.priv + '/' + role + '-' + Date.now() + '.log', 'wx')
    const proc = fork(abs('scripts/v23/worker.mjs'), [c.profile, role, buildId], {
      cwd: role === 'firebase' ? c.priv : role === 'api' ? root : dist,
      windowsHide: true,
      detached: process.platform === 'win32',
      env: environment(c),
      stdio: ['ignore', output, output, 'ipc'],
    })
    fs.closeSync(output)
    info.children[role] = {
      pid: proc.pid,
      parent: process.pid,
      started: new Date().toISOString(),
      command: 'scripts/v23/worker.mjs',
      role,
    }
    record()
    const ref = (children[role] = { process: proc })
    ref.exit = new Promise((ok) =>
      proc.once('exit', (code) => {
        ok(code)
        if (!ref.expected && !booting && !stopping) {
          console.error('Mất tiến trình', role)
          if (role === 'firebase') initialized = false
          failed = true
          void shutdown().catch((e) => console.error(issue(e)))
        }
      }),
    )
    await new Promise((ok, bad) => {
      const fail = () =>
        bad(new SafeError('Không mở được ' + role + '. Kiểm tra nhật ký riêng trong ' + c.priv))
      const timeout = setTimeout(fail, 90000)
      timeout.unref()
      proc.once('error', fail)
      proc.once('exit', fail)
      proc.once('message', (m) => {
        if (m.ready) {
          clearTimeout(timeout)
          ok()
        }
      })
    })
  }
  const check = () => {
    if (stopping) throw new SafeError('Đã hủy khởi động.')
  }
  const finish = async () => {
    info.state = 'DRAINING'
    record()
    await closeChild('web')
    await closeChild('api')
    if (initialized)
      try {
        info.snapshot = await snapshot(c)
        console.log('SAVED', info.snapshot)
      } catch (e) {
        info.state = 'EXPORT_FAILED'
        stopping = false
        stopRequest = null
        record()
        throw new SafeError(
          'Xuất thất bại. Đã giữ Firebase. Khắc phục dung lượng/quyền rồi chạy lại v23:stop. ' +
            issue(e),
        )
      }
    await closeChild('firebase')
    for (let i = 0; i < 25 && (await busy(c)).length; i++) await sleep(200)
    try {
      await idle(c)
    } catch (e) {
      stopRequest = null
      throw e
    }
    info.state = 'STOPPED'
    info.ended = new Date().toISOString()
    record()
    fs.unlinkSync(c.lock)
    done = true
    server.close()
    console.log('STOPPED', c.profile)
    if (failed) process.exitCode = 1
    return info
  }
  function shutdown() {
    if (done) return Promise.resolve(info)
    stopping = true
    if (!stopRequest)
      stopRequest = (async () => {
        while (booting) await sleep(100)
        return finish()
      })()
    return stopRequest
  }
  const handler = async (action) => {
    if (action === 'status') return info
    if (action === 'stop') return shutdown()
    requireOk(!booting && !stopping, 'Dịch vụ đang chuyển trạng thái.')
    if (action === 'backup') return { snapshot: await snapshot(c) }
    requireOk(c.profile !== 'local', 'Chỉ dành cho bản thử.')
    if (action === 'suspend-api' && info.state === 'READY') {
      info.state = 'OUTAGE'
      await closeChild('api')
    } else if (action === 'resume-api' && info.state === 'OUTAGE') {
      await open('api')
      await probe(c, buildId, !apiOnly)
      info.state = 'READY'
    } else throw new SafeError('Thao tác không phù hợp.')
    record()
    return info
  }
  const seen = new Set()
  let queue = Promise.resolve()
  const server = net.createServer((socket) => {
    socket.on('error', () => {}).setTimeout(165000, () => socket.destroy())
    let buf = ''
    socket.on('data', (data) => {
      buf += data
      if (buf.length > 1024) {
        socket.destroy()
        return
      }
      if (!buf.endsWith('\n')) return
      socket.pause()
      try {
        const { request, sig } = JSON.parse(buf),
          { nonce, action } = JSON.parse(request)
        if (!/^[a-f0-9]{64}$/.test(nonce) || sig !== key(c, request) || seen.has(nonce)) throw Error()
        seen.add(nonce)
        const send = (result) => {
          const reply = JSON.stringify(result)
          socket.end(JSON.stringify({ reply, sig: key(c, nonce + reply) }))
        }
        queue = queue.then(() => handler(action)).then(send, (e) => send({ error: issue(e) }))
      } catch {
        socket.destroy()
      }
    })
  })
  const onSignal = () => {
    void shutdown().catch((e) => console.error(issue(e)))
  }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, onSignal)
  try {
    record()
    await new Promise((ok, bad) => server.once('error', bad).listen(c.pipe, ok))
    const fresh = !fs.existsSync(c.current)
    if (!fresh) verified(c, get(c.current).id)
    else
      requireOk(
        !fs.readdirSync(c.priv).some((n) => n.startsWith('snapshot-')),
        'Mất chỉ mục dữ liệu. Cần phục hồi bản xuất.',
      )
    configFile(c)
    check()
    console.log('STARTING', c.profile, c.projectId, buildId)
    await open('firebase')
    check()
    await hub(c)
    info.release = await init(c, fresh)
    initialized = true
    check()
    await open('api')
    check()
    if (!apiOnly) await open('web')
    check()
    await probe(c, buildId, !apiOnly)
    info.state = 'READY'
    record()
    console.log('READY', apiOnly ? 'http://' + ip + ':' + c.port : c.origin)
    if (!apiOnly) console.log('/staff   /admin/defense   /classroom?tab=create   /classroom?tab=join')
    booting = false
  } catch (e) {
    booting = false
    failed = !stopping
    console.error(issue(e))
    await shutdown()
  }
}
