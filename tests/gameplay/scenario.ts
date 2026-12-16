import {
  act,
  initial,
  advance,
  terminal,
  inRange,
  training,
  type Command,
  type Event,
  type BalanceConfig,
} from '../../packages/game-rules/src/simulation'
export function simulate(
  seed: number,
  policy: 'novice' | 'reasonable' | 'skilled',
  config: BalanceConfig = training,
) {
  let s = initial(seed, config)
  const events: Event[] = []
  function apply(cmd: Command) {
    s = act(s, cmd)
    events.push(cmd)
  }
  for (let r = 0; r < 6 && !terminal(s); r++) {
    if (policy !== 'novice') {
      const slot = [0, 1, 3, 4, 5, 5][r]
      if (!s.stations[slot] && s.supplies >= 60) apply({ type: 'PLACE_SUPPORT', kind: 'RECOVERY', slot })
      if (s.stations[slot]?.level === 1 && s.supplies >= 25) apply({ type: 'UPGRADE_SUPPORT', slot })
      if (policy === 'skilled' && s.hp <= s.config.hp - 25 && !s.cooldown && s.supplies >= 15)
        apply({ type: 'REPAIR' })
      if (policy === 'skilled') {
        for (let i = 0; i < 6; i++) {
          if (s.stations[i] && !inRange(s, i, 'RECOVERY')) apply({ type: 'REMOVE_SUPPORT', slot: i })
        }
        if (s.supplies >= 15 && !s.cooldown && s.shield < 40) apply({ type: 'SHIELD' })
      }
    }
    apply({ type: 'START_SEGMENT' })
    s = advance(s, config.segmentTicks)
    events.push({ ticks: config.segmentTicks })
  }
  return { s, events }
}
