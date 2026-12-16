import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export async function editorialJourney({ record, step, button, page, login, shot, target }) {
  assert.equal(target, 'test')
  const stable = 'mln131-an-binh-ch5-r1'
  const title = 'Ôn tập lớp ' + String(Date.now()).slice(-9)
  const ready = (p) => p.locator('.de-work:not([disabled])').waitFor()
  async function open(role) {
    const p = await page(role, 1440, 900)
    p.on('dialog', (d) => d.accept())
    await p.goto('/admin/defense')
    await login(p, role)
    await ready(p)
    return p
  }
  async function change(p, label, action) {
    const [res] = await Promise.all([
      p.waitForResponse(
        (r) => r.url().endsWith('/desk') && r.request().postDataJSON()?.action === action,
      ),
      button(p, label).click(),
    ])
    assert.equal(res.status(), 200)
    await ready(p)
    return (await res.json()).data
  }
  async function newest(p) {
    const draft = p.locator('aside button').filter({ hasText: title })
    for (let i = 0; i < 20 && !(await draft.count()) && (await button(p, 'Xem thêm').isVisible()); i++) {
      await button(p, 'Xem thêm').click()
      await ready(p)
    }
    await draft.click()
    await ready(p)
  }
  step('pin-old-release')
  const host = await page('host')
  await host.goto('/classroom?tab=create')
  await login(host, 'host')
  await button(host, 'Mở phòng thi').waitFor()
  assert.equal(await host.getByLabel('Bản phát hành đã duyệt').inputValue(), stable)
  await button(host, 'Mở phòng thi').click()
  await host.locator('.class-invite').waitFor()
  const original = host.url()
  step('author-copy')
  const edit = await open('editor')
  assert(await button(edit, 'Tạo bản sao để sửa').isEnabled())
  await button(edit, 'Tạo bản sao để sửa').click()
  await edit.getByLabel('Tên phiên bản').fill(title)
  const [download] = await Promise.all([
    edit.waitForEvent('download'),
    button(edit, 'Xuất JSON').click(),
  ])
  const buffer = readFileSync(await download.path())
  await download.delete()
  await button(edit, 'Lưới phân bổ').click()
  await edit.locator('.de-grid button').first().click()
  await button(edit, 'Xóa câu').click()
  await edit.getByText('44/45 câu', { exact: true }).waitFor()
  assert(await button(edit, 'Gửi duyệt').isDisabled())
  await shot(edit, 'missing', 'Khóa gửi duyệt khi bản nháp thiếu một câu')
  const input = edit.locator('input[type=file]')
  await input.setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('x') })
  await edit
    .getByText(/Dòng tiêu đề|không đúng|không hợp lệ/)
    .first()
    .waitFor()
  await ready(edit)
  await input.setInputFiles({ name: 'valid.json', mimeType: 'application/json', buffer })
  await button(edit, 'Áp dụng tệp').click()
  await edit.getByText('45/45 câu', { exact: true }).waitFor()
  await edit.locator('.de-grid button').first().click()
  const prompt = edit.locator('.de-modal form textarea').first()
  const text = await prompt.inputValue()
  await prompt.fill('Ôn tập. ' + text)
  await button(edit, 'Áp dụng vào lưới').click()
  const saved = await change(edit, 'Lưu bản nháp', 'save')
  assert(saved.draft.id !== stable)
  await shot(edit, 'draft', 'Bản sao đã lưu sau khi nhập và sửa một câu')
  await change(edit, 'Gửi duyệt', 'submit')
  assert(!(await button(edit, 'Phê duyệt').count()))
  step('independent-review')
  const review = await open('reviewer')
  await newest(review)
  await review.getByLabel(/Nhận xét/).fill('Đề nghị kiểm tra lại phần mở đầu.')
  await change(review, 'Trả lại', 'reject')
  await edit.reload()
  await ready(edit)
  await newest(edit)
  await edit.getByLabel('Tên phiên bản').fill(title + ' A')
  await change(edit, 'Lưu bản nháp', 'save')
  await edit.getByLabel(/Lịch sử bản đang mở/).selectOption('1')
  await ready(edit)
  await change(edit, 'Gửi duyệt', 'submit')
  await review.reload()
  await ready(review)
  await newest(review)
  await review.getByLabel(/Nhận xét/).fill('Kiểm tra quy trình với bản sao thử nghiệm.')
  await shot(review, 'review', 'Người duyệt độc lập đối chiếu bản nháp lần hai')
  await change(review, 'Phê duyệt', 'approve')
  step('publish')
  await change(review, 'Phát hành', 'publish')
  try {
    await host.reload()
    await host.locator('.class-meta').filter({ hasText: stable }).waitFor()
    await shot(host, 'pinned', 'Phòng mở trước vẫn dùng bản gốc sau khi phát hành')
    await host.goto('/classroom?tab=create')
    await button(host, 'Mở phòng thi').waitFor()
    assert.equal(await host.getByLabel('Bản phát hành đã duyệt').inputValue(), saved.draft.id)
    await button(host, 'Mở phòng thi').click()
    await host.locator('.class-meta').filter({ hasText: saved.draft.id }).waitFor()
  } finally {
    step('rollback')
    await review.getByLabel('Bản đối chiếu').selectOption(stable)
    await change(review, 'Khôi phục bản đã chọn', 'rollback')
    await review.getByText(/Đã khôi phục phiên bản/).waitFor()
  }
  await host.reload()
  await host.locator('.class-meta').filter({ hasText: saved.draft.id }).waitFor()
  await shot(host, 'after-rollback', 'Phòng thứ hai giữ đúng bản đã chọn khi tạo')
  host.on('dialog', (d) => d.accept())
  for (const url of [host.url(), original]) {
    await host.goto(url)
    await button(host, 'Hủy phòng').click()
    await button(host, 'Lưu trữ phòng').click()
  }
  await host.goto('/classroom?tab=create')
  await button(host, 'Mở phòng thi').waitFor()
  assert.equal(await host.getByLabel('Bản phát hành đã duyệt').inputValue(), stable)
  await newest(review)
  await change(review, 'Lưu trữ', 'archive')
  await edit.reload()
  await ready(edit)
  await button(edit, 'Tạo bản sao để sửa').click()
  await edit.getByLabel('Tên phiên bản').fill(title + ' B')
  await change(edit, 'Lưu bản nháp', 'save')
  await change(edit, 'Xóa bản nháp', 'delete')
  record.author = { stable, pinned: true, rollback: true }
}
