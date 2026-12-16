import { zipSync, strToU8 } from 'fflate'
import type { Firestore } from 'firebase-admin/firestore'
import type { Report, DeskInput } from '../../../packages/contracts/src/desk'
import type { Role } from '../../../packages/contracts/src'
import { aggregate, groupName } from '../../../packages/game-rules/src/modes'
import { gameNames } from '../../../packages/contracts/src/room'
import { standings } from '../../../packages/game-rules/src/education'
import type { Stored } from './session'
import type { PrivateRoom } from './projection'
import { Failure } from './errors'
import { normalize } from './questions'
export function cell(value: string | number) {
  if (typeof value === 'number') return value
  return /^[\s\uFEFF]*[=+@-]/.test(value) ? "'" + value : value
}
type Sheet = (string | number)[][]
export function exportRows(r: Report): Sheet {
  return [
    ['Phòng', r.title, r.code, 'Phiên bản', r.version, 'Chương', r.chapter + 1],
    ['Sĩ số', r.players, 'Đạt', r.won, 'Chưa đạt', r.lost, 'Đã dừng', r.stopped],
    [
      'Hạng',
      'Biệt danh',
      'Điểm',
      'Đúng',
      'Bỏ trống',
      'Kết quả',
      'Giây hoạt động',
      'Kiến thức %',
      'Nhiệm vụ %',
    ],
    ...r.rows.map((x) => [
      x.rank,
      x.name,
      x.score,
      x.correct,
      x.missed,
      x.outcome,
      x.seconds,
      x.knowledge,
      x.objectives,
    ]),
    [],
    ['Mã câu', 'Đúng', 'Sai', 'Bỏ trống'],
    ...r.questions.map((x) => [x.id, x.correct, x.wrong, x.missed]),
    ...(r.game
      ? [
          [],
          ['Thể thức', r.game],
          ...(r.aggregate ?? []).map((a) => [a.label, a.value, a.cap, a.detail]),
        ]
      : []),
  ]
}
export const csv = (rows: Sheet) =>
  Buffer.from(
    '\uFEFF' +
      rows
        .map((row) => row.map((v) => '"' + String(cell(v)).replaceAll('"', '""') + '"').join(','))
        .join('\r\n'),
  )
function text(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
export function workbook(rows: Sheet) {
  const rels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const sheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
  const link = (name: string, target: string) =>
    strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rels}/${name}" Target="${target}"/></Relationships>`,
    )
  const data = rows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        row
          .map((v, j) => {
            const ref = String.fromCharCode(65 + j) + (i + 1)
            return typeof v === 'number'
              ? `<c r="${ref}"><v>${v}</v></c>`
              : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${text(v)}</t></is></c>`
          })
          .join('') +
        '</row>',
    )
    .join('')
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8(
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${types}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}worksheet+xml"/></Types>`,
      ),
      '_rels/.rels': link('officeDocument', 'xl/workbook.xml'),
      'xl/workbook.xml': strToU8(
        `<workbook xmlns="${sheet}" xmlns:r="${rels}"><sheets><sheet name="Kết quả" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      'xl/_rels/workbook.xml.rels': link('worksheet', 'worksheets/sheet1.xml'),
      'xl/worksheets/sheet1.xml': strToU8(
        `<worksheet xmlns="${sheet}"><cols><col min="1" max="9" width="24" customWidth="1"/></cols><sheetData>${data}</sheetData></worksheet>`,
      ),
    }),
  )
}
export async function report(
  db: Firestore,
  uid: string,
  role: Role,
  input: Extract<DeskInput, { op: 'report' }>,
): Promise<Report> {
  const p = (await db.doc('rooms/' + input.id).get()).data() as PrivateRoom | undefined
  if (!p || !(role === 'admin' || (role === 'host' && p.owner === uid))) throw new Failure(404)
  const r = p.room
  if (!['FINISHED', 'ARCHIVED', 'CANCELLED'].includes(r.state)) throw new Failure(409)
  const players = r.roster.filter((m) => !m.watch)
  const refs = Object.values(p.sessions).map((id) => db.doc('results/' + id))
  const records = refs.length ? (await db.getAll(...refs)).map((d) => d.data() as Stored) : []
  const table = standings(records.map((d) => ({ id: d.pid!, score: d.learning.score! })))
  const byQuestion = new Map<string, Report['questions'][number]>()
  let won = 0,
    lost = 0,
    stopped = 0
  const rows: Report['rows'] = []
  for (const { id, rank, score } of table) {
    const member = players.find((m) => m.id === id)!
    const name = member.name + (member.team ? ' · ' + groupName(member.team) : '')
    if (input.term && !normalize(name).includes(normalize(input.term))) continue
    const d = records.find((row) => row.pid === id)!
    const phase = d.state.phase
    if (phase === 'WON') won++
    else if (phase === 'LOST') lost++
    else stopped++
    rows.push({
      name,
      rank,
      score: score.total,
      seconds: score.ticks / 10,
      missed: score.missed,
      correct: score.correct,
      knowledge: score.K,
      objectives: score.M,
      outcome: phase === 'WON' ? 'Đạt' : phase === 'LOST' ? 'Chưa đạt' : 'Đã dừng',
    })
    for (const e of d.learning.history) {
      const row = byQuestion.get(e.id) ?? { id: e.id, correct: 0, wrong: 0, missed: 0 }
      row[e.outcome]++
      byQuestion.set(e.id, row)
    }
  }
  const result: Report = {
    ...(r.settings.game && r.settings.game !== 'class'
      ? {
          game: gameNames[r.settings.game],
          aggregate: aggregate(
            r,
            records.map((s) => ({
              id: s.pid!,
              phase: s.state.phase,
              round: s.state.round,
              score: s.learning.score!,
            })),
          ),
        }
      : {}),
    title: r.settings.title,
    code: r.code,
    state: r.state,
    players: players.length,
    version: r.version,
    chapter: r.settings.chapter,
    questions: [...byQuestion.values()],
    rows,
    won,
    lost,
    stopped,
  }
  if (input.format === 'csv' || input.format === 'xlsx')
    result.data = (input.format === 'csv' ? csv : workbook)(exportRows(result)).toString('base64')
  return result
}
