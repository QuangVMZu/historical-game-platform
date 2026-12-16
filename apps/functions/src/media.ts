import type { Auth } from 'firebase-admin/auth'
import { getStorage } from 'firebase-admin/storage'
import { PNG } from 'pngjs'
import type { Save } from '../../../packages/game-rules/src/campaign'
import type { DeskInput, FileInfo } from '../../../packages/contracts/src/desk'
import { Failure } from './errors'
import { localProfile, loopback } from './provider23'
export function localFile(auth: Auth, id: string) {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST
  const { storagePort, projectId } = localProfile(process.env)
  const endpoint = loopback(storagePort)
  if (
    (host !== endpoint && host !== 'http://' + endpoint) ||
    (process.env.STORAGE_EMULATOR_HOST && process.env.STORAGE_EMULATOR_HOST !== 'http://' + endpoint)
  )
    throw new Failure(500)
  return getStorage(auth.app)
    .bucket(projectId + '.appspot.com')
    .file('classroom/' + id + '.png')
}
export function decodePicture(data: string) {
  try {
    const buf = Buffer.from(data, 'base64')
    if (
      buf.length > 131072 ||
      buf.readUInt32BE(16) > 768 ||
      buf.readUInt32BE(20) > 768 ||
      buf.readUInt32BE(16) < 8 ||
      buf.readUInt32BE(20) < 8 ||
      buf.readUInt8(28) !== 0
    )
      throw Error()
    const png = PNG.sync.read(buf, { checkCRC: true })
    const bytes = PNG.sync.write(png)
    if (bytes.length > 160000) throw Error()
    return { bytes, width: png.width, height: png.height }
  } catch {
    throw new Failure(400)
  }
}
export async function putFile(
  auth: Auth,
  id: string,
  input: Extract<DeskInput, { op: 'upload' }>,
): Promise<FileInfo> {
  const { width, height, bytes } = decodePicture(input.data)
  const file = localFile(auth, id)
  await file.save(bytes, {
    contentType: 'image/png',
    resumable: false,
    metadata: { cacheControl: 'private,no-store' },
  })
  const [meta] = await file.getMetadata()
  if (Number(meta.size) !== bytes.length || meta.contentType !== 'image/png') throw new Failure(500)
  return {
    id,
    name: input.name,
    origin: input.origin,
    rights: input.rights,
    size: bytes.length,
    width,
    height,
    bound: false,
  }
}
export async function imageData(auth: Auth, id: string) {
  const [bytes] = await localFile(auth, id).download()
  return 'data:image/png;base64,' + bytes.toString('base64')
}
export async function hydrate(auth: Auth, data: Save | object) {
  if ('learning' in data && data.learning?.current) {
    const q = data.learning.current
    if (q.assetRefs[0]?.startsWith('media:'))
      q.assetRefs[0] = await imageData(auth, q.assetRefs[0].slice(6))
  }
  return data
}
