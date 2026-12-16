import { useState } from 'react'
import { quality, type Quality } from '../../../packages/game-engine/src/visual'
import { labels, levels, type Levels } from './sound'
export const reduced = () => localStorage.getItem('ht-still') === '1'
type Options = {
  onQuality?: (q: Quality) => void
  onVolume?: (v: Levels) => void
  onStill?: (enabled: boolean) => void
}
export function Preferences({ onQuality, onVolume, onStill }: Options) {
  const [tier, select] = useState(quality),
    [v, change] = useState(levels),
    [still, freeze] = useState(reduced)
  return (
    <div className="preferences">
      <label>
        Chất lượng đồ họa
        <select
          value={tier}
          onChange={(e) => {
            const q = e.target.value as Quality
            localStorage.setItem('ht-quality', q)
            select(q)
            onQuality?.(q)
          }}
        >
          <option value="low">Thấp · 30 hình/giây</option>
          <option value="medium">Vừa · 60 hình/giây</option>
          <option value="high">Cao · 60 hình/giây</option>
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={still}
          onChange={(e) => {
            const b = e.target.checked
            localStorage.setItem('ht-still', b ? '1' : '0')
            freeze(b)
            onStill?.(b)
          }}
        />{' '}
        Giảm chuyển động trên thiết bị này
      </label>
      {(Object.keys(labels) as (keyof Levels)[]).map((k) => (
        <label key={k}>
          <span>
            {labels[k]} · {v[k]}%
          </span>
          <input
            type="range"
            aria-label={labels[k]}
            min={0}
            max={100}
            value={v[k]}
            onChange={(e) => {
              const n = Number(e.target.value),
                next = { ...v, [k]: n }
              localStorage.setItem('ht-' + k, String(n))
              change(next)
              onVolume?.(next)
            }}
          />
        </label>
      ))}
      <small>
        Tốc độ hiển thị là mục tiêu. Các tùy chọn lưu trên trình duyệt này. Bật loa trong bản đồ để nghe
        âm thanh.
      </small>
    </div>
  )
}
