import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import {
  abs,
  root,
  cfg,
  base,
  guard,
  roles,
  get,
  readPrivate,
  requireOk,
  issue,
  provision,
  write,
  fingerprint,
  built,
  sha,
  environment,
} from './config.mjs'
import { start, control, busy, probe, stopped } from './runner.mjs'
import { verified } from './data.mjs'
process.chdir(root)
const [action, ...args] = process.argv.slice(2)
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const pnpm = (name, c) => {
  const r = spawnSync('cmd.exe', ['/d', '/c', 'pnpm.cmd', name], {
    stdio: 'inherit',
    windowsHide: true,
    env: environment(c),
  })
  requireOk(r.status === 0, 'Không hoàn thành pnpm.cmd ' + name)
}
function preflight(c) {
  const java = spawnSync('java', ['-version'], { encoding: 'utf8', windowsHide: true })
  const pn = spawnSync('cmd.exe', ['/d', '/c', 'pnpm.cmd', '--version'], {
    encoding: 'utf8',
    windowsHide: true,
  })
  const version = java.stderr?.match(/version "(\d+)/)?.[1]
  console.log(
    root,
    process.version,
    'pnpm',
    pn.stdout?.trim(),
    'Java',
    version,
    c.profile,
    c.projectId,
    c.ports.join(','),
  )
  requireOk(
    /^v22\.(2[0-9]|[3-9]\d)\./.test(process.version) &&
      pn.stdout?.trim() === '11.1.3' &&
      Number(version) >= 21,
    'Cần Node 22.20+, pnpm 11.1.3, Java 21+.',
  )
  for (const f of [
    'node_modules/firebase-tools/lib/bin/firebase.js',
    'node_modules/vite/package.json',
    'node_modules/firebase-admin/package.json',
    'pnpm-lock.yaml',
    'apps/functions/src/standalone.ts',
    'apps/web/index.html',
  ])
    requireOk(fs.existsSync(abs(f)), 'Thiếu ' + f + '. Kiểm tra cài đặt.')
  requireOk(
    fs.existsSync(abs('.local/mln131/bank.json')) &&
      sha(fs.readFileSync(abs('.local/mln131/bank.json'))) ===
        'ffb8d54cccf8e8544ab5d616cded37e2f7604249457448f5be03522502c26e48',
    'Thiếu hoặc sai ngân hàng riêng .local/mln131/bank.json',
  )
  for (const jar of [
    'cloud-firestore-emulator-v1.20.2',
    'cloud-storage-rules-runtime-v1.1.3',
    'firebase-database-emulator-v4.11.2',
  ])
    requireOk(
      fs.existsSync(abs('.local/emulators/' + jar + '.jar')),
      'Thiếu bộ mô phỏng riêng ' + jar + '.jar',
    )
  if (fs.existsSync(c.priv)) readPrivate(c)
  if (fs.existsSync(c.current)) verified(c, get(c.current).id)
}
async function prepare(c) {
  requireOk(await stopped(c), 'Cần dừng trước khi chuẩn bị.')
  preflight(c)
  provision(c)
  let id
  try {
    id = built()
  } catch {
    for (const p of ['test', 'local', 'hybrid-local'])
      requireOk(!(await control(cfg(p))), 'Dừng các bản V2.3 trước khi dựng.')
    pnpm('build:service', c)
    pnpm('build', c)
    const b = fingerprint()
    write(base + '/runtime/build.json', b)
    id = b.buildId
  }
  console.log('PREPARED', c.profile, id)
}
async function staff(c, r) {
  console.log('Tệp riêng', c.accounts, roles.join(', '))
  if (!r) {
    await stopped(c)
    console.log('STOPPED • Chưa xác minh danh tính.')
    return
  }
  requireOk(r.state === 'READY' && !r.apiOnly && r.origin === c.origin, 'Chưa sẵn sàng.')
  await probe(c, r.buildId)
  console.log(r.projectId, r.buildId)
  let failures = 0
  for (const { role, email, password } of readPrivate(c)) {
    let cookie = ''
    const call = async (path, body) => {
      const headers = { 'X-An-Binh': '2.3', Origin: c.origin, 'Content-Type': 'application/json' }
      if (cookie) headers.Cookie = cookie
      const response = await fetch(c.origin + '/api/v1/' + path, {
        redirect: 'error',
        headers,
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000),
      })
      const result = await response.json()
      if (response.headers.getSetCookie().length)
        cookie = response.headers
          .getSetCookie()
          .map((x) => x.split(';')[0])
          .join('; ')
      const observed = roles.includes(result.data?.role) ? result.data.role : '-'
      console.log(
        role,
        path,
        response.status,
        result.code ?? 'OK',
        observed,
        /^[\da-f-]{36}$/.test(result.requestId) ? result.requestId : '-',
      )
      requireOk(
        response.ok && response.headers.get('x-build-id') === r.buildId,
        'Không xác nhận ' + path,
      )
      return result.data
    }
    try {
      const s = await call('auth/login', { email, password })
      requireOk(s.authenticated && s.projectId === c.projectId && cookie, 'Sai dự án hoặc phiên')
      requireOk((await call('me')).role === role, 'Không khớp vai trò')
    } catch (e) {
      failures++
      console.error(role, issue(e))
    } finally {
      if (cookie) await call('auth/logout', {})
    }
  }
  requireOk(!failures, 'Có vai trò chưa sẵn sàng.')
}
async function main() {
  guard()
  const c = cfg(
    action === 'hybrid:local'
      ? 'hybrid-local'
      : action === 'qa'
        ? 'test'
        : (flag('--profile') ?? 'local'),
  )
  requireOk(!args.includes('--profile') || flag('--profile'), 'Thiếu cấu hình.')
  if (['inventory', 'stop:legacy'].includes(action)) {
    const params = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', abs('tools/v23/inventory.ps1')]
    if (action === 'stop:legacy' && args.includes('--apply')) {
      requireOk(
        flag('--approved') &&
          /^artifacts\/qa\/defense-v2_3\/P00\/[\w-]+\/legacy.json$/.test(flag('--approved')),
        'Cần biên nhận mới sau khi kiểm tra và xuất.',
      )
      params.push('-Apply', '-Approved', flag('--approved'))
    }
    const out = spawnSync('powershell.exe', params, { windowsHide: true, stdio: 'inherit' })
    requireOk(out.status === 0, 'Kiểm kê thất bại.')
    return
  }
  if (action === 'doctor') {
    preflight(c)
    const r = await control(c)
    if (!r) await stopped(c)
    let state = 'PREPARE_REQUIRED'
    try {
      state = built()
    } catch {}
    console.log(
      r?.state ?? 'STOPPED',
      'build',
      state,
      'private',
      fs.existsSync(c.priv) ? 'OK' : 'PREPARE_REQUIRED',
    )
    return
  }
  if (action === 'prepare') return prepare(c)
  if (action === 'hybrid:local') {
    if (!fs.existsSync(c.priv)) await prepare(c)
    return start(c)
  }
  if (action === 'start' || action === 'api') return start(c, action === 'api')
  if (action === 'staff') return staff(c, await control(c))
  if (action === 'check:hosting') return (await import('./hosting.mjs')).check()
  if (action === 'qa') return (await import('./qa.mjs')).qa(c, prepare)
  if (action === 'restore' || action === 'migrate')
    return (await import('./migration.mjs')).run(action, c, args)
  requireOk(
    ['status', 'backup', 'stop', 'suspend-api', 'resume-api'].includes(action),
    'Lệnh chưa hỗ trợ.',
  )
  const r = await control(c, action)
  if (!r) {
    requireOk(['status', 'stop'].includes(action), 'Chưa chạy.')
    await stopped(c)
    console.log('STOPPED', c.profile, c.projectId)
    return
  }
  if (action === 'status' && r.state === 'READY') await probe(c, r.buildId, !r.apiOnly)
  if (action === 'stop')
    requireOk(r.state === 'STOPPED' && !(await busy(c)).length, 'Chưa đóng hoàn toàn.')
  console.log(JSON.stringify(r))
}
main().catch((e) => {
  console.error(issue(e))
  process.exitCode = 1
})
