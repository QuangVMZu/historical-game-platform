// Isolated render tests. Real serializers and the printable report component,
// with small stand-ins only for unrelated imports and human-readable labels.
import { compileFunction } from 'node:vm'
import { createRequire } from 'node:module'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import { mkdirSync, readFileSync } from 'node:fs'
import { abs, base, get, sha, write } from '../scripts/v23/config.mjs'

const { buildId, items } = get(base + '/runtime/build.json')
const id = 'print-' + Date.now()
const folder = abs('artifacts/qa/defense-v2_3/P07', id)
mkdirSync(folder, { recursive: true })
const report = {
  id,
  buildId,
  scope: 'React static rendering and serializers with synthetic labels. No spreadsheet program.',
  sources: {},
  status: 'FAIL',
  checks: [],
}
const check = (name, passed) => report.checks.push({ name, status: passed ? 'PASS' : 'FAIL' })

function load(file) {
  const filename = abs(file)
  const source = readFileSync(filename, 'utf8')
  report.sources[file] = sha(source)
  if (sha(source) !== items[file]) throw Error('Source mismatch')
  const { code } = transformSync(source, {
    loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
    jsx: 'automatic',
    target: 'node22',
    format: 'cjs',
  })
  const local = createRequire(filename)
  const module = { exports: {} }
  const dependency = (name) => {
    if (['react', 'react/jsx-runtime', 'fflate'].includes(name)) return local(name)
    if (name === 'lucide-react') return { Download: () => null, Printer: () => null, Play: () => null }
    if (name.endsWith('/defense-room')) return { statuses: { WON: 'Hoàn thành' } }
    if (name.endsWith('/defense-content')) return { isAnBinh: () => true }
    if (name === './course') return { lessons: [{ short: 'Lớp thử nghiệm' }] }
    return {}
  }
  // No fixture input is ever treated as source code.
  compileFunction(code, ['require', 'module', 'exports'], { filename })(
    dependency,
    module,
    module.exports,
  )
  return module.exports
}
try {
  const { csv, workbook } = load('apps/functions/src/report.ts')
  const { Report } = load('apps/web/src/DefenseRoomPlay.tsx')
  const { unzipSync } = createRequire(abs('apps/functions/package.json'))('fflate')
  const values = ['=1+1', '\t+2', ' -3', '@n', '\ufeff=4', '"Lớp", A', '<b>Học & thử</b>']
  const data = values.map((name, i) => [i, name])
  const lines = csv(data)
    .toString()
    .replace(/^\uFEFF/, '')
    .split('\r\n')
  const xml = Buffer.from(unzipSync(workbook(data))['xl/worksheets/sheet1.xml']).toString()
  check('csv-row-count', lines.length === values.length)
  for (const [i, value] of data) {
    const expected = (i < 5 ? "'" : '') + value.replaceAll('"', '""')
    check('csv-escaped-' + i, lines[i] === '"' + i + '","' + expected + '"')
  }
  check('xlsx-no-formula', !/<f(?:\s|>)/.test(xml))
  check('xlsx-strings', xml.split('t="inlineStr"').length - 1 === data.length)
  check('xlsx-formula-like-text', xml.includes('>=1+1</t>'))
  check('xlsx-label', xml.includes('&lt;b&gt;Học &amp; thử&lt;/b&gt;'))
  const name = values.at(-1)
  const view = {
    room: {
      settings: { title: '<b>Lớp</b>', chapter: 0 },
      versions: { schema: 'demo', scoring: 'demo' },
      version: 'offline',
      code: 'example',
      id: 'fixture',
    },
    owner: true,
    pid: 'teacher',
    results: [
      { name, status: 'WON', id: 'one', rank: 1, score: 1, correct: 1, wrong: 0, unissued: 0, wave: 4 },
    ],
  }
  const render = (extra) => renderToStaticMarkup(createElement(Report, { view, ...extra }))
  const html = render()
  check('printable-host', html.includes('In hoặc lưu PDF') && html.includes('class-report'))
  check('print-title', html.includes('&lt;b&gt;Lớp&lt;/b&gt;'))
  check(
    'print-name',
    html.split('&lt;b&gt;Học &amp; thử&lt;/b&gt;').length === 3 && !html.includes(name),
  )
  const learner = {
    ...view,
    owner: false,
    pid: 'one',
    play: {
      review: [
        {
          prompt: '<b>Đề</b>',
          choice: '<b>Lựa chọn</b>',
          answer: '<b>Đáp án</b>',
          explanation: '<b>Giải thích</b>',
          source: '<b>Nguồn</b>',
          outcome: 'correct',
        },
      ],
    },
  }
  const mine = render({ view: learner })
  check('learner-no-download', !mine.includes('Tải XLSX') && !mine.includes('In hoặc lưu PDF'))
  for (const field of ['prompt', 'choice', 'answer', 'explanation', 'source']) {
    const text = learner.play.review[0][field]
    check(
      'review-' + field,
      !mine.includes(text) && mine.includes(text.replaceAll('<', '&lt;').replaceAll('>', '&gt;')),
    )
  }
  const projector = render({ view: learner, publicOnly: true })
  check('projector-no-review', !projector.includes('class-review') && !projector.includes('Giải thích'))
  if (report.checks.every((c) => c.status === 'PASS')) report.status = 'PASS'
} catch (err) {
  report.error = err.name
  report.line = err.stack?.match(/print23\.mjs:(\d+)/)?.[1]
} finally {
  write(folder + '/run.json', report)
  console.log(id, report.status, report.checks.length)
  if (report.status !== 'PASS') process.exitCode = 1
}
