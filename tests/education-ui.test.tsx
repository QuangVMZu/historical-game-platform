// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest'
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Conference, Breakdown, Lesson } from '../apps/web/src/Education'
import { bank, issue, grade } from '../apps/functions/src/questions'
import { questionTypes, summarize } from '../packages/game-rules/src/education'
import { begin, type Preset } from '../packages/game-rules/src/campaign'
afterEach(cleanup)
it.each(questionTypes)('interactive answer and explanation for %s', (type) => {
  const row = bank.find((x) => x.type === type)!
  const q = issue(row, Date.now(), true),
    send = vi.fn()
  const props = { q, num: 1, onSend: send }
  const ui = render(
    <MemoryRouter>
      <Conference {...props} />
    </MemoryRouter>,
  )
  const button = screen.getByText('Gửi câu trả lời')
  expect(button.hasAttribute('disabled')).toBe(true)
  const keys = row.rubric.answers
  if (['fill', 'short'].includes(type))
    fireEvent.change(screen.getByLabelText('Câu trả lời'), { target: { value: keys[0] } })
  else if (type === 'match')
    keys.forEach((a, i) =>
      fireEvent.change(screen.getAllByRole('combobox')[i], {
        target: { value: q.options.find((o) => o.label === a)!.id },
      }),
    )
  else
    keys.forEach((a) => {
      if (type === 'multiple') {
        fireEvent.click(screen.getByText(a))
        fireEvent.click(screen.getByText(a))
      }
      fireEvent.click(screen.getByText(a, { selector: 'button' }))
    })
  fireEvent.click(button)
  const result = grade(q, send.mock.calls[0][0].submit, Date.now(), 0)
  expect(result.outcome).toBe('correct')
  ui.rerender(
    <MemoryRouter>
      <Conference {...props} result={result} />
    </MemoryRouter>,
  )
  expect(screen.getByText(row.rubric.explanation)).toBeTruthy()
  fireEvent.click(screen.getByText('Đoàn kết'))
  expect(send.mock.lastCall![0].select.card).toBe('SPIRIT')
})
it('explains timeout and wrong, advances or recovers from network error', async () => {
  const q = issue(bank[0], 1, true)
  const preset: Preset = { chapter: 0, difficulty: 'easy', mode: 'practice', pace: 'short', study: 0 }
  const learning = { version: 'demo-1', previous: [], current: q, history: [] }
  const save = { id: 'temp', preset, state: begin(preset, 42), learning, revision: 1 }
  const submit = vi.fn().mockRejectedValueOnce(Error())
  const ui = render(
    <MemoryRouter>
      <Lesson save={save} submit={submit} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('Xem giải thích'))
  expect(await screen.findByText(/Chưa đồng bộ/)).toBeTruthy()
  const result = grade(q, { attemptId: q.attemptId, response: null }, 100000, 0)
  for (const outcome of ['missed', 'wrong'] as const) {
    ui.rerender(
      <MemoryRouter>
        <Lesson
          save={{ ...save, learning: { ...learning, history: [{ ...result, outcome }] } }}
          submit={submit}
        />
      </MemoryRouter>,
    )
    expect(screen.getByText(outcome === 'wrong' ? 'Cùng xem lại' : 'Chưa trả lời')).toBeTruthy()
  }
  fireEvent.click(screen.getByText('Tiếp theo'))
  expect(submit.mock.lastCall![0].next).toBe(q.attemptId)
  ui.rerender(
    <MemoryRouter>
      <Lesson
        save={{ ...save, learning: { ...learning, current: null, history: [result] } }}
        submit={submit}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText(/Đúng 0\/1/)).toBeTruthy()
  ui.rerender(
    <MemoryRouter>
      <Breakdown value={summarize([])} />
    </MemoryRouter>,
  )
  expect(screen.getAllByRole('meter').length).toBe(5)
})
it('allows unanswered', () => {
  const q = issue(bank[0], 1, false),
    send = vi.fn()
  render(
    <MemoryRouter>
      <Conference q={q} num={1} onSend={send} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('Bỏ qua câu này'))
  expect(send.mock.lastCall![0].submit.response).toBeNull()
})
