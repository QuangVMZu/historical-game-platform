import fs from 'node:fs'
import { createRequire } from 'node:module'
import { abs, cfg, get, issue, readPrivate } from './config.mjs'
const [profile, role, id] = process.argv.slice(2)
const c = cfg(profile),
  load = createRequire(import.meta.url)
let service,
  closing = false,
  ready = false
async function stop() {
  if (closing) return
  closing = true
  if (role === 'firebase' || role === 'reader') {
    if (ready) process.emit('SIGINT', 'SIGINT')
    else {
      const tick = setInterval(() => {
        if (ready) {
          clearInterval(tick)
          process.emit('SIGINT', 'SIGINT')
        }
      }, 200)
      tick.unref()
    }
    return
  }
  if (service) {
    await service.close()
    process.exit(0)
  }
}
process.on('disconnect', stop)
process.on('message', (v) => {
  if (v === 'stop') void stop()
})
process.on('SIGINT', () => {})
function up() {
  ready = true
  if (process.connected) process.send({ ready: true })
  if (closing && service) service.close().then(() => process.exit(0))
}
try {
  if (role === 'firebase' || role === 'reader') {
    const command = abs('node_modules/firebase-tools/lib/bin/firebase.js')
    process.argv = [
      process.execPath,
      command,
      'emulators:start',
      '--only',
      'auth,firestore,database,storage',
      '--config',
      c.runtime + '/firebase.json',
      '--project',
      c.projectId,
      '--non-interactive',
    ]
    if (fs.existsSync(c.current)) process.argv.push('--import', c.priv + '/' + get(c.current).id)
    const write = process.stdout.write
    process.stdout.write = function (chunk, ...rest) {
      const result = write.call(this, chunk, ...rest)
      if (!ready && String(chunk).includes('All emulators ready')) setImmediate(up)
      return result
    }
    if (role === 'reader') {
      const staging = c.priv + '/reader-' + id
      if (!/^\d{13}$/.test(id)) throw Error()
      process.argv = [
        process.execPath,
        command,
        'emulators:start',
        '--only',
        'firestore',
        '--config',
        staging + '/firebase.json',
        '--project',
        'demo-ht-migration23',
        '--non-interactive',
        '--import',
        staging + '/source',
      ]
    }
    load(command)
  } else {
    if (role === 'api') {
      readPrivate(c)
      Object.assign(process.env, c.endpoints, { FUNCTIONS_EMULATOR: 'true' })
      const { startService } = load(abs('apps/functions/lib/standalone.js'))
      service = await startService({
        ...c,
        buildId: id,
        sessionKey: fs.readFileSync(c.material, 'utf8'),
      })
    } else if (role === 'web') service = await (await import('./adapter.mjs')).adapter(c, id)
    else throw Error()
    up()
  }
} catch (e) {
  console.error(issue(e))
  process.exit(1)
}
