import { campaignAtlas } from '../../../packages/contracts/src/atlas'
import { useEffect, useState } from 'react'
import type { Role } from '../../../packages/contracts/src'
import type {
  Group,
  Action,
  Status,
  ConsoleData,
  Draft,
  RecordData,
} from '../../../packages/contracts/src/desk'
import {
  cardInfo,
  cardSchema,
  questionTypes,
  type Card,
} from '../../../packages/game-rules/src/education'
import { chapters } from './chapters'
import sources from '../../../content/history/sources.json'
export type Run = (body: object, done: (d: ConsoleData) => void) => Promise<void>
type Props = { data: ConsoleData; role: Role; run: Run; reload: () => void }
export const stateText: Record<Status, string> = {
  DRAFT: 'Bản nháp',
  IN_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  PUBLISHED: 'Đã phát hành',
  ARCHIVED: 'Đã lưu trữ',
}
const verb: Record<Action, string> = {
  submit: 'Gửi duyệt',
  approve: 'Phê duyệt',
  publish: 'Phát hành',
  reject: 'Trả lại',
  archive: 'Lưu trữ phiên bản',
  delete: 'Xóa bản nháp',
}
const fields: Record<string, string> = {
  id: 'Mã nội dung',
  target: 'Tỉ lệ mục tiêu (80–100%)',
  stock: 'Hậu cần đầu lượt (120–150)',
  bank: 'Kho câu theo chương',
  pack: 'Bộ thẻ',
  name: 'Tên hiển thị',
  prompt: 'Câu hỏi',
  options: 'Phương án',
  stems: 'Vế trái',
  answers: 'Đáp án',
  type: 'Kiểu câu',
  chapter: 'Chương',
  pool: 'Kho',
  difficulty: 'Mức độ',
  seconds: 'Thời hạn (giây)',
  asset: 'Tranh hoặc lược đồ',
  alt: 'Mô tả thay thế',
  sources: 'Mã nguồn',
  topic: 'Chủ đề',
  objective: 'Mục tiêu học tập',
  explanation: 'Giải thích',
  terrain: 'Địa hình',
  brief: 'Dẫn nhập',
  source: 'Nguồn',
  units: 'Bộ trạm',
  vehicle: 'Phương tiện',
  effect: 'Hiệu ứng',
}
const select: Record<string, readonly string[]> = {
  bank: ['0', '1', '2'],
  pack: ['standard', 'care', 'supply'],
  type: questionTypes,
  effect: cardSchema.options,
  chapter: ['0', '1', '2', '3'],
  pool: ['practice', 'ranked'],
  difficulty: ['1', '2', '3'],
  source: sources.map((s) => s.sourceId),
  terrain: ['forest', 'city', 'delta'],
  units: [campaignAtlas.units.id],
  vehicle: [campaignAtlas.vehicle.id],
}
const vi: Record<string, string> = {
  standard: 'Luân phiên',
  care: 'Chăm sóc',
  supply: 'Tiếp tế',
  single: 'Một đáp án',
  multiple: 'Nhiều đáp án',
  boolean: 'Đúng sai',
  timeline: 'Xếp thời gian',
  match: 'Ghép cặp',
  fill: 'Điền khuyết',
  image: 'Nhận diện tranh',
  map: 'Nhận diện bản đồ',
  scenario: 'Tình huống',
  short: 'Trả lời ngắn',
  practice: 'Luyện tập',
  ranked: 'Thi đấu',
  forest: 'Rừng',
  city: 'Thành phố',
  delta: 'Đồng bằng',
}
const string = (v: RecordData[string]) => (Array.isArray(v) ? v.join('\n') : String(v))
export function download(file: Blob, name: string) {
  const a = document.createElement('a')
  const href = URL.createObjectURL(file)
  a.href = href
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 2000)
}
function dump(records: RecordData[], format: string) {
  const quote = (s: string) => '"' + (/^[\s]*[=@+-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
  const keys = Object.keys(records[0])
  const text =
    format === 'JSON'
      ? JSON.stringify(records, null, 2)
      : '\uFEFF' +
        [
          keys.join(','),
          ...records.map((r) =>
            keys.map((k) => quote(Array.isArray(r[k]) ? r[k].join('|') : String(r[k]))).join(','),
          ),
        ].join('\r\n')
  download(
    new Blob([text], { type: format === 'JSON' ? 'application/json' : 'text/csv' }),
    'noi-dung.' + format.toLowerCase(),
  )
}
function Preview({ row, old }: { row: RecordData; old?: RecordData }) {
  const source = Array.isArray(row.sources) ? row.sources : [row.source]
  return (
    <article className="revision">
      <small>
        {row.id} · {row.type ? vi[String(row.type)] : row.effect ? 'Thẻ hỗ trợ' : 'Chiến dịch'}
      </small>
      <h3>{row.name ?? row.prompt}</h3>
      {row.terrain && (
        <img src={['/rung.png', '/pho.png', '/dong.png'][Number(row.chapter)]} alt="Minh họa bản đồ" />
      )}
      {row.asset && String(row.asset).startsWith('/') && (
        <img src={String(row.asset)} alt={String(row.alt)} />
      )}
      {row.effect && <p>{cardInfo[row.effect as Card][1]}</p>}
      {row.brief && <p>{row.brief}</p>}
      {row.pack && (
        <p>
          Đích {row.target}% · {row.stock} hậu cần · {vi[String(row.pack)]} · Kho{' '}
          {chapters[Number(row.bank)]?.name}
        </p>
      )}
      {Array.isArray(row.options) && (
        <ul>
          {row.options.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
      )}
      {row.answers && (
        <p>
          <b>Đáp án dành cho biên tập · </b>
          {string(row.answers)}
          <br />
          {row.explanation}
        </p>
      )}
      {sources
        .filter((s) => source.includes(s.sourceId))
        .map((s) => (
          <a key={s.sourceId} rel="noreferrer" target="_blank" href={s.url}>
            {s.sourceId} · {s.title}
          </a>
        ))}
      <details>
        <summary>Đối chiếu các trường</summary>
        {Object.entries(row).map(([k, v]) => (
          <p key={k}>
            <b>{fields[k]}</b> ·{' '}
            {old && old[k] !== undefined && string(old[k]) !== string(v) && (
              <del>{string(old[k])} → </del>
            )}
            {string(v)}
          </p>
        ))}
      </details>
    </article>
  )
}
export default function Editorial({ data, group, role, run, reload }: Props & { group: Group }) {
  const editor = role !== 'reviewer',
    reviewer = role !== 'editor',
    list = data.published ?? []
  const [current, open] = useState<Draft>(),
    [history, versions] = useState<Draft[]>([]),
    [row, edit] = useState<RecordData>(),
    [text, write] = useState(''),
    [format, selectFormat] = useState('JSON'),
    [batch, mode] = useState(false),
    [issues, fail] = useState<string[]>([]),
    [preview, show] = useState<RecordData[]>([]),
    [reason, note] = useState(''),
    [dirty, change] = useState(false),
    [message, say] = useState(''),
    [p, turn] = useState(0)
  useEffect(() => {
    turn(0)
  }, [data.published])
  useEffect(() => {
    const guard = (e: MouseEvent) => {
      if (
        dirty &&
        e.target instanceof Element &&
        e.target.closest('a[href]:not([target])') &&
        !confirm('Bỏ các thay đổi chưa lưu?')
      )
        e.preventDefault()
    }
    document.addEventListener('click', guard, true)
    const prevent = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault()
    }
    window.addEventListener('beforeunload', prevent)
    return () => {
      window.removeEventListener('beforeunload', prevent)
      document.removeEventListener('click', guard, true)
    }
  }, [dirty])
  function reset(items: RecordData[] = [], draft?: Draft, records: Draft[] = [], importing = false) {
    open(draft)
    versions(records)
    edit(items[0])
    write(JSON.stringify(items, null, 2))
    mode(importing || items.length > 1)
    show(items)
    fail([])
    note('')
    change(false)
    selectFormat('JSON')
    say('')
  }
  const leave = () => !dirty || confirm('Bỏ các thay đổi chưa lưu?')
  const allowed = editor && (!current || current.status === 'DRAFT')
  const review = (op: 'preview' | 'save') =>
    run(
      {
        op,
        group,
        format: batch ? format : 'JSON',
        text: batch ? text : JSON.stringify([row]),
        base: data.version,
        revision: current?.revision ?? 0,
        ...(current ? { id: current.id } : {}),
      },
      (value) => {
        if (value.draft) {
          reset(value.draft.items, value.draft)
          say('Đã lưu bản nháp.')
          reload()
        } else {
          fail(value.issues!)
          show(value.issues!.length ? [] : value.items!)
          say(
            value.issues!.length
              ? 'Cần sửa trước khi lưu.'
              : 'Đã kiểm tra ' + value.items!.length + ' dòng.',
          )
        }
      },
    )
  function step(action: Action) {
    if (!current || !confirm(verb[action] + '?')) return
    void run({ op: 'step', action, id: current.id, revision: current.revision, reason }, (value) => {
      reset(value.draft?.items, value.draft)
      say('Đã ghi nhận · ' + verb[action])
      reload()
    })
  }
  const actions: Action[] = !current
    ? []
    : current.status === 'DRAFT' && editor
      ? ['submit', 'delete']
      : !reviewer
        ? []
        : current.status === 'IN_REVIEW'
          ? ['approve', 'reject']
          : current.status === 'APPROVED'
            ? ['publish']
            : current.status === 'PUBLISHED' && current.released === data.version
              ? ['archive']
              : []
  const set = (key: string, v: string) => {
    change(true)
    show([])
    say('')
    edit({
      ...row,
      [key]: Array.isArray(row![key]) ? v.split('\n') : typeof row![key] === 'number' ? Number(v) : v,
    })
  }
  const next = (p + 1) * 8
  return (
    <>
      <div className="deskbuttons">
        {editor && (
          <>
            <button
              className="primary"
              disabled={!list.length}
              onClick={() => {
                if (leave()) {
                  reset([{ ...list[0], id: '' }])
                  show([])
                }
              }}
            >
              Tạo bản thảo
            </button>
            <button
              onClick={() => {
                if (leave()) {
                  reset([], undefined, [], true)
                  write('')
                }
              }}
            >
              Nhập JSON hoặc CSV
            </button>
          </>
        )}
        {['JSON', 'CSV'].map((f) => (
          <button key={f} disabled={!list.length} onClick={() => dump(list, f)}>
            Xuất {f}
          </button>
        ))}
      </div>
      <small>
        Tệp xuất có đáp án. Chỉ lưu trong phạm vi biên tập. Mã đã có sẽ tạo phiên bản thay thế.
      </small>
      {message && <p role="status">{message}</p>}
      {(row || batch) && (
        <section className="manuscript">
          <div className="deskbuttons">
            <h2>{current ? stateText[current.status] : 'Soạn nội dung'}</h2>
            <button
              onClick={() => {
                if (leave()) reset()
              }}
            >
              Đóng
            </button>
          </div>
          {current && (
            <p>
              Lần sửa {current.revision} · {current.id} {current.reason && '· ' + current.reason}
            </p>
          )}
          {history.length > 0 && (
            <details>
              <summary>Lịch sử phiên bản</summary>
              {history.map((h, i) => (
                <details key={h.revision}>
                  <summary>
                    {h.revision} · {stateText[h.status]} · {new Date(h.updated).toLocaleString('vi-VN')}
                  </summary>
                  {h.items.map((r, j) => (
                    <Preview row={r} old={history[i + 1]?.items[j]} key={j} />
                  ))}
                </details>
              ))}
            </details>
          )}
          {allowed &&
            (batch ? (
              <div className="importbox">
                <p>
                  Mỗi lô 1–25 dòng. Dùng tệp xuất làm mẫu, giữ tên cột. Ngăn cách các mục trong một ô CSV
                  bằng dấu |. Một dòng lỗi sẽ chặn cả lô.
                </p>
                <label>
                  Định dạng
                  <select
                    value={format}
                    onChange={(e) => {
                      show([])
                      selectFormat(e.target.value)
                    }}
                  >
                    <option>JSON</option>
                    <option>CSV</option>
                  </select>
                </label>
                <label>
                  Tệp nội dung
                  <input
                    type="file"
                    accept=".json,.csv"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (f) {
                        if (f.size > 180000) {
                          fail(['Tệp quá lớn.'])
                          return
                        }
                        change(true)
                        show([])
                        selectFormat(f.name.endsWith('.csv') ? 'CSV' : 'JSON')
                        try {
                          write(await f.text())
                          fail([])
                        } catch {
                          write('')
                          fail(['Không đọc được tệp.'])
                        }
                      }
                    }}
                  />
                </label>
                <label>
                  Dữ liệu nhập
                  <textarea
                    rows={7}
                    value={text}
                    onChange={(e) => {
                      change(true)
                      show([])
                      write(e.target.value)
                    }}
                  />
                </label>
              </div>
            ) : (
              row && (
                <>
                  <p>
                    Mỗi mục danh sách trên một dòng. Giữ nguyên dấu tiếng Việt. Tất cả câu hỏi cần nguồn
                    kiểm chứng.
                  </p>
                  <div className="editgrid">
                    {Object.entries(row).map(([k, v]) => (
                      <label key={k}>
                        {fields[k]}
                        {select[k] ? (
                          <select value={String(v)} onChange={(e) => set(k, e.target.value)}>
                            {select[k]
                              .filter((s) => !(k === 'chapter' && s === '3' && group !== 'questions'))
                              .map((s) => (
                                <option key={s} value={s}>
                                  {k === 'chapter' || k === 'bank'
                                    ? (chapters[Number(s)]?.name ?? 'Lịch sử chung')
                                    : k === 'effect'
                                      ? cardInfo[s as Card][0]
                                      : (vi[s] ?? s)}
                                </option>
                              ))}
                          </select>
                        ) : Array.isArray(v) ||
                          ['prompt', 'objective', 'explanation', 'alt', 'brief'].includes(k) ? (
                          <textarea
                            rows={3}
                            value={string(v)}
                            onChange={(e) => set(k, e.target.value)}
                          />
                        ) : (
                          <input
                            type={typeof v === 'number' ? 'number' : 'text'}
                            value={String(v)}
                            onChange={(e) => set(k, e.target.value)}
                          />
                        )}
                      </label>
                    ))}
                  </div>
                  <details>
                    <summary>Nguồn và tài sản hợp lệ</summary>
                    <p>
                      Tranh có sẵn /rung.png, /pho.png, /dong.png, /truong-son.png. Mã ảnh đã tải có dạng
                      media: kèm mã thư viện. Lược đồ dùng viet-nam-schematic.
                    </p>
                    {sources.map((s) => (
                      <a href={s.url} rel="noreferrer" target="_blank" key={s.sourceId}>
                        {s.sourceId} · {s.title}
                      </a>
                    ))}
                  </details>
                </>
              )
            ))}
          {issues.length > 0 && (
            <div role="alert">
              {issues.map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </div>
          )}
          {preview.map((r, i) => (
            <Preview key={i} row={r} old={list.find((k) => k.id === r.id)} />
          ))}
          {actions.includes('reject') && (
            <label>
              Ghi chú thẩm định
              <textarea value={reason} onChange={(e) => note(e.target.value)} />
            </label>
          )}
          <div className="deskbuttons">
            {allowed && (
              <>
                <button onClick={() => review('preview')}>Kiểm tra và xem trước</button>
                <button
                  className="primary"
                  disabled={!preview.length || !!issues.length}
                  onClick={() => review('save')}
                >
                  Lưu bản nháp
                </button>
              </>
            )}
            {actions.map((a) => (
              <button
                key={a}
                disabled={dirty || (a === 'reject' && reason.trim().length < 3)}
                onClick={() => step(a)}
              >
                {verb[a]}
              </button>
            ))}
          </div>
          {dirty && <small>Thay đổi chưa lưu</small>}
        </section>
      )}
      <h2>Hồ sơ biên tập</h2>
      {data.drafts?.map((d) => (
        <div key={d.id} className="record">
          <div>
            <small>
              {stateText[d.status]} · {d.revision} · {d.items.length} mục
            </small>
            <h3>{d.items[0].prompt ?? d.items[0].name}</h3>
          </div>
          <button
            onClick={() => {
              if (leave())
                void run({ op: 'inspect', id: d.id }, (x) => reset(x.draft!.items, x.draft, x.history))
            }}
          >
            Mở hồ sơ
          </button>
        </div>
      ))}
      <h2>Đang sử dụng</h2>
      {list.slice(p * 8, next).map((r) => (
        <div key={String(r.id)} className="record">
          <div>
            <small>
              {r.id} · {r.type ? vi[String(r.type)] : r.source}
            </small>
            <h3>{r.prompt ?? r.name}</h3>
          </div>
          <button
            onClick={() => {
              if (leave()) reset([r])
            }}
          >
            {editor ? 'Soạn từ bản này' : 'Xem nội dung'}
          </button>
        </div>
      ))}
      {list.length > 8 && (
        <div className="deskbuttons">
          <button disabled={!p} onClick={() => turn(p - 1)}>
            Lùi danh mục
          </button>
          <button disabled={list.length <= next} onClick={() => turn(p + 1)}>
            Xem thêm danh mục
          </button>
        </div>
      )}
    </>
  )
}
export function Media({ data, run, role, reload }: Props) {
  const [src, show] = useState(''),
    [error, fail] = useState('')
  return (
    <>
      {role !== 'reviewer' && (
        <form
          className="editgrid"
          onSubmit={async (e) => {
            e.preventDefault()
            fail('')
            const f = new FormData(e.currentTarget)
            const file = f.get('image') as File
            if (file.type !== 'image/png' || file.size > 131072) {
              fail('Chỉ dùng ảnh PNG tối đa 128 KiB.')
              return
            }
            const reader = new FileReader()
            reader.onload = () =>
              run(
                {
                  op: 'upload',
                  mime: file.type,
                  data: String(reader.result).split(',')[1],
                  name: f.get('name'),
                  origin: f.get('origin'),
                  rights: f.get('rights'),
                },
                reload,
              )
            reader.onerror = () => fail('Không đọc được tệp ảnh.')
            reader.readAsDataURL(file)
          }}
        >
          <label>
            Tên ảnh
            <input name="name" required minLength={3} />
          </label>
          <label>
            Tác giả và nguồn
            <input required name="origin" minLength={3} />
          </label>
          <label>
            Quyền sử dụng
            <select name="rights">
              <option value="ORIGINAL">Tự sáng tác</option>
              <option>CC0</option>
              <option>CC-BY-4.0</option>
            </select>
          </label>
          <label>
            Ảnh PNG từ 8 đến 768 px, tối đa 128 KiB
            <input type="file" name="image" accept="image/png" required />
          </label>
          <button>Tải ảnh lên</button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {src && <img alt="Xem trước ảnh thư viện" src={src} />}
      {data.media?.map((m) => (
        <div className="record" key={m.id}>
          <div>
            <h2>{m.name}</h2>
            <p>
              {m.width} × {m.height} · {m.size} byte · {m.origin} · {m.rights}
            </p>
            <code>media:{m.id}</code>
          </div>
          <div className="deskbuttons">
            <button onClick={() => run({ op: 'image', id: m.id }, (r) => show(r.src!))}>Xem ảnh</button>
            {role !== 'reviewer' && !m.bound && (
              <button
                onClick={() => {
                  if (confirm('Xóa ảnh chưa phát hành?'))
                    void run({ op: 'remove', id: m.id }, () => {
                      show('')
                      reload()
                    })
                }}
              >
                Xóa ảnh
              </button>
            )}
          </div>
        </div>
      ))}
    </>
  )
}
