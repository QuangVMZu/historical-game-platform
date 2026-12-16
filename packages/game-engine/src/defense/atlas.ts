import { kinds, families, type Kind, type Family } from '../../../game-rules/src/defense'

export type Role = Kind | Family | 'BASE'
export type State =
  | 'IDLE'
  | 'ACTIVE'
  | 'DEPLOY'
  | 'UPGRADE'
  | 'RECOVER'
  | 'IMPAIRED'
  | 'SELECTED'
  | 'MOVE'
  | 'TURN'
  | 'HEALTHY'
  | 'DAMAGED'
  | 'CRITICAL'
  | 'ANTICIPATE'
  | 'LAUNCH'
  | 'HIT'
  | 'EXIT'
  | 'DISABLED'
export type Pose = {
  action: State
  level: number
  direction: number
  heading: number
  body: [number, number]
  attach: [number, number]
  bounds: [number, number, number, number]
  feet: [number, number]
  elevation: number
  contact: boolean
  release: boolean
}
export type Sheet = {
  id: string
  poses?: Pose[]
  version?: string
  uri: string
  width: number
  height: number
  columns: number
  rows: number
  size: number
}
export type Clip = {
  asset: Role
  level: number
  direction: number
  state: State
  fps: number
  loop: boolean
  frames: number[]
}
export type Surface = Sheet & { image: CanvasImageSource }
export type Atlas = {
  ground: CanvasImageSource
  surfaces: Map<string, Surface>
  clips: Map<string, Clip>
  later?: Promise<boolean>
  release: () => void
}

export function clipKey(asset: Role, state: State, level: number, direction: number) {
  return asset + '-' + state + '-' + level + '-' + direction
}
export function identify(sheets: Sheet[], clips: Clip[]) {
  const bank = new Map<string, Clip>()
  const byID = new Map(sheets.map((s) => [s.id, s]))
  if (byID.size !== sheets.length) throw Error('Trùng mã tài sản.')
  for (const clip of clips) {
    const sheet = byID.get(clip.asset),
      key = clipKey(clip.asset, clip.state, clip.level, clip.direction)
    if (
      !sheet ||
      bank.has(key) ||
      !(clip.fps > 0 && clip.fps <= 30) ||
      typeof clip.loop !== 'boolean' ||
      !clip.frames.length ||
      !clip.frames.every((f) => Number.isInteger(f) && f >= 0 && f < sheet.columns * sheet.rows)
    )
      throw Error('Sai khung hoạt ảnh.')
    bank.set(key, clip)
  }
  return { bank, byID }
}
// Validate all visual states before exposing any canvas to the player.
// An interrupted update should show the retry prompt, even if only a late
// wave or a third-tier pose is missing.
function assertComplete(bank: Map<string, Clip>) {
  const required = (asset: Role, state: State, level: number, direction = 0) => {
    if (!bank.has(clipKey(asset, state, level, direction))) throw Error('Thiếu hoạt ảnh.')
  }
  for (const id of kinds) {
    for (let i = 1; i <= 3; i++) {
      for (const state of [
        'IDLE',
        'ACTIVE',
        'DEPLOY',
        'UPGRADE',
        'RECOVER',
        'IMPAIRED',
        'SELECTED',
      ] as const)
        required(id, state, i)
    }
  }
  for (const id of families)
    for (let dir = 0; dir < 8; dir++) {
      required(id, 'MOVE', 1, dir)
      required(id, 'TURN', 1, dir)
    }
  required('BASE', 'HEALTHY', 1)
  required('BASE', 'DAMAGED', 2)
  required('BASE', 'CRITICAL', 3)
}
export function validateCombat(bank: Map<string, Clip>, sheets: Map<string, Sheet>) {
  for (const id of [...kinds, ...families]) {
    const sheet = sheets.get(id),
      mobile = families.some((f) => id === f)
    if (
      !sheet ||
      sheet.version !== 'mini-2.3' ||
      sheet.width > 2048 ||
      sheet.height > 2048 ||
      !sheet.poses ||
      sheet.poses.length !== sheet.columns * sheet.rows
    )
      throw Error('Thiếu tư thế giao tranh.')
    const cell = sheet.width / sheet.columns
    for (const p of sheet.poses) {
      if (
        ![...p.body, ...p.attach, ...p.feet].every((n) => Number.isFinite(n) && n >= 0 && n < cell) ||
        p.heading !== p.direction * 45 ||
        p.elevation !== (id === 'AIR' ? 70 : 0)
      )
        throw Error('Lệch điểm neo.')
      const [x, y, w, h] = p.bounds
      if (!(x > 0 && y > 0 && w > 0 && h > 0 && x + w < cell && y + h < cell))
        throw Error('Lệch ô hình.')
    }
    const states: State[] = mobile
      ? ['MOVE', 'TURN', 'IMPAIRED', 'EXIT']
      : ['IDLE', 'DISABLED', 'RECOVER']
    for (let i = 0; i < (mobile ? 8 : 3); i++) {
      const level = mobile ? 1 : i + 1,
        dir = mobile ? i : 0
      for (const state of [...states, 'ANTICIPATE', 'LAUNCH', 'HIT'] as State[]) {
        const clip = bank.get(clipKey(id, state, level, dir))
        if (
          !clip ||
          !clip.frames.every((frame, j) => {
            const meta = sheet.poses![frame]
            return (
              meta.level === level &&
              meta.direction === dir &&
              (meta.action === state || (state === 'TURN' && id !== 'AIR' && meta.action === 'MOVE')) &&
              meta.contact === (state === 'HIT' && j === 0) &&
              meta.release === (state === 'LAUNCH' && j === 0)
            )
          })
        )
          throw Error('Thiếu hoạt ảnh giao tranh.')
      }
    }
  }
}
async function readFile(path: string, signal?: AbortSignal) {
  const result = await fetch('/assets/manifests/' + path + '-manifest.json', { signal })
  if (!result.ok) throw Error('Thiếu danh mục.')
  return result.json()
}
export async function loadAtlas(
  campaign: number,
  quality: string,
  wave = 4,
  deployed: readonly Kind[] = kinds,
  signal?: AbortSignal,
  modern = false,
): Promise<Atlas> {
  const prefix = modern ? 'combat-' : ''
  const [sheets, clips] = await Promise.all([
    readFile(prefix + 'asset', signal),
    readFile(prefix + 'animation', signal),
  ])
  signal?.throwIfAborted()
  const { bank, byID } = identify(sheets, clips)
  assertComplete(bank)
  if (modern) validateCombat(bank, byID)
  const surfaces = new Map<string, Surface>(),
    terrain = 'GROUND_' + campaign + '_' + quality
  const loading = new Set<HTMLImageElement>()
  let released = false
  function release() {
    released = true
    signal?.removeEventListener('abort', release)
    // An interrupted preload must not repopulate the sheet cache when a
    // final asynchronous decoder finishes after the view has been closed.
    for (const img of loading) img.removeAttribute?.('src')
    loading.clear()
    surfaces.clear()
    bank.clear()
  }
  signal?.addEventListener('abort', release, { once: true })
  const fetchSprite = async (id: string) => {
    const asset = byID.get(id)
    if (!asset || !/^\/(?:assets\/[\w/-]+|[a-z]+-[a-z]+)\.webp$/.test(asset.uri))
      throw Error('Thiếu hình.')
    const image = new Image()
    loading.add(image)
    image.src = asset.uri
    try {
      await image.decode()
    } finally {
      loading.delete(image)
    }
    if (released) throw Error('Đã đóng bản đồ.')
    if (
      image.naturalWidth !== asset.width ||
      image.naturalHeight !== asset.height ||
      (id !== terrain &&
        (asset.width / asset.columns !== asset.height / asset.rows ||
          !Number.isInteger(asset.width / asset.columns)))
    )
      throw Error('Kích thước ô hình đã thay đổi.')
    surfaces.set(id, { ...asset, image })
  }
  // Use the actual roster portraits for previews while unpurchased sheets
  // stream. Existing troops and the current wave are always fully animated.
  const first = wave === 0
  const priority = new Set<Kind>(['MILITIA', 'REGULAR', ...deployed])
  const missing = first ? kinds.filter((k) => !priority.has(k)) : []
  const available = kinds.filter((k) => !missing.includes(k))
  const now = first ? families.slice(0, 1) : families
  try {
    await Promise.all(
      [terrain, 'BASE', ...available, ...now, ...missing.map((k) => k + '_PORTRAIT')].map(fetchSprite),
    )
    signal?.throwIfAborted()
  } catch (error) {
    release()
    throw error
  }
  for (const k of missing) {
    const icon = surfaces.get(k + '_PORTRAIT')!
    surfaces.set(k, { ...icon, size: byID.get(k)!.size })
    surfaces.delete(icon.id)
  }
  const later =
    wave === 0
      ? Promise.all([...missing, ...families.slice(1)].map(fetchSprite)).then(
          () => true,
          () => false,
        )
      : undefined
  return {
    surfaces,
    get ground() {
      return surfaces.get(terrain)!.image
    },
    clips: bank,
    later,
    release,
  }
}

export function poseFrame(clip: Clip, ms: number) {
  const n = Math.floor((ms * clip.fps) / 1000)
  return clip.frames[clip.loop ? n % clip.frames.length : Math.min(clip.frames.length - 1, n)]
}
export function sprite(
  c: CanvasRenderingContext2D,
  a: Atlas,
  id: Role,
  state: State,
  level: number,
  direction: number,
  ms: number,
  x: number,
  y: number,
  width: number,
) {
  const sheet = a.surfaces.get(id)!,
    clip = a.clips.get(clipKey(id, state, level, direction))!
  if (sheet.id !== id) {
    c.drawImage(sheet.image, x - width / 2, y - width / 2, width, width)
    return
  }
  const i = poseFrame(clip, ms)
  const size = sheet.width / sheet.columns
  c.drawImage(
    sheet.image,
    (i % sheet.columns) * size,
    Math.floor(i / sheet.columns) * size,
    size,
    size,
    x - width / 2,
    y - width / 2,
    width,
    width,
  )
}
