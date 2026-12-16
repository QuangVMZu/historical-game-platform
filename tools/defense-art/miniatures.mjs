// All coordinates are art brush units. The painter runs offline in a 2D canvas.
// Sun at the top left. Each stance is assembled from limbs, surfaces and props.
export function paintMiniature(c, id, stage, frame, cycle, dir = 0, combat) {
  const tau = Math.PI * 2,
    ink = '#211f19',
    light = '#ffe59c',
    coal = '#253331',
    vermilion = '#dd4b2a'
  const w = (tau * frame) / cycle,
    s = Math.sin(w),
    t = Math.cos(w)
  // The optional combat pose is never supplied by the mini-2.2 builder.
  // Pose changes are made in local joints and articulated layers.
  const pose = combat?.pose,
    beat = combat?.beat ?? 0
  const damaged = pose === 'HIT' ? [1, 0.64, 0.28][beat] : 0
  const down =
    pose === 'DISABLED' || pose === 'EXIT'
      ? 0.82 + beat * 0.18
      : pose === 'RECOVER'
        ? [0.62, 0.18, 0][beat]
        : 0
  const weak = pose === 'IMPAIRED'
  const gather = pose === 'ANTICIPATE' ? 0.58 + beat * 0.42 : 0
  const moving = combat ? combat.mobile : cycle === 8 && id !== 'BASE',
    action = combat ? pose === 'LAUNCH' || pose === 'RECOVER' || !!gather : cycle === 6,
    power = combat
      ? pose === 'LAUNCH'
        ? [1, 0.74, 0.28][beat]
        : pose === 'RECOVER'
          ? [0.21, 0.88, 0.59][beat]
          : 0.17 * gather
      : action
        ? (1 - t) * 0.5
        : 0,
    facing = (dir * Math.PI) / 4
  c.lineJoin = 'round'
  c.lineCap = 'round'
  function layer(x, y, k, rotation, draw) {
    c.save()
    c.translate(x, y)
    c.rotate(rotation)
    c.scale(k, k)
    draw()
    c.restore()
  }
  function shade(top, bottom, x, y, h) {
    const g = c.createLinearGradient(x, y, x + h * 0.28, y + h)
    g.addColorStop(0, top)
    g.addColorStop(1, bottom)
    return g
  }
  function finish(color, edge = ink, size = 1.5) {
    c.fillStyle = color
    c.fill()
    if (size) {
      c.strokeStyle = edge
      c.lineWidth = size
      c.stroke()
    }
  }
  function ellipse(x, y, width, height, color, edge, size) {
    c.beginPath()
    c.ellipse(x, y, width, height, 0, 0, tau)
    finish(color, edge, size)
  }
  function box(x, y, width, height, color, r = 1, edge, size) {
    c.beginPath()
    c.roundRect(x, y, width, height, r)
    finish(color, edge, size)
  }
  function path(p) {
    c.beginPath()
    c.moveTo(p[0], p[1])
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1])
  }
  function line(p, color, width) {
    path(p)
    c.strokeStyle = color
    c.lineWidth = width
    c.stroke()
  }
  function poly(p, color, edge, size) {
    path(p)
    c.closePath()
    finish(color, edge, size)
  }
  function dot(x, y, r, color) {
    ellipse(x, y, r, r, color, ink, 0)
  }
  function flare(x, y, r, color) {
    const a = []
    for (let i = 0; i < 10; i++) {
      const k = r * (i % 2 ? 0.45 : 1)
      a.push(x + Math.sin((i * Math.PI) / 5) * k, y - Math.cos((i * Math.PI) / 5) * k)
    }
    poly(a, color, ink, 0)
  }
  function flag(x, y, k, red = vermilion) {
    layer(x, y, k, 0, () => {
      line([0, 30, 0, 0], ink, 3.2)
      line([-0.45, 0, -0.45, 28], light, 0.8)
      const wave = 2.5 * s
      poly([0, 1, 9, 0, 17, 3 + wave, 24, 2 + wave, 23, 15 + wave, 16, 16 + wave, 9, 13, 0, 14], red)
      line([1, 2, 9, 1, 15, 4 + wave], '#ffc384', 1.2)
      flare(10, 7 + wave * 0.35, 4.7, '#ffe95f')
      dot(0, -1, 1.6, '#ffcf69')
    })
  }
  function shadow(x, y, r) {
    ellipse(x + 1, y + 2, r, r * 0.43, '#17160fe3', ink, 0)
    ellipse(x + 2, y + 2, r + 3, r * 0.52, '#170e1036', ink, 0)
  }
  function crate(x, y, k) {
    layer(x, y, k, 0, () => {
      box(-10, -8, 20, 17, shade('#eab566', '#8d4f26', 0, -8, 17))
      poly([-10, -7, -5, -11, 12, -11, 10, -7], '#efc076')
      poly([10, -7, 12, -11, 12, 5, 10, 9], '#643e26')
      line([-7, -5, 7, 6], '#70412a', 2)
      line([-6, 6, 7, -5], '#5a3420', 2)
      line([-9, 8, -9, -7, 8, -7], '#f6d984', 1.5)
    })
  }
  function emblem(x, y, k, medical = false) {
    layer(x, y, k, 0, () => {
      if (medical) {
        box(-9, -9, 18, 18, '#fff6d6', 3, '#18362d', 1)
        line([-6, 0, 6, 0], '#207d77', 4)
        line([0, -6, 0, 6], '#207d77', 4)
      } else {
        poly(
          [-12, -6, 0, -12, 12, -6, 10, 6, 0, 14, -10, 6],
          shade('#77c2bf', '#223c4c', 0, -11, 24),
          light,
          2.2,
        )
        line([-1, -8, -4, -2, 3, 1, -2, 9], light, 2)
      }
    })
  }
  // Limbs, gait, strap and head are independently posed. Direction changes
  // which shoulder, boot and accessory passes in front of the character.
  function figure(x, y, k, style, offset = 0, look = 1, role = '') {
    const [coat, cloth, hat, accent] = {
      local: ['#357770', '#173c3b', '#dfb357', '#f84c2f'],
      army: ['#8ea364', '#3a542f', '#566e3d', '#ed4d22'],
      leaf: ['#708d41', '#203f2c', '#30512c', '#a8cc62'],
      guard: ['#54999d', '#18374a', '#356172', '#ffb746'],
      medic: ['#eae5bb', '#45867d', '#e5dbbc', '#46cbb2'],
      builder: ['#bf7535', '#66482e', '#efb03e', '#ffe893'],
      walker: ['#b9664d', '#632d29', '#854137', '#ffb469'],
      scout: ['#86628c', '#3c2c48', '#423356', '#f3775d'],
    }[style]
    layer(x, y, k, 0, () => {
      const run = moving ? Math.sin(w + offset) : 0,
        step = moving ? Math.cos(w + offset) : 0
      const away = moving && Math.sin(facing) < -0.1
      const pivot = moving ? Math.cos(facing) : look
      const bob = moving ? Math.abs(run) * 2.6 : Math.sin(w + offset) * 0.9
      const rhythm = combat && id === 'MILITIA' && offset === 0 ? 0.38 + Math.max(0, beat) * 0.32 : 1
      const weight =
        down * 9 +
        damaged * 4 +
        gather * 3 -
        power * 2 * rhythm * (combat ? 1 : 0) +
        (weak ? 3 : 0) +
        (combat && id === 'GUERRILLA' ? (1 - power) * 4 : 0)
      const arm = action ? Math.sin(w + offset) * 3.5 : Math.sin(w + offset) * 1.5
      shadow(0, 0.4, 12)
      for (const side of [-1, 1]) {
        const d = side * (5.2 + run * pivot * 5 + 2 * gather + down * 2)
        const up = -Math.max(0, side * step) * 4 + side * run * Math.sin(facing) * 4
        line([side * 4, -10, d, up - 2], ink, 8)
        line([side * 4, -10, d, up - 2], cloth, 5)
        ellipse(d + pivot, up - 1, 4.7, 3, shade('#745444', '#221d1c', 0, up - 4, 6))
      }
      layer(
        -damaged * 3 + 2 * power * rhythm * (combat ? 1 : 0),
        -bob + weight,
        1,
        damaged * -0.26 + down * 0.22 + gather * 0.16,
        () => {
          box(-9, -23, 18, 16, shade(coat, cloth, 0, -23, 15), 4)
          box(-9, -11, 18, 3.8, '#6e462e', 1, ink, 0.9)
          box(-1, -11, 4, 3.5, light, 0.5, ink, 0.8)
          line([-6, -21, 6, -10], '#502f22', 3.4)
          line([-6, -21, 6, -10], '#d9a65f', 1.6)
          const hand = []
          for (const side of [-1, 1]) {
            const targetX =
              side * (10.5 - gather * 4 - down * 2) +
              2 * pivot -
              side * run * pivot * 6 +
              side * power * 4 * rhythm
            const targetY =
              -10 +
              side * arm +
              side * run * 5 -
              power * rhythm * (side > 0 ? 11 : 7) -
              damaged * 6 +
              down * 3
            const elbow = [side * 11.5, -16 + side * arm * 0.5]
            const sleeve = [side * 6, -19, ...elbow, targetX, targetY]
            line(sleeve, ink, 8.4)
            line(sleeve, coat, 5.4)
            line([sleeve[0], -20, elbow[0], elbow[1] - 1], '#fff0a66b', 1.4)
            ellipse(targetX, targetY, 3.3, 3.5, '#d88c54', ink, 1)
            hand.push([targetX, targetY])
          }
          if (role === 'satchel') box(-11, -13, 8.6, 8.5, shade('#e3ab60', '#9d4c1b', 0, -13, 9), 2)
          if (role === 'satchel') line([-10, -10, -4, -10], light, 1)
          if (role === 'aid') emblem(hand[1][0], hand[1][1] + 1, 0.65, true)
          if (role === 'carry')
            crate(1 + (combat ? power * 13 : 0), -11 + arm * 0.6 - power * (combat ? 22 : 5), 0.9)
          if (role === 'torch') {
            const [u, v] = hand[1]
            line([u, v, u + 2, v - 8], ink, 4.5)
            ellipse(u + 2, v - 9, 3.4, 4, '#ffd660')
            dot(u + 1, v - 10, 1.7, '#fff4cd')
          }
          if (role === 'repair') {
            const [u, v] = hand[0]
            layer(u, v, 1, -0.7 + power * 1.9, () => {
              box(-1.5, -13, 3, 18, '#ca8047')
              box(-6.5, -16, 13, 5, '#aac3b8', 1.2)
            })
          }
          if (away) box(-8, -23, 16, 14, shade('#976548', '#593728', 0, -22, 14), 3)
          poly([-8, -23, 7, -22, 4, -17, 9 + s * 2, -13, -3, -17], accent, ink, 1)
          const face = pivot * 1.7
          ellipse(face, -26, 10.5, 10, shade('#fcd294', '#bd673a', 0, -33, 14))
          if (!away) {
            const glance = face * 0.9
            for (const side of [-1, 1])
              if (Math.abs(side * 5 + glance) < 7.1) {
                ellipse(face + side * 5 + glance, -23.5, 1.25, 2.2, ink, ink, 0)
                dot(face + side * 5 + glance - 0.35, -24.35, 0.53, '#fff')
              }
            line([face, -20, face + 2, -20.5], '#84472e', 0.9)
          } else ellipse(face, -26, 10.7, 10.1, cloth)
          layer(
            face,
            -31 + down * 4,
            1,
            0.08 * t - damaged * 0.19 - power * 0.12 * (combat ? 1 : 0),
            () => {
              if (style === 'local') {
                poly([-17, 2, 0, -13, 17, 2, 8, 6, -5, 6], shade('#ffe4a3', '#c7843d', 0, -10, 16))
                for (let i = -3; i < 4; i++)
                  line([0, -11, i * 4.7, 3 + Math.cos(i * 0.5) * 2], '#99581d77', 0.8)
                line([-14, 2, 0, -11, 5, -7], '#fff1aa', 1.2)
              } else if (style === 'scout') {
                ellipse(0, 1, 12, 8, hat)
                line([-11, 2, -3, 1, 10, 2], accent, 3)
                poly([-7, 2, -19, 2 + 3 * s, -14, 7, -7, 5], accent)
              } else {
                ellipse(0, 2, 14, 6, cloth)
                ellipse(
                  0,
                  -1,
                  11.9,
                  8.4,
                  shade(
                    style === 'builder'
                      ? '#ffe783'
                      : style === 'medic'
                        ? '#fffddb'
                        : style === 'walker'
                          ? '#ea9676'
                          : '#b5bc73',
                    hat,
                    0,
                    -9,
                    11,
                  ),
                )
                line([-10, -4, -7, -7, -2, -8], '#fff2abbe', 1.3)
                line([-12, 1, -4, 3, 6, 3, 12, 1], accent, 1.7)
                if (style === 'leaf')
                  for (let i = -3; i <= 3; i++)
                    layer(i * 3.4, -5 + Math.abs(i) * 1.3, 1, i * 0.45 + arm * 0.06, () =>
                      poly([0, 4, -4, -4, 0, -9, 3, -3], i % 2 ? '#7d9d35' : '#456e2c', '#26341a', 0.8),
                    )
                if (style === 'medic') emblem(0.2, 0, 0.5, true)
                else if (!away) flare(2, 1.4, 3, light)
              }
            },
          )
        },
      )
    })
  }
  // Orthographic cardboard wagons. Local faces are sorted by projected depth.
  function vehicle(x, y, k, angle, tracked, friend) {
    layer(x, y, k, 0, () => {
      const clay = friend ? '#587443' : '#934435',
        top = friend ? '#adb968' : '#df8860',
        low = friend ? '#2c412e' : '#572e2c'
      const X = Math.cos(angle),
        Y = Math.sin(angle),
        project = (u, v, h = 0) => [X * u - Y * v, (Y * u + X * v) * 0.63 - h]
      function beam(a, b, color, width) {
        line([...project(...a), ...project(...b)], color, width)
      }
      function block(u, v, z, dx, dy, height, col, roof) {
        const corners = [
          [u, v],
          [u + dx, v],
          [u + dx, v + dy],
          [u, v + dy],
        ]
        const topFace = corners.map((p) => project(...p, z + height))
        const floor = corners.map((p) => project(...p, z))
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4
          if (topFace[i][0] > topFace[j][0])
            poly(
              [...floor[i], ...floor[j], ...topFace[j], ...topFace[i]],
              topFace[i][1] > topFace[j][1] ? col : low,
            )
        }
        poly(topFace.flat(), roof)
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4
          if (topFace[i][1] > topFace[j][1]) line([...topFace[i], ...topFace[j]], '#fff2adab', 1.4)
        }
      }
      shadow(1, 3, 30)
      // Two axle offsets keep vertical rolling distinct even in foreshortened views.
      const suspension =
        (moving ? s * 1.35 + 0.85 * t : action ? power * 1.4 : s * 0.62) +
        3 * damaged -
        4 * down +
        (combat ? 2.6 * power - gather * 2 : 0)
      if (moving) {
        for (let i = 0; i < 3; i++) {
          const u = ((frame + i * 3) % 8) / 8
          const [dx, dy] = project(-28 - u * 18, (i % 2 ? -1 : 1) * (8 + u * 6))
          ellipse(dx, dy, 2 + u * 3, 1.5 + u * 2, '#dca66872', ink, 0)
        }
      }
      block(-29, -14, 0, 58, 28, 9, low, clay)
      function wheels(side) {
        if (tracked) {
          block(-29, side * 16 - 4, 0, 58, 8, 9, '#2e2a21', '#4d483c')
          for (let i = 0; i < 11; i++) {
            const z = -28 + i * 5 + (moving ? (5 * frame) / cycle : 0)
            beam([z, side * 16 - 3, 9], [z, side * 16 + 3, 9], i % 3 ? '#95805d' : '#cab27c', 2)
            if (side * X > 0) beam([z, side * 20, 9], [z, side * 20, 1], '#756e55', 1)
          }
        } else {
          for (const u of [-21, -8, 19]) {
            const [a, b] = project(u, side * 15, 1)
            ellipse(a, b, 6.5, 6.8, '#242324')
            ellipse(a, b, 4.3, 4.5, clay)
            dot(a + 1.9 * t, b + 1.9 * s, 1.5, light)
          }
        }
      }
      wheels(X >= 0 ? -1 : 1)
      block(-28, -13, 7, 57, 26, 7 + suspension, clay, top)
      wheels(X >= 0 ? 1 : -1)
      for (const side of [-1, 1]) {
        const [hx, hy] = project(29, side * 10, 10 + suspension)
        if (Y >= -0.1) {
          ellipse(hx, hy, 3, 2.4, '#ffdd6f')
          dot(hx - 0.25, hy - 0.5, 1, '#fff')
        }
      }
      if (tracked) {
        block(-23, -11, 14 + suspension, 39, 22, 4, clay, top)
        const [cx, cy] = project(1 + (moving ? t * 1.8 : 0), 0, 18 + suspension)
        ellipse(cx, cy, 16, 10, low)
        ellipse(cx, cy - 5, 16, 9.5, shade(top, clay, cx, cy - 12, 16))
        ellipse(cx, cy - 6, 9.5, 6.1, clay)
        flare(cx, cy - 6, 4.6, light)
        if (friend || combat) {
          const [ax, ay] = project(14, 0, 22 + power * 2 + damaged * 3)
          ellipse(ax, ay, 6, 5, '#394538')
          ellipse(ax, ay - 1.4, 4, 3.8, power > 0.2 ? '#fff2b5' : '#76cab8')
        }
        for (let i = 0; i < 5; i++)
          beam([-19, i * 3 - 6, 18 + suspension], [-14, i * 3 - 6, 18 + suspension], low, 1.6)
      } else {
        const topZ = 15 + suspension
        block(7, -12, topZ, 17, 24, 11, clay, top)
        if (Y >= 0) beam([24, -10, topZ + 9], [24, 10, topZ + 9], '#223130', 5)
        beam([10, X >= 0 ? 12 : -12, topZ + 7], [20, X >= 0 ? 12 : -12, topZ + 7], '#244653', 5)
        block(-25, -12, topZ, 29, 24, 7, friend ? '#92532f' : '#543a31', friend ? '#d69545' : '#c17851')
        for (let i = 0; i < 3; i++)
          beam([-21 + 11 * i, -11, topZ + 7], [-21 + 11 * i, 11, topZ + 7], light, 2.2)
        beam([-24, 0, topZ + 7], [2, 0, topZ + 7], low, 2)
        dot(...project(18, 0, topZ + 11), 3, friend ? '#ffc944' : '#e86a37')
        if (combat && !friend) {
          const lamp = project(13, 0, topZ + 15 + power * 4)
          ellipse(...lamp, 5 + power * 1.8, 3.8, power ? '#ffcfb8' : '#703849')
          dot(lamp[0] - 1, lamp[1] - 1, 1.8, '#ffeebb')
        }
      }
    })
  }
  function wing() {
    layer(0, 0, 1, facing, () => {
      // Banking is drawn as different near and far wing foreshortening.
      const bank = (pose === 'TURN' ? 0.45 + 0.16 * s : 0) + 0.28 * damaged + 0.3 * down
      const far = 1 - bank + (combat?.mobile ? t * 0.08 : 0),
        near = 1 + bank * 0.12 + (combat?.mobile ? s * 0.06 : 0)
      poly(
        [
          -25,
          -4,
          -41,
          -17,
          -32,
          -18,
          -10,
          -7,
          9,
          -39 * far,
          19,
          -36 * far,
          10,
          -5,
          33,
          -3,
          37,
          0,
          32,
          4,
          10,
          7,
          19,
          36 * near,
          9,
          39 * near,
          -10,
          7,
          -32,
          18,
          -41,
          16,
          -25,
          4,
        ],
        shade('#e4d5b5', '#655343', 0, -29, 53),
      )
      for (const side of [-1, 1]) {
        const tip = side < 0 ? far : near
        line([7, side * 30 * tip, 17, side * 28 * tip], '#b34029', 5)
        line([-27, side * 2, -38, side * 16], '#8e422f', 4)
      }
      ellipse(0, 0, 30, 8, shade('#efe7ca', '#a05a47', 0, -7, 16))
      ellipse(8, 0, 11, 5.5, '#466674')
      line([5, -5, 5, 5], light, 2)
      dot(11, -2, 1.8, '#fff')
      line([23, -5, 23, 5], '#972e25', 4)
      ellipse(32, 0, 4, 5, '#cc5535')
      line([33 - s * 5, -t * 19, 33 + s * 5, t * 19], '#fff1bb', 2.6)
      dot(34 + s, -1, 3.5, light)
      if (combat) {
        for (const side of [-1, 1]) {
          const x = -6 + 10 * power - gather * 4
          poly(
            [x, side * 6, x + 6, side * 12, x - 6, side * 9],
            power ? '#ffa88a' : '#914948',
            light,
            1.2,
          )
        }
        if (weak || down) line([-18, -6, -12, -2, -22, 1, -11, 4], '#4a2c26', 2)
      }
    })
  }
  function fort() {
    layer(0, 7, 1, 0, () => {
      shadow(0, 15, 37)
      // A shallow stepped foundation, visible retaining wall and shaded eaves.
      poly([-44, 17, -28, 4, 32, 4, 46, 17, 36, 29, -36, 29], '#593422')
      poly([-44, 15, -28, 2, 32, 2, 46, 15, 36, 26, -36, 26], '#c49555')
      for (let r = 0; r < 3; r++)
        box(-13 - r, 20 + r * 4, 26 + r * 2, 4, r % 2 ? '#d6a16b' : '#997047', 1, '#442d21', 0.85)
      for (const x of [-26, 26, 0]) {
        const h = stage === 3 ? 7 : x === 0 ? 18 : 13
        box(x - 13, 0, 26, 23, '#65422b')
        box(x - 13, -h, 26, 21 + h, shade('#facc78', '#ac6a3b', x, -h, 33))
        box(x - 6, 1, 12, 19, coal, 4)
        line([x - 11, 18, x - 11, 3 - h, x + 11, 3 - h], '#ffe5ae', 1.3)
        if (x !== 0) {
          box(x - 4, 5, 8, 7, '#dca04b', 1)
          line([x - 3, 7, x + 2, 7], '#fff0a3', 1.4)
          line([x, 6, x, 12], ink, 0.8)
        } else {
          box(-5, 3, 10, 16, '#864427', 3)
          line([0, 4, 0, 18], ink, 1.2)
          for (const j of [-1, 1]) dot(j * 2, 13, 0.7, light)
        }
        line([x - 11, 4 - h, x + 12, 4 - h], '#6b3b26', 5)
        if (stage < 3 || x === 26) {
          poly(
            [x - 18, 4 - h, x - 9, -9 - h, x + 9, -9 - h, x + 18, 4 - h],
            shade('#f0a352', '#913421', x, -9 - h, 13),
          )
          line([x - 11, -9 - h, x + 11, -9 - h], light, 2)
          line([x - 16, 3 - h, x + 16, 3 - h], '#643323', 2)
          for (let i = -2; i <= 2; i++) line([x + i * 4, -7 - h, x + i * 6, 2 - h], '#74321cc2', 0.8)
        }
        if (stage > 1 && x <= 0) line([x - 9, 2, x - 4, 4, x - 8, 9, x - 7, 18], '#4f3529', 2.5)
      }
      for (const x of [-12, 12]) for (let j = 0; j < 3; j++) box(x - 6, 15 - j * 7, 12, 7, '#dfaa70', 2)
      if (stage === 1) flag(1, -44, 0.94)
      else {
        flag(20, -39, 0.76)
        for (let i = 0; i < 4; i++)
          ellipse(-26 + 2 * Math.sin(i + w), -7 - i * 6 + 3 * t, 6 + i, 5 + i, '#5337339e', ink, 0)
      }
      for (let i = 0; i < 5; i++) dot(-22 + i * 11, 17, 1.4, light)
    })
  }
  function podium() {
    shadow(0, 19, 28)
    ellipse(0, 14, 27, 13, '#564230')
    ellipse(0, 10, 27, 13, shade('#d7b762', '#826030', 0, -5, 25))
    ellipse(0, 9, 20, 10, '#445751')
  }
  function signal() {
    podium()
    if (id === 'MORTAR') {
      layer(-6, 4, 0.9, 0, () => {
        box(-17, -12, 34, 25, shade('#b95331', '#77281c', 0, -12, 25), 5)
        for (let i = -14; i <= 12; i += 6) line([i, -10, i + 2, 10], light, 1.6)
        ellipse(0, -10 - power * 2 + down * 5, 17, 9, '#edbb68')
        ellipse(0, -10 - power * 2, 11, 6, '#a33727')
        flare(0, -10 - power * 2, 5, light)
        layer(7, -4, 0.95, 0.5 + power * 1.2 + s * 0.15, () => {
          box(-1, -24, 3, 26, '#f6c363')
          ellipse(0, -25, 4.7, 5, vermilion)
        })
      })
      figure(16, 20, 0.73, 'local', 1, -1)
    }
    if (id === 'AIR_GUARD') {
      box(-9, -14, 18, 26, '#506864')
      box(-6, -23, 12, 28, '#d7b26b')
      layer(-2, -15, 1, -0.38 + s * 0.23 + power * 0.8 + down * 0.58 - damaged * 0.27, () => {
        poly([-24, -4, 24, -4, 19, 8, 8, 14, -7, 14, -17, 8], shade('#abc9b3', '#345462', 0, -3, 18))
        ellipse(0, -4, 24, 9, '#366970', light, 2)
        ellipse(0, -4, 14, 6, '#69b8b7')
        line([0, -3, 0, -15], ink, 4)
        dot(0, -16, 5 + power * 2, '#ffe794')
      })
      figure(16, 23, 0.59, 'guard', 2, -1)
    }
    if (id === 'BREAKER') {
      layer(0, -6 - (combat ? power * 3 : 0) + down * 7, 1.5, 0.12 * s + damaged * 0.35, () =>
        emblem(0, 0, 1.28),
      )
      figure(-18, 20, 0.62, 'guard', 0, 1, 'torch')
    }
  }
  function shelter() {
    shadow(0, 18, 31)
    if (id === 'MEDICAL') {
      box(-26, -6, 50, 23, '#50968c')
      poly(
        [-32, -4, -17, -23, 10, -23, 29, -4, 29, 15, -17, 15, -17, -4],
        shade('#fff5cb', '#63977d', 0, -22, 34),
      )
      poly([-32, -4, -17, -23, -1, -4, -1, 16, -32, 16], shade('#fcf0ba', '#8f955b', 0, -21, 36))
      poly([-26, 16, -17, -7, -8, 16], coal)
      emblem(7, -13, 0.8, true)
      line([1, 1, 24, 1], '#207569', 4)
      figure(19 + s, 25, 0.84, 'medic', 1, -1, 'aid')
    } else {
      for (const x of [-22, 7]) {
        box(x - 3, -20, 7, 39, '#a86128')
        line([x - 3, -20, x - 3, 18], light, 1.4)
      }
      for (let i = 0; i < 2; i++) line([-19 + i * 25, -8, 5 - i * 25, 16], '#8f5126', 5)
      box(-32, -19, 51, 10, shade('#f8c45d', '#aa522c', 0, -19, 10))
      line([-28, -8, -11, -28, 13, -9], ink, 2)
      for (let j = 0; j < 4; j++) line([-28 + 11 * j, -11, -23 + 11 * j, -17], '#593c28', 3)
      crate(-12, 14, 0.72)
      figure(17, 22, 0.89, 'builder', 0, -1, 'repair')
    }
  }
  if (id === 'BASE') return fort()
  if (id === 'AIR') return wing()
  if (id === 'TRACK' || id === 'WHEEL') return vehicle(0, 6, 0.92, facing, id === 'TRACK', false)
  if (combat && id === 'FOOT') {
    figure(-14, 12, 1.02, 'walker', Math.PI * 0.72, 0)
    figure(7, 29, 1.22, 'walker', 0, 0, 'satchel')
    return
  }
  if (id === 'FOOT' || id === 'SCOUT')
    return figure(
      0,
      combat ? 29 : 34,
      combat ? 1.49 : 1.65,
      id === 'SCOUT' ? 'scout' : 'walker',
      0,
      0,
      id === 'SCOUT' ? '' : 'satchel',
    )
  if (stage > 1) {
    crate(-24, -15, 1.15)
    crate(-30, 2, 0.76)
    if (stage > 2) flag(-30, -39, 1.05)
  }
  if (id === 'MILITIA') {
    figure(10, 9, 1.03, 'local', 1, -1)
    figure(-13, 26, 0.93, 'local', 0, 1, 'satchel')
  } else if (id === 'REGULAR') {
    figure(-16, 13, 0.91, 'army', 0, 1)
    figure(17, 14, 0.89, 'army', 0, -1)
    figure(1, 29, 1.02, 'army', 0, 1, 'torch')
  } else if (id === 'GUERRILLA') {
    figure(1, 25, 1.31, 'leaf', 0, 1, 'satchel')
    for (let i = -2; i <= 2; i++)
      layer(i * 10, 23 + 4 * Math.cos(i), 1, i * 0.5 + s * 0.16, () =>
        poly([0, 4, -7, -4, 0, -13, 6, -2], i % 2 ? '#679136' : '#93b638', '#364516', 1),
      )
  } else if (id === 'ARMOR') vehicle(0, 9, 0.92, 0.54 + 0.085 * s, true, true)
  else if (id === 'LOGISTICS') {
    vehicle(0, 3, 0.87, 0.48, false, true)
    figure(-8 + power * 6, 29, 0.7, 'local', 0, 1, 'carry')
    crate(-25, 17, 0.7)
  } else if (id === 'MEDICAL' || id === 'ENGINEERS') shelter()
  else signal()
  if (stage >= 2) {
    if (['REGULAR', 'MILITIA', 'GUERRILLA', 'ARMOR', 'BREAKER'].includes(id)) {
      for (let i = 0; i < 4; i++)
        box(-23 + i * 11, 24 + Math.sin(i) * 2, 12, 7, shade('#ffe599', '#9b6841', 0, 23, 8), 3)
    } else if (id === 'MEDICAL') emblem(-25, 18, 0.93, true)
    else crate(-24, 18, 0.94)
  }
  if (stage === 3)
    figure(
      28,
      28,
      0.75,
      id === 'MEDICAL' ? 'medic' : id === 'ENGINEERS' ? 'builder' : 'army',
      1.6,
      -1,
      id === 'MEDICAL' ? 'aid' : id === 'ENGINEERS' ? 'repair' : 'torch',
    )
}
