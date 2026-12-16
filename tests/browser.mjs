import { chromium, firefox, webkit } from 'playwright'
import { AxeBuilder } from '@axe-core/playwright'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const base = process.env.PREVIEW ? 'http://127.0.0.1:4173' : 'http://127.0.0.1:5173'
const dir = (process.env.QA_DIR || '.local/qa') + '/',
  run = process.env.RUN || 'review',
  visual = process.argv.includes('--visual')
const meta = {
  requirements: ['FR-01', 'FR-02', 'FR-13', 'FR-14'],
  run,
  ...(fs.existsSync(dir + 'metadata.json') ? JSON.parse(fs.readFileSync(dir + 'metadata.json')) : {}),
}
const results = []
function save(file, content) {
  fs.mkdirSync(dir + file.slice(0, file.lastIndexOf('/') + 1), { recursive: true })
  fs.writeFileSync(dir + file, JSON.stringify(content, null, 2))
}
async function exercise(engine) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({
      baseURL: base,
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    const page = await context.newPage(),
      errors = []
    const label = engine.name(),
      info = label + ' ' + browser.version()
    page.setDefaultTimeout(15000)
    page.on('response', (r) => {
      if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname)
    })
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !/400 \(Bad Request\)/.test(msg.text()))
        errors.push(msg.text().slice(0, 120))
    })
    page.on('request', (req) => {
      if (!/^(http:\/\/127\.0\.0\.1:(4173|5173|9099)\/|data:|blob:)/.test(req.url()))
        errors.push('external request ' + new URL(req.url()).origin)
    })
    const role = (type, name) => page.getByRole(type, { name, exact: true })
    const click = async (name) => role('button', name).click()
    const go = async (path) => {
      await page.goto(path)
      await page.locator('h1').waitFor()
    }
    async function shot(name, device = 'desktop', target = page) {
      await target.evaluate(() => document.fonts.ready)
      const viewport = target.viewportSize(),
        dpr = await target.evaluate(() => devicePixelRatio)
      const size = viewport.width + 'x' + viewport.height
      const file = 'screenshots/' + device + '/' + run + '-' + label + '-' + size + '-' + name + '.png'
      await target.screenshot({
        path: dir + file,
        fullPage: true,
        animations: 'disabled',
        ...(process.env.COMBAT_API
          ? { mask: [target.locator('input[type=email],input[type=password]')], maskColor: '#7f775e' }
          : {}),
      })
      const overflow = await target.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      meta[file] = {
        browserDeviceViewport: info + ' Windows 11 ' + size + ' DPR ' + dpr,
        scenario: name,
        commandRunId: run,
        testCaseId: 'UI-01',
        actualResult: 'PNG, overflow ' + overflow + ' px',
      }
      save('metadata.json', meta)
      assert.ok(overflow <= 0, 'Overflow ' + name + ' ' + overflow)
      if (visual) {
        const baseline = file.replace('/' + run + '-', '/baseline-')
        assert.notEqual(baseline, file)
        assert.deepEqual(
          fs.readFileSync('artifacts/qa/sprint-06/shell/' + baseline),
          fs.readFileSync(dir + file),
          'visual difference ' + file,
        )
      }
    }
    async function scan(name) {
      const axe = await new AxeBuilder({ page }).analyze()
      const violations = axe.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target),
      }))
      results.push({ name, info, violations })
      console.log(name, JSON.stringify(violations))
    }
    async function checkTutorial(actor) {
      await go('/defense/tutorial')
      await role('button', 'Bắt đầu hướng dẫn').waitFor()
      const issued = page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/defense') && r.request().postDataJSON()?.op === 'CREATE',
      )
      await click('Bắt đầu hướng dẫn')
      const response = await issued,
        { requestId, data } = await response.json()
      assert.equal(response.status(), 200)
      assert.equal(requestId, response.headers()['x-request-id'])
      assert.equal(data.mode, 'tutorial')
      assert.equal(data.pins.rules, '2.1')
      assert.equal(data.battle.phase, 'INTRO')
      assert.ok(data.battle.combat)
      assert.equal(data.question, null)
      await role('button', 'Xem đợt 1').waitFor()
      await shot('tutorial-' + actor)
      await page.reload()
      await role('button', 'Xem đợt 1').waitFor()
      await go('/defense/tutorial')
      await role('link', 'Tiếp tục hướng dẫn').waitFor()
      await go('/profile')
      await role('button', 'Đăng xuất').waitFor()
      results.push({ info, actor, requestId, mode: data.mode, rules: data.pins.rules, restored: true })
    }
    if (!visual) {
      await go('/')
      await role('link', 'Chơi cá nhân').waitFor()
      await shot('v2-home')
      await scan('v2-home')
      await role('button', /Kinh tế và biến đổi xã hội/).click()
      await page.getByText(/An Bình có thêm nhà máy/).waitFor()
      await role('button', /Lợi ích và liên minh/).click()
      await page.getByText(/Nông dân muốn bán lúa/).waitFor()
    }
    await go('/legacy')
    await shot('home')
    await scan('home')
    await page.keyboard.press('Tab')
    await role('button', /Hà Nội/).focus()
    await page.keyboard.press('Enter')
    assert.ok(await page.getByText(/Bên dòng sông Hồng/).isVisible())
    await role('button', /Tổng tiến công/).click()
    await page.getByText(/55 ngày/).waitFor()
    await page.getByRole('link', { name: 'Hướng dẫn', exact: true }).click()
    await role('heading', 'Sổ tay hành trình').waitFor()
    await page.goBack()
    await page.locator('.hero').waitFor()
    await page.goForward()
    await page.locator('.panel').waitFor()
    await go('/?room=VNR202')
    await page.getByText(/Mã VNR202/).waitFor()
    await shot('link')
    await go('/admin')
    await page.waitForURL('**/login?next=/admin')
    await shot('login')
    await scan('login')
    await page.getByLabel('Email').fill('unknown@local.test')
    await page.getByLabel('Mật khẩu').fill('invalid-demo')
    await click('Đăng nhập')
    await page.getByRole('alert').waitFor()
    await shot('auth-error', 'errors')
    await page.getByText('Dùng phiên khách').click()
    await click('Vào với vai trò khách')
    await role('heading', 'Không có quyền truy cập').waitFor()
    await shot('forbidden', 'errors')
    await go('/profile')
    await page.getByLabel('Biệt danh').fill('Sen Trắng')
    await page.getByLabel('Giảm chuyển động').check()
    await click('Lưu thay đổi')
    await page.getByText('Đã lưu thay đổi.').waitFor()
    await page.reload()
    await page.getByLabel('Biệt danh').waitFor()
    assert.equal(await page.getByLabel('Biệt danh').inputValue(), 'Sen Trắng')
    assert.ok(await page.getByLabel('Giảm chuyển động').isChecked())
    await shot('profile')
    await scan('profile')
    if (process.env.COMBAT_API) await checkTutorial('guest')
    await click('Đăng xuất')
    await page.waitForURL('**/login?next=/profile')
    await page.getByText('Tạo tài khoản mới').click()
    await role('heading', 'Tạo tài khoản').waitFor()
    await page.getByLabel('Email').fill('user' + crypto.randomUUID() + '@local.test')
    await page.getByLabel('Mật khẩu').fill(crypto.randomUUID())
    assert.ok(await page.locator('form').evaluate((form) => form.checkValidity()))
    await click('Tạo tài khoản')
    await role('heading', 'Hồ sơ của bạn')
      .waitFor()
      .catch(async (e) => {
        console.log(page.url(), await page.locator('body').innerText(), errors)
        throw e
      })
    if (process.env.COMBAT_API) await checkTutorial('registered')
    await click('Đăng xuất')
    await page.waitForURL('**/login?next=/profile')
    const account = JSON.parse(fs.readFileSync('.local/accounts.json')).find((a) => a.role === 'admin')
    await go('/admin')
    await page.getByLabel('Email').fill(account.email)
    await page.getByLabel('Mật khẩu').fill(account.password)
    const summary = page.waitForResponse((r) => r.url().endsWith('/admin/summary') && r.status() === 200)
    await click('Đăng nhập')
    const count = (await (await summary).json()).data.roles
    assert.ok(count >= 5)
    await page.getByText('Phân quyền · ' + count, { exact: true }).waitFor()
    await clickLinkProfile()
    async function clickLinkProfile() {
      await page.getByRole('link', { name: 'Hồ sơ', exact: true }).click()
      await click('Đăng xuất')
      await page.waitForURL('**/login?next=/profile')
    }
    await go('/khong-ton-tai')
    await role('heading', 'Không tìm thấy trang').waitFor()
    await shot('not-found', 'errors')
    if (label === 'chromium') {
      const mobile = await browser.newContext({
        baseURL: base,
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
        reducedMotion: 'reduce',
      })
      const tab = await mobile.newPage()
      tab.on('pageerror', (e) => errors.push(e.message))
      for (const [width, height, device] of [
        [390, 844, 'mobile'],
        [320, 640, 'mobile'],
        [844, 390, 'mobile'],
        [768, 1024, 'tablet'],
        [1920, 1080, 'projector'],
      ]) {
        await tab.setViewportSize({ width, height })
        for (const [url, name] of [
          ...(!visual ? [['/', 'v2-home']] : []),
          ['/legacy', 'home'],
          ['/login', 'login'],
          ['/absent', 'error'],
        ]) {
          await tab.goto(url)
          await tab.locator('h1').waitFor()
          await shot(name, device, tab)
          if (name === 'home') {
            await tab.getByRole('button', { name: /Hà Nội/ }).tap()
            await tab.getByText(/Bên dòng sông/).waitFor()
          }
        }
      }
      await mobile.close()
    }
    results.push({ info, base, errors, time: new Date() })
    assert.deepEqual(errors, [])
    assert.deepEqual(
      results
        .flatMap((s) => s.violations || [])
        .filter((x) => ['serious', 'critical'].includes(x.impact)),
      [],
    )
    console.log(info, 'PASS')
  } finally {
    await browser.close()
    save('test-results/e2e/' + run + '.json', results)
  }
}
for (const engine of process.env.ALL ? [chromium, firefox, webkit] : [chromium]) await exercise(engine)
