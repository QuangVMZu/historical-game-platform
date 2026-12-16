// The historical demo import exists only in private offline worktrees.
declare module '*content/defense/demo.json' {
  const items: Array<{
    id: string
    revision: number
    pool: string
    campaign: number
    wave: number
    tier: number
    prompt: string
    options: string[]
    correct: number
    explanation: string
    source: string
  }>
  export default items
}
declare module '*content/history/private/part0.json' {
  const items: unknown[]
  export default items
}
declare module '*content/history/private/part1.json' {
  const items: unknown[]
  export default items
}
declare module '*content/history/private/part2.json' {
  const items: unknown[]
  export default items
}
declare module '*content/history/private/part3.json' {
  const items: unknown[]
  export default items
}
