import { fork, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { abs, requireOk, environment } from './config.mjs'
import { stopped, control, probe } from './runner.mjs'

export async function qa(c, prepare) {
  requireOk(c.profile === 'test' && (await stopped(c)), 'Cần môi trường test đang dừng.')
  await prepare(c)
  const child = fork(abs('scripts/v23/cli.mjs'), ['start', '--profile', 'test'], {
    windowsHide: true,
    stdio: 'inherit',
  })
  let cancelled = false,
    exited = false
  child.once('exit', () => {
    exited = true
  })
  process.on('SIGINT', () => {
    cancelled = true
  })
  try {
    let r
    for (let i = 0; i < 240 && !exited && !cancelled; i++) {
      await sleep(500)
      r = await control(c)
      if (r?.state === 'READY') break
    }
    requireOk(
      !cancelled && r?.state === 'READY' && r.pid === child.pid,
      'Không kiểm soát được máy chủ thử.',
    )
    await probe(c, r.buildId)
    for (const args of [['scripts/v23/cli.mjs', 'staff', '--profile', 'test'], ['tests/rules.mjs']]) {
      requireOk(!cancelled, 'Đã hủy thử nghiệm.')
      const result = await new Promise((ok, bad) =>
        spawn(process.execPath, args, {
          env: { ...environment(c), QA_DIR: c.priv + '/qa-' + Date.now() },
          windowsHide: true,
          stdio: 'inherit',
          timeout: 90000,
        })
          .once('error', bad)
          .once('close', ok),
      )
      requireOk(result === 0, 'Thử nghiệm không đạt.')
    }
    console.log('PASS • test • 5 tài khoản và luật SDK')
  } finally {
    const r = await control(c)
    if (r?.pid === child.pid) await control(c, 'stop')
    requireOk(await stopped(c), 'Chưa dừng được môi trường test.')
  }
}
