import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import assert from 'node:assert/strict'
const read = (p) => fs.readFileSync(p, 'utf8')
const hash = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const walk = (dir) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((f) =>
      /^(node_modules|dist|lib|\.local|\.git|coverage-tmp)$/.test(f.name)
        ? []
        : f.isDirectory()
          ? walk(dir + '/' + f.name)
          : [dir + '/' + f.name],
    )
const [id, mode] = process.argv.slice(2)
const docs = walk('docs').filter((p) => p.endsWith('.md'))
let links = 0
for (const f of docs)
  for (const [, u] of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:https?:|#)/.test(u)) continue
    assert(fs.existsSync(resolve(dirname(f), u.split('#')[0])), f + ' => ' + u)
    links++
  }
const base = 'artifacts/qa/'
function verify(folder) {
  const entries = JSON.parse(read(folder + '/evidence-index.json'))
  assert(entries.length)
  for (const row of entries) assert.equal(hash(row.path), row.sha256, row.path)
  for (const line of read(folder + '/SHA256SUMS.txt')
    .trim()
    .split('\n')) {
    const [sha, p] = line.split('  ')
    assert.equal(hash(p), sha, p)
  }
  console.log('Verified', entries.length, 'files in', folder, links, 'document links')
}
if (!id) {
  for (const dir of fs.readdirSync(base))
    if (fs.existsSync(base + dir + '/SHA256SUMS.txt')) verify(base + dir)
} else {
  const folder = base + 'sprint-' + id
  if (mode === 'index') {
    const meta = fs.existsSync(folder + '/metadata.json')
      ? JSON.parse(read(folder + '/metadata.json'))
      : {}
    const files = walk(folder)
      .filter((p) => !/(evidence-index.json|SHA256SUMS.txt)$/.test(p))
      .sort()
    const sources =
      id === '00'
        ? [
            ...docs.filter((p) => !p.includes('/reports/')),
            'MASTER_WEB_GAME_IMPLEMENTATION_PROMPT_EN.md',
          ]
        : [
            ...['apps', 'packages', 'tests', 'scripts', 'content']
              .filter((p) => fs.existsSync(p))
              .flatMap(walk),
            ...fs.readdirSync('.').filter((p) => /\.(json|yaml|ts|rules|mjs)$/.test(p)),
          ].sort()
    const snapshot = createHash('sha256')
      .update(sources.map((p) => p + ' ' + hash(p)).join('\n'))
      .digest('hex')
    const index = files.map((p, i) => {
      const name = p.slice(folder.length + 1)
      const test =
        id === '00'
          ? { 'checks.json': 'DISC-QA', 'reference.json': 'DISC-REF', 'initial.json': 'DISC-SPEC' }[
              name
            ] || 'DISC-ENV'
          : name
      return {
        evidenceId: 'E' + id + '-' + (i + 1),
        sprintId: id,
        requirementIds: id === '00' ? ['US-00'] : meta.requirements,
        testCaseId: test,
        path: p,
        scenario: name,
        actualResult: 'Captured, see file and acceptance report',
        captureTime: fs.statSync(p).mtime.toISOString(),
        browserDeviceViewport:
          name === 'reference.json' ? JSON.parse(read(p)).browser + ' 1440x900' : 'Windows 11 / CLI',
        sourceSnapshot: snapshot,
        commandRunId: meta.run || 'DISC-001',
        redaction: 'No credentials intended',
        sha256: hash(p),
        ...meta[name],
      }
    })
    const idx = folder + '/evidence-index.json'
    fs.writeFileSync(idx, JSON.stringify(index, null, 2))
    fs.writeFileSync(
      folder + '/SHA256SUMS.txt',
      [...files, idx].map((p) => hash(p) + '  ' + p).join('\n') + '\n',
    )
    console.log(snapshot)
  }
  verify(folder)
}
