/** World coordinates of the authored boards. Rendering and rules sample the same polyline. */
export type Point = { x: number; y: number }
export type DefenseMap = { paths: Point[][]; sites: Point[]; base: Point }
export const world = { width: 1600, height: 840 }
const authored = [
  {
    paths: [
      [
        [56, 623],
        [162, 610],
        [220, 524],
        [156, 377],
        [170, 292],
        [375, 265],
        [404, 101],
        [586, 98],
        [662, 160],
        [575, 337],
        [584, 418],
        [707, 455],
        [913, 455],
        [1000, 483],
        [889, 690],
        [934, 759],
        [1204, 706],
        [1280, 563],
        [1179, 433],
        [1110, 269],
        [1225, 166],
        [1320, 169],
        [1408, 293],
        [1490, 321],
      ],
    ],
    sites: [
      [320, 391],
      [442, 565],
      [502, 218],
      [720, 295],
      [728, 633],
      [987, 341],
      [1098, 591],
      [1300, 354],
      [1427, 513],
      [1014, 151],
    ],
  },
  {
    paths: [
      [
        [52, 154],
        [177, 99],
        [377, 145],
        [337, 300],
        [541, 300],
        [591, 106],
        [770, 84],
        [800, 191],
        [800, 550],
        [902, 650],
        [946, 757],
        [1160, 749],
        [1205, 570],
        [1186, 283],
        [1069, 259],
        [1066, 103],
        [1283, 132],
        [1451, 213],
      ],
      [
        [55, 590],
        [165, 511],
        [256, 745],
        [430, 739],
        [533, 674],
        [389, 512],
        [565, 484],
        [672, 682],
        [754, 780],
        [890, 720],
        [978, 521],
        [1186, 586],
        [1186, 283],
        [1069, 259],
        [1066, 103],
        [1283, 132],
        [1451, 213],
      ],
    ],
    sites: [
      [244, 245],
      [478, 157],
      [685, 235],
      [355, 607],
      [735, 563],
      [940, 222],
      [1041, 635],
      [1297, 272],
      [1357, 569],
      [176, 722],
    ],
  },
  {
    paths: [
      [
        [51, 120],
        [242, 128],
        [213, 273],
        [393, 263],
        [468, 89],
        [660, 132],
        [756, 298],
        [757, 532],
        [918, 682],
        [1112, 678],
        [1155, 505],
        [936, 422],
        [931, 240],
        [1094, 147],
        [1240, 393],
        [1420, 410],
        [1471, 263],
        [1387, 178],
      ],
      [
        [52, 434],
        [247, 427],
        [329, 359],
        [455, 363],
        [561, 285],
        [618, 391],
        [549, 553],
        [671, 672],
        [757, 532],
        [918, 682],
        [1112, 678],
        [1155, 505],
        [936, 422],
        [931, 240],
        [1094, 147],
        [1240, 393],
        [1420, 410],
        [1471, 263],
        [1387, 178],
      ],
      [
        [62, 628],
        [171, 691],
        [266, 730],
        [284, 532],
        [412, 469],
        [504, 523],
        [410, 688],
        [508, 768],
        [671, 672],
        [757, 532],
        [918, 682],
        [1112, 678],
        [1155, 505],
        [936, 422],
        [931, 240],
        [1094, 147],
        [1240, 393],
        [1420, 410],
        [1471, 263],
        [1387, 178],
      ],
    ],
    sites: [
      [132, 292],
      [342, 135],
      [535, 195],
      [350, 636],
      [674, 516],
      [173, 532],
      [849, 176],
      [951, 544],
      [1106, 345],
      [1299, 583],
    ],
  },
]
const point = ([x, y]: number[]): Point => ({ x, y })
function mix(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
// Chaikin subdivision is deterministic. Preserve both original endpoints.
function bend(path: number[][]) {
  let route = path.map(point)
  for (let step = 0; step < 3; step++)
    route = [
      route[0],
      ...route.slice(1).flatMap((b, i) => [mix(route[i], b, 0.25), mix(route[i], b, 0.75)]),
      route.at(-1)!,
    ]
  return route
}
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export function validateBoard({ paths, sites, base }: DefenseMap) {
  const invalid = () => {
    throw new Error('Đường đi hoặc vị trí trên bản đồ chưa hợp lệ.')
  }
  if (paths.length < 1 || paths.length > 3 || sites.length !== 10) invalid()
  for (const { x, y } of [base, ...sites, ...paths.flat()])
    if (!(x >= 40 && x <= world.width - 40 && y >= 40 && y <= world.height - 40)) invalid()
  for (const path of paths) {
    if (path.length < 2 || distance(path.at(-1)!, base) !== 0 || distance(path[0], base) < 800) invalid()
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1],
        b = path[i],
        d = distance(a, b)
      if (!d || d > 100) invalid()
      for (const site of sites) {
        const f = ((site.x - a.x) * (b.x - a.x) + (site.y - a.y) * (b.y - a.y)) / (d * d)
        if (distance(site, mix(a, b, Math.max(0, Math.min(1, f)))) < 70) invalid()
      }
    }
  }
  sites.forEach((p, i) => {
    if (sites.slice(0, i).some((q) => distance(p, q) < 160)) invalid()
  })
}
export const maps: DefenseMap[] = authored.map(({ paths, sites }) => {
  const board = { paths: paths.map(bend), sites: sites.map(point), base: point(paths[0].at(-1)!) }
  validateBoard(board)
  return board
})
// Deliberately distinct illustrative flight lanes. Movement is sampled by arc length.
const skyPaths = [
  [
    [56, 580],
    [274, 456],
    [472, 268],
    [702, 242],
    [922, 348],
    [1120, 455],
    [1360, 438],
    [1530, 302],
  ],
  [
    [56, 238],
    [328, 292],
    [602, 522],
    [936, 590],
    [1230, 498],
    [1540, 220],
  ],
  [
    [56, 500],
    [365, 616],
    [598, 450],
    [932, 232],
    [1270, 230],
    [1530, 410],
  ],
].map(bend)
function measure(paths: Point[][]) {
  return paths.map((path) => {
    const values = [0]
    for (let i = 1; i < path.length; i++) values.push(values[i - 1] + distance(path[i], path[i - 1]))
    return values
  })
}
const skyMeasures = measure(skyPaths)
const measures = maps.map((m) => measure(m.paths))
export const pathLengths = measures.map((rows) => rows.map((lengths) => lengths.at(-1)!))
export function position(campaign: number, path: number, progress: number, sky = false): Point {
  const values = sky ? skyMeasures[path] : measures[campaign]?.[path]
  if (!values || !Number.isFinite(progress)) throw new Error('Không xác định được vị trí.')
  const pts = sky ? skyPaths[path] : maps[campaign].paths[path],
    goal = Math.max(0, Math.min(progress, 1)) * values.at(-1)!
  let lo = 0,
    hi = pts.length - 1
  while (hi - lo > 1) {
    const middle = (hi + lo) >>> 1
    if (goal < values[middle]) hi = middle
    else lo = middle
  }
  return mix(pts[lo], pts[hi], (goal - values[lo]) / (values[hi] - values[lo]))
}
