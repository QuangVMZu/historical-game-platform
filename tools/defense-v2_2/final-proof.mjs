// Run from the original checkout, never from a remapped copy. Keep secret values out of diagnostics.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
const qa = 'artifacts/qa/defense-v2_2/'
const [snapshot, origin] = process.argv.slice(2)
const file = (p) => fs.readFileSync(p)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const digest = (p) => sha(file(p))
const json = (p) =>
  JSON.parse(
    file(p)
      .toString('utf8')
      .replace(/^\uFEFF/, ''),
  )
const source = json(qa + 'E09/' + snapshot + '/source.json')
const http = json(qa + 'E09/' + origin + '/origin.json')
const old = json(qa + 'E00/scope/scope.json')
const lab = '.local/defense-play22/'
assert.equal(source.dest, lab.slice(0, -1))
assert.equal(file(lab + '.qa-lab').toString(), 'demo-ht-play22')
assert.deepEqual(
  http.checks.map((c) => c.port),
  [8573, 8574],
)
assert.equal(http.services.firestore.port, 11788)
const proof = {
  at: new Date(),
  status: 'RUNNING',
  snapshot,
  origin,
  sum: source.sum,
  compared: 0,
  tweaks: 0,
  base: 0,
  leakChecks: [],
  bundle: 0,
  changes: {},
}
const save = () =>
  fs.writeFileSync(process.env.QA_DIR + '/release.json', JSON.stringify(proof, null, 2) + '\n')
save()
try {
  for (const [name, d] of Object.entries(source.hashes)) {
    if (name.startsWith('docs/') || name.endsWith('.md')) continue
    assert.equal(digest(name), d, 'Checkout changed after freeze ' + name)
    assert.equal(digest(lab + name), source.tweaks[name] ?? d, 'Lab drift ' + name)
    proof.compared++
    if (source.tweaks[name]) proof.tweaks++
  }
  for (const g of Object.values(old.assets))
    for (const [name, d] of Object.entries(g.files)) {
      assert.equal(digest(name), d)
      assert.equal(digest(lab + name), d)
      proof.base++
    }
  for (const previous of ['E02/play22-B', 'E07/api-sync-2']) {
    const src = json(qa + previous + '/source.json')
    proof.changes[previous] = Object.keys(source.hashes).filter(
      (f) => /^(apps|packages|content)\//.test(f) && source.hashes[f] !== src.hashes[f],
    )
  }
  const bank = '.local/mln131/bank.json'
  const version = json(bank)
  assert.equal(version.items.length, 45)
  assert.equal(digest(bank), old.bank.sha)
  assert.equal(digest(lab + bank), old.bank.sha)
  assert.equal(version.digest, old.bank.source)
  proof.bank = old.bank
  const spec = 'MASTER_PROMPT_V2_2_TRIET_HOC_AN_BINH_EN.md'
  assert.ok(!fs.existsSync(lab + spec))
  const passwords = ['play22', 'api22', 'play21'].flatMap((n) =>
    json('.local/defense-' + n + '/.local/accounts.json').map((a) => a.password),
  )
  assert.ok(passwords.every((p) => typeof p === 'string' && p.length > 7))
  const privateStrings = [
    ...passwords,
    'END-HSG-EDU-022',
    ...version.items.flatMap((i) => [i.explanation, i.prompt]),
  ]
  assert.ok(privateStrings.every((x) => typeof x === 'string' && x.length > 7))
  const scan = (b, name) => {
    if (privateStrings.some((v) => b.includes(v))) throw Error('Private content detected in ' + name)
  }
  const files = Object.keys(http.served)
  for (const name of files) {
    assert.ok(!/(\.map$|\.xlsx$|account[s]?\.json$|bank\.json$|MASTER_PROMPT)/i.test(name))
    const buf = file(lab + name)
    assert.equal(sha(buf), http.served[name])
    if (/\.(html|js|css|json|svg|txt|xml|mjs|csv)$/i.test(name)) scan(buf, name)
    proof.bundle++
  }
  proof.dist = sha(JSON.stringify(Object.entries(http.served).sort()))
  proof.index = http.served['apps/web/dist/index.html']
  proof.functions = digest(lab + 'apps/functions/lib/index.js')
  proof.lock = digest(lab + 'pnpm-lock.yaml')
  assert.equal(proof.lock, digest('pnpm-lock.yaml'))
  for (const port of [8573, 8574]) {
    for (const [label, f] of [
      ['bank', lab + bank],
      ['staff', lab + '.local/accounts.json'],
      ['spec', spec],
      ['private', bank],
    ]) {
      const uri = '/@fs/' + path.resolve(f).replaceAll('\\', '/')
      const res = await fetch('http://127.0.0.1:' + port + uri, {
        headers: { Accept: 'application/json' },
      })
      const b = Buffer.from(await res.arrayBuffer())
      scan(b, label)
      assert.ok(
        [403, 404].includes(res.status) || sha(b) === http.checks.find((c) => c.port === port).html,
      )
      proof.leakChecks.push({ port, label, status: res.status, bytes: b.length, noPrivateData: true })
    }
  }
  const oldHTML = await fetch('http://127.0.0.1:7974/')
  assert.ok(oldHTML.ok)
  const prior = json(qa + 'E00/origin21/origin.json')
  assert.equal(sha(Buffer.from(await oldHTML.arrayBuffer())), prior.served['apps/web/dist/index.html'])
  proof.play21Unchanged = true
  proof.status = 'PASS'
  console.log(proof.status, proof.sum, proof.compared, proof.base, proof.bundle, proof.leakChecks.length)
} catch (error) {
  proof.status = 'FAIL'
  throw error
} finally {
  save()
}
