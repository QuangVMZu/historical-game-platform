import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'
import { compile, loadDomain } from './domain.mjs'
import { Staff, random, course, atomic, Memory } from '../../apps/online/store.mjs'
import { api, start } from '../../apps/online/server.mjs'
const root = resolve('.local/online'),
  dir = join(root, 'private'),
  keys = join(dir, 'keys.json')
const web = JSON.parse(readFileSync('config/online.json')),
  bank = resolve('.local/mln131/bank.json')
const cmd = process.argv[2],
  ts = join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe')
const port = 9073,
  controlPort = 9074
function restrict() {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform === 'win32') {
    const sid = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
      { encoding: 'utf8' },
    ).trim()
    if (!/^S-1-5-[0-9-]+$/.test(sid)) throw Error('SID')
    execFileSync('icacls.exe', [
      dir,
      '/inheritance:r',
      '/grant:r',
      '*' + sid + ':(OI)(CI)F',
      '*S-1-5-18:(OI)(CI)F',
    ])
  }
}
function config() {
  const secret = JSON.parse(readFileSync(keys))
  return { ...secret, origin: web.origin, dir, bank, port, controlPort }
}
async function prepare() {
  restrict()
  if (!existsSync(keys)) atomic(keys, { proof: random(), session: random(), control: random() })
  const d = await compile()
  const b = course(d, bank)
  new Memory(d, b, dir)
  const staff = new Staff(dir)
  console.log('online-pc', api, d.hash, 'SQLite OK', staff.roles(), b.version, b.items.length)
  staff.close()
}
async function manage() {
  const db = new Staff(dir)
  let muted = false
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(chunk, enc, next) {
        if (!muted) process.stdout.write(chunk)
        next()
      },
    }),
    terminal: true,
    historySize: 0,
  })
  const secret = async (msg) => {
    process.stdout.write(msg)
    muted = true
    try {
      return await rl.question('')
    } finally {
      muted = false
      console.log()
    }
  }
  try {
    console.log('Vai trò đang bật', db.roles())
    if (process.argv[3] === 'status') return
    if (process.argv[3] === 'backup') {
      await db.backup(join(dir, 'staff-' + Date.now() + '.sqlite'))
      console.log('Đã sao lưu SQLite riêng tư')
      return
    }
    if (!process.stdin.isTTY) throw Error('Cần cửa sổ tương tác')
    const op = process.argv[3] || 'setup'
    const roles =
      op === 'setup'
        ? ['admin', 'host'].filter((role) => !db.roles().some((r) => r.role === role))
        : [process.argv[4]]
    for (const role of roles) {
      const action = op === 'setup' ? 'add' : op
      if (
        !['add', 'reset', 'disable'].includes(action) ||
        (action === 'add' && !['host', 'admin', 'editor', 'reviewer', 'spectator'].includes(role))
      )
        throw Error('add ROLE | reset | disable | status | backup')
      const name = await rl.question('Email ' + (role || '') + ': ')
      let password
      if (action !== 'disable') {
        password = await secret('Mật khẩu mới (14–128 ký tự, ẩn): ')
        if (password !== (await secret('Nhập lại: '))) throw Error('Không khớp')
      }
      await db.change(action, name, password, role)
    }
    console.log('Vai trò đang bật', db.roles())
  } finally {
    rl.close()
    db.close()
  }
}
async function local(action = 'status') {
  const c = config()
  const res = await fetch('http://127.0.0.1:' + controlPort + '/' + action, {
    method: action === 'status' ? 'GET' : 'POST',
    headers: { 'x-local-control': c.control },
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
  if (res.status === 403) throw Error('Sai khóa điều khiển hoặc trùng cổng')
  const body = await res.json()
  if (action === 'status' && body.profile !== 'online-pc') throw Error('Không đúng tiến trình')
  return body
}
function tunnel() {
  if (!existsSync(ts)) return {}
  const call = (...args) =>
    JSON.parse(
      execFileSync(ts, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }),
    )
  const s = call('status', '--json'),
    dns = s.Self?.DNSName?.replace(/\.$/, '')
  const active = call('funnel', 'status', '--json')
  return {
    dns,
    ready:
      s.BackendState === 'Running' &&
      s.Self.Online &&
      s.CurrentTailnet?.MagicDNSEnabled &&
      !!s.CertDomains?.includes(dns),
    occupied: Object.keys(active).length > 0,
    mapped: JSON.stringify(active).includes('http://127.0.0.1:' + port),
  }
}
async function probe(url, extra = {}) {
  try {
    const res = await fetch(url, {
      headers: { 'x-an-binh': api, ...extra },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    })
    const body = await res.json()
    return {
      status: res.status,
      mode: body.mode,
      sha: body.commit,
      api: res.headers.get('x-an-binh-version'),
      id: body.requestId,
      origin: body.data?.browserOrigin,
      profile: body.data?.profile,
    }
  } catch {
    return { status: 0 }
  }
}
async function report() {
  const status = await local().catch(() => null)
  const info = tunnel()
  const site = await probe(web.origin + '/release.json')
  const link = site.mode === 'LIVE' ? await probe(web.origin + '/api/v1/auth/session') : {}
  const connected =
    !!status &&
    status.connector &&
    link.status === 200 &&
    link.api === api &&
    link.profile === 'online-pc' &&
    link.origin === web.origin
  console.log(
    JSON.stringify(
      {
        website: web.origin,
        site,
        local: status || 'STOPPED or unavailable',
        funnel: info,
        connected,
        request: link.id,
      },
      null,
      2,
    ),
  )
  return connected
}
const free = (port) =>
  new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)))
  })
async function run() {
  if (cmd === 'prepare') return prepare()
  if (cmd === 'staff') return manage()
  if (cmd === 'status') return report()
  if (cmd === 'doctor') {
    const c = config(),
      d = loadDomain(),
      b = course(d, c.bank)
    const db = new Staff(dir)
    console.log({
      api,
      build: d.hash,
      profile: 'online-pc',
      version: b.version,
      questions: b.items.length,
      staff: db.roles(),
      free: [await free(port), await free(controlPort)],
    })
    db.close()
    return report()
  }
  if (cmd === 'stop') {
    console.log('Dừng máy chủ sẽ xóa mọi phòng, phiên và kết quả trong RAM. Hãy xuất tệp trước.')
    const status = await local()
    let action = 'stop'
    if (status.active || status.unexported) {
      console.log({ active: status.active, unexported: status.unexported })
      if (process.argv[3] !== 'discard' || !process.stdin.isTTY)
        throw Error('Chưa dừng. Xuất kết quả, đóng phòng hoặc dùng online:stop discard để xác nhận.')
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      try {
        if ((await rl.question('Gõ XOA để hủy dữ liệu chưa lưu: ')) !== 'XOA') return
      } finally {
        rl.close()
      }
      action = 'discard'
    }
    if (!(await local(action)).stopping) throw Error('Đang xử lý lệnh. Thử lại.')
    for (let i = 0; i < 40; i++) {
      await wait(250)
      if ((await free(port)) && (await free(controlPort)) && (!status.connector || !tunnel().mapped)) {
        console.log('STOPPED')
        return
      }
    }
    throw Error('Chưa xác minh dừng')
  }
  if (cmd !== 'start') throw Error('Lệnh không hợp lệ')
  if (!(await free(port)) || !(await free(controlPort)))
    throw Error('Cổng 9073/9074 đang bận. Không can thiệp tiến trình khác.')
  const c = config()
  let child,
    stopping = false
  const apiServer = await start(
    loadDomain(),
    {
      ...c,
      onStop: async () => {
        stopping = true
        if (child && child.exitCode === null) child.kill()
        console.log('STOPPED')
      },
    },
    (row) => {
      if (row.status >= 500 || process.argv.includes('trace'))
        console.log(row.requestId, row.status, row.ms)
    },
  )
  console.log('online-pc 127.0.0.1:' + port, api)
  process.on('SIGINT', () =>
    console.log('Dùng pnpm.cmd online:stop ở cửa sổ khác để tránh mất kết quả.'),
  )
  if (web.mode === 'LIVE' && !process.argv.includes('local')) {
    const info = tunnel()
    if (!info.ready || info.occupied || 'https://' + info.dns !== c.upstream) {
      await apiServer.stop()
      throw Error('Kiểm tra tên máy, HTTPS và Funnel đang dùng.')
    }
    child = spawn(ts, ['funnel', '--https=443', 'http://127.0.0.1:' + port], {
      windowsHide: true,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    child.on('exit', () => {
      apiServer.setConnector(false)
      if (!stopping) console.error('Funnel đã ngắt. API vẫn giữ phòng trên máy.')
    })
    for (let i = 0; i < 14 && !stopping; i++) {
      await wait(1000)
      if (tunnel().mapped || child.exitCode === null) {
        const blocked = await probe(c.upstream + '/api/v1/auth/session')
        if (blocked.status === 403 && blocked.api === api) {
          apiServer.setConnector(true)
          break
        }
      }
    }
  }
  if (!stopping) {
    const live = await report()
    console.log(
      live
        ? 'Mở ' + web.origin + '/staff'
        : 'Chưa mở lớp công khai. Không chia sẻ liên kết khi chưa kết nối.',
    )
  }
}
run().catch((err) => {
  console.error(err.code || err.name, err.code ? 'Kiểm tra cấu hình và quyền truy cập' : err.message)
  process.exitCode = 1
})
