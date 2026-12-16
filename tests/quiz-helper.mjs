import fs from 'node:fs'
import assert from 'node:assert/strict'
// This test-only oracle runs outside the browser. Never inject keys into the page.
export const items = [0, 1, 2, 3].flatMap((n) =>
  JSON.parse(fs.readFileSync('content/history/private/part' + n + '.json')),
)
export async function respond(p, correct = true, rush = false) {
  const q = p.locator('[data-question]')
  const title = await q.locator('h1').innerText()
  const row = items.find((r) => r.prompt === title)
  assert.ok(row, 'Known source prompt')
  const answers = row.rubric.answers
  if (!correct) {
    await p.getByRole('button', { name: 'Bỏ qua câu này' }).click()
  } else {
    if (['short', 'fill'].includes(row.type)) await q.locator('input').fill(answers[0])
    else if (row.type === 'match') {
      for (const [i, a] of answers.entries()) await q.locator('select').nth(i).selectOption({ label: a })
    } else {
      const list = q.locator('.choice')
      for (const a of answers) {
        const texts = await list.allTextContents()
        const i = texts.findIndex((t) => t.slice(1).trim() === a)
        assert.ok(i >= 0, JSON.stringify(texts) + ' ' + a)
        await list.nth(i).click()
      }
    }
    await q.getByRole('button', { name: 'Gửi câu trả lời' }).click()
  }
  if (rush) {
    await p.waitForFunction(
      (t) => document.querySelector('[data-question] h1')?.textContent !== t,
      title,
    )
    return row.type
  }
  await q.locator('.feedback').waitFor()
  assert.equal(await q.locator('h1').innerText(), correct ? 'Chính xác' : 'Chưa trả lời')
  return row.type
}
