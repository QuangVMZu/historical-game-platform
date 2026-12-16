import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { identity, base } from './room-client.mjs'
import { campaign, rank } from './combat-api-pin.mjs'

assert.ok(fs.existsSync('.qa-lab'), 'Chạy trong bản sao lab cô lập của tools/defense/lab.mjs')
const at = new Date().toISOString(),
  run = at.replace(/\D/g, '')
const dir = process.env.QA_DIR ?? '../../artifacts/qa/defense-v2/P03/cms-' + run
fs.mkdirSync(dir, { recursive: true })
console.log(dir)
const url = 'http://127.0.0.1:4173'
const sha = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const evidence = {
  at,
  build: sha('apps/web/dist/index.html'),
  server: sha('apps/functions/lib/index.js'),
  api: [],
  captures: [],
  errors: [],
  checks: [],
}
const output = () => fs.writeFileSync(dir + '/result.json', JSON.stringify(evidence, null, 2))
const variantOf = (action, data) => {
  switch (action) {
    case 'list':
      return data.after ? 'next' : 'initial'
    case 'read':
      return data.id === 'defense-demo-1' ? 'demo' : 'draft'
    case 'save':
      return data.id ? 'update' : 'create'
    case 'check':
      return data.format
    case 'submit':
      return 'review'
    case 'reject':
      return 'return'
    case 'publish':
      return 'activate'
    case 'rollback':
      return data.version === 'defense-demo-1' ? 'demo' : 'version'
    default:
      return action
  }
}
const pending = []
// Observe the actual browser responses. Persist only operation metadata, never payloads or tokens.
function observeDesk(p, actor) {
  const start = new WeakMap()
  p.on('request', (req) => start.set(req, performance.now()))
  p.on('response', (response) => {
    const req = response.request()
    if (req.method() !== 'POST' || new URL(req.url()).pathname !== '/api/v1/desk') return
    const body = req.postDataJSON()
    if (body?.op !== 'defenseContent') return
    const { action } = body
    const entry = {
      at: new Date(),
      source: 'playwright',
      method: req.method(),
      path: '/desk',
      action,
      actor,
      variant: variantOf(action, body),
      fields: Object.keys(body),
      expected: 200,
      status: response.status(),
      ms: performance.now() - start.get(req),
      requestId: response.headers()['x-request-id'],
      noStore: response.headers()['cache-control']?.includes('no-store'),
    }
    evidence.api.push(entry)
    pending.push(
      response
        .json()
        .then((result) => {
          entry.state = result.data?.draft?.status
          entry.correlated = !!entry.requestId && result.requestId === entry.requestId
        })
        .catch(() => evidence.errors.push('Unreadable response ' + action)),
    )
  })
}
async function verifyResponses() {
  await Promise.all(pending)
  const ui = evidence.api.filter((e) => e.source === 'playwright')
  for (const e of ui) {
    assert.equal(e.status, 200, e.action)
    assert.equal(e.noStore, true, e.action)
    assert.equal(e.correlated, true, e.action)
    assert.ok(Number.isFinite(e.ms))
  }
  if (process.env.CMS_PUBLISH !== '1') return
  for (const [action, state] of Object.entries({
    approve: 'APPROVED',
    publish: 'PUBLISHED',
    rollback: undefined,
    archive: 'ARCHIVED',
  })) {
    assert.ok(
      ui.some((e) => e.action === action && e.actor === 'reviewer' && e.state === state),
      action,
    )
  }
  const expected = [
    'list-initial',
    'list-next',
    'read-demo',
    'read-draft',
    'save-create',
    'save-update',
    'check-json',
    'check-csv',
    'submit-review',
    'reject-return',
    'approve-approve',
    'publish-activate',
    'rollback-demo',
    'rollback-version',
    'archive-archive',
  ]
  const roleChanges = evidence.api.filter((e) => e.action === 'role')
  if (process.env.COMBAT_API)
    assert.deepEqual(
      roleChanges.map((r) => [r.actor, r.variant, r.status]),
      [
        ['admin', 'editor', 200],
        ['admin', 'player', 200],
      ],
    )
  const actual = new Set(
    evidence.api
      .filter((e) => e.path === '/desk' && e.action !== 'role' && e.status === 200)
      .map((e) => e.action + '-' + e.variant),
  )
  assert.deepEqual([...actual].sort(), expected.sort())
  evidence.successfulDeskVariants = [...actual].sort()
}
const users = Object.fromEntries(
  await Promise.all(
    ['admin', 'editor', 'reviewer', 'guest', 'host', 'spectator'].map(async (role) => [
      role,
      await identity(role),
    ]),
  ),
)
async function request(
  role,
  action,
  data = {},
  expected = 200,
  key = crypto.randomUUID(),
  path = '/desk',
) {
  const started = performance.now()
  const grid = path === '/desk' && action !== 'role'
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      ...(role ? { Authorization: 'Bearer ' + users[role].jwt } : {}),
    },
    body: JSON.stringify(grid ? { op: 'defenseContent', action, ...data } : { op: action, ...data }),
  })
  const result = await res.json()
  evidence.api.push({
    at: new Date(),
    requestId: result.requestId,
    method: 'POST',
    path,
    action,
    actor: role,
    source: 'fetch',
    variant: grid ? variantOf(action, data) : action === 'role' ? data.role : data.action?.type,
    fields: Object.keys(data.action ?? data),
    revision: result.data?.revision,
    phase: result.data?.battle?.phase,
    noStore: res.headers.get('cache-control')?.includes('no-store'),
    correlated: !!result.requestId && result.requestId === res.headers.get('x-request-id'),
    expected,
    status: res.status,
    ms: performance.now() - started,
    state: result.data?.draft?.status,
  })
  assert.equal(res.status, expected, role + ' ' + action + ' ' + (result.code ?? ''))
  assert.ok(result.requestId)
  assert.equal(result.requestId, res.headers.get('x-request-id'))
  assert.ok(res.headers.get('cache-control')?.includes('no-store'))
  if (expected !== 200) {
    assert.equal(result.code, 'HT_' + expected)
    assert.equal(result.data, undefined)
  }
  return result.data
}
const browser = await chromium.launch()
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const cell = 'Chơi đơn · Chiến dịch 1 · Đợt 1 · Dễ'
const accounts = JSON.parse(fs.readFileSync('.local/accounts.json'))
const title = 'Kiểm thử lớp ' + run.slice(-8)
const sample =
  'Trong tư liệu lịch sử về hành trình kết nối hai miền, tuyến đường Trường Sơn còn được biết đến với tên gọi nào?'
const ready = async (p) => p.locator('.de-work:not([disabled])').waitFor()
const page = async (role, width = 1440, height = 960) => {
  const p = await browser.newPage({ baseURL: url, viewport: { width, height }, deviceScaleFactor: 1 })
  p.setDefaultTimeout(13000)
  p.on('dialog', (d) => d.accept())
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  if (role) observeDesk(p, role)
  await p.goto(role ? '/admin/defense' : '/defense')
  if (role) {
    const account = accounts.find((a) => a.role === role)
    await p.getByLabel('Email').fill(account.email)
    await p.getByLabel('Mật khẩu').fill(account.password)
    await btn(p, 'Đăng nhập').click()
    await ready(p)
  } else await btn(p, 'Vào với vai trò khách').click()
  return p
}
async function shot(p, id, expected, visual = 'VIS-07') {
  await p.evaluate(() => document.fonts.ready)
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  const file = dir + '/' + id + '.png'
  const rect = await p
    .locator('.dv-question[open]')
    .first()
    .boundingBox({ timeout: 100 })
    .catch(() => null)
  await p.screenshot({
    path: file,
    maskColor: '#6a705e',
    mask: rect
      ? []
      : [
          p.locator(
            'input[type=password],input[type=email],.de-modal form .de-answer input[type=radio],.de-modal form label:has-text("Lời giải") textarea,.de-modal form label:has-text("Nguồn") textarea',
          ),
        ],
  })
  evidence.captures.push({
    id,
    visual,
    test: visual === 'VIS-07' ? 'J07' : 'J06',
    at: new Date(),
    build: evidence.build,
    browser: 'Chromium ' + browser.version(),
    viewport: p.viewportSize(),
    dpr: 1,
    route: new URL(p.url()).pathname.replace(/\/play\/.*/, '/play/:id'),
    fixture: 'defense-demo-1 · synthetic ' + title,
    expected,
    observed: { overflow, dialog: rect },
    state: 'CAPTURED',
    reviewer: 'pending',
    path: id + '.png',
    sha256: sha(file),
  })
  output()
  assert.ok(overflow <= 0, 'Tràn ngang ' + id + ' ' + overflow)
}
let active, created
const versions = async () => (await request('reviewer', 'list')).versions
const restore = async () => {
  if (!active || !created) return
  const live = (await versions()).find((v) => v.active)?.version
  if (live === created) await request('reviewer', 'rollback', { version: active, current: live })
}
try {
  const list = await versions()
  active = list.find((v) => v.active).version
  assert.equal(active, 'defense-demo-1', 'Lab cần bắt đầu ở bản mẫu')
  const read = { id: active }
  for (const role of ['guest', 'host', 'spectator']) await request(role, 'read', read, 403)
  await request('', 'list', {}, 401)
  await request('admin', 'list', { bad: true }, 400)
  await request('editor', 'list', {}, 400, 'invalid')
  if (process.env.COMBAT_API) {
    const role = (role, revision) => request('admin', 'role', { uid: users.guest.uid, role, revision })
    await role('editor', 0)
    try {
      const published = await request('guest', 'read', read)
      assert.equal(published.items.length, 93)
    } finally {
      await role('player', 1)
    }
    await request('guest', 'read', read, 403)
    await request('guest', 'save', { items: [], name: 'Quyền đã thu hồi', revision: 0 }, 403)
    evidence.checks.push(
      'Same guest JWT: denied, granted editor, read 93, revoked, read and save denied',
    )
  }
  const { items } = await request('editor', 'read', read)
  assert.equal(items.length, 93)
  const save = { name: title + ' API', items: items.slice(1), revision: 0 }
  const key = crypto.randomUUID()
  const { draft } = await request('editor', 'save', save, 200, key)
  const named = { id: draft.id, revision: draft.revision }
  assert.deepEqual((await request('editor', 'save', save, 200, key)).draft, draft)
  await request('editor', 'save', { ...save, name: 'Đổi ý' }, 409, key)
  await request('reviewer', 'save', save, 403)
  await request('editor', 'save', { ...save, items: [items[0], items[0]] }, 400)
  await request('editor', 'submit', named, 409)
  await request('admin', 'save', { ...save, ...named }, 403)
  await request('editor', 'save', { ...save, ...named, items }, 200)
  await request('editor', 'submit', named, 409)
  await request('editor', 'submit', { ...named, revision: 2 })
  await request('editor', 'approve', { ...named, revision: 3, reason: 'Thử quyền' }, 403)
  await request('reviewer', 'reject', { ...named, revision: 3, reason: 'Cần đối chiếu thêm' })
  const cursor = await request('reviewer', 'list', { after: named.id })
  assert.ok(cursor.drafts.every((d) => d.id > named.id))
  await request('reviewer', 'publish', { ...named, revision: 4 }, 409)
  const own = (await request('admin', 'save', { ...save, items, name: 'Kiểm tra tự duyệt' })).draft
  await request('admin', 'submit', { id: own.id, revision: 1 })
  await request('admin', 'approve', { id: own.id, revision: 2, reason: 'Tự duyệt thử' }, 403)
  assert.equal(
    (await request('editor', 'check', { format: 'json', text: JSON.stringify(items) })).items.length,
    93,
  )
  assert.ok((await request('editor', 'check', { format: 'csv', text: 'bad' })).errors.length)
  await request('admin', 'rollback', { current: active, version: active }, 409)
  evidence.checks.push('schema, actor, owner, receipt, stale, incomplete, separation, reject')
  output()
  const author = await page('editor')
  await shot(author, '01-grid', 'Hai lưới đủ 45 câu và 3 câu hướng dẫn')
  await btn(author, 'Tạo bản sao để sửa').click()
  await author.getByLabel('Tên phiên bản').fill(title)
  const exports = []
  let content
  for (const format of ['JSON', 'CSV']) {
    const download = author.waitForEvent('download'),
      start = performance.now()
    await btn(author, 'Xuất ' + format).click()
    const item = await download
    const bytes = fs.readFileSync(await item.path())
    await item.delete()
    const text = bytes.toString('utf8').replace(/^\uFEFF/, '')
    if (format === 'JSON') assert.equal(JSON.parse(text).length, 93)
    else {
      assert.ok(text.trim().split(/\r?\n/).length >= 94)
      content = bytes
    }
    exports.push({
      format,
      requestId: 'PW-' + crypto.randomUUID(),
      bytes: bytes.length,
      ms: performance.now() - start,
    })
  }
  evidence.exports = exports
  await btn(author, cell).click()
  await btn(author, 'Gỡ câu').click()
  await author.getByText('14/15 ô', { exact: true }).waitFor()
  assert.ok(await btn(author, 'Gửi duyệt').isDisabled())
  await shot(author, '02-gap', 'Lưới 14/15 thiếu Dễ đợt 1, khóa gửi duyệt')
  const importBox = author.locator('input[type=file]')
  await importBox.setInputFiles({ name: 'loi.csv', mimeType: 'text/csv', buffer: Buffer.from('bad') })
  await author.getByText('Dòng tiêu đề CSV không đúng mẫu').waitFor()
  await author.getByText('Dòng tiêu đề CSV không đúng mẫu').scrollIntoViewIfNeeded()
  await shot(author, '03-invalid', 'Tệp lỗi được báo, lưới giữ nguyên')
  await importBox.setInputFiles({
    name: 'hop-le.csv',
    mimeType: 'text/csv',
    buffer: content,
  })
  await btn(author, 'Áp dụng tệp').click()
  await author.getByText('15/15 ô', { exact: true }).waitFor()
  await btn(author, cell).click()
  await author.locator('.de-modal form textarea').first().fill(sample)
  await author.getByLabel('Ảnh minh họa có sẵn').selectOption('/rung.png')
  await author.getByLabel('Mô tả ảnh bằng tiếng Việt').fill('Minh họa rừng xanh trong trò chơi')
  await shot(author, '04-editor', 'Câu hỏi tùy chỉnh có mô tả ảnh')
  await btn(author, 'Xem trước').click()
  await author.locator('.dv-question img').waitFor()
  await shot(author, '05-preview', 'Hộp thoại xem trước câu tùy chỉnh')
  await btn(author, 'Đóng xem trước').click()
  await btn(author, 'Áp dụng vào lưới').click()
  await btn(author, 'Lưu bản nháp').click()
  await ready(author)
  await btn(author, 'Gửi duyệt').click()
  await ready(author)
  await author
    .getByText(/Chờ duyệt · r2/)
    .first()
    .waitFor()
  const review = await page('reviewer')
  const openDraft = async (status) => {
    const target = review.locator('aside button').filter({ hasText: title }).filter({ hasText: status })
    while (!(await target.count()) && (await btn(review, 'Xem thêm').isVisible())) {
      const previous = await review.locator('aside button').count()
      await btn(review, 'Xem thêm').click()
      await ready(review)
      assert.ok(
        (await review.locator('aside button').count()) > previous ||
          !(await btn(review, 'Xem thêm').isVisible()),
      )
    }
    await target.click()
  }
  await openDraft('Chờ duyệt')
  await ready(review)
  await review.getByLabel('Bản đối chiếu').selectOption(active)
  await ready(review)
  await review.getByLabel(/Nhận xét sau khi/).fill('Rà soát kỹ thuật của AI trên dữ liệu thử nghiệm.')
  await shot(review, '06-approval', 'Người duyệt kiểm tra khác biệt với bản mẫu')
  await btn(review, 'Phê duyệt').click()
  await ready(review)
  await btn(review, 'Phát hành').waitFor()
  let pageOfDrafts = await request('reviewer', 'list')
  while (!created) {
    created = pageOfDrafts.drafts.find((d) => d.name === title && d.status === 'APPROVED')?.id
    if (created || !pageOfDrafts.next) break
    pageOfDrafts = await request('reviewer', 'list', { after: pageOfDrafts.next })
  }
  assert.ok(created)
  const player = await page(null, 1366, 768)
  await btn(player, 'Bắt đầu chiến dịch').first().waitFor()
  const solo = (op, data = {}) => request('guest', op, data, 200, crypto.randomUUID(), '/defense')
  let original = await solo('CREATE', { campaign: 0, mode: 'solo' })
  assert.equal(original.release, active)
  if (process.env.CMS_PUBLISH !== '1') {
    console.log('preflight complete')
    evidence.checks.push('preview + editor + approve')
    output()
  } else {
    if (process.env.CMS_PIN) {
      original = await campaign(solo, original, items, evidence, output)
      assert.equal(original.battle.phase, 'WON')
      assert.equal((await versions()).find((v) => v.active).version, active)
    }
    await btn(review, 'Phát hành').click()
    await ready(review)
    if (process.env.CMS_PIN) {
      const current = (await versions()).find((v) => v.active).version
      assert.equal(current, created)
      const earlier = original
      original = await solo('DO', {
        run: earlier.id,
        revision: earlier.revision,
        action: { type: 'NEXT' },
      })
      assert.equal(original.battle.campaign, 1)
      assert.equal(original.release, active)
      assert.deepEqual(original.pins, earlier.pins)
      evidence.transition = {
        from: 0,
        to: 1,
        campaign1: earlier.wins[0].release,
        active: current,
        campaign2: original.release,
        pins: original.pins,
      }
    }
    await btn(player, 'Bắt đầu chiến dịch').first().click()
    await btn(player, 'Xem đợt 1').waitFor()
    await review.getByLabel('Bản đối chiếu').selectOption(active)
    await ready(review)
    await btn(review, 'Khôi phục bản đã chọn').click()
    await ready(review)
    await restore()
    await shot(review, '07-restored', 'Bản mẫu hiện hành sau khôi phục')
    assert.equal((await versions()).find((v) => v.active).version, active)
    await request('reviewer', 'rollback', { current: active, version: created })
    assert.equal((await versions()).find((v) => v.active).version, created)
    await request('reviewer', 'rollback', { current: created, version: active })
    assert.equal((await versions()).find((v) => v.active).version, active)
    await openDraft('Đã phát hành')
    await ready(review)
    await shot(review, '08-publication', 'Bản đã phát hành được giữ lại cho phiên đã ghim')
    await btn(review, 'Lưu trữ').click()
    await ready(review)
    assert.ok(!(await versions()).some((v) => v.version === created))
    const advance = (state) =>
      solo('DO', { run: state.id, revision: state.revision, action: { type: 'NEXT' } })
    const old = await advance(await advance(original))
    assert.equal(old.release, active)
    assert.equal(old.question.prompt, items[process.env.CMS_PIN ? 15 : 0].prompt)
    assert.doesNotMatch(JSON.stringify(old.question), /answer|explanation|source|correct|rubric/i)
    await request('reviewer', 'rollback', { current: active, version: created }, 409)
    await btn(player, 'Xem đợt 1').click()
    await btn(player, 'Trả lời để nhận quân phí').click()
    const dialog = player.locator('.dv-question')
    await dialog.getByText(sample).waitFor()
    await shot(player, '09-player', 'Câu đã biên tập xuất hiện sau khôi phục và lưu trữ', 'VIS-04')
    await player.keyboard.press('Escape')
    await btn(player, 'Tiếp tục').last().click()
    await dialog.getByText(sample).waitFor()
    await player.keyboard.press('a')
    await shot(player, '10-selected', 'Phím A đánh dấu lựa chọn', 'VIS-04')
    await player.setViewportSize({ width: 360, height: 760 })
    await shot(player, '11-mobile', 'Câu dài có ảnh trên màn hình hẹp', 'VIS-04')
    await player.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await shot(player, '12-zoom', 'Cỡ chữ 200%, vẫn truy cập được nút xác nhận', 'VIS-04')
    await player.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    await player.setViewportSize({ width: 1366, height: 768 })
    const chosen = items[0].options[items[0].correct]
    await dialog.getByText(chosen, { exact: true }).click()
    await player.route(
      '**/api/v1/defense',
      async (route) => {
        const response = await route.fetch()
        await new Promise((r) => setTimeout(r, 800))
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    await btn(player, 'Xác nhận').click()
    await dialog.getByText('Đang gửi lựa chọn…').waitFor()
    await shot(player, '13-pending', 'Đang gửi, ngăn thao tác lặp', 'VIS-04')
    await dialog.getByText(/Chính xác/).waitFor()
    await shot(player, '14-correct', 'Phản hồi đúng và mức thưởng Dễ', 'VIS-04')
    await player.reload()
    await dialog.getByText(/Chính xác/).waitFor()
    await shot(player, '15-recovered', 'Tải lại giữ nguyên kết quả', 'VIS-04')
    await btn(player, 'Câu tiếp theo').click()
    await dialog.getByText(items[1].prompt).waitFor()
    await dialog.getByText(items[1].options[(items[1].correct + 1) % 4], { exact: true }).click()
    await btn(player, 'Xác nhận').click()
    await dialog.getByText(/Chưa đúng/).waitFor()
    await shot(player, '16-wrong', 'Mức Vừa, sai không nhận thưởng', 'VIS-04')
    await btn(player, 'Câu tiếp theo').click()
    await dialog.getByText(items[2].prompt).waitFor()
    await btn(player, 'Bỏ qua').click()
    await shot(player, '17-skip', 'Mức Khó, xác nhận bỏ qua', 'VIS-04')
    await btn(player, 'Xác nhận bỏ qua').click()
    await dialog.getByText(/Đã bỏ qua/).waitFor()
    await btn(player, 'Bố trí lực lượng').click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(evidence.errors, [])
    evidence.checks.push(
      'publish, first new run, restore, archive, both pins, correct, replayed feedback, incorrect, skip',
    )
    if (process.env.CMS_PIN === 'rank') {
      await verifyResponses()
      await Promise.all([player.close(), review.close(), author.close()])
      const second = await campaign(solo, old, items, evidence, output)
      const third = await campaign(solo, await advance(second), items, evidence, output)
      await rank(solo, third, evidence)
    }
  }
  await verifyResponses()
  assert.deepEqual(evidence.errors, [])
  evidence.completed = true
} finally {
  await restore().catch((e) => evidence.errors.push(e.message))
  await Promise.all(pending)
  output()
  await browser.close()
}
