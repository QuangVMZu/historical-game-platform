import fs from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
const [op, name = 'lab'] = process.argv.slice(2)
if (!['init', 'sync', 'snapshot', 'audit'].includes(op) || !/^[a-z0-9-]+$/.test(name))
  throw Error('Use init, sync or snapshot and a local suffix')
// A second clean build using identical service settings. No emulator is started here.
const mirror = ['mirror21', 'mirror21c', 'mirror21d', 'mirror21e', 'mirror21f'].includes(name)
if (mirror && op !== 'init') throw Error('Immutable clean build')
const slot = [
  'combat',
  'class21',
  'api21',
  'art21',
  'play21',
  'recovery21',
  'view21',
  'play22',
  'api22',
  'class22',
  'restore22',
].indexOf(mirror ? 'play21' : name)
if (slot < 0 || !['init', 'sync'].includes(op)) throw Error('Use init or sync and a combat lab name')
const offset = 11000 + slot * 100,
  web = 7173 + slot * 200
const project =
  'demo-ht-' +
  (name === 'recovery21' ? 'combat' : name === 'restore22' ? 'api22' : mirror ? 'play21' : name)
const dest = '.local/defense-' + name
const hash = (data) => createHash('sha256').update(data).digest('hex')
function walk(f) {
  return fs.statSync(f).isDirectory()
    ? fs
        .readdirSync(f)
        .filter((n) => !['node_modules', 'lib', 'dist', '.local', 'coverage-tmp', '.git'].includes(n))
        .flatMap((n) => walk(f + '/' + n))
    : [f]
}
const roots = [
  'apps',
  'packages',
  'scripts',
  'tests',
  'content',
  'docs',
  'tools',
  ...fs
    .readdirSync('.')
    .filter(
      (f) =>
        fs.statSync(f).isFile() &&
        !f.endsWith('.log') &&
        !/^MASTER_PROMPT|\.xlsx$/i.test(f) &&
        !/^\.env(?!\.example)/.test(f),
    ),
]
const files = roots.flatMap(walk).sort()
const hashes = {},
  tweaks = {}
const convert = op !== 'snapshot' && op !== 'audit'
const ports = {
  8088: offset + 88,
  9000: offset,
  9099: offset + 98,
  9199: offset + 99,
  4400: offset + 1,
  5001: offset + 2,
  5173: web,
  4173: web + 1,
}
if (op === 'init' || op === 'snapshot') fs.mkdirSync(dest)
if (op === 'sync' && fs.readFileSync(dest + '/.qa-lab', 'utf8') !== project)
  throw Error('Only sync a lab')
for (const f of files) {
  const raw = fs.readFileSync(f)
  hashes[f] = hash(raw)
  if (op === 'audit') continue
  let buf = raw
  if (
    convert &&
    /\.(tsx?|mjs|py|json)$/.test(f) &&
    !f.startsWith('content/') &&
    !f.startsWith('docs/') &&
    !f.startsWith('tools/defense/lab') &&
    !f.endsWith('/combat-lab.mjs')
  ) {
    let s = raw
      .toString('utf8')
      .replace(/demo-hanh-trinh(?!-qa|-load)/g, project)
      .replace(/(?<!\d)(8088|9000|9099|9199|4400|5001|5173|4173)(?!\d)/g, (m, i, n, t) =>
        m === '4400' &&
        !['scripts/local.mjs', 'firebase.json'].includes(f) &&
        !t.slice(0, n).endsWith(':')
          ? m
          : m === '9000' &&
              !/(?:port.?\s*[:=]\s*|127\.0\.0\.1:?['"]?,?\s*|localhost:|database:\s*|\\.1:|:)$/i.test(
                t.slice(Math.max(0, n - 40), n),
              )
            ? m
            : String(ports[i]),
      )
    if (f === 'apps/web/vite.config.ts')
      s = s.replace('**/.local/**', '**/defense-' + name + '/.local/**')
    if (f === 'firebase.json') {
      let config = JSON.parse(s)
      config.emulators.firestore.websocketPort = offset + 3
      config.emulators.logging = { host: '127.0.0.1', port: offset + 4 }
      s = JSON.stringify(config, null, 2)
    }
    buf = Buffer.from(s)
    if (hash(buf) !== hash(raw)) tweaks[f] = hash(buf)
  }
  const to = dest + '/' + f
  if (fs.existsSync(to) && hash(fs.readFileSync(to)) === hash(buf)) continue
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.writeFileSync(to, buf)
}
if (op === 'init') {
  fs.writeFileSync(dest + '/.qa-lab', project)
  if (!mirror) fs.cpSync('.local/emulators', dest + '/.local/emulators', { recursive: true })
}
if (['init', 'sync'].includes(op) && name.endsWith('22')) {
  const bank = '.local/mln131/bank.json'
  const target = dest + '/' + bank
  fs.mkdirSync(path.dirname(target), { recursive: true })
  if (fs.existsSync(target) && hash(fs.readFileSync(bank)) !== hash(fs.readFileSync(target)))
    throw Error('Different bank. Inspect the local assignment before copying.')
  if (!fs.existsSync(target)) fs.copyFileSync(bank, target, fs.constants.COPYFILE_EXCL)
}
const sum = hash(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(hashes).filter(([f]) => !f.startsWith('docs/') && !f.endsWith('.md')),
    ),
  ),
)
const result = {
  at: new Date(),
  op,
  dest,
  sum,
  files: files.length,
  hashes,
  tweaks,
  ports: convert ? ports : {},
}
if (process.env.PROOF) {
  fs.mkdirSync(path.dirname(process.env.PROOF), { recursive: true })
  fs.writeFileSync(process.env.PROOF, JSON.stringify(result, null, 2))
}
console.log(op, dest, sum, files.length, Object.keys(tweaks).length)
