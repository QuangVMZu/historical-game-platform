import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

// Strict reader for the rendered loopback invitation only. Version 3-L, byte mode,
// one data block and a 4-module quiet zone. No error correction or camera emulation.
export function readLoopbackQR(bytes) {
  const { width, height, data } = PNG.sync.read(bytes)
  assert.equal(width, height)
  const at = (x, y) =>
    Math.floor(((y + 4.5) * height) / 37) * width + Math.floor(((x + 4.5) * width) / 37)
  const bit = (x, y) => Number(data[4 * at(x, y)] < 128)
  const format =
    Array.from({ length: 15 }, (_, i) =>
      i < 6
        ? bit(8, i)
        : i === 6
          ? bit(8, 7)
          : i === 7
            ? bit(8, 8)
            : i === 8
              ? bit(7, 8)
              : bit(14 - i, 8),
    ).reduce((n, b, i) => n + (b << i), 0) ^ 0x5412
  assert.equal(format >>> 13, 1)
  const mask = (format >>> 10) & 7
  let bits = '',
    up = true
  for (let right = 28; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let i = 0; i < 29; i++)
      for (const x of [right, right - 1]) {
        const y = up ? 28 - i : i
        if (
          x === 6 ||
          y === 6 ||
          (x < 9 && y < 9) ||
          (x >= 21 && y < 9) ||
          (x < 9 && y >= 21) ||
          (x >= 20 && x <= 24 && y >= 20 && y <= 24)
        )
          continue
        const z = x * y
        const invert =
          [
            (x + y) % 2,
            y % 2,
            x % 3,
            (x + y) % 3,
            (Math.floor(y / 2) + Math.floor(x / 3)) % 2,
            (z % 2) + (z % 3),
            ((z % 2) + (z % 3)) % 2,
            (((x + y) % 2) + (z % 3)) % 2,
          ][mask] === 0
        bits += bit(x, y) ^ Number(invert)
      }
    up = !up
  }
  assert.equal(bits.slice(0, 4), '0100')
  const size = parseInt(bits.slice(4, 12), 2)
  assert(size > 0 && size <= 53)
  return Array.from({ length: size }, (_, i) =>
    String.fromCharCode(parseInt(bits.slice(12 + i * 8, 20 + i * 8), 2)),
  ).join('')
}
