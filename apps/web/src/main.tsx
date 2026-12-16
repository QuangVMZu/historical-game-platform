import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { services } from './services'
import './style.css'
const root = createRoot(document.getElementById('root')!)
if (import.meta.env.CLOSED) {
  root.render(
    <main className="ab-closed">
      <section>
        <div>
          <img src="/dau.svg" alt="" /> LÀNG AN BÌNH · MLN131
        </div>
        <h1>
          Hành trình
          <br />
          <em>Triết học</em>
        </h1>
        <h2>Phòng thi chưa mở</h2>
        <p>
          Giảng viên sẽ thông báo khi lớp học sẵn sàng. Hãy mở lại liên kết hoặc quét mã QR của lớp lúc
          đó.
        </p>
        <button className="cta" onClick={() => location.reload()}>
          Kiểm tra lại ↻
        </button>
      </section>
    </main>,
  )
} else {
  const session = services()
  const off = session.listen()
  if (import.meta.hot) import.meta.hot.dispose(off)
  root.render(
    <BrowserRouter>
      <App session={session} />
    </BrowserRouter>,
  )
}
