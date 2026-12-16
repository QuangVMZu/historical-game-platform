import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App'
import { services } from './services'
import './style.css'
const session = services()
const off = session.listen()
if (import.meta.hot) import.meta.hot.dispose(off)
createRoot(document.getElementById('root')!).render(
  <BrowserRouter>
    <App session={session} />
  </BrowserRouter>,
)
