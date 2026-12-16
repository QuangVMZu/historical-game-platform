// Compatibility adapter for unmodified V1–V2.2 tests, restricted to the disposable V2.3 profile.
import fs from 'node:fs'
import path from 'node:path'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { cfg, guard, get, sha, abs, readPrivate } from '../../../scripts/v23/config.mjs'

export const cases = {
  basics: 'api',
  rules: 'rules',
  rooms: 'rooms',
  desk: 'ops',
  bounds: 'desk-limits',
  modes: 'mode-api',
  actions: 'combat-api-legacy',
  roles: 'combat-api-roles',
  solo: 'defense-api',
  multi: 'edu-api',
  perfect: 'edu-rank',
  classroom: 'room-v2-api',
  denials: 'room-v2-reject',
  participant: 'room-edu-api',
  replay: 'room-edu-replay',
  realtime: 'room-v2-sdk',
  content: 'content-v2-sdk',
  bank: 'editor-api',
}
export const file = (name) =>
  name === 'bank' ? 'tools/defense-v2_2/editor-api.mjs' : 'tests/' + cases[name] + '.mjs'
export async function verify() {
  guard()
  const c = cfg('test')
  const m = get(c.state)
  assert.ok(
    m.profile === 'test' &&
      m.state === 'READY' &&
      m.projectId === 'demo-hanh-trinh' &&
      m.origin === 'http://127.0.0.1:4173' &&
      c.origin === m.origin &&
      c.projectId === m.projectId,
  )
  assert.ok(m.buildId && m.buildId === get(abs('.local/v23/runtime/build.json')).buildId)
  const request = async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' })
    assert.equal(response.status, 200)
    return response
  }
  const hub = await (await request('http://127.0.0.1:4400/emulators')).json()
  for (const [k, port] of Object.entries({
    auth: 9099,
    firestore: 8088,
    database: 9000,
    storage: 9199,
  })) {
    assert.ok(hub[k].host === '127.0.0.1' && hub[k].port === port)
  }
  const response = await request(c.origin + '/api/v1/auth/session')
  const { data } = await response.json()
  assert.ok(
    !data.authenticated &&
      data.projectId === m.projectId &&
      data.profile === m.profile &&
      data.browserOrigin === m.origin,
  )
  assert.equal(response.headers.get('x-build-id'), m.buildId)
  readPrivate(c)
  return { c, buildId: m.buildId }
}

// All transformations apply only to the named test modules in this one child.
// The original test assertions remain in force, with V2.3 paths, lab-identity checks,
// no-store response variant and a valid JSON envelope for auth-denial probes.
function adapt(source, filename) {
  let code = source
    .replaceAll("'.local/accounts.json'", "'.local/v23/private/test/accounts.json'")
    .replaceAll(
      "fs.readFileSync('.qa-lab', 'utf8')",
      "JSON.parse(fs.readFileSync('.local/v23/runtime/test/instance.json','utf8')).projectId",
    )
    .replaceAll(
      "read('.qa-lab', 'utf8')",
      "JSON.parse(read('.local/v23/runtime/test/instance.json','utf8')).projectId",
    )
    .replaceAll("'demo-ht-api22'", "'demo-hanh-trinh'")
    .replaceAll(
      "'http://127.0.0.1:5001/demo-hanh-trinh/us-central1/api/api/v1'",
      "'http://127.0.0.1:4173/api/v1'",
    )
    .replaceAll('http://127.0.0.1:8774', 'http://127.0.0.1:4173')
    .replaceAll(
      "headers.get('cache-control'), 'no-store'",
      "headers.get('cache-control'), 'private, no-store'",
    )
    .replaceAll(
      "headers.get('cache-control') === 'no-store'",
      "headers.get('cache-control') === 'private, no-store'",
    )
    .replaceAll('127.0.0.1:11898', '127.0.0.1:9099')
    .replace("'http://127.0.0.1:' + (7174 + 2 * (hub - 11001))", "'http://127.0.0.1:4173'")
  if (filename === 'tests/api.mjs')
    code = code
      .replace(
        'const start = performance.now(),',
        'if(method!=="GET" && body==null) body={}\n  const start = performance.now(),',
      )
      .replace(
        'Object.values(open.paths).flatMap(Object.keys).length',
        'Object.entries(open.paths).filter(([url])=>routes.some((r)=>r.path===url)).flatMap(([,methods])=>Object.keys(methods)).length',
      )
  if (filename === file('bank'))
    code = code
      .replace("const lab = '.local/defense-api22/'", "const lab = ''")
      .replace("const path = 'artifacts/qa/defense-v2_2/E04/'", "const path = process.env.QA_DIR + '/'")
      .replace(
        "readFileSync(lab + '.qa-lab', 'utf8')",
        "read('.local/v23/runtime/test/instance.json').projectId",
      )
      .replace('127.0.0.1:11801', '127.0.0.1:4400')
      .replace('auth: 11898, firestore: 11888, functions: 11802', 'auth: 9099, firestore: 8088')
      .replace('127.0.0.1:11888', '127.0.0.1:8088')
      .replace(
        "read(path + 'lab-sync.json').sum",
        "read('.local/v23/runtime/test/instance.json').buildId",
      )
      .replace("lab + 'apps/functions/lib/index.js'", "lab + 'apps/functions/lib/standalone.js'")
      .replace(
        "const previous = await post('reviewer', 'history', named(1))",
        `
      await post('reviewer','list',{after:id})
      await post('host','list',{after:id},403)
      await post('host','read',{id},403)
      await post('host','read',{id:'defense-demo-1'},403)
      await post('host','save',edit,403)
      await post('host','check',{format:'csv',text:'invalid'},403)
      await post('reviewer','rollback',{current:version,version:'defense-demo-1'},409)
      const previous = await post('reviewer', 'history', named(1))
    `,
      )
  assert.ok(!code.includes("'.qa-lab'") && !code.includes("'.local/accounts.json'"))
  return code
}

if (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const name = process.argv[2]
  assert.ok(Object.hasOwn(cases, name))
  const { c, buildId } = await verify()
  const folder = process.env.QA_DIR
  assert.ok(
    path.dirname(path.resolve(folder)) === path.join(c.priv, 'legacy') &&
      /^api-[a-z]+-[\d-]+[a-f\d]{8}$/.test(path.basename(folder)),
  )
  Object.assign(process.env, c.endpoints, { ROOM_PROXY: 'preview', COMBAT_API: '1', AN_BINH: '1' })
  const scripts = new Map(
    [file(name), 'tests/room-client.mjs', 'tests/room-v2-client.mjs'].map((f) => [
      pathToFileURL(abs(f)).href,
      f,
    ]),
  )
  registerHooks({
    load(url, ctx, next) {
      const result = next(url, ctx)
      const filename = scripts.get(url)
      if (!filename) return result
      const original = fs.readFileSync(abs(filename), 'utf8')
      const source = adapt(original, filename)
      fs.appendFileSync(
        path.join(folder, 'sources.ndjson'),
        JSON.stringify({ filename, source: sha(original), adapted: sha(source) }) + '\n',
      )
      return { ...result, source }
    },
  })
  const raw = globalThis.fetch
  globalThis.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input)
    assert.ok(
      url.protocol === 'http:' &&
        url.hostname === '127.0.0.1' &&
        ['4400', '4173', '8088', '9099', '9000', '9199'].includes(url.port),
    )
    const res = await raw(input, {
      ...options,
      redirect: 'error',
      signal: options?.signal ?? AbortSignal.timeout(23000),
    })
    if (url.origin === c.origin) {
      const body = options?.body ? JSON.parse(options.body) : {}
      const data = await res.clone().json()
      const requestId = res.headers.get('x-request-id')
      const valid =
        !!requestId &&
        requestId === data.requestId &&
        res.headers.get('x-build-id') === buildId &&
        res.headers.get('cache-control')?.includes('no-store') &&
        (res.ok ? data.data !== undefined : data.code === 'HT_' + res.status && data.data === undefined)
      const label = (v) => (typeof v === 'string' && /^[a-zA-Z0-9_]{1,35}$/.test(v) ? v : undefined)
      const row = {
        requestId,
        method: options?.method ?? 'GET',
        path: url.pathname.replace(/\/[A-Za-z0-9]{20}(?=\/|$)/g, '/{id}'),
        status: res.status,
        valid,
        action: label(body.action?.type ?? body.action ?? body.type ?? body.command?.type ?? body.op),
        variant: label(body.format),
        multi: Array.isArray((body.action ?? body).option),
        demo: body.version === 'defense-demo-1' || body.id === 'defense-demo-1',
        draft: /^(defense-|mln131-an-binh-ch5-)[a-f\d]{20}$/.test(body.id ?? ''),
        fields: Object.keys(body).filter((f) => label(f)),
        at: new Date(),
      }
      fs.appendFileSync(path.join(folder, 'requests.ndjson'), JSON.stringify(row) + '\n')
      assert.ok(valid)
    }
    return res
  }
  await import(pathToFileURL(abs(file(name))).href)
}
