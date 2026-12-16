// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { project } from '../packages/contracts/src'
const trace = vi.hoisted(() => ({
  serve: vi.fn(),
  render: vi.fn(),
  listen: vi.fn(() => vi.fn()),
  init: vi.fn(),
  auth: vi.fn(),
  store: vi.fn(),
}))
vi.mock('firebase-functions/v2/https', () => ({ onRequest: (_options: unknown, fn: unknown) => fn }))
vi.mock('firebase-admin/app', () => ({ initializeApp: trace.init }))
vi.mock('firebase-admin/auth', () => ({ getAuth: trace.auth }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: trace.store }))
vi.mock('../apps/functions/src/api', () => ({ createApi: () => trace.serve }))
vi.mock('react-dom/client', () => ({
  createRoot: (root: Element) => {
    expect(root.id).toBe('root')
    return { render: trace.render }
  },
}))
vi.mock('../apps/web/src/services', () => ({
  services: () => ({ listen: trace.listen }),
}))
vi.mock('../apps/web/src/App', () => ({ App: () => null }))
it('initializes only for the complete local emulator group and reuses the handler', async () => {
  const { api } = await import('../apps/functions/src/index')
  const request = {} as Parameters<typeof api>[0]
  const denied = { end: vi.fn(), status: vi.fn().mockReturnThis() }
  const call = () => api(request, denied as unknown as Parameters<typeof api>[1])
  try {
    vi.stubEnv('FUNCTIONS_EMULATOR', 'false')
    await call()
    expect(denied.status).toHaveBeenCalledWith(503)
    expect(denied.end).toHaveBeenCalledOnce()
    expect(trace.init).not.toHaveBeenCalled()
    const env = {
      GCLOUD_PROJECT: project,
      FUNCTIONS_EMULATOR: 'true',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8088',
      FIREBASE_DATABASE_EMULATOR_HOST: '127.0.0.1:9000',
    }
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
    await call()
    await call()
    expect(trace.serve).toHaveBeenCalledTimes(2)
    expect(trace.init).toHaveBeenCalledOnce()
    expect(trace.init).toHaveBeenCalledWith({ projectId: project })
    expect(trace.auth).toHaveBeenCalledOnce()
    expect(trace.store).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllEnvs()
  }
})
it('mounts the browser route with one shared listener', async () => {
  document.body.innerHTML = '<div id="root"></div>'
  await import('../apps/web/src/main')
  expect(trace.listen).toHaveBeenCalledOnce()
  expect(trace.render).toHaveBeenCalledOnce()
  expect(trace.render.mock.calls[0][0].props.children.props.session.listen).toBe(trace.listen)
})
