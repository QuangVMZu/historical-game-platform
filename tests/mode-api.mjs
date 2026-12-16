import { call, identity, settings, saveRun, uuid, requests } from './room-client.mjs'
import { items } from './quiz-helper.mjs'
import assert from 'node:assert/strict'
const [h, a, b] = await Promise.all([identity('host'), identity(), identity()])
const summaries = []
let mode
try {
  for (const game of ['team', 'coop', 'survival', 'tournament', 'rush']) {
    mode = game
    const req = (actor, path, body, expected = 200, key = uuid(), label = 'view') =>
      call(actor, path, body, expected, key, game + '-' + label)
    const config = {
      ...settings,
      game,
      ...(game === 'tournament' ? { rounds: 2 } : {}),
      ...(game === 'survival' ? { waves: 4 } : {}),
    }
    await req(a, '/rooms', config, 403, uuid(), 'create-role')
    await req(h, '/rooms', { ...config, waves: 7 }, 400, uuid(), 'cap')
    const key = uuid(),
      create = () => req(h, '/rooms', config, 200, key, 'create')
    let r = (await create()).room
    assert.equal((await create()).room.id, r.id)
    if (game === 'tournament') {
      const query = { op: 'rooms', scope: 'own', term: 'Giải liên chương', page: 0, filter: 'live' }
      const list = await req(h, '/desk', query, 200, uuid(), 'list')
      assert.ok(list.rooms.some((row) => row.id === r.id && row.game === query.term))
      await req(a, '/desk', query, 403, uuid(), 'list-role')
    }
    const actors = game === 'team' || game === 'coop' ? [a, b] : [a]
    const room = () => '/rooms/' + r.id
    const cmd = (u, type, other = {}, expected = 200, k = uuid()) =>
      req(u, room() + '/commands', { type, revision: r.revision, ...other }, expected, k, type)
    for (const u of actors)
      r = (await req(u, '/rooms/join', { code: r.code, watch: false }, 200, uuid(), 'join')).room
    if (game === 'team') {
      const pid = r.roster[0].id
      await cmd(b, 'ASSIGN', { pid, team: 'B' }, 403)
      await cmd(h, 'ASSIGN', { pid, team: 'C' }, 400)
      const k = uuid()
      const changed = await cmd(h, 'ASSIGN', { pid, team: 'B' }, 200, k)
      assert.equal(
        (await cmd(h, 'ASSIGN', { pid, team: 'B' }, 200, k)).room.revision,
        changed.room.revision,
      )
      await cmd(h, 'ASSIGN', { pid, team: 'A' }, 409, k)
      await cmd(h, 'ASSIGN', { pid, team: 'A' }, 409)
      r = changed.room
    }
    const ready = async () => {
      for (const actor of actors)
        r = (
          await req(actor, room() + '/commands', { type: 'READY', ready: true }, 200, uuid(), 'ready')
        ).room
    }
    await ready()
    if (game === 'team') {
      await cmd(h, 'START', {}, 409)
      r = (await cmd(h, 'ASSIGN', { pid: r.roster[1].id, team: 'A' })).room
      await ready()
    }
    const loops = game === 'tournament' ? 2 : 1
    for (let i = 0; i < loops; i++) {
      const base = r.version
      const started = await cmd(h, 'START')
      r = started.room
      await cmd(h, 'ASSIGN', { pid: r.roster[0].id, team: 'A' }, 409)
      if (process.env.COMBAT_API && game === 'tournament') {
        await req(b, room(), null, 404, uuid(), 'view')
        await cmd(a, 'START', {}, 403)
      }
      const view = await req(a, room())
      const path = '/sessions/' + view.sessionId
      const s = await req(a, path)
      assert.equal(s.learning.version, base)
      if (game === 'survival') assert.equal(s.state.waves, 4)
      await req(a, path + '/replay', undefined, 409, uuid(), 'open-replay')
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, r.starts - Date.now() + 30)))
      r = (await req(h, room())).room
      if (game === 'rush') {
        let q = s.learning.current
        const seen = new Set()
        for (let revision = 0; revision < 3; revision++) {
          seen.add(q.id)
          const answer = items.find((x) => x.id === q.id).rubric.answers
          const response = ['fill', 'short'].includes(q.type)
            ? answer[0]
            : answer.map((x) => q.options.find((o) => o.label === x).id)
          const body = { revision, submit: { attemptId: q.attemptId, response } }
          const k = uuid()
          const next = await req(a, path + '/events', body, 200, k, 'rush-answer')
          assert.equal(next.learning.history.at(-1).solution, 'Đã ghi nhận')
          assert.equal(
            (await req(a, path + '/events', body, 200, k, 'rush-retry')).revision,
            next.revision,
          )
          await req(
            a,
            path + '/events',
            body,
            409,
            uuid(),
            revision === 2 ? 'duplicate-finish' : 'duplicate',
          )
          q = next.learning.current
          if (revision === 2) assert.equal(next.learning.score.total, 10000)
        }
        assert.equal(seen.size, 3)
        await req(a, path + '/replay', undefined, 409, uuid(), 'before-reveal')
      } else
        await req(
          a,
          path + '/events',
          { revision: 0, command: { type: 'START_SEGMENT' } },
          200,
          uuid(),
          'segment',
        )
      if (process.env.COMBAT_API && game === 'tournament') await cmd(a, 'END', {}, 403)
      const end = await cmd(h, 'END')
      r = end.room
      const tape = await req(a, path + '/replay', undefined, 200, uuid(), 'playback')
      assert.doesNotMatch(JSON.stringify(tape), /attemptId|response|answer|explanation|solution|prompt/)
      await req(b, path + '/replay', undefined, 404, uuid(), 'foreign')
      const report = await req(
        h,
        '/desk',
        { op: 'report', id: r.id, format: 'view' },
        200,
        uuid(),
        'report',
      )
      if (process.env.COMBAT_API) {
        await req(a, '/desk', { op: 'report', id: r.id, format: 'view' }, 403, uuid(), 'report')
        if (game === 'rush') {
          const final = await req(a, path, null, 200, uuid(), 'results')
          const board = await req(a, room(), null, 200, uuid(), 'standings')
          assert.equal(final.state.phase, 'WON')
          assert.equal(final.learning.score.total, 10000)
          assert.equal(report.report.rows[0].score, 10000)
          assert.equal(board.rows.length, 1)
          assert.equal(board.rows[0].score.total, 10000)
          await req(b, path, null, 404, uuid(), 'results')
          await req(b, room(), null, 404, uuid(), 'standings')
        }
      }
      assert.equal(report.report.rows.length, actors.length)
      if (['team', 'coop', 'tournament'].includes(game)) {
        assert.deepEqual(report.report.aggregate, end.aggregate)
        assert.ok(end.aggregate.every((x) => x.value === 0))
      }
      summaries.push({
        game,
        version: r.version,
        phase: r.state,
        aggregate: end.aggregate,
        score: tape.score.total,
      })
      if (i + 1 < loops) {
        await cmd(h, 'ARCHIVE', {}, 409)
        await cmd(a, 'NEXT', {}, 403)
        const k = uuid(),
          next = (await cmd(h, 'NEXT', {}, 200, k)).room
        assert.equal((await cmd(h, 'NEXT', {}, 200, k)).room.next, next.next)
        await cmd(h, 'NEXT', {}, 409)
        r = (await req(h, '/rooms/' + next.next)).room
        assert.equal(r.version, base)
        assert.equal(r.history.length, 1)
        await cmd(h, 'UNLOCK', {}, 409)
        await cmd(h, 'KICK', { pid: r.roster[0].id }, 409)
      } else {
        await cmd(h, 'NEXT', {}, 409)
        await cmd(h, 'ARCHIVE')
      }
    }
  }
  const preset = {
    mode: 'practice',
    difficulty: 'easy',
    chapter: 0,
    pace: 'short',
    template: 'chuong-1',
  }
  await call(a, '/sessions', { ...preset, template: 'missing' }, 400, uuid(), 'unknown-template')
  await call(a, '/sessions', { ...preset, mode: 'campaign' }, 400, uuid(), 'custom-is-unranked')
  const start = await call(a, '/sessions', preset, 200, uuid(), 'template')
  assert.ok(start.learning.template)
  await call(
    a,
    '/sessions/' + start.id + '/events',
    { revision: 0, command: { type: 'ABANDON' } },
    200,
    uuid(),
    'custom-end',
  )
  await call(a, '/sessions/' + start.id + '/replay', undefined, 200, uuid(), 'custom-review')
  console.log('PASS', requests.length, 'mode observations', summaries.length, 'rounds')
} finally {
  saveRun('modes-api', { mode, summaries })
}
