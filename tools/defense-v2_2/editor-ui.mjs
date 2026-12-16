// No traces, browser storage, downloaded files, response bodies or entered credentials in evidence.
import { chromium, webkit, firefox } from 'playwright'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const lab = '.local/defense-api22/'
const read = (p) => JSON.parse(readFileSync(p, 'utf8'))
if (readFileSync(lab + '.qa-lab', 'utf8') !== 'demo-ht-api22') throw Error('Restricted to api22')
const proof = 'artifacts/qa/defense-v2_2/E04/editor-' + Date.now() + '/'
mkdirSync(proof, { recursive: true })
const bank = read(lab + '.local/mln131/bank.json')
const accounts = read(lab + '.local/accounts.json')
const report = {
  started: new Date(),
  build: createHash('sha256')
    .update(readFileSync(lab + 'apps/web/dist/index.html'))
    .digest('hex'),
  runs: [],
}
const save = () => writeFileSync(proof + 'run.json', JSON.stringify(report, null, 2))
const suites = {
  chromium: [chromium, 8774, 1366, 768],
  webkit: [webkit, 8774, 390, 844],
  firefox: [firefox, 8773, 1280, 768],
}
for (const [name, [engine, port, width, height]] of Object.entries(suites)) {
  if (process.argv[2] && process.argv[2] !== name) continue
  const edit = name === 'chromium'
  const resume = process.argv[3] === 'resume'
  const role = edit ? 'editor' : 'reviewer'
  const account = accounts.find((a) => a.role === role)
  const run = {
    engine: name,
    port,
    role,
    width,
    height,
    checks: [],
    requests: [],
    problems: [],
    screens: [],
  }
  report.runs.push(run)
  const browser = await engine.launch({ headless: true })
  run.version = browser.version()
  const page = await browser.newPage({
    viewport: { width, height },
    locale: 'vi-VN',
    hasTouch: name === 'webkit',
  })
  page.setDefaultTimeout(12000)
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => run.problems.push(e.name))
  page.on('response', (r) => {
    if (r.url().endsWith('/api/v1/desk')) {
      const action = r.request().postDataJSON()?.action
      run.requests.push({ action, status: r.status(), id: r.headers()['x-request-id'] })
      save()
    }
  })
  const check = (ok, label) => {
    if (!ok) throw Error(label)
    run.checks.push(label)
    save()
  }
  const label = (t) => page.getByLabel(t, { exact: true })
  const button = (t) => page.getByRole('button', { name: t, exact: true })
  const click = (t) => button(t).click()
  const settle = () => page.locator('.de-work:not([disabled])').waitFor({ state: 'visible' })
  const shot = async (title) => {
    const file = name + '-' + title + '.png'
    if (
      (await page.locator('.de-modal:visible').count()) &&
      !(await page.locator('.dv-question:visible').count())
    )
      throw Error('Refuse capture of private form')
    const png = await page.screenshot({
      path: proof + file,
      mask: [page.locator('input[name=email],input[type=password]')],
    })
    run.screens.push({
      file,
      at: new Date(),
      route: '/admin/defense',
      phase: 'E04',
      fixture: bank.version,
      sha256: createHash('sha256').update(png).digest('hex'),
    })
    save()
  }
  async function commit(action, title) {
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/desk') && r.request().postDataJSON()?.action === action,
    )
    await click(title)
    const r = await response
    check(r.ok(), title)
    await settle()
    return (await r.json()).data
  }
  try {
    await page.goto('http://127.0.0.1:' + port + '/staff')
    await page.locator('input[name=email]').fill(account.email)
    await page.locator('input[name=password]').fill(account.password)
    await page.locator('form button.cta').click()
    await page.getByRole('link', { name: 'Quản lý câu hỏi' }).click()
    await button('Danh sách câu hỏi').waitFor()
    await settle()
    check((await page.locator('.de-grid button').count()) === 15, 'Initial populated chapter')
    check(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'No page overflow',
    )
    if (edit) await shot('grid')
    await click('Danh sách câu hỏi')
    const list = page.locator('.de-list button')
    if (!resume) {
      check((await list.count()) === 45, 'All 45 slots')
      await label('Lọc loại câu').selectOption({ label: 'Chọn nhiều' })
      check((await list.count()) === 7, 'Seven multiple-answer questions')
      await list.first().scrollIntoViewIfNeeded()
      await shot('list')
      await label('Lọc loại câu').selectOption('')
      for (const item of bank.items.filter(
        (i) => edit || (name === 'webkit' ? [21, 27, 29, 45] : [27, 28]).includes(i.stt),
      )) {
        const n = item.stt
        await label('Mở câu ' + n).click()
        const editor = page.locator('.de-modal')
        check(
          (await editor.locator('fieldset textarea').first().inputValue()) === item.prompt,
          'Source stem ' + n,
        )
        await click('Xem trước')
        const popup = page.locator('.dv-question')
        await popup.waitFor()
        const options = await popup.locator('.dv-choices label span').allTextContents()
        check(
          (await popup.locator('h2').textContent()) === item.prompt &&
            options.length === 4 &&
            options.every((text, k) => text === item.options[k]),
          'Rendered A–D ' + n,
        )
        if (item.correctIndices.length > 1 || n === 21) {
          if (n === 27 || (n === 21 && name === 'webkit')) await shot('preview-' + n)
          for (const k of [...item.correctIndices].reverse()) {
            if (name === 'webkit') await popup.locator('.dv-choices label').nth(k).tap()
            else await page.keyboard.press(String(k + 1))
          }
          await click('Xác nhận')
          await popup.locator('.dv-answer[data-ok=true]').waitFor()
          check(true, 'Exact answer accepted in preview ' + n)
        }
        await click('Đóng xem trước')
        await editor.getByLabel('Đóng', { exact: true }).click()
      }
    }
    if (edit) {
      const original = bank.items[26]
      const files = []
      for (const type of ['CSV', 'JSON']) {
        const [d] = await Promise.all([page.waitForEvent('download'), click('Xuất ' + type)])
        files.push({
          name: d.suggestedFilename(),
          mimeType: type === 'CSV' ? 'text/csv' : 'application/json',
          buffer: readFileSync(await d.path()),
        })
        await d.delete()
      }
      let draft
      if (resume) {
        const loaded = page.waitForResponse(
          (r) => r.url().endsWith('/api/v1/desk') && r.request().postDataJSON()?.action === 'read',
        )
        await page
          .locator('aside button')
          .filter({ hasText: 'E04 · Thử nghiệm biểu mẫu' })
          .first()
          .click()
        draft = (await (await loaded).json()).data.draft
        await settle()
        check(draft.own && draft.revision === 3, 'Resume own E04 draft at revision 3')
      } else {
        await click('Tạo bản sao để sửa')
        await label('Tên phiên bản').fill('E04 · Thử nghiệm biểu mẫu ' + Date.now())
        draft = (await commit('save', 'Lưu bản nháp')).draft
        await label('Mở câu 27').click()
        await label('Mục và luận điểm').fill(original.topic + ' · E04')
        await click('Áp dụng vào lưới')
        await commit('save', 'Lưu bản nháp')
        await label('Mở câu 27').click()
        check(
          (await label('Mục và luận điểm').inputValue()) === original.topic + ' · E04',
          'Persisted edit',
        )
        await click('Xóa câu')
        await commit('save', 'Lưu bản nháp')
        check(await button('Gửi duyệt').isDisabled(), 'Cannot submit with gap')
        await button('Gửi duyệt').scrollIntoViewIfNeeded()
        await shot('missing')
      }
      await click('Thêm câu hỏi')
      await page.locator('.de-modal select').nth(1).selectOption({ label: original.typeLabel })
      await label('Mục và luận điểm').fill(original.topic)
      await label('Mức độ gốc').fill(original.originalCognitiveLevel)
      await page.locator('.de-modal textarea').first().fill(original.prompt)
      for (const [k, text] of original.options.entries()) {
        await label('Lựa chọn ' + 'ABCD'[k]).fill(text)
        const choice = page.locator('.de-modal input[type=checkbox]').nth(k)
        if ((await choice.isChecked()) !== original.correctIndices.includes(k)) await choice.click()
      }
      await label('Lời giải').fill(original.explanation)
      await label('Nguồn đối chiếu · trang hoặc đoạn').fill(original.source)
      await click('Áp dụng vào lưới')
      const creation = (await commit('save', 'Lưu bản nháp')).draft
      check(
        creation.id === draft.id && creation.revision === 4 && !(await button('Gửi duyệt').isDisabled()),
        'Created new draft question at free coordinate',
      )
      await page.getByLabel('Lịch sử bản đang mở').selectOption('1')
      await settle()
      await label('Bản đối chiếu').selectOption(bank.version)
      await settle()
      await label('Bản đối chiếu').scrollIntoViewIfNeeded()
      await shot('comparison')
      for (const file of files) {
        await page.locator('input[type=file]').setInputFiles(file)
        await click('Áp dụng tệp')
        check(await label('Mở câu 27').isVisible(), 'Re-imported ' + file.name)
      }
      await commit('save', 'Lưu bản nháp')
      await commit('delete', 'Xóa bản nháp')
      await click('Tải lại')
      await settle()
      check(
        (await list.count()) === 45 && !(await button('Thêm câu hỏi').isEnabled()),
        'Seed retained after draft deletion',
      )
    }
    check(
      !run.problems.length && run.requests.every((r) => r.status === 200),
      'No page errors or desk failures',
    )
    run.complete = true
  } catch (err) {
    run.failure = {
      name: err.name,
      line: err.stack
        ?.split('\n')
        .find((s) => s.includes('editor-ui.mjs'))
        ?.match(/:\d+:\d+/)?.[0],
    }
    process.exitCode = 1
  } finally {
    await browser.close()
    run.end = new Date()
    save()
    console.log(proof, name, run.checks.length, run.checks.at(-1), run.failure ?? 'OK')
  }
}
