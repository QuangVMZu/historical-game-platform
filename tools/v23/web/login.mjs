import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function loginJourney({ page, login, shot, step, name, link, button, record }) {
  const roles = name === 'chromium' ? ['host', 'editor', 'reviewer', 'admin', 'spectator'] : ['host']
  const signOut = async (p) => {
    await button(p, 'Đăng xuất').click()
    await p.locator('input[type=email]').waitFor()
  }
  for (const role of roles) {
    step('staff-' + role)
    const p = await page(role, role === 'editor' ? 768 : 1440, role === 'editor' ? 1024 : 900)
    await p.goto('/')
    await link(p, 'Giảng viên').click()
    await p.locator('input[type=email]').waitFor()
    if (role === 'host') {
      await p.keyboard.press('Tab')
      await shot(p, 'staff', 'Đăng nhập từ mục Giảng viên, trước khi nhập thông tin')
    }
    await login(p, role)
    await button(p, 'Đăng xuất').waitFor()
    const teach = ['host', 'admin'].includes(role),
      edit = ['editor', 'admin', 'reviewer'].includes(role)
    assert.equal(await link(p, 'Quản lý câu hỏi').isVisible(), edit)
    for (const text of ['Tạo phòng thi', 'Phòng đang mở', 'Kết quả các phòng'])
      assert.equal(await link(p, text).isVisible(), teach)
    await shot(p, 'role-' + role, 'Bàn giảng viên theo vai trò ' + role)
    await p.reload()
    await button(p, 'Đăng xuất').waitFor()
    if (edit) {
      await link(p, 'Quản lý câu hỏi').click()
      await p.locator('.de-work:not([disabled])').waitFor()
      if (role === 'admin') await shot(p, 'admin', 'Lưới ngân hàng câu hỏi từ tài khoản quản trị')
    }
    if (teach) {
      await p.goto('/classroom?tab=create')
      await button(p, 'Mở phòng thi').waitFor()
    } else {
      await p.goto('/classroom?tab=create')
      await p.getByRole('alert').waitFor()
      assert(!(await button(p, 'Mở phòng thi').count()))
    }
    await p.goto('/staff')
    await signOut(p)
    await p.goBack()
    await p.locator('input[name=email]').waitFor()
    assert(!(await p.locator('.de-work,.class-entry').count()))
    await p.context().close()
  }
  step('ordinary')
  const p = await page('ordinary', 390, 844)
  await p.goto('/login')
  await p.locator('input[type=email]').waitFor()
  await shot(p, 'ordinary', 'Đăng nhập chung trên điện thoại mô phỏng')
  await login(p, 'host')
  await link(p, 'Tạo phòng thi').waitFor()
  await shot(p, 'ordinary-host', 'Đăng nhập chung mở đúng bàn giảng viên')
  await signOut(p)
  await p.goto('/login?next=' + encodeURIComponent('/classroom?tab=create'))
  await login(p, 'host')
  await button(p, 'Mở phòng thi').waitFor()
  assert(p.url().endsWith('/classroom?tab=create'))
  await p.context().close()
  if (name !== 'chromium') return
  step('protected-deep-link')
  for (const [target, role, selector] of [
    ['/admin/defense', 'admin', '.de-work:not([disabled])'],
    ['/classroom?tab=create', 'host', '.class-entry'],
    ['/classroom?tab=results', 'host', '.class-filters button[aria-pressed=true]'],
    ['/classroom?tab=open', 'host', '.class-filters button[aria-pressed=true]'],
  ]) {
    const a = await page('deep-' + role)
    await a.goto(target)
    await login(a, role)
    await a.locator(selector).first().waitFor()
    assert(a.url().endsWith(target))
    await a.context().close()
  }
  step('guest-switch')
  const g = await page('practice')
  await g.goto('/classroom?tab=join')
  await g.locator('input[name=code]').waitFor()
  const profile = await g.evaluate(async () => (await (await fetch('/api/v1/me')).json()).data)
  for (const path of ['/login', '/staff', '/admin/defense', '/classroom?tab=create']) {
    await g.goto(path)
    await g.getByRole('alert').waitFor()
    assert(!(await g.locator('.de-work,.class-entry').count()))
  }
  await shot(g, 'guest-denied', 'Khách giữ phiên cá nhân khi mở trang tạo phòng')
  await button(g, 'Đổi sang tài khoản giảng viên').click()
  await login(g, 'admin')
  await button(g, 'Mở phòng thi').waitFor()
  const other = await g.context().newPage()
  await other.goto(record.baseURL + '/staff')
  await button(other, 'Đăng xuất').waitFor()
  await g.goto('/staff')
  await signOut(g)
  await other.locator('input[type=email]').waitFor()
  await g.goto('/classroom?tab=join')
  await g.locator('input[name=code]').waitFor()
  assert.deepEqual(
    await g.evaluate(async () => (await (await fetch('/api/v1/me')).json()).data),
    profile,
  )
  await g.context().close()
  step('ordinary-registration')
  const user = await page('player')
  await user.goto('/register')
  const email = randomUUID() + '@local.test',
    password = randomUUID()
  await user.locator('[name=email]').fill(email)
  await user.locator('[name=password]').fill(password)
  await button(user, 'Tạo tài khoản').click()
  await user.getByText('Hồ sơ của bạn').waitFor()
  await signOut(user)
  await user.goto('/login')
  await user.locator('[name=email]').fill(email)
  await user.locator('[name=password]').fill(password)
  await button(user, 'Đăng nhập').click()
  await user.getByText('Hồ sơ của bạn').waitFor()
  await user.context().close()
  step('invalid-credentials')
  const bad = await page('errors')
  await bad.goto('/login')
  await bad.locator('[name=email]').fill(email)
  await bad.locator('[name=password]').fill(randomUUID())
  await button(bad, 'Đăng nhập').click()
  await bad
    .getByRole('alert')
    .filter({ hasText: /mật khẩu/ })
    .waitFor()
  await shot(bad, 'bad-login', 'Sai thông tin đăng nhập. Trường nhạy cảm đã che')
  step('injected-auth-outage')
  await bad.route(
    '**/api/v1/auth/login',
    (r) => r.fulfill({ status: 503, headers: { 'x-an-binh-version': '2.3' }, json: { code: 'HT_503' } }),
    { times: 1 },
  )
  await button(bad, 'Đăng nhập').click()
  await bad
    .getByRole('alert')
    .filter({ hasText: /xác thực/ })
    .waitFor()
  await shot(bad, 'auth-offline', 'Lỗi xác thực tạm thời, mô phỏng HTTP 503')
  step('injected-profile-outage')
  await bad.route('**/api/v1/me', (r) => r.abort('failed'), { times: 1 })
  await bad.locator('[name=password]').fill(password)
  await button(bad, 'Đăng nhập').click()
  await bad.getByRole('alert').filter({ hasText: /hồ sơ/ }).waitFor()
  await shot(bad, 'profile-offline', 'Lỗi tải hồ sơ sau xác thực, mô phỏng mất phản hồi')
  await button(bad, 'Thử lại').click()
  await bad.getByText('Hồ sơ của bạn').waitFor()
  await bad.context().close()
  step('stale-version-and-mismatched-project')
  for (const field of ['version', 'project']) {
    const s = await page(field)
    await s.route(
      '**/api/v1/auth/session',
      async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        if (field === 'project') json.data.projectId = 'demo-other'
        await route.fulfill({
          response,
          json,
          headers: {
            ...response.headers(),
            ...(field === 'version' ? { 'x-an-binh-version': '2.2' } : {}),
          },
        })
      },
      { times: 1 },
    )
    await s.goto('/staff')
    await s
      .getByRole('alert')
      .filter({ hasText: /phiên bản|môi trường/ })
      .waitFor()
    assert(!(await s.locator('input[type=email]').count()))
    await shot(s, 'mismatch-' + field, 'Chặn gửi thông tin khi không khớp ' + field)
    await s.context().close()
  }
  step('delayed-navigation')
  const a = await page('delayed')
  await a.goto('/login')
  await a.route(
    '**/api/v1/me',
    async (route) => {
      const response = await route.fetch()
      await new Promise((resolve) => setTimeout(resolve, 550))
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const pending = login(a, 'host')
  await a.waitForResponse((r) => r.url().endsWith('/auth/login'))
  await link(a, 'Hướng dẫn').first().click()
  await pending
  await a.getByText('Sổ tay hành trình').waitFor()
  assert(a.url().endsWith('/help'))
  await link(a, 'Giảng viên').click()
  await button(a, 'Đăng xuất').waitFor()
  step('expired-session')
  await a.route(
    '**/api/v1/me',
    (r) => r.fulfill({ status: 401, headers: { 'x-an-binh-version': '2.3' }, json: { code: 'HT_401' } }),
    { times: 1 },
  )
  await a.reload()
  await a
    .getByRole('alert')
    .filter({ hasText: /hết hạn/ })
    .waitFor()
  assert(!(await link(a, 'Tạo phòng thi').count()))
  await shot(a, 'expired', 'Hết hạn phiên. Không còn điều khiển của chủ phòng')
  await a.context().close()
}
