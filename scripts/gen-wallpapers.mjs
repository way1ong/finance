// Малює вбудовані сезонні візерунки обоїв: public/wallpapers/<назва>.svg.
// Запуск: npm run wallpapers. Результат детермінований (сталі зерна), файли комітяться.
//
// Кожен файл — квадратна плитка, що повторюється без швів: малюнок на краю плитки
// продовжується з протилежного боку. Кольори задані лише атрибутами (fill, stroke):
// Content-Security-Policy застосунку не дозволяє вбудованих стилів.
import { mkdirSync, writeFileSync } from 'node:fs'

// Плитка висока: на екрані телефона (448 × 896 пікселів) вона вміщується цілою, і повторів не видно.
const WIDTH = 640
const HEIGHT = 1280
const out = new URL('../public/wallpapers/', import.meta.url)

/* ---------- Випадковість зі сталим зерном ---------- */

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const n = (value) => String(Math.round(value * 10) / 10)

/* ---------- Малюнки: кожен уписаний у коло радіуса `r` довкола нуля ---------- */

const circle = (cx, cy, r, attrs) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" ${attrs}/>`
const ellipse = (cx, cy, rx, ry, attrs, rotate = 0) =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" ${rotate ? `transform="rotate(${n(rotate)} ${n(cx)} ${n(cy)})" ` : ''}${attrs}/>`
const path = (d, attrs) => `<path d="${d}" ${attrs}/>`
const line = (color, width, opacity = 1) =>
  `fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${opacity < 1 ? ` opacity="${opacity}"` : ''}`
const turn = (angle, body) => `<g transform="rotate(${n(angle)})">${body}</g>`
const soft = (color, width = 3) => `fill="${color}" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"`

const MOTIFS = {
  /* Осінь */
  leaf: {
    r: 50,
    draw: ([body, vein]) =>
      path('M0,-46 C27,-30 29,14 0,40 C-29,14 -27,-30 0,-46Z', `fill="${body}"`) +
      path('M0,-36 L0,52 M0,-16 L12,-27 M0,-16 L-12,-27 M0,2 L15,-10 M0,2 L-15,-10 M0,20 L11,10 M0,20 L-11,10', line(vein, 2.4)),
  },
  maple: {
    r: 50,
    draw: ([body, vein]) =>
      path(
        'M0,-48 L9,-30 L18,-35 L13,-14 L40,-25 L33,-10 L45,-3 L22,8 L27,21 L4,16 L0,22 L-4,16 L-27,21 L-22,8 L-45,-3 L-33,-10 L-40,-25 L-13,-14 L-18,-35 L-9,-30Z',
        soft(body, 4),
      ) + path('M0,-34 L0,48 M0,10 L26,-14 M0,10 L-26,-14 M0,13 L19,15 M0,13 L-19,15', line(vein, 2.2)),
  },
  oak: {
    r: 50,
    draw: ([body, vein]) =>
      path(
        'M0,-46 C8,-46 13,-40 10,-33 C19,-35 24,-25 16,-19 C26,-19 30,-7 19,-3 C29,1 28,14 16,15 C20,26 12,35 0,36 C-12,35 -20,26 -16,15 C-28,14 -29,1 -19,-3 C-30,-7 -26,-19 -16,-19 C-24,-25 -19,-35 -10,-33 C-13,-40 -8,-46 0,-46Z',
        `fill="${body}"`,
      ) + path('M0,-34 L0,52 M0,-18 L9,-25 M0,-18 L-9,-25 M0,0 L12,-8 M0,0 L-12,-8 M0,18 L10,10 M0,18 L-10,10', line(vein, 2.2)),
  },
  tree: {
    r: 52,
    upright: true,
    draw: ([crown, light, trunk]) =>
      path('M-5,2 L-6,44 Q0,47 6,44 L5,2Z', `fill="${trunk}"`) +
      path('M0,24 L-13,8 M0,30 L14,14', line(trunk, 3.4)) +
      circle(-15, -10, 20, `fill="${crown}"`) +
      circle(15, -10, 20, `fill="${crown}"`) +
      circle(0, -27, 23, `fill="${crown}"`) +
      circle(-7, -31, 9, `fill="${light}" opacity="0.55"`) +
      circle(13, -13, 6, `fill="${light}" opacity="0.45"`),
  },
  poplar: {
    r: 52,
    upright: true,
    draw: ([crown, light, trunk]) =>
      path('M-4,10 L-5,46 Q0,48 5,46 L4,10Z', `fill="${trunk}"`) +
      ellipse(0, -12, 17, 36, `fill="${crown}"`) +
      ellipse(-5, -22, 6, 15, `fill="${light}" opacity="0.5"`),
  },
  acorn: {
    r: 20,
    draw: ([nut, cap]) =>
      ellipse(0, 5, 10, 13, `fill="${nut}"`) +
      path('M-12,0 C-12,-13 12,-13 12,0Z', `fill="${cap}"`) +
      path('M0,-9 L3,-17', line(cap, 2.6)),
  },
  mushroom: {
    r: 26,
    upright: true,
    draw: ([cap, stem]) =>
      path('M-7,-2 L-8,18 Q0,22 8,18 L7,-2Z', `fill="${stem}"`) +
      path('M-22,0 C-22,-26 22,-26 22,0 Q0,5 -22,0Z', `fill="${cap}"`) +
      circle(-9, -10, 3.4, `fill="${stem}"`) +
      circle(5, -14, 2.8, `fill="${stem}"`) +
      circle(11, -5, 2.4, `fill="${stem}"`),
  },

  /* Весна */
  daisy: {
    r: 42,
    draw: ([petal, center]) =>
      Array.from({ length: 10 }, (_, i) => turn(i * 36, ellipse(0, -23, 6.6, 16.5, `fill="${petal}"`))).join('') +
      circle(0, 0, 10.5, `fill="${center}"`),
  },
  blossom: {
    r: 32,
    draw: ([petal, center]) =>
      Array.from({ length: 5 }, (_, i) => {
        const a = ((i * 72 - 90) * Math.PI) / 180
        return circle(Math.cos(a) * 15, Math.sin(a) * 15, 13, `fill="${petal}"`)
      }).join('') +
      circle(0, 0, 7, `fill="${center}"`) +
      Array.from({ length: 5 }, (_, i) => {
        const a = ((i * 72 - 54) * Math.PI) / 180
        return circle(Math.cos(a) * 11, Math.sin(a) * 11, 1.8, `fill="${center}"`)
      }).join(''),
  },
  tulip: {
    r: 52,
    upright: true,
    draw: ([head, green]) =>
      path('M0,12 C1,26 -2,38 0,50', line(green, 3.6)) +
      path('M0,42 C-15,36 -21,22 -19,10 C-8,17 -2,29 0,42Z', `fill="${green}"`) +
      path(
        'M-17,-8 C-18,-22 -15,-30 -13,-34 C-10,-31 -8,-28 -6.5,-24 C-4,-30 -2,-35 0,-38 C2,-35 4,-30 6.5,-24 C8,-28 10,-31 13,-34 C15,-30 18,-22 17,-8 C17,6 8,13 0,13 C-8,13 -17,6 -17,-8Z',
        `fill="${head}"`,
      ),
  },
  sprig: {
    r: 46,
    draw: ([green]) => {
      const leafAt = (y, side, size) =>
        path(
          `M0,${n(y)} C${n(side * 7 * size)},${n(y - 9 * size)} ${n(side * 18 * size)},${n(y - 11 * size)} ${n(side * 24 * size)},${n(y - 7 * size)} C${n(side * 19 * size)},${n(y + 2 * size)} ${n(side * 9 * size)},${n(y + 6 * size)} 0,${n(y)}Z`,
          `fill="${green}"`,
        )
      return (
        path('M0,44 C-3,22 4,0 0,-34', line(green, 3)) +
        leafAt(28, -1, 1) +
        leafAt(16, 1, 1) +
        leafAt(2, -1, 0.9) +
        leafAt(-10, 1, 0.8) +
        path('M0,-34 C-5,-41 -3,-46 0,-48 C3,-46 5,-41 0,-34Z', `fill="${green}"`)
      )
    },
  },
  floret: {
    r: 14,
    draw: ([petal, center]) =>
      [0, 90, 180, 270].map((a) => circle(Math.cos((a * Math.PI) / 180) * 6, Math.sin((a * Math.PI) / 180) * 6, 5.4, `fill="${petal}"`)).join('') +
      circle(0, 0, 3.2, `fill="${center}"`),
  },
  butterfly: {
    r: 30,
    draw: ([wing, body, spot]) =>
      path('M-2,-3 C-10,-24 -30,-24 -29,-9 C-28,2 -14,5 -2,1Z', `fill="${wing}"`) +
      path('M2,-3 C10,-24 30,-24 29,-9 C28,2 14,5 2,1Z', `fill="${wing}"`) +
      path('M-2,2 C-14,2 -22,12 -17,20 C-12,26 -4,18 -2,8Z', `fill="${wing}" opacity="0.82"`) +
      path('M2,2 C14,2 22,12 17,20 C12,26 4,18 2,8Z', `fill="${wing}" opacity="0.82"`) +
      circle(-18, -10, 3.6, `fill="${spot}" opacity="0.75"`) +
      circle(18, -10, 3.6, `fill="${spot}" opacity="0.75"`) +
      circle(-11, 13, 2.2, `fill="${spot}" opacity="0.75"`) +
      circle(11, 13, 2.2, `fill="${spot}" opacity="0.75"`) +
      path('M0,-9 L0,14', line(body, 3.4)) +
      path('M0,-9 Q-3,-19 -8,-21 M0,-9 Q3,-19 8,-21', line(body, 1.5)),
  },

  /* Море */
  fish: {
    r: 44,
    flip: true,
    draw: ([body, fin, eye]) =>
      path('M2,-14 C-4,-28 -16,-26 -16,-14Z', `fill="${fin}"`) +
      path('M30,0 C18,-20 -10,-22 -24,-4 L-41,-18 C-36,-6 -36,6 -41,18 L-24,4 C-10,22 18,20 30,0Z', `fill="${body}"`) +
      path('M3,-14 Q-2,0 3,14 M-9,-13 Q-14,0 -9,12', line(fin, 3, 0.55)) +
      circle(16, -4, 4, `fill="#ffffff"`) +
      circle(17, -4, 2, `fill="${eye}"`),
  },
  minnow: {
    r: 22,
    flip: true,
    draw: ([body, eye]) =>
      path('M17,0 C10,-10 -5,-11 -12,-2 L-21,-9 C-19,-3 -19,3 -21,9 L-12,2 C-5,11 10,10 17,0Z', `fill="${body}"`) + circle(9, -2, 1.7, `fill="${eye}"`),
  },
  scallop: {
    r: 44,
    draw: ([shell, rib]) =>
      path('M-13,22 L13,22 L10,33 L-10,33Z', `fill="${shell}"`) +
      path('M0,27 L-36,-2 Q-39,-20 -26,-25 Q-22,-39 -9,-35 Q0,-45 9,-35 Q22,-39 26,-25 Q39,-20 36,-2Z', `fill="${shell}"`) +
      path('M0,24 L-27,-20 M0,24 L-10,-31 M0,24 L10,-31 M0,24 L27,-20 M0,24 L0,-36', line(rib, 2.2, 0.75)),
  },
  spiral: {
    r: 34,
    flip: true,
    draw: ([shell, rib]) => {
      let d = ''
      for (let i = 0; i <= 40; i++) {
        const angle = (i / 40) * Math.PI * 4.6 + 0.6
        const radius = 2 + (i / 40) * 19
        d += `${i ? 'L' : 'M'}${n(Math.cos(angle) * radius)},${n(Math.sin(angle) * radius)} `
      }
      return (
        ellipse(17, 17, 15, 9.5, `fill="${shell}"`, 32) +
        circle(0, 0, 25, `fill="${shell}"`) +
        ellipse(18, 18, 9, 4.6, `fill="${rib}" opacity="0.5"`, 32) +
        path(d.trim(), line(rib, 2.4, 0.8))
      )
    },
  },
  starfish: {
    r: 46,
    draw: ([body, dots]) => {
      const pts = Array.from({ length: 10 }, (_, i) => {
        const a = ((i * 36 - 90) * Math.PI) / 180
        const radius = i % 2 ? 15 : 37
        return `${n(Math.cos(a) * radius)},${n(Math.sin(a) * radius)}`
      })
      const arm = Array.from({ length: 5 }, (_, i) => {
        const a = ((i * 72 - 90) * Math.PI) / 180
        return circle(Math.cos(a) * 12, Math.sin(a) * 12, 2.2, `fill="${dots}"`) + circle(Math.cos(a) * 23, Math.sin(a) * 23, 1.7, `fill="${dots}"`)
      }).join('')
      return path(`M${pts.join(' L')}Z`, soft(body, 9)) + arm + circle(0, 0, 2.6, `fill="${dots}"`)
    },
  },
  jellyfish: {
    r: 44,
    upright: true,
    draw: ([bell, light]) =>
      path('M-14,2 C-19,14 -8,22 -13,37 M-5,3 C-9,17 1,25 -4,43 M5,3 C9,17 -1,25 4,43 M14,2 C19,14 8,22 13,37', line(bell, 2.8, 0.8)) +
      path('M-23,0 C-23,-32 23,-32 23,0 C17,-5 12,4 6,0 C2,-4 -2,-4 -6,0 C-12,4 -17,-5 -23,0Z', `fill="${bell}"`) +
      ellipse(-9, -14, 5, 8, `fill="${light}" opacity="0.6"`, 28),
  },
  crab: {
    r: 42,
    upright: true,
    draw: ([body, dark]) =>
      path('M-19,-4 Q-31,-12 -29,-22 M19,-4 Q31,-12 29,-22', line(body, 5)) +
      path('M-18,11 L-31,16 M-14,15 L-25,25 M-8,17 L-13,29 M18,11 L31,16 M14,15 L25,25 M8,17 L13,29', line(body, 3.6)) +
      path('M-29,-28 L-36,-34 A10,10 0 1 0 -24,-37Z', `fill="${body}"`) +
      path('M29,-28 L36,-34 A10,10 0 1 1 24,-37Z', `fill="${body}"`) +
      path('M-7,-9 L-8,-18 M7,-9 L8,-18', line(body, 2.8)) +
      ellipse(0, 3, 23, 15.5, `fill="${body}"`) +
      circle(-8, -20, 3.8, 'fill="#ffffff"') +
      circle(8, -20, 3.8, 'fill="#ffffff"') +
      circle(-8, -20, 1.7, `fill="${dark}"`) +
      circle(8, -20, 1.7, `fill="${dark}"`) +
      path('M-6,7 Q0,11 6,7', line(dark, 1.8, 0.7)),
  },
  turtle: {
    r: 42,
    flip: true,
    draw: ([shell, skin, dark]) =>
      ellipse(15, -18, 11, 5.2, `fill="${skin}"`, -42) +
      ellipse(15, 18, 11, 5.2, `fill="${skin}"`, 42) +
      ellipse(-16, -15, 8, 4.6, `fill="${skin}"`, 38) +
      ellipse(-16, 15, 8, 4.6, `fill="${skin}"`, -38) +
      path('M-21,-3 L-31,0 L-21,3Z', `fill="${skin}"`) +
      ellipse(28, 0, 9.5, 7.5, `fill="${skin}"`) +
      circle(31, -2.5, 1.5, `fill="${dark}"`) +
      ellipse(0, 0, 23, 18.5, `fill="${shell}"`) +
      path('M-8,-9 L8,-9 L13,0 L8,9 L-8,9 L-13,0Z M-8,-9 L-13,-15 M8,-9 L13,-15 M13,0 L22,0 M8,9 L13,15 M-8,9 L-13,15 M-13,0 L-22,0', line(skin, 1.8, 0.75)),
  },
  octopus: {
    r: 42,
    upright: true,
    draw: ([body, dark]) =>
      path('M-13,-2 C-22,8 -30,10 -31,22 M-7,2 C-12,14 -18,20 -16,32 M0,3 C0,16 -3,24 2,34 M7,2 C12,14 18,20 16,32 M13,-2 C22,8 30,10 31,22', line(body, 6)) +
      ellipse(0, -13, 19, 18, `fill="${body}"`) +
      circle(-7, -12, 4.2, 'fill="#ffffff"') +
      circle(7, -12, 4.2, 'fill="#ffffff"') +
      circle(-6.4, -11.5, 2, `fill="${dark}"`) +
      circle(7.6, -11.5, 2, `fill="${dark}"`),
  },
  seaweed: {
    r: 46,
    upright: true,
    draw: ([green, light]) =>
      path('M11,44 C2,30 20,18 11,2 C6,-8 16,-16 12,-24', line(light, 5.5)) +
      path('M-4,44 C-15,26 8,14 -3,-4 C-12,-18 5,-28 -2,-42', line(green, 6.5)),
  },
  bubble: {
    r: 10,
    draw: ([color]) => circle(0, 0, 7, `fill="${color}" opacity="0.35"`) + circle(0, 0, 7, line(color, 1.6, 0.9)) + circle(-2.4, -2.6, 1.6, `fill="${color}"`),
  },

  /* Зима */
  snowflake: {
    r: 40,
    draw: ([color]) =>
      Array.from({ length: 6 }, (_, i) => turn(i * 60, path('M0,0 L0,-36 M0,-15 L9,-24 M0,-15 L-9,-24 M0,-27 L6,-33 M0,-27 L-6,-33', line(color, 3.2)))).join('') +
      circle(0, 0, 4, `fill="${color}"`),
  },
  flake: {
    r: 22,
    draw: ([color]) =>
      Array.from({ length: 6 }, (_, i) => turn(i * 60, path('M0,0 L0,-18', line(color, 2.6)) + circle(0, -18, 2.4, `fill="${color}"`))).join(''),
  },
  fir: {
    r: 54,
    upright: true,
    draw: ([green, dark, trunk, snow]) =>
      path('M-5,20 L-5,40 Q0,42 5,40 L5,20Z', `fill="${trunk}"`) +
      path('M0,-16 L31,22 Q0,29 -31,22Z', `fill="${dark}"`) +
      path('M0,-33 L24,-1 Q0,5 -24,-1Z', `fill="${green}"`) +
      path('M0,-50 L17,-21 Q0,-16 -17,-21Z', `fill="${dark}"`) +
      path('M0,-50 L8,-36 Q4,-40 0,-35 Q-4,-40 -8,-36Z', `fill="${snow}"`) +
      path('M-24,-1 Q-12,2 -6,-3 Q-12,5 -24,-1Z M24,-1 Q12,2 6,-3 Q12,5 24,-1Z', `fill="${snow}" opacity="0.9"`) +
      path('M-31,22 Q-18,25 -10,20 Q-17,29 -31,22Z M31,22 Q18,25 10,20 Q17,29 31,22Z', `fill="${snow}" opacity="0.9"`),
  },
  pine: {
    r: 50,
    upright: true,
    draw: ([green, trunk]) =>
      path('M-4,12 L-4,38 Q0,40 4,38 L4,12Z', `fill="${trunk}"`) +
      path('M0,-46 L11,-27 L6,-27 L17,-9 L10,-9 L23,14 L-23,14 L-10,-9 L-17,-9 L-6,-27 L-11,-27Z', soft(green, 3)),
  },
  deer: {
    r: 58,
    upright: true,
    flip: true,
    draw: ([body, dark, light]) =>
      `<g transform="translate(-3 9)">` +
      // дальні ноги
      path('M16,9 L21,35 M-15,9 L-11,35', line(dark, 4.2)) +
      // хвіст
      ellipse(-30, -3, 4.6, 3.6, `fill="${light}"`, -20) +
      // тулуб
      path('M-29,2 C-29,-8 -16,-10 -6,-9 C4,-9 12,-10 18,-4 C22,2 20,12 12,14 C2,17 -14,17 -22,14 C-28,12 -30,8 -29,2Z', `fill="${body}"`) +
      // шия
      path('M6,-7 C10,-14 13,-22 17,-29 L27,-25 C23,-16 22,-8 21,3Z', `fill="${body}"`) +
      // ближні ноги
      path('M11,10 L12,37 M-21,10 L-24,37', line(body, 4.6)) +
      path('M12,35 L12,37 M-24,35 L-24,37 M21,33 L21,35 M-11,33 L-11,35', line(dark, 5)) +
      // роги
      path('M21,-35 C19,-43 21,-50 27,-55 M20,-42 L14,-48 M22,-49 L17,-55 M25,-35 C28,-41 32,-45 38,-47 M30,-42 L33,-50', line(dark, 2.6)) +
      // вухо
      path('M19,-33 C13,-39 9,-39 6,-37 C10,-33 14,-31 19,-33Z', `fill="${body}"`) +
      // голова
      ellipse(26, -30, 10.5, 6.8, `fill="${body}"`, 18) +
      circle(35, -26.5, 2.3, `fill="${dark}"`) +
      circle(27.5, -32, 1.4, `fill="${dark}"`) +
      // плями
      circle(-13, -3, 2, `fill="${light}" opacity="0.8"`) +
      circle(-4, -5, 1.8, `fill="${light}" opacity="0.8"`) +
      circle(-18, 3, 1.6, `fill="${light}" opacity="0.8"`) +
      `</g>`,
  },
  dot: {
    r: 7,
    draw: ([color]) => circle(0, 0, 4, `fill="${color}"`),
  },
  speck: {
    r: 5,
    draw: ([color]) => circle(0, 0, 2.4, `fill="${color}"`),
  },
}

/* ---------- Теми: що малювати, скільки і якими кольорами ---------- */

// `rotate` — найбільший нахил у градусах (за замовчуванням малюнок повернуто довільно;
// малюнки з `upright` лише злегка хитаються). `scale` — межі розміру.
const THEMES = {
  leaves: {
    seed: 11,
    items: [
      { motif: 'tree', count: 6, colors: [['#e8842c', '#f6b65a', '#7a4a2b'], ['#d9a11e', '#f3d06a', '#7a4a2b'], ['#c9502a', '#ee8a52', '#6b3f25']], scale: [0.95, 1.15] },
      { motif: 'poplar', count: 4, colors: [['#b8a02e', '#ddc763', '#7a4a2b'], ['#e0892e', '#f4b86a', '#6b3f25']], scale: [0.95, 1.1] },
      { motif: 'maple', count: 9, colors: [['#d9531e', '#a83a12'], ['#e8842c', '#b55a12'], ['#c23a1c', '#8f2a12'], ['#e3a21e', '#b07a12']], scale: [0.75, 1] },
      { motif: 'oak', count: 7, colors: [['#b97a2a', '#8a5518'], ['#a9853a', '#7c5f22'], ['#c76a2c', '#93481a']], scale: [0.75, 0.95] },
      { motif: 'leaf', count: 9, colors: [['#e6a52a', '#b57c16'], ['#9aa23a', '#70782a'], ['#dd6e2a', '#a84a16'], ['#c9a13a', '#96762a']], scale: [0.7, 0.95] },
      { motif: 'mushroom', count: 4, colors: [['#c2462a', '#fff3e0'], ['#a8672a', '#fff3e0']], scale: [0.9, 1.1] },
      { motif: 'acorn', count: 8, colors: [['#c68b4a', '#7a4a2b'], ['#d19a56', '#6b3f25']], scale: [0.9, 1.15] },
    ],
    accents: [
      { motif: 'leaf', count: 14, colors: [['#eab25a', '#c98a2e'], ['#e39a5a', '#c0703a'], ['#c9bd6a', '#a09440']], scale: [0.26, 0.36] },
      { motif: 'dot', count: 26, colors: [['#e9b06a'], ['#dc9a5a'], ['#f0c58a']] },
    ],
  },
  flowers: {
    seed: 23,
    items: [
      { motif: 'tulip', count: 9, colors: [['#f0527a', '#4fae6a'], ['#f59e0b', '#4fae6a'], ['#e879b9', '#5cb878'], ['#ef6a6a', '#4fae6a']], scale: [0.85, 1.05] },
      { motif: 'daisy', count: 9, colors: [['#ffffff', '#f6c21c'], ['#fbd0e4', '#f6c21c'], ['#ffffff', '#f59e0b'], ['#e4dcff', '#f6c21c']], scale: [0.75, 1] },
      { motif: 'blossom', count: 11, colors: [['#f9a8cf', '#e0508f'], ['#fbc4dc', '#e86aa2'], ['#c7b6fb', '#8b6ee6'], ['#fdd58a', '#ea8f1c'], ['#f7b3c8', '#e0508f']], scale: [0.8, 1.1] },
      { motif: 'sprig', count: 9, colors: [['#5cb878'], ['#7cc98e'], ['#4fae6a'], ['#8bcf8f']], scale: [0.8, 1] },
      { motif: 'butterfly', count: 6, colors: [['#8ec5f5', '#5a4a6a', '#ffffff'], ['#f8b14a', '#5a4a6a', '#fff3d0'], ['#c7a6f7', '#5a4a6a', '#ffffff']], scale: [0.9, 1.15], rotate: 50 },
    ],
    accents: [
      { motif: 'floret', count: 20, colors: [['#ffffff', '#f6c21c'], ['#f9a8cf', '#ffffff'], ['#c7b6fb', '#ffffff']] },
      { motif: 'dot', count: 24, colors: [['#f9c5dc'], ['#bfe6c8'], ['#fbe3a2']] },
    ],
  },
  reef: {
    seed: 37,
    items: [
      { motif: 'fish', count: 8, colors: [['#f58a3c', '#d9641c', '#2a3b52'], ['#f6c93c', '#dc9a14', '#2a3b52'], ['#f2708a', '#d04a68', '#2a3b52'], ['#5a9df0', '#3478d4', '#1f2f4a']], scale: [0.8, 1.05], rotate: 20 },
      { motif: 'scallop', count: 6, colors: [['#fbc7a8', '#d98a66'], ['#f9d9c2', '#d9a183'], ['#f7b5c0', '#d57a8c']], scale: [0.7, 0.9], rotate: 35 },
      { motif: 'spiral', count: 4, colors: [['#f6dcae', '#c79a5a'], ['#f3cdb8', '#c98a70']], scale: [0.85, 1.05], rotate: 40 },
      { motif: 'starfish', count: 6, colors: [['#f58a5c', '#fbd0b8'], ['#f2a03c', '#fde2b0'], ['#ee6a7c', '#fbc4cc']], scale: [0.7, 0.9] },
      { motif: 'jellyfish', count: 4, colors: [['#c09cf2', '#efe4ff'], ['#f29cc8', '#ffe4f2']], scale: [0.85, 1.05] },
      { motif: 'crab', count: 4, colors: [['#ee6a4c', '#5a2418'], ['#f2845c', '#5a2418']], scale: [0.8, 0.95] },
      { motif: 'turtle', count: 4, colors: [['#3aa68a', '#8fd6b6', '#1f4a40'], ['#4a9e6e', '#a2dba8', '#1f4a40']], scale: [0.85, 1], rotate: 60 },
      { motif: 'octopus', count: 3, colors: [['#b07ae0', '#3a2452'], ['#e889b0', '#4a2238']], scale: [0.9, 1] },
      { motif: 'seaweed', count: 7, colors: [['#2fa58e', '#6fd0ae'], ['#3fae7a', '#8bdba0'], ['#2a9aa0', '#6fcfd0']], scale: [0.85, 1.1] },
      { motif: 'minnow', count: 11, colors: [['#3f8fd8', '#1f2f4a'], ['#f2a03c', '#3a2a1a'], ['#48b0c8', '#1f2f4a']], scale: [0.85, 1.15], rotate: 25 },
    ],
    accents: [{ motif: 'bubble', count: 40, colors: [['#ffffff']], scale: [0.6, 1.3] }],
  },
  deer: {
    seed: 41,
    items: [
      { motif: 'fir', count: 9, colors: [['#3c9a86', '#2f8171', '#8a5a3c', '#ffffff'], ['#4aa890', '#38907a', '#8a5a3c', '#ffffff']], scale: [0.9, 1.15] },
      { motif: 'pine', count: 6, colors: [['#5aa7a0', '#8a5a3c'], ['#3f8f8a', '#7a4e34']], scale: [0.75, 0.95] },
      { motif: 'deer', count: 7, colors: [['#a8724a', '#6e4428', '#fff6ea'], ['#b98558', '#74492c', '#fff6ea']], scale: [0.9, 1.08] },
      { motif: 'snowflake', count: 11, colors: [['#ffffff']], scale: [0.6, 1] },
      { motif: 'flake', count: 13, colors: [['#ffffff']], scale: [0.8, 1.2] },
    ],
    accents: [
      { motif: 'dot', count: 44, colors: [['#ffffff']], scale: [0.6, 1.4] },
      { motif: 'speck', count: 48, colors: [['#ffffff']], scale: [0.7, 1.3] },
    ],
  },
}

/* ---------- Розкладка ---------- */

/** Відстань на торі: плитка повторюється, тож край межує з протилежним краєм. */
function torusDistance(a, b) {
  const dx = Math.min(Math.abs(a.x - b.x), WIDTH - Math.abs(a.x - b.x))
  const dy = Math.min(Math.abs(a.y - b.y), HEIGHT - Math.abs(a.y - b.y))
  return Math.hypot(dx, dy)
}

/**
 * Розставляє малюнки рівномірно: для кожного береться найкращий із багатьох випадкових
 * кандидатів — той, що найдалі від уже розставлених. Однакові малюнки відштовхуються сильніше.
 */
function layout(theme) {
  const random = mulberry32(theme.seed)
  const between = ([min, max]) => min + random() * (max - min)
  const placed = []

  const expand = (groups) =>
    groups.flatMap((group) =>
      Array.from({ length: group.count }, (_, i) => {
        const motif = MOTIFS[group.motif]
        const scale = between(group.scale ?? [1, 1])
        return { name: group.motif, motif, colors: group.colors[i % group.colors.length], scale, radius: motif.r * scale, group }
      }),
    )

  const place = (items, candidates) => {
    for (const item of items) {
      let best = null
      for (let i = 0; i < candidates; i++) {
        const point = { x: random() * WIDTH, y: random() * HEIGHT }
        let score = Infinity
        for (const other of placed) {
          const gap = torusDistance(point, other) - other.radius - item.radius
          score = Math.min(score, other.name === item.name ? gap - 90 : gap)
        }
        if (!best || score > best.score) best = { ...point, score }
      }
      const spread = item.group.rotate ?? (item.motif.upright ? 7 : 180)
      placed.push({
        ...item,
        x: best.x,
        y: best.y,
        rotate: (random() * 2 - 1) * spread,
        flip: Boolean(item.motif.flip) && random() < 0.5,
      })
    }
  }

  // Спершу великі малюнки, потім дрібні — у проміжки, що лишилися.
  place(expand(theme.items).sort((a, b) => b.radius - a.radius), 500)
  place(expand(theme.accents), 250)
  return placed
}

function render(theme) {
  const parts = []
  for (const item of layout(theme)) {
    const body = item.motif.draw(item.colors)
    const shifts = (value, size) => [0, ...(value - item.radius < 0 ? [size] : []), ...(value + item.radius > size ? [-size] : [])]
    // Малюнок на краю плитки повторюється з протилежного боку, і шва не видно.
    for (const dx of shifts(item.x, WIDTH)) {
      for (const dy of shifts(item.y, HEIGHT)) {
        const scale = Math.round(item.scale * 100) / 100
        const transform = `translate(${n(item.x + dx)} ${n(item.y + dy)}) rotate(${n(item.rotate)}) scale(${item.flip ? -scale : scale} ${scale})`
        parts.push(`<g transform="${transform}">${body}</g>`)
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">\n${parts.join('\n')}\n</svg>\n`
}

/** Аркуш з усіма малюнками по одному: зручно правити їх окремо. `--sheet <файл>`. */
function sheet() {
  const names = Object.keys(MOTIFS)
  const columns = 6
  const cell = 130
  const colorsOf = (name) => {
    for (const theme of Object.values(THEMES)) {
      for (const group of [...theme.items, ...theme.accents]) if (group.motif === name) return group.colors[0]
    }
    return ['#888888', '#555555', '#333333', '#ffffff']
  }
  const cells = names.map((name, i) => {
    const x = (i % columns) * cell + cell / 2
    const y = Math.floor(i / columns) * cell + cell / 2
    return `<g transform="translate(${x} ${y})"><circle r="${MOTIFS[name].r}" fill="none" stroke="#00000022"/>${MOTIFS[name].draw(colorsOf(name))}</g>`
  })
  const height = Math.ceil(names.length / columns) * cell
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${columns * cell} ${height}" width="${columns * cell * 2}" height="${height * 2}"><rect width="100%" height="100%" fill="#cfe3f3"/>${cells.join('')}</svg>\n`
}

const sheetAt = process.argv.indexOf('--sheet')
if (sheetAt !== -1) {
  writeFileSync(process.argv[sheetAt + 1], sheet())
  console.log('sheet written')
} else {
  mkdirSync(out, { recursive: true })
  for (const [name, theme] of Object.entries(THEMES)) {
    const svg = render(theme)
    writeFileSync(new URL(`${name}.svg`, out), svg)
    console.log(`${name}.svg`, `${(svg.length / 1024).toFixed(1)} kB`)
  }
}
