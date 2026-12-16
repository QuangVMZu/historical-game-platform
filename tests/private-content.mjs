import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = (process.env.QA_DIR || '.local/qa') + '/content'
const findings = []
for (const port of [4173, 5173]) {
  for (const file of [
    'content/history/private/part0.json',
    'content/history/private/part1.json',
    'content/history/private/part2.json',
    'content/history/private/part3.json',
    'apps/functions/lib/index.js',
    '.local/accounts.json',
  ]) {
    const route = '/@fs/' + path.resolve(file).replaceAll('\\', '/')
    const result = await fetch('http://127.0.0.1:' + port + route)
    const body = await result.text()
    const safe = !body.includes('rubric') && !body.includes('password') && !body.includes('explanation')
    findings.push({ port, file, status: result.status, type: result.headers.get('content-type'), safe })
    assert.ok(safe)
    assert.ok(
      result.status === 403 ||
        result.status === 404 ||
        body.includes('<!doctype html>') ||
        body.includes('<!DOCTYPE html>'),
    )
  }
}
fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(dir + '/private-checks.json', JSON.stringify(findings, null, 2))
console.log('Protected local content', findings.length)
