import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

// Parse the downloaded bytes independently. A quoted field can contain line breaks.
export function rowsFromCsv(text) {
  const rows = []
  let row = [],
    cell = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === ',' || c === '\r' || c === '\n')) {
      row.push(cell)
      cell = ''
      if (c !== ',') {
        rows.push(row)
        row = []
        if (c === '\r' && text[i + 1] === '\n') i++
      }
    } else cell += c
  }
  assert(!quoted)
  if (row.length || cell) rows.push([...row, cell])
  const [header, ...records] = rows
  assert(header.includes('id') && new Set(header).size === header.length)
  assert(records.length && records.every((record) => record.length === header.length))
  return records.map((record) => Object.fromEntries(header.map((k, i) => [k, record[i]])))
}

function assertMatch(row, original, academic) {
  for (const [key, actual] of Object.entries(row)) {
    let expected = original[key]
    if (academic) {
      if (['wave', 'campaign', 'tier'].includes(key)) expected++
      if (/^[A-D]$/.test(key)) expected = original.options['ABCD'.indexOf(key)]
      if (key === 'correct')
        expected = (original.correctIndices ?? [original.correct]).map((i) => 'ABCD'[i]).join(', ')
      if (key === 'format') expected = 'an-binh-1'
      expected ??= ''
    }
    const raw = Array.isArray(expected) ? expected.join('|') : String(expected)
    const quote = academic ? /^\s*['=+@-]/ : /^\s*[=+@-]/
    // Throw only the predicate, never the field value.
    assert(actual === (quote.test(raw) ? "'" + raw : raw))
    assert(!/^\s*[=+@-]/.test(actual))
  }
}

export async function downloads({ record, step, button, page, login, target, out }) {
  assert.equal(target, 'test')
  const p = await page('editor')
  const rows = (record.downloads = [])
  const evidencePath = out + '/run.json'
  step('verified-editor')
  await p.goto('/staff')
  await login(p, 'editor')
  await button(p, 'Đăng xuất').waitFor()
  for (const group of ['questions', 'cards', 'campaigns', 'defense']) {
    const path = '/admin/' + group
    const academic = group === 'defense'
    const prefix = academic ? 'DEF-grid-export-' : 'API-CMS-' + group + '-export-'
    step('load-' + group)
    await p.goto(path)
    await p.locator(academic ? '.de-work:not([disabled])' : '.deskbody:not([disabled])').waitFor()
    await button(p, 'Xuất JSON').and(p.locator(':enabled')).waitFor()
    const source = record.observations.findLast((s) => s.path.endsWith('/desk'))
    assert(source?.status === 200 && source.noStore && source.requestId)
    let jsonRows
    for (const format of ['json', 'csv']) {
      const operation = prefix + format
      step(operation)
      const at = performance.now()
      const [download] = await Promise.all([
        p.waitForEvent('download'),
        button(p, 'Xuất ' + format.toUpperCase()).click(),
      ])
      let bytes
      try {
        assert(download.suggestedFilename().endsWith('.' + format))
        bytes = readFileSync(await download.path())
      } finally {
        await download.delete()
      }
      const durationMs = Math.round((performance.now() - at) * 100) / 100
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      let n
      if (format === 'json') {
        const data = JSON.parse(text)
        if (academic) assert(data.format === 'an-binh-1' && data.items.length === 45)
        jsonRows = academic ? data.items : data
        assert(Array.isArray(jsonRows) && jsonRows.length)
        assert(jsonRows.every((item) => typeof item.id === 'string' && item.id))
        assert(new Set(jsonRows.map((item) => item.id)).size === jsonRows.length)
        n = jsonRows.length
      } else {
        const parsed = rowsFromCsv(text)
        assert(parsed.length === jsonRows.length)
        for (let i = 0; i < parsed.length; i++) assertMatch(parsed[i], jsonRows[i], academic)
        n = parsed.length
      }
      rows.push({
        ids: [operation],
        caseId: 'WEB-' + operation,
        actor: 'editor',
        channel: 'PLAYWRIGHT_DOWNLOAD',
        method: 'DOWNLOAD',
        path,
        requestId: 'PW-' + randomUUID(),
        sourceRequestId: source.requestId,
        fixture: 'test-' + group,
        expected: 'UTF-8, ' + format.toUpperCase() + ', có mã duy nhất',
        actual: n + ' dòng, ' + bytes.length + ' byte',
        durationMs,
        evidencePath,
        postcondition:
          (format === 'csv' ? 'Mọi ô khớp JSON, không có công thức. ' : 'Đủ mã riêng biệt. ') +
          'Đã xóa tệp tạm.',
        status: 'PASS',
        buildId: record.buildId,
      })
    }
  }
  assert.equal(rows.length, 8)
  assert(!record.errors.length && !record.blocked)
  writeFileSync(
    'docs/defense-v2_3/qa/downloads23.json',
    JSON.stringify({ buildId: record.buildId, rows }, null, 2) + '\n',
  )
}
