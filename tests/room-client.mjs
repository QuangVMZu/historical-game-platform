import fs from 'node:fs'
import assert from 'node:assert/strict'
import { routes } from '../packages/contracts/src/index.ts'
export const base =
  process.env.ROOM_PROXY === 'preview'
    ? 'http://127.0.0.1:4173/api/v1'
    : 'http://127.0.0.1:5001/demo-hanh-trinh/us-central1/api/api/v1'
export const requests = []
export const settings = {
  title: 'Nhóm lịch sử',
  capacity: 50,
  chapter: 0,
  difficulty: 'easy',
  pace: 'short',
  allowSpectators: true,
}
export const uuid = () => crypto.randomUUID()
export async function identity(role = 'guest') {
  const account = JSON.parse(fs.readFileSync('.local/accounts.json')).find((a) => a.role === role)
  const sign = account ? 'signInWithPassword' : 'signUp'
  const data = await fetch(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:' + sign + '?key=local-emulator',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        account
          ? { email: account.email, password: account.password, returnSecureToken: true }
          : { returnSecureToken: true },
      ),
    },
  )
  assert.equal(data.status, 200)
  const { idToken, localId } = await data.json()
  assert.ok(idToken && localId)
  return { jwt: idToken, uid: localId, role }
}
export async function call(actor, path, body, expected = 200, key = uuid(), caseId = 'normal') {
  const start = performance.now(),
    method = body ? 'POST' : 'GET'
  const route = routes.find(
    (r) =>
      r.method === method &&
      new RegExp('^' + r.path.replace('{id}', '[A-Za-z0-9]{20}') + '$').test(path.split('?')[0]),
  )
  const headers = {
    ...(actor ? { Authorization: 'Bearer ' + actor.jwt } : {}),
    ...(key ? { 'Idempotency-Key': key } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}),
  }
  const response = await fetch(base + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  const payload = await response.json(),
    elapsed = performance.now() - start
  const record = {
    method,
    path,
    caseId,
    at: new Date().toISOString(),
    actor: actor?.role || 'none',
    operation: route?.id,
    intent:
      body?.type ||
      body?.command?.type ||
      body?.op ||
      (body?.checkpoint ? 'checkpoint' : body?.submit ? 'submit' : undefined),
    variant: body?.action ?? body?.scope ?? body?.format,
    family: body?.group,
    format: body?.format,
    mode: body?.game,
    schema: response.status === 200 ? 'correlated result' : 'correlated domain error',
    expected,
    status: response.status,
    requestId: response.headers.get('x-request-id'),
    elapsed,
    headers: Object.keys(headers),
    body: body ? Object.keys(body) : [],
    responseKeys: Object.keys(payload.data || payload),
  }
  if (payload.data?.room)
    record.room = {
      state: payload.data.room.state,
      revision: payload.data.room.revision,
      count: payload.data.room.roster.length,
      owner: payload.data.owner,
      scores: payload.data.rows?.map((row) => row.score?.total),
    }
  if (payload.data?.state)
    record.session = {
      phase: payload.data.state.phase,
      revision: payload.data.revision,
      round: payload.data.state.round,
      tick: payload.data.state.tick,
      score: payload.data.learning?.score?.total,
    }
  requests.push(record)
  assert.ok([expected].flat().includes(response.status), JSON.stringify(record))
  assert.equal(record.requestId, payload.requestId)
  assert.doesNotMatch(
    JSON.stringify(payload, function (key, value) {
      // A reciprocal event can carry a public actor snapshot, never an auth credential.
      if (key !== 'token' || path !== '/defense' || typeof this.resolveTick !== 'number') return value
      assert.ok(value && Number.isInteger(value.id) && Number.isFinite(value.progress))
      assert.match(value.instanceId, /^[A-Za-z0-9_-]+-E\d+$/)
      assert.match(value.family, /^(FOOT|SCOUT|WHEEL|TRACK|AIR)$/)
      for (const [k, v] of Object.entries(value)) {
        if (k === 'instanceId' || k === 'family') continue
        assert.ok(
          (k === 'sky' && typeof v === 'boolean') ||
            (/^(id|path|progress|hp|maxHp|start|duration|leak|armor|nextAction)$/.test(k) &&
              Number.isFinite(v)),
        )
      }
      return undefined
    }),
    /"(?:uid|email|verifier|salt|phrase|password|rubric|secret|token|stack|banned|members)"/i,
  )
  if (response.status !== 200) {
    assert.equal(payload.code, 'HT_' + response.status)
    return null
  }
  if (path.startsWith('/rooms')) {
    assert.equal(typeof payload.data.owner, 'boolean')
    assert.ok(Number.isInteger(payload.data.room.revision))
    assert.ok(Array.isArray(payload.data.room.roster))
  }
  return payload.data
}
export const saveRun = (path, details) => {
  const dir = process.env.QA_DIR || '.local/qa'
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(dir + '/' + path + '.json', JSON.stringify({ details, requests }, null, 2))
}
