import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import DefenseRoom from './DefenseRoom'
import { services, useIdentity } from './services'
import { commandKey, type ClassroomSession } from './ClassroomAccess'
import './style.css'

async function send(path: string, body: object, key = commandKey()) {
  const r = await fetch('/student/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, 'X-An-Binh': '2.3' },
    signal: AbortSignal.timeout(9000),
    redirect: 'error',
    body: JSON.stringify(body),
    credentials: 'same-origin',
  })
  const result = await r.json()
  if (!r.ok) throw Error(result.message)
  return result.data
}

const root = createRoot(document.getElementById('root')!)
async function enter() {
  const route = new URL(location.href)
  // The optional V2.2 LAN adapter serves this entry at /classroom and manages
  // its own guest. Direct V2.3 access uses the shared same-origin session.
  const standalone = route.pathname === '/student.html'
  if (standalone) {
    const api = services()
    await api.retry()
    if (useIdentity.getState().error) throw Error()
    if (!useIdentity.getState().me) await api.enter('guest')
    if (!useIdentity.getState().guest) throw Error()
  }
  const seat = await send('session', { code: route.searchParams.get('code') ?? '' })
  if (!seat?.code) throw Error('Phòng chưa sẵn sàng.')
  const gateway = {
    code: seat.code,
    room: seat.room,
    sync: () => send('sync', standalone ? { id: gateway.room } : {}),
  }
  const session: ClassroomSession = {
    gateway,
    async request(path, cmd, key) {
      if (path !== '/rooms/defense' || !cmd) throw Error('Chỉ có thể thao tác trong phòng thi.')
      const view = await send('command', cmd, key)
      if ('type' in cmd && cmd.type === 'JOIN') gateway.room = view.room.id
      if ('type' in cmd && cmd.type === 'LEAVE') gateway.room = undefined
      return view
    },
  }
  if (standalone || route.pathname === '/' || (route.pathname === '/classroom' && seat.room))
    history.replaceState({}, '', seat.room ? '/classroom/' + seat.room : '/classroom?code=' + seat.code)
  useIdentity.setState({
    me: {
      name: 'Khách',
      role: 'player',
      revision: 0,
      reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    },
    loading: false,
    error: '',
  })
  root.render(
    <BrowserRouter>
      <DefenseRoom session={session} />
    </BrowserRouter>,
  )
}
void enter().catch(() =>
  root.render(
    <main className="class-home">
      <section className="class-wrap">
        <h1>Không mở được lời mời</h1>
        <p>Kiểm tra kết nối và dùng liên kết mới nhất do giảng viên cung cấp.</p>
        <button onClick={() => location.reload()}>Thử lại</button>
      </section>
    </main>,
  ),
)
