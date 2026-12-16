// Read only the exported audit rows, never emit raw document bodies into reports.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
function fields(bytes) {
  let p = 0
  const read = () => {
    let n = 0,
      pow = 1
    while (p < bytes.length) {
      const b = bytes[p++]
      n += (b & 127) * pow
      if (b < 128) return n
      pow *= 128
    }
    throw Error('Malformed varint')
  }
  const result = {}
  while (p < bytes.length) {
    const tag = read(),
      wire = tag % 8,
      key = Math.floor(tag / 8)
    if (wire !== 0 && wire !== 2) throw Error('Unexpected audit wire type')
    const n = read()
    if (wire === 2 && p + n > bytes.length) throw Error('Truncated audit field')
    const value = wire === 2 ? bytes.subarray(p, (p += n)) : n
    ;(result[key] ??= []).push(value)
  }
  return result
}
export function backupAudit(folder) {
  // This Firestore export contains LevelDB log fragments in 32 KiB blocks.
  const data = readFileSync(resolve(folder, 'firestore_export/all_namespaces/all_kinds/output-0'))
  const prefix = Buffer.from('\x0b\x12\x05audit"')
  let p = 0,
    segments = [],
    records = 0
  const rows = []
  while (p < data.length) {
    const left = 32768 - (p % 32768)
    if (left < 7 || data[p + 6] === 0) {
      p += left
      continue
    }
    const size = data.readUInt16LE(p + 4),
      kind = data[p + 6]
    if (kind < 1 || kind > 4 || size > left - 7) throw Error('Malformed LevelDB header')
    p += 7
    if (kind === 1 || kind === 2) segments = []
    segments.push(data.subarray(p, p + size))
    p += size
    if (kind !== 1 && kind !== 4) continue
    records++
    const bytes = Buffer.concat(segments)
    const offset = bytes.subarray(0, 64).indexOf(prefix)
    if (offset < 0) continue
    const start = offset + prefix.length
    const id = bytes.subarray(start + 1, start + 1 + bytes[start]).toString()
    if (!/^(seed-mln131-an-binh-ch5-r1|[a-f0-9]{64})$/.test(id)) throw Error('Audit ID')
    const row = {}
    for (const property of fields(bytes)[15]) {
      const prop = fields(property)
      const name = prop[3][0].toString()
      if (
        !['actor', 'operation', 'target', 'at', 'previous', 'outcome', 'expectedRevision'].includes(name)
      )
        continue
      const value = fields(prop[5][0])
      row[name] = value[1]?.[0] ?? value[3]?.[0]?.toString() ?? null
    }
    if (Object.keys(row).length !== 7) throw Error('Missing audit fields')
    rows.push({ id, row })
  }
  return { records, rows }
}
