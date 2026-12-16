import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { performance } from 'node:perf_hooks'
import { randomUUID } from 'node:crypto'
import { compile } from '../../scripts/online/domain.mjs'
import { start, api } from '../../apps/online/server.mjs'
import { random, Staff } from '../../apps/online/store.mjs'
import assert from 'node:assert/strict'
export const room = {
  type: 'CREATE',
  title: 'Lớp thử An Bình',
  chapter: 0,
  linked: true,
  capacity: 45,
  allowSpectators: true,
}
export const base = '/api/v1/rooms/defense'
export const view = (id) => ({ type: 'VIEW', id })
export const manage = (v, type) => ({ type, id: v.room.id, revision: v.room.revision })
export function synthetic() {
  return {
    version: 'mln131-an-binh-ch5-r1',
    name: 'Kiểm thử',
    items: Array.from({ length: 45 }, (_, i) => {
      const multi = i >= 38
      return {
        id: 'QA' + i,
        revision: 1,
        pool: 'solo',
        campaign: Math.floor(i / 15),
        wave: Math.floor(i / 3) % 5,
        tier: i % 3,
        profile: 'an-binh',
        gameDifficulty: ['Dễ', 'Vừa', 'Khó'][i % 3],
        originalCognitiveLevel: 'Mẫu',
        typeLabel: multi ? 'Chọn nhiều' : 'Đơn chọn',
        topic: 'Dữ liệu thử',
        prompt: 'Kiểm thử mô phỏng ' + i,
        options: ['AA', 'BB', 'CC', 'DD'],
        source: 'Mô phỏng',
        sourceRef: 'mln131-t0',
        correct: 0,
        correctIndices: multi ? [0, 2] : [0],
        explanation: 'Giải thích mô phỏng ' + i,
      }
    }),
  }
}
export async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'ab-qa-')),
    bank = join(dir, 'input.json')
  writeFileSync(bank, JSON.stringify(synthetic()))
  const d = await compile('.local/online/qa-' + random() + '.cjs')
  const credentials = { email: 'qa@example.test', password: random() }
  const staff = new Staff(dir)
  const t = performance.now()
  await staff.change('add', credentials.email, credentials.password, 'host')
  console.log('Argon2id ms', Math.round(performance.now() - t))
  staff.close()
  const c = {
    port: 0,
    controlPort: 0,
    origin: 'https://127.0.0.1:9075',
    proof: random(),
    session: random(),
    control: random(),
    dir,
    bank,
    diagnose: (e) => console.error(e.stack.split('\n').slice(1, 4)),
  }
  let server = await start(d, c)
  const metrics = []
  async function call(p, body, expected = 200, path = base, key = randomUUID(), extra = {}) {
    const t = performance.now()
    const headers = {
      'x-an-binh-origin': c.proof,
      'x-an-binh': api,
      origin: c.origin,
      'content-type': 'application/json',
      'idempotency-key': key,
      ...(p.cookie ? { cookie: p.cookie } : {}),
      ...extra,
    }
    const res = await fetch('http://127.0.0.1:' + server.port + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
      redirect: 'error',
    })
    const b = await res.text()
    metrics.push({
      op: body?.type || path,
      status: res.status,
      ms: performance.now() - t,
      bytes: Buffer.byteLength(b) + Buffer.byteLength(JSON.stringify(body) || ''),
    })
    assert.equal(
      res.status,
      expected,
      (body?.type ?? path) + ' HTTP ' + res.status + ' expected ' + expected,
    )
    assert.match(res.headers.get('cache-control'), /no-store/)
    const cookie = res.headers.get('set-cookie')
    if (cookie) {
      assert.match(cookie, /Secure; HttpOnly; SameSite=Lax/)
      p.cookie = cookie.split(';')[0]
    }
    return JSON.parse(b).data
  }
  async function auth(role = 'guest') {
    const p = {}
    await call(
      p,
      role === 'guest' ? {} : credentials,
      200,
      '/api/v1/auth/' + (role === 'guest' ? 'guest' : 'login'),
    )
    return p
  }
  return {
    dir,
    c,
    d,
    metrics,
    call,
    auth,
    credentials,
    get server() {
      return server
    },
    restart: async () => {
      await server.stop()
      server = await start(d, c)
    },
    close: async () => {
      await server.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
export function answer(v, index = 0) {
  const q = v.play.question
  return {
    type: 'ANSWER',
    id: v.room.id,
    wave: v.play.battle.wave,
    revision: v.play.revision,
    prompt: q.id,
    option: q.options[index].id,
  }
}
