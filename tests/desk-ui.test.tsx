// @vitest-environment jsdom
import { afterEach, it, vi, expect } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { useIdentity, type Services } from '../apps/web/src/services'
import type { Role } from '../packages/contracts/src'
import Desk from '../apps/web/src/Desk'
import { cardSchema } from '../packages/game-rules/src/education'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
function mount(path: string, data: object, role: Role = 'admin', fail = false) {
  useIdentity.setState({ me: { role, revision: 1, name: 'Lớp', reduceMotion: false } })
  const send = vi.fn(async () => ({ version: 'demo-1', total: 0, ...data }))
  if (fail) send.mockRejectedValueOnce(Error('Dữ liệu thử')).mockRejectedValueOnce(Error('Thử lại'))
  const session = { request: send } as unknown as Services
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/host/report/:id" element={<Desk session={session} />} />
        <Route path="*" element={<Desk session={session} />} />
      </Routes>
    </MemoryRouter>,
  )
  return send
}
const click = async (text: string, index = 0) => {
  const buttons = await screen.findAllByRole('button', { name: text })
  await act(async () => {
    fireEvent.click(buttons[index])
  })
}
const value = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: false }), { target: { value } })
function downloads() {
  const url = vi.fn(() => 'blob:test')
  Object.defineProperties(URL, {
    createObjectURL: { value: url, configurable: true },
    revokeObjectURL: { value: vi.fn(), configurable: true },
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  return url
}
it('guards private pages, recovers failed queries, filters, paginates and navigates room history', async () => {
  const denied = mount('/admin/users', {}, 'host')
  expect(screen.getByText('Không có quyền truy cập')).toBeTruthy()
  expect(denied).not.toHaveBeenCalled()
  cleanup()
  const room = {
    id: 'test',
    code: 'CODE',
    state: 'ARCHIVED',
    title: 'Lớp mình',
    updated: 1,
    owned: true,
  }
  for (const tab of ['host', 'leaderboard', 'admin/reports']) {
    const send = mount(
      '/' + tab,
      {
        rooms: [room, { ...room, id: 'two', owned: false, state: 'LOBBY' }],
        total: 40,
        counts: { rooms: 40 },
      },
      tab === 'host' ? 'host' : 'admin',
      true,
    )
    expect((await screen.findByRole('alert')).textContent).toContain('Dữ liệu')
    await click('Thử lại')
    expect((await screen.findByRole('alert')).textContent).toContain('Kiểm tra quyền')
    await click('Thử lại')
    expect(screen.getByText('Xem báo cáo').getAttribute('href')).toBe('/host/report/test')
    await click('Trang sau')
    expect(send).toHaveBeenLastCalledWith('/desk', expect.objectContaining({ page: 1 }))
    await click('Trang trước')
    await act(async () => {
      value('Lọc trạng thái', 'closed')
    })
    value('Từ khóa', '  Mây ')
    await click('Tìm')
    expect(send).toHaveBeenLastCalledWith(
      '/desk',
      expect.objectContaining({ term: 'Mây', filter: 'closed', page: 0 }),
    )
    await click('Làm mới')
    cleanup()
  }
})
it('keeps roles explicit, confirms mutations, renders settings, awards and logs', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const send = mount('/admin/users', {
    users: [
      { uid: 'a', name: 'A', role: 'admin' },
      { uid: 'b', name: 'B', role: 'player', revision: 2 },
    ],
  })
  await screen.findByText('B')
  value('Vai trò của B', 'editor')
  await click('Cập nhật quyền')
  expect(send).toHaveBeenCalledTimes(1)
  await click('Cập nhật quyền')
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(send).toHaveBeenCalledWith('/desk', { op: 'role', uid: 'b', revision: 2, role: 'editor' })
  cleanup()
  const conf = mount('/admin/settings', {
    config: { capacity: 44, announcement: 'Lớp mới', revision: 1 },
  })
  await screen.findByDisplayValue('44')
  value('Số chỗ', '36')
  await click('Lưu thiết lập')
  expect(conf).toHaveBeenLastCalledWith('/desk', expect.objectContaining({ capacity: 36, revision: 1 }))
  expect(screen.getByText('Đã lưu thiết lập.')).toBeTruthy()
  cleanup()
  mount('/admin/audit', { log: [{ operation: 'Duyệt', at: 1, actor: 'A', target: 'B' }] })
  expect(await screen.findByText('A → B')).toBeTruthy()
  cleanup()
  mount(
    '/achievements',
    {
      awards: [
        { chapter: 1, id: 's', badges: [], room: false },
        { chapter: 0, id: 't', room: true, badges: ['Giỏi'] },
      ],
    },
    'player',
  )
  expect(await screen.findByText('Chưa có huy hiệu')).toBeTruthy()
  expect(screen.getByText('Giỏi')).toBeTruthy()
})
it('exports only current report, with CSV, workbook, print and an empty state', async () => {
  const make = downloads(),
    print = vi.spyOn(window, 'print').mockImplementation(() => {})
  const report = {
    title: 'Kết quả thử',
    chapter: 0,
    state: 'FINISHED',
    data: btoa('demo'),
    rows: [{ rank: 1, name: 'Hà', score: 500 }],
    questions: [{ id: 'C1', correct: 1, missed: 1, wrong: 0 }],
  }
  const send = mount('/host/report/abc', { report }, 'host')
  expect(await screen.findByText('50%')).toBeTruthy()
  value('Từ khóa', 'Hà')
  await click('Tìm')
  for (const f of ['CSV', 'XLSX', 'In hoặc lưu PDF']) await click(f)
  expect(make).toHaveBeenCalledTimes(2)
  expect(print).toHaveBeenCalledOnce()
  expect(send).toHaveBeenLastCalledWith('/desk', {
    op: 'report',
    id: 'abc',
    term: 'Hà',
    format: 'print',
  })
  cleanup()
  mount('/host/report/abc', { report: { ...report, rows: [] } })
  expect(await screen.findByText('Không có kết quả phù hợp.')).toBeTruthy()
})
const q = {
  id: 'q',
  prompt: 'Câu thử',
  chapter: 0,
  type: 'image',
  seconds: 30,
  options: ['A', 'B'],
  answers: ['A'],
  asset: '/pho.png',
  alt: 'Thành phố',
  sources: ['VN01'],
}
const draft = { items: [q], id: 's', revision: 1, status: 'DRAFT' }
it('edits lists, previews diffs, guards unsaved changes and handles import errors', async () => {
  const make = downloads()
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
  const published = Array.from({ length: 9 }, (_, i) => ({
    ...q,
    id: 'q' + i,
    prompt: i === 8 ? '=Bản cuối' : q.prompt + i,
  }))
  const send = mount('/admin/questions', { published, drafts: [draft] })
  await click('Xuất CSV')
  await click('Xuất JSON')
  expect(make).toHaveBeenCalledTimes(2)
  await click('Xem thêm danh mục')
  expect(screen.getByText('=Bản cuối')).toBeTruthy()
  await click('Lùi danh mục')
  await click('Soạn từ bản này')
  value('Phương án', 'A\nC')
  value('Chương', '1')
  value('Câu hỏi', 'Điều chỉnh')
  expect(fireEvent(window, new Event('beforeunload', { cancelable: true }))).toBe(false)
  await click('Đóng')
  expect(screen.getByText('Thay đổi chưa lưu')).toBeTruthy()
  send.mockResolvedValueOnce({
    version: 'demo-1',
    total: 1,
    items: [{ ...published[0], prompt: 'Điều chỉnh' }],
    issues: [],
  } as never)
  await click('Kiểm tra và xem trước')
  expect(document.querySelector('del')?.textContent).toContain(q.prompt)
  expect(send).toHaveBeenLastCalledWith(
    '/desk',
    expect.objectContaining({ op: 'preview', text: expect.stringContaining('"chapter":1') }),
  )
  send.mockResolvedValueOnce({ draft } as never)
  await click('Lưu bản nháp')
  expect(screen.getByText('Đã lưu bản nháp.')).toBeTruthy()
  await click('Xóa bản nháp')
  await click('Tạo bản thảo')
  expect((screen.getByLabelText('Mã nội dung') as HTMLInputElement).value).toBe('')
  await click('Đóng')
  await click('Nhập JSON hoặc CSV')
  value('Định dạng', 'CSV')
  value('Dữ liệu nhập', 'sai')
  const file = screen.getByLabelText('Tệp nội dung')
  fireEvent.change(file, { target: { files: [{ size: 180001 }] } })
  expect(screen.getByText('Tệp quá lớn.')).toBeTruthy()
  await act(async () => {
    fireEvent.change(file, { target: { files: [{ size: 1, name: 'a.csv', text: async () => 'abc' }] } })
  })
  send.mockResolvedValueOnce({ items: [], issues: ['Dòng 1'] } as never)
  await click('Kiểm tra và xem trước')
  expect(screen.getByText('Dòng 1')).toBeTruthy()
  expect(send).toHaveBeenLastCalledWith('/desk', expect.objectContaining({ format: 'CSV', text: 'abc' }))
})
it('enforces review steps and displays history, map and card previews', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const send = mount('/admin/questions', { drafts: [draft], published: [q] })
  for (const [status, button] of [
    ['DRAFT', 'Gửi duyệt'],
    ['IN_REVIEW', 'Trả lại'],
    ['IN_REVIEW', 'Phê duyệt'],
    ['APPROVED', 'Phát hành'],
    ['PUBLISHED', 'Lưu trữ phiên bản'],
  ]) {
    send.mockResolvedValueOnce({
      draft: { ...draft, status, released: 'demo-1' },
      history: [draft, { ...draft, revision: 0 }],
    } as never)
    await click('Mở hồ sơ')
    expect(screen.getByText('Lịch sử phiên bản')).toBeTruthy()
    if (button === 'Trả lại') value('Ghi chú', 'Cần sửa')
    await click(button)
    expect(screen.getByText('Đã ghi nhận · ' + button)).toBeTruthy()
  }
  cleanup()
  mount(
    '/admin/campaigns',
    {
      published: [
        { id: 'a', name: 'Rừng', terrain: 'forest', chapter: 0, brief: 'Rừng xanh', source: 'VN01' },
      ],
    },
    'reviewer',
  )
  await click('Xem nội dung')
  expect(screen.getByAltText('Minh họa bản đồ').getAttribute('src')).toBe('/rung.png')
  cleanup()
  mount(
    '/admin/cards',
    { published: [{ id: 'a', name: 'Thẻ', effect: cardSchema.options[0] }] },
    'editor',
  )
  await click('Soạn từ bản này')
  expect(screen.getByLabelText('Hiệu ứng', { exact: false })).toBeTruthy()
})
it('checks image upload limits, sends image data and deletes unbound media', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const send = mount('/admin/media', {
    media: [{ id: 'a', name: 'Ảnh thử' }],
    src: 'data:image/png;base64,AA==',
  })
  const form = (await screen.findByText('Tải ảnh lên')).closest('form')!
  fireEvent.submit(form)
  expect(screen.getByRole('alert').textContent).toContain('128 KiB')
  const original = FormData.prototype.get
  vi.spyOn(FormData.prototype, 'get').mockImplementation(function (this: FormData, k) {
    return k === 'image' ? new File(['ok'], 'ok.png', { type: 'image/png' }) : original.call(this, k)
  })
  fireEvent.submit(form)
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/desk',
      expect.objectContaining({ op: 'upload', data: btoa('ok') }),
    ),
  )
  await click('Xem ảnh')
  expect(screen.getByAltText('Xem trước ảnh thư viện')).toBeTruthy()
  await click('Xóa ảnh')
  expect(screen.queryByAltText('Xem trước ảnh thư viện')).toBeNull()
})
