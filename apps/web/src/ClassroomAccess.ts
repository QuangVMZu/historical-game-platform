import type { Services } from './services'

export type ClassroomSession = Pick<Services, 'request'> & {
  gateway?: { code: string; room?: string; sync: () => Promise<{ revision: number; online: string[] }> }
}

export function commandKey() {
  // HTTP on a private Wi-Fi network may not expose randomUUID.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
}

export function privateOrigin(value: string) {
  const host = value
    .trim()
    .match(/^http:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):([1-9]\d{3,4})\/?$/)
  if (!host) return ''
  const [a, b, c, d, port] = host.slice(1).map(Number)
  if (
    c > 255 ||
    d > 255 ||
    b > 255 ||
    port > 65535 ||
    port < 1024 ||
    !(a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168))
  )
    return ''
  return 'http://' + [a, b, c, d].join('.') + ':' + port
}
