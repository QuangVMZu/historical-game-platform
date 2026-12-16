// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { useIdentity, type Services } from '../apps/web/src/services'
import type { Role } from '../packages/contracts/src'
import DefenseQuestion from '../apps/web/src/DefenseQuestion'
import DefenseEditor from '../apps/web/src/DefenseEditor'
import {
  anBinhVersion,
  defenseDemoVersion,
  type DefenseItem,
} from '../packages/contracts/src/defense-content'
import {
  inspectDefense,
  type DefenseDraft,
  type DeskDefenseInput,
  type DraftState,
} from '../packages/contracts/src/defense-content-editor'
import data from '../content/defense/demo.json'

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = false
      },
    },
  })
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const click = (s: string) => fireEvent.click(screen.getByText(s, { exact: true }))
const cancel = (e: Element) => fireEvent(e, new Event('cancel', { cancelable: true }))
const q = {
  id: '1',
  prompt: 'Câu hỏi mẫu?',
  tier: 1,
  options: ['Một', 'Hai', 'Ba', 'Bốn'].map((text, i) => ({ id: 'o' + i, text })),
}
const props = { question: q, campaign: 1, wave: 3, busy: false, error: '' }
it('keeps choices stable, blocks repeat Enter, retries errors and restores focus', () => {
  const origin = document.createElement('button')
  document.body.append(origin)
  origin.focus()
  const onPause = vi.fn(),
    onAnswer = vi.fn(),
    onNext = vi.fn()
  const view = { ...props, onPause, onAnswer, onNext }
  const { rerender, unmount } = render(<DefenseQuestion {...view} />)
  const modal = screen.getByRole('dialog')
  expect(document.activeElement).toBe(screen.getByText(q.prompt))
  expect(screen.getByText(/Chiến dịch 2\/3/)).toBeTruthy()
  fireEvent.keyDown(modal, { key: 'Enter' })
  fireEvent.keyDown(modal, { key: 'b' })
  fireEvent.keyDown(modal, { key: 'Enter', repeat: true })
  fireEvent.keyDown(modal, { key: 'd', altKey: true })
  expect(onAnswer).not.toHaveBeenCalled()
  expect((screen.getAllByRole('radio')[1] as HTMLInputElement).checked).toBe(true)
  fireEvent.keyDown(modal, { key: '4' })
  fireEvent.keyDown(modal, { key: 'Enter' })
  click('Xác nhận')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith('o3')
  rerender(<DefenseQuestion {...view} busy />)
  expect(screen.getByText(/Đang gửi/)).toBeTruthy()
  cancel(modal)
  expect(onPause).not.toHaveBeenCalled()
  rerender(<DefenseQuestion {...view} error="Gián đoạn" />)
  expect(screen.getByRole('alert').textContent).toContain('Gián đoạn')
  click('Gửi lại')
  expect(onAnswer).toHaveBeenCalledTimes(2)
  rerender(
    <DefenseQuestion
      {...view}
      feedback={{
        correct: true,
        points: 120,
        credits: 30,
        answer: 'Bốn',
        source: 'Tài liệu',
        explanation: 'Đáp án đã ghi',
      }}
    />,
  )
  expect(screen.getByText(/Chính xác/).textContent).toContain('+30')
  expect(document.activeElement?.className).toBe('dv-answer')
  click('Câu tiếp theo')
  expect(onNext).toHaveBeenCalledOnce()
  cancel(modal)
  expect(onPause).toHaveBeenCalledOnce()
  unmount()
  expect(document.activeElement).toBe(origin)
  origin.remove()
})
it('handles skip confirmation, classroom expiry and no early key, local image errors, hard transition', () => {
  const onAnswer = vi.fn(),
    onNext = vi.fn()
  const question = {
    ...q,
    image: '/rung.png',
    alt: 'Ảnh cánh rừng',
    tier: 2,
    options: q.options.map((o) => ({ ...o, text: o.text.repeat(55) })),
  }
  const view = { ...props, onAnswer, question }
  const { rerender } = render(<DefenseQuestion {...view} remaining={9.4} />)
  expect(screen.getByRole('timer').textContent).toContain('10')
  fireEvent.error(screen.getByAltText('Ảnh cánh rừng'))
  click('Thử lại ảnh')
  expect(screen.getByAltText(question.alt)).toBeTruthy()
  fireEvent.load(screen.getByAltText(question.alt))
  click('Bỏ qua')
  click('Quay lại')
  click('Bỏ qua')
  cancel(screen.getByRole('dialog'))
  click('Bỏ qua')
  click('Xác nhận bỏ qua')
  expect(onAnswer).toHaveBeenCalledExactlyOnceWith(null)
  const result = { correct: false, points: 0, credits: 0 }
  rerender(<DefenseQuestion {...view} feedback={result} remaining={4} />)
  expect(screen.getByText(/Đã bỏ qua/)).toBeTruthy()
  expect(screen.queryByText('Đáp án đúng')).toBeNull()
  rerender(<DefenseQuestion {...view} remaining={0} />)
  expect(screen.getByText(/Đang đồng bộ/)).toBeTruthy()
  rerender(<DefenseQuestion {...view} feedback={{ ...result, expired: true }} />)
  expect(screen.getByText(/Hết giờ/)).toBeTruthy()
  rerender(
    <DefenseQuestion {...view} question={{ ...question, id: '2' }} feedback={result} onNext={onNext} />,
  )
  expect(screen.getByText(/Chưa đúng/)).toBeTruthy()
  click('Bố trí lực lượng')
  expect(onNext).toHaveBeenCalledOnce()
})

const items = data.map((row) => ({
  ...row,
  source: 'Bảo tàng · https://example.edu/history',
})) as DefenseItem[]
const demo: DefenseDraft = {
  id: defenseDemoVersion,
  name: 'Bản gốc',
  revision: 1,
  status: 'PUBLISHED',
  reason: 'Dữ liệu mô phỏng',
  own: false,
  updated: 0,
}
const pending = { ...demo, id: 'B', status: 'IN_REVIEW' as const, name: 'Bản lớp' }
function setup(role: Role, record: DefenseDraft = pending, offline = false) {
  useIdentity.setState({ me: { role, revision: 1, name: 'Lớp', reduceMotion: false } })
  let draft = record,
    active = demo.id,
    current = items
  const request = vi.fn(async (_path: string, input: DeskDefenseInput) => {
    if (offline) {
      offline = false
      throw new TypeError('network')
    }
    if (input.action === 'list')
      return {
        drafts: input.after ? [] : [draft],
        versions: [demo, draft]
          .filter((d) => d.status === 'PUBLISHED')
          .map((d) => ({ ...d, version: d.id, active: d.id === active })),
        next: input.after ? undefined : 'B',
      }
    if (input.action === 'read')
      return input.id === demo.id ? { draft: demo, items } : { draft, items: current }
    if (input.action === 'check')
      return input.text === 'bad' ? { errors: ['Tệp lỗi'] } : inspectDefense(items)
    if (input.action === 'rollback') {
      active = input.version
      return {}
    }
    if (input.action === 'save') current = input.items as DefenseItem[]
    if (input.action === 'publish') active = draft.id
    const next: Record<string, DraftState> = {
      save: 'DRAFT',
      submit: 'IN_REVIEW',
      approve: 'APPROVED',
      reject: 'DRAFT',
      publish: 'PUBLISHED',
      archive: 'ARCHIVED',
    }
    draft = { ...draft, status: next[input.action], revision: draft.revision + 1 }
    return { draft }
  })
  render(
    <MemoryRouter>
      <DefenseEditor session={{ request } as unknown as Services} />
    </MemoryRouter>,
  )
  return request
}
const change = (element: Element, value: string) => fireEvent.change(element, { target: { value } })
const hit = async (text: string) =>
  act(async () => {
    click(text)
  })
const field = (selector: string) => document.querySelector(selector)!
const file = async (name: string, text: string, size = 3) =>
  act(async () => {
    fireEvent.change(field('input[type=file]'), {
      target: { files: [{ name, size, text: async () => text }] },
    })
  })
const draftButton = () =>
  act(async () => {
    fireEvent.click(field('aside button:nth-of-type(2)'))
  })
const first = () => fireEvent.click(field('.de-grid button'))
const ready = () => screen.findByText('15/15 ô')
it('denies nonstaff, recovers network failure and paginates the review queue', async () => {
  const denied = setup('player')
  expect(denied).not.toHaveBeenCalled()
  cleanup()
  const send = setup('admin', pending, true)
  await screen.findByText(/Mất kết nối/)
  await hit('Tải lại')
  await ready()
  await hit('Xem thêm')
  expect(screen.queryByText('Xem thêm')).toBeNull()
  change(screen.getByLabelText('Trạng thái phiên bản'), 'DRAFT')
  expect(field('aside').textContent).not.toContain('Bản lớp')
  change(screen.getByLabelText('Trạng thái phiên bản'), '')
  await draftButton()
  change(field('.de-main textarea'), 'Thiếu nguồn')
  await hit('Trả lại')
  expect(send.mock.calls.some(([, i]) => i.action === 'reject')).toBe(true)
  await act(async () => {
    fireEvent.click(field('aside button'))
  })
  expect(screen.getByDisplayValue('Bản gốc')).toBeTruthy()
})
it('reviews a release, publishes, compares versions, restores and archives', async () => {
  const send = setup('reviewer')
  await ready()
  await draftButton()
  change(field('.de-main textarea'), 'Đã kiểm tra nguồn')
  await hit('Phê duyệt')
  await hit('Phát hành')
  expect(screen.getByText(/Đang áp dụng/)).toBeTruthy()
  await act(async () => {
    change(screen.getByLabelText('Bản đối chiếu'), demo.id)
  })
  await hit('Khôi phục bản đã chọn')
  await draftButton()
  await hit('Lưu trữ')
  expect(send.mock.calls.map(([, i]) => i.action)).toEqual(
    expect.arrayContaining(['approve', 'publish', 'rollback', 'archive']),
  )
})
it('edits the grid, moves a question, previews, removes, imports and submits a draft', async () => {
  const send = setup('editor', { ...pending, status: 'DRAFT', own: true })
  await ready()
  await hit('Tạo bản sao để sửa')
  const trigger = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(trigger)
  expect(trigger.defaultPrevented).toBe(true)
  change(screen.getByLabelText('Tên phiên bản'), 'Lớp kiểm thử')
  change(screen.getByLabelText('Tìm câu hỏi'), 'ngữ cảnh')
  expect(field('.de-grid button').hasAttribute('disabled')).toBe(true)
  change(screen.getByLabelText('Tìm câu hỏi'), '')
  click('Đổi vị trí')
  click('Hủy đổi')
  click('Đổi vị trí')
  change(field('.de-main label select'), items[1].id)
  first()
  expect(field('.de-grid button').textContent).toContain(items[1].prompt)
  first()
  change(field('.de-modal textarea'), 'Câu nào thuộc miền Trung?')
  change(screen.getByLabelText('Lựa chọn A'), 'Huế')
  fireEvent.click(field('.de-modal input[type=radio]'))
  change(document.querySelectorAll('.de-modal textarea')[1], 'Lời giải tiếng Việt')
  change(document.querySelectorAll('.de-modal textarea')[2], 'Sai')
  change(field('.de-modal select'), '/rung.png')
  change(screen.getByLabelText('Mô tả ảnh bằng tiếng Việt'), 'Rừng xanh thẳm')
  click('Xem trước')
  fireEvent.click(field('.dv-question input'))
  click('Xác nhận')
  expect(screen.getByText(/Chính xác/)).toBeTruthy()
  cancel(field('.dv-question'))
  click('Áp dụng vào lưới')
  expect(screen.getByText(/trích dẫn có đường dẫn/)).toBeTruthy()
  change(document.querySelectorAll('.de-modal textarea')[2], 'Nguồn · https://example.edu/x')
  change(field('.de-modal select'), '')
  click('Áp dụng vào lưới')
  expect(field('.de-grid button').textContent).toContain('Câu nào')
  first()
  change(field('.de-modal textarea'), 'Thay câu hỏi?')
  vi.mocked(confirm).mockReturnValueOnce(false)
  cancel(field('.de-modal'))
  expect(field('.de-modal')).toBeTruthy()
  cancel(field('.de-modal'))
  first()
  vi.mocked(confirm).mockReturnValueOnce(false)
  click('Gỡ câu')
  expect(field('.de-modal')).toBeTruthy()
  click('Gỡ câu')
  expect(screen.getByText('14/15 ô')).toBeTruthy()
  await act(async () => {
    change(screen.getByLabelText('Bản đối chiếu'), demo.id)
  })
  expect(screen.getAllByText(/Bản đối chiếu ·/).length).toBeGreaterThan(0)
  change(screen.getByLabelText('Bản đối chiếu'), '')
  change(screen.getByLabelText('Tìm câu hỏi'), 'mùa')
  change(screen.getByLabelText('Tìm câu hỏi'), '')
  fireEvent.change(field('input[type=file]'), { target: { files: [] } })
  first()
  fireEvent.click(screen.getByLabelText('Đóng'))
  click('Thi lớp · 45/45')
  click('2. Bảo vệ Hà Nội')
  click('Hướng dẫn · 3/3')
  expect(screen.getByText('3/3 ô')).toBeTruthy()
  await file('a.csv', 'bad')
  expect(screen.getByText('Tệp lỗi')).toBeTruthy()
  await file('a.csv', 'x', 300000)
  expect(screen.getByText(/vượt giới hạn/)).toBeTruthy()
  await file('a.json', 'ok')
  click('Hủy nhập')
  await file('a.csv', 'ok')
  click('Áp dụng tệp')
  await hit('Lưu bản nháp')
  await hit('Gửi duyệt')
  expect(send.mock.calls.map(([, i]) => i.action)).toEqual(
    expect.arrayContaining(['check', 'save', 'submit']),
  )
  click('Tạo lưới trống')
  expect(screen.getByText('0/3 ô')).toBeTruthy()
  await hit('Tải lại')
  expect(confirm).toHaveBeenCalled()
}, 15000)
it('exports both formats while retaining a read-only view', async () => {
  setup('reviewer')
  await ready()
  const create = vi.fn(() => 'blob:test')
  Object.defineProperties(URL, {
    createObjectURL: { value: create, configurable: true },
    revokeObjectURL: { value: vi.fn(), configurable: true },
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.useFakeTimers()
  try {
    click('Xuất JSON')
    click('Xuất CSV')
    expect(create).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1500)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
  first()
  expect(field('.de-modal fieldset').hasAttribute('disabled')).toBe(true)
  click('Xem trước')
  click('Đóng xem trước')
})

const academicItems: DefenseItem[] = JSON.parse(readFileSync('.local/mln131/bank.json', 'utf8')).items
function sharedSetup() {
  useIdentity.setState({ me: { role: 'editor', revision: 1, name: 'Lớp', reduceMotion: false } })
  const original = { ...demo, id: anBinhVersion, name: 'An Bình' }
  const id = 'mln131-an-binh-ch5-' + 'a'.repeat(20)
  let edited: DefenseDraft = { ...demo, id, own: true, name: 'Tệp thử', status: 'DRAFT' }
  let rows = academicItems
  const send = vi.fn(async (_url: string, data: DeskDefenseInput) => {
    switch (data.action) {
      case 'list':
        return {
          drafts: [edited],
          versions: [{ version: anBinhVersion, name: original.name, active: true }],
        }
      case 'read':
        return data.id === anBinhVersion
          ? { draft: original, items: academicItems }
          : { draft: edited, items: rows }
      case 'history':
        return { draft: { ...edited, revision: data.revision }, items: academicItems }
      case 'check':
        if (data.text === '[]') return { errors: ['Nhập từ 1 đến 93 câu trong một danh sách'] }
        return inspectDefense(data.text === 'old' ? items : academicItems)
      case 'save':
        rows = data.items as DefenseItem[]
        edited = { ...edited, revision: data.revision + 1 }
        return { draft: edited }
      case 'delete':
        rows = []
        edited = { ...edited, status: 'DELETED' }
        return { draft: edited }
    }
  })
  render(
    <MemoryRouter>
      <DefenseEditor session={{ request: send } as unknown as Services} />
    </MemoryRouter>,
  )
  return send
}
it('E04 · list filters, keyboard-accessible rows, multi preview, placement, additions, deletion, private imports and historical diffs', async () => {
  const send = sharedSetup()
  await ready()
  const label = (name: string) => screen.getByLabelText(name)
  const rows = () => document.querySelectorAll('.de-list button')
  click('Danh sách câu hỏi')
  expect(rows()).toHaveLength(45)
  change(label('Lọc loại câu'), 'Chọn nhiều')
  expect(rows()).toHaveLength(7)
  change(label('Lọc chương'), '1')
  change(label('Lọc độ khó'), 'Dễ')
  expect(rows()).toHaveLength(0)
  change(label('Lọc chương'), '')
  change(label('Lọc độ khó'), 'Khó')
  change(label('Lọc nguồn'), 'mln131-t0')
  change(label('Tìm câu hỏi'), '27')
  expect(rows()).toHaveLength(1)
  fireEvent.click(rows()[0])
  click('Xem trước')
  const popup = field('.dv-question')
  for (const n of academicItems.find((i) => i.stt === 27)!.correctIndices!)
    fireEvent.keyDown(popup, { key: String(n + 1) })
  click('Xác nhận')
  expect(screen.getByText(/Chính xác/)).toBeTruthy()
  click('Đóng xem trước')
  fireEvent.click(label('Đóng'))
  click('Tạo bản sao để sửa')
  fireEvent.click(label('Mở câu 27'))
  change(label('Loại câu hỏi'), 'Đơn chọn')
  fireEvent.click(field('.de-modal input[type=radio]'))
  change(label('Loại câu hỏi'), 'Chọn nhiều')
  const boxes = document.querySelectorAll('.de-modal input[type=checkbox]')
  for (const n of [1, 1, 2]) fireEvent.click(boxes[n])
  const row = academicItems.find((i) => i.stt === 27)!
  change(label('Mức độ gốc'), row.originalCognitiveLevel + ' · thử')
  change(label('Mục và luận điểm'), row.topic + ' · thử')
  change(label('Lựa chọn A'), row.options[0] + ' ')
  change(label('Tài liệu đối chiếu'), 'mln131-study')
  click('Áp dụng vào lưới')
  change(label('Lọc nguồn'), '')
  fireEvent.click(label('Mở câu 27'))
  click('Xóa câu')
  change(label('Lọc loại câu'), 'empty')
  change(label('Lọc nguồn'), '')
  expect(rows()).toHaveLength(1)
  click('Thêm câu hỏi')
  const newSlot = label('Vị trí trong lưới') as HTMLSelectElement
  expect(newSlot.options).toHaveLength(1)
  fireEvent.click(label('Đóng'))
  click('Lưới phân bổ')
  click('Đổi vị trí')
  fireEvent.click(document.querySelectorAll('.de-grid button')[1])
  await file('older.json', 'old')
  expect(screen.getByText(/Tệp không thuộc ngân hàng/)).toBeTruthy()
  await file('empty.json', '[]')
  expect(screen.getByText(/Dùng tệp An Bình gồm 1 đến 45 câu/)).toBeTruthy()
  await file('bank.csv', 'ok')
  click('Áp dụng tệp')
  await hit('Lưu bản nháp')
  await act(async () => {
    change(label('Lịch sử bản đang mở'), '1')
  })
  await act(async () => {
    change(label('Bản đối chiếu'), anBinhVersion)
  })
  await hit('Xóa bản nháp')
  await hit('An Bình · Bản gốc')
  click('Tạo lưới trống')
  click('Thêm câu hỏi')
  const slot = label('Vị trí trong lưới') as HTMLSelectElement
  change(slot, slot.options[14].value)
  expect(slot.selectedIndex).toBe(14)
  change(label('Mức độ gốc'), row.originalCognitiveLevel!)
  change(label('Mục và luận điểm'), row.topic!)
  change(field('.de-modal textarea'), row.prompt)
  for (const [n, text] of row.options.entries()) change(label('Lựa chọn ' + 'ABCD'[n]), text)
  change(label('Nguồn đối chiếu · trang hoặc đoạn'), row.source)
  change(label('Lời giải'), row.explanation)
  change(label('Loại câu hỏi'), 'Chọn nhiều')
  for (const [n, option] of document
    .querySelectorAll<HTMLInputElement>('.de-modal input[type=checkbox]')
    .entries())
    if (option.checked !== row.correctIndices!.includes(n)) fireEvent.click(option)
  click('Áp dụng vào lưới')
  click('Danh sách câu hỏi')
  expect(screen.getByText('Mới')).toBeTruthy()
  fireEvent.click(document.querySelector('.de-list button[aria-label^="Mở câu "]')!)
  fireEvent.click(label('Đóng'))
  expect(send.mock.calls.map(([, input]) => input.action)).toEqual(
    expect.arrayContaining(['history', 'save', 'delete', 'check']),
  )
}, 20000)

it('keeps only same-slot selections until feedback, expiry or a new question', () => {
  const answer = vi.fn()
  const question = { ...q, id: 'slot-07', required: 2 }
  const view = { ...props, question, onAnswer: answer }
  sessionStorage.clear()
  const first = render(<DefenseQuestion {...view} />)
  const modal = screen.getByRole('dialog')
  fireEvent.keyDown(modal, { key: 'A' })
  fireEvent.keyDown(modal, { key: 'Enter' })
  expect(answer).not.toHaveBeenCalled()
  first.unmount()
  const { rerender } = render(<DefenseQuestion {...view} />)
  expect(screen.getByText(/Đã chọn 1/)).toBeTruthy()
  const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
  fireEvent.click(boxes[2])
  fireEvent.click(boxes[1])
  expect(boxes.map((b) => b.checked)).toEqual([true, false, true, false])
  fireEvent.click(boxes[0])
  fireEvent.click(boxes[3])
  click('Xác nhận')
  expect(answer).toHaveBeenCalledExactlyOnceWith(['o2', 'o3'])
  rerender(<DefenseQuestion {...view} remaining={0} />)
  expect(screen.getByText(/Hết giờ ·/)).toBeTruthy()
  expect(sessionStorage.length).toBe(0)
  rerender(<DefenseQuestion {...view} question={{ ...question, id: 'slot-08' }} />)
  expect(screen.getByText(/Đã chọn 0/)).toBeTruthy()
  fireEvent.click(screen.getAllByRole('checkbox')[1])
  expect(sessionStorage.length).toBe(1)
  rerender(
    <DefenseQuestion
      {...view}
      question={{ ...question, id: 'slot-08' }}
      feedback={{ correct: false, skipped: true, points: 0, credits: 0, answers: ['Hai', 'Ba'] }}
    />,
  )
  expect(sessionStorage.length).toBe(0)
  expect(screen.getAllByLabelText('Đáp án đúng')).toHaveLength(2)
})
