import assert from 'node:assert/strict'
import fs from 'node:fs'
import { identity, probe, delay } from './room-v2-client.mjs'
const { call, details, finish } = probe('class-edu-replay', 'E07')
try {
  const [host, player] = await Promise.all(['host', 'guest'].map(identity))
  const { version } = JSON.parse(fs.readFileSync('.local/mln131/bank.json', 'utf8'))
  const room = await call(host, {
    type: 'CREATE',
    title: 'Phát lại liên chương',
    linked: true,
    chapter: 0,
    capacity: 1,
    allowSpectators: false,
    version,
  })
  const { id, code } = room.room
  await call(player, { type: 'JOIN', code, nickname: 'An Bình', watch: false })
  const ready = await call(player, { type: 'READY', id, ready: true })
  const go = await call(host, { type: 'START', id, revision: ready.room.revision })
  await delay(Math.max(0, go.room.starts + 5200 - Date.now()))
  const board = await call(host, { type: 'MONITOR', id })
  assert.equal(board.teacher[0].pending, 1)
  const final = await call(host, { type: 'END', id, revision: board.room.revision })
  const replay = await call(player, { type: 'REPLAY', id })
  assert.equal(replay.digest, final.results[0].digest)
  assert.equal(replay.score, null)
  assert.equal(replay.frames.length, 0)
  const participant = await call(player, { type: 'VIEW', id })
  assert.equal(participant.play.review.length, 1)
  assert.equal(participant.results[0].digest, replay.digest)
  details.verified = {
    room: id,
    revision: final.room.resultRevision,
    digest: replay.digest,
    frames: replay.frames.length,
    unanswered: participant.results[0].unanswered,
  }
  finish()
} catch (e) {
  finish(e)
}
