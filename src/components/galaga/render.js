// Draws /galaga ("Deep Dive") on a 2D canvas: the water, the creatures, the ship, the particles and the
// HUD. No game rules in here — engine.js decides what happens, this file only shows it, and turns the
// engine's events into sparks, bubbles, rings and screen shake. Everything is drawn with paths and a few
// pre-rendered glow sprites (no image files), blended additively so it reads as bioluminescence.
// Loaded lazily by pages/GalagaPage.jsx. Design: docs/superpowers/specs/2026-12-18-galaga-design.md
import { BEAM, DUAL_OFFSET, H, PLAYER_Y, W, accuracy, angDiff } from './engine.js'

const TAU = Math.PI * 2
const lerp = (a, b, k) => a + (b - a) * k
const rnd = (lo, hi) => lo + Math.random() * (hi - lo)
const rgba = (hex, a) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`
}

// KNOB: the palette. glow = the halo and the sparks, line = the outline, fill = the body (see-through)
const PALETTE = {
  grunt: { glow: '#2ff0d2', line: '#b6fff3', fill: 'rgba(16,150,150,.5)', hot: '#eafffb' },
  mid: { glow: '#ff58cf', line: '#ffc9f1', fill: 'rgba(150,36,170,.5)', hot: '#fff0fb' },
  boss: { glow: '#ffb130', line: '#ffe6ad', fill: 'rgba(150,84,8,.58)', hot: '#fff7e0' },
  hurt: { glow: '#ff466b', line: '#ffc4cf', fill: 'rgba(150,18,52,.58)', hot: '#ffeef1' },
  ship: { glow: '#6fe6ff', line: '#f4ffff', fill: 'rgba(10,58,78,.92)', hot: '#ffffff' },
  taken: { glow: '#ff4a4a', line: '#ffb3a8', fill: 'rgba(90,14,20,.92)', hot: '#ffe1dc' },
}
PALETTE.turncoat = PALETTE.taken
// KNOB: your shots, their shots, the beam, the gold of a rescue
const BOLT = '#bdfbff'
const STING = '#ff7436'
const BEAM_COLOR = '#ffd66b'
const GOLD = '#ffe27a'
// KNOB: the water, top to bottom, and the HUD's two inks
const WATER = ['#0a3046', '#06202f', '#030f1a', '#01050a']
const INK = '#e9fbff'
const DIM = '#6fb4c4'
// KNOB: how many motes of marine snow drift past, and how many particles may be alive at once
const SNOW = 130
const MAX_PARTICLES = 900
// KNOB: screen shake per event (px), and how fast it dies away (1/s)
const SHAKE = { bossHit: 1.4, kill: 1.2, bossKill: 5, dualLost: 6, playerDie: 10 }
const SHAKE_DECAY = 7

function glowSprite(color, core = 0.9) {
  const size = 64
  const c = document.createElement('canvas')
  c.width = c.height = size
  const g = c.getContext('2d')
  if (!g) return c
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grad.addColorStop(0, rgba(color, core))
  grad.addColorStop(0.22, rgba(color, core * 0.5))
  grad.addColorStop(0.55, rgba(color, core * 0.14))
  grad.addColorStop(1, rgba(color, 0))
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  return c
}

export function createRenderer(canvas, { reducedMotion = false } = {}) {
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) return null

  const style = window.getComputedStyle(canvas)
  const hudFont = style.getPropertyValue('--galaga-hud').trim() || 'ui-monospace, Menlo, monospace'
  const font = (px, weight = 700, italic = false) => `${italic ? 'italic ' : ''}${weight} ${px}px ${hudFont}`

  let scale = 1
  let water = null
  let clock = 0
  let shake = 0
  let flash = 0
  let flow = 1
  let banner = null
  let trailT = 0
  let bubbleT = 0
  const glows = new Map()
  const glow = (color) => {
    if (!glows.has(color)) glows.set(color, glowSprite(color))
    return glows.get(color)
  }
  const particles = []
  // the snow: x, y, depth (0 far … 1 near), a phase for the sideways drift
  const snow = Array.from({ length: SNOW }, () => ({ x: Math.random() * W, y: Math.random() * H, z: Math.random(), ph: Math.random() * TAU }))
  const rays = Array.from({ length: 5 }, (_, i) => ({ x: 30 + i * 78 + rnd(-20, 20), w: rnd(26, 60), ph: rnd(0, TAU), sp: rnd(0.15, 0.4) }))

  function resize() {
    const cssW = canvas.clientWidth || W
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(cssW * dpr))
    canvas.height = Math.max(1, Math.round((cssW * H / W) * dpr))
    scale = canvas.width / W
    // the still part of the water, painted once per size: depth gradient, a glow from the surface, a vignette
    water = document.createElement('canvas')
    water.width = canvas.width
    water.height = canvas.height
    const g = water.getContext('2d')
    if (!g) return
    g.scale(scale, scale)
    const depth = g.createLinearGradient(0, 0, 0, H)
    WATER.forEach((c, i) => depth.addColorStop(i / (WATER.length - 1), c))
    g.fillStyle = depth
    g.fillRect(0, 0, W, H)
    const top = g.createRadialGradient(W / 2, -60, 10, W / 2, -60, H * 0.75)
    top.addColorStop(0, 'rgba(70,190,210,.28)')
    top.addColorStop(1, 'rgba(70,190,210,0)')
    g.fillStyle = top
    g.fillRect(0, 0, W, H)
    const vig = g.createRadialGradient(W / 2, H * 0.5, H * 0.28, W / 2, H * 0.5, H * 0.75)
    vig.addColorStop(0, 'rgba(0,0,0,0)')
    vig.addColorStop(1, 'rgba(0,0,0,.55)')
    g.fillStyle = vig
    g.fillRect(0, 0, W, H)
  }

  // ── particles ────────────────────────────────────────────────────────────────────────────────────────
  // kinds: spark (a streak), glow (a soft dot), bubble (a rising ring), ring (a shockwave), puff (ink),
  // shard (a spinning sliver), text (a score floating up)
  const emit = (p) => {
    if (particles.length >= MAX_PARTICLES) particles.shift()
    p.max = p.life
    particles.push(p)
  }
  const sparks = (x, y, n, color, speed = 150, life = 0.5) => {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * TAU
      const v = speed * (0.25 + Math.random())
      emit({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * rnd(0.5, 1.2), color, drag: 3.2, w: rnd(0.8, 1.6) })
    }
  }
  const bubbles = (x, y, n, spread = 8) => {
    for (let i = 0; i < n; i += 1) emit({ kind: 'bubble', x: x + rnd(-spread, spread), y: y + rnd(-spread, spread), vx: rnd(-14, 14), vy: rnd(-70, -25), r: rnd(0.8, 2.6), life: rnd(0.6, 1.5), ph: rnd(0, TAU) })
  }
  const ring = (x, y, to, color, life = 0.45, w = 1.6) => emit({ kind: 'ring', x, y, to, color, life, w })
  const shards = (x, y, n, color, speed = 120) => {
    for (let i = 0; i < n; i += 1) {
      const a = Math.random() * TAU
      const v = speed * (0.3 + Math.random())
      emit({ kind: 'shard', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, rot: rnd(0, TAU), spin: rnd(-12, 12), size: rnd(1.6, 3.6), life: rnd(0.45, 0.9), color, drag: 2.4 })
    }
  }
  const puff = (x, y, size, color, life = 0.7) => emit({ kind: 'puff', x: x + rnd(-3, 3), y: y + rnd(-3, 3), vx: rnd(-10, 10), vy: rnd(-16, 4), size, color, life })
  const dot = (x, y, size, color, life, vx = 0, vy = 0) => emit({ kind: 'glow', x, y, vx, vy, size, color, life })
  const say = (text, sub = '', color = INK, life = 1.7) => { banner = { text, sub, color, life, max: life } }
  const jolt = (amount) => { shake = Math.max(shake, reducedMotion ? amount * 0.2 : amount) }

  // the engine's events, turned into things to look at
  function handle(events, world) {
    for (const e of events) {
      switch (e.type) {
        case 'shoot':
          for (const dx of e.dual ? [-DUAL_OFFSET, DUAL_OFFSET] : [0]) {
            dot(e.x + dx, e.y, 9, BOLT, 0.09)
            if (Math.random() < 0.6) bubbles(e.x + dx, e.y + 4, 1, 2)
          }
          break
        case 'enemyShot':
          dot(e.x, e.y, 10, STING, 0.14)
          break
        case 'bossHit':
          sparks(e.x, e.y, 10, PALETTE.boss.line, 130, 0.35)
          ring(e.x, e.y, 16, PALETTE.hurt.glow, 0.25, 1.2)
          jolt(SHAKE.bossHit)
          break
        case 'kill': {
          const tone = PALETTE[e.kind] ?? PALETTE.grunt
          const big = e.kind === 'boss'
          sparks(e.x, e.y, big ? 36 : 16, tone.glow, big ? 210 : 160, big ? 0.75 : 0.5)
          sparks(e.x, e.y, big ? 14 : 6, tone.hot, big ? 120 : 90, 0.35)
          shards(e.x, e.y, big ? 12 : e.kind === 'mid' ? 8 : 4, tone.line, big ? 150 : 110)
          bubbles(e.x, e.y, big ? 9 : 5)
          ring(e.x, e.y, big ? 44 : 26, tone.glow, big ? 0.55 : 0.4)
          if (big) ring(e.x, e.y, 26, tone.hot, 0.35, 2.2)
          puff(e.x, e.y, big ? 34 : 20, tone.glow, big ? 0.9 : 0.6)
          dot(e.x, e.y, big ? 46 : 28, tone.hot, 0.16)
          jolt(big ? SHAKE.bossKill : SHAKE.kill)
          if (e.popup) emit({ kind: 'text', x: e.x, y: e.y, vy: -22, text: String(e.points), color: e.points >= 1000 ? GOLD : tone.line, life: 1.1 })
          break
        }
        case 'playerDie':
        case 'dualLost': {
          const whole = e.type === 'playerDie'
          sparks(e.x, e.y, whole ? 64 : 34, PALETTE.ship.glow, 240, 0.9)
          sparks(e.x, e.y, whole ? 30 : 14, '#ffffff', 150, 0.6)
          shards(e.x, e.y, whole ? 16 : 9, PALETTE.ship.line, 170)
          bubbles(e.x, e.y, whole ? 18 : 9, 10)
          ring(e.x, e.y, 60, PALETTE.ship.glow, 0.7, 2.4)
          ring(e.x, e.y, 34, '#ffffff', 0.4, 2)
          if (whole) ring(e.x, e.y, 96, PALETTE.ship.glow, 1.0, 1.2)
          puff(e.x, e.y, 44, PALETTE.ship.glow, 1.0)
          dot(e.x, e.y, 70, '#ffffff', 0.22)
          jolt(whole ? SHAKE.playerDie : SHAKE.dualLost)
          if (whole && !reducedMotion) flash = 0.5
          break
        }
        case 'grabbed':
          say('CAUGHT IN THE LIGHT', '', PALETTE.taken.line, 1.3)
          break
        case 'captured':
          say('SHIP TAKEN', world.lives > 0 ? 'shoot that angler mid-dive to win it back' : '', PALETTE.taken.line, 2.4)
          break
        case 'captiveLost':
          sparks(e.x, e.y, 30, PALETTE.taken.glow, 190, 0.7)
          shards(e.x, e.y, 10, PALETTE.taken.line)
          ring(e.x, e.y, 34, PALETTE.taken.glow)
          say('YOU SHOT YOUR OWN SHIP', '', PALETTE.taken.line, 1.8)
          jolt(3)
          break
        case 'rescue':
          sparks(e.x, e.y, 26, GOLD, 150, 0.8)
          ring(e.x, e.y, 40, GOLD, 0.6)
          say('SHIP FREED', '', GOLD, 1.5)
          break
        case 'dual': {
          const p = world.player
          ring(p.x, p.y, 46, GOLD, 0.6, 2)
          sparks(p.x, p.y, 30, GOLD, 170, 0.7)
          say('TWIN SHIPS', 'double the guns, double the target', GOLD, 1.8)
          break
        }
        case 'turncoat':
          say('IT KEEPS YOUR SHIP', '', PALETTE.taken.line, 1.6)
          break
        case 'stage':
          if (e.challenge) say('BONUS RUN', 'nothing shoots back · hit all 40', GOLD, 2.0)
          else say(`STAGE ${e.n}`, e.n === 1 ? 'they dive. so do you.' : '', INK, 1.7)
          break
        case 'ready':
          say('READY', '', INK, 0.9)
          break
        case 'extra':
          say('EXTRA SHIP', '', GOLD, 1.2)
          sparks(18, H - 16, 18, GOLD, 90, 0.7)
          break
        case 'results':
          if (e.perfect) {
            for (let i = 0; i < 6; i += 1) sparks(rnd(60, W - 60), rnd(120, 260), 22, i % 2 ? GOLD : PALETTE.mid.glow, 170, 1.0)
          }
          break
        default:
          break
      }
    }
  }

  function stepParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i]
      p.life -= dt
      if (p.life <= 0) {
        particles[i] = particles[particles.length - 1]
        particles.pop()
        continue
      }
      if (p.kind === 'ring') continue
      if (p.drag) {
        const k = Math.max(0, 1 - p.drag * dt)
        p.vx *= k
        p.vy *= k
      }
      if (p.kind === 'bubble') {
        p.vy -= 26 * dt
        p.x += Math.sin(clock * 7 + p.ph) * 10 * dt
      }
      if (p.kind === 'spark') p.vy += 40 * dt
      if (p.kind === 'shard') p.rot += p.spin * dt
      p.x += (p.vx ?? 0) * dt
      p.y += (p.vy ?? 0) * dt
    }
  }

  function drawParticles() {
    // ink first (it sits behind the light), then everything that glows, then the crisp bits
    for (const p of particles) {
      if (p.kind !== 'puff') continue
      const k = p.life / p.max
      const size = p.size * (1.6 - k * 0.8)
      ctx.globalAlpha = 0.32 * k
      ctx.drawImage(glow(p.color), p.x - size, p.y - size, size * 2, size * 2)
    }
    ctx.globalCompositeOperation = 'lighter'
    ctx.lineCap = 'round'
    for (const p of particles) {
      const k = p.life / p.max
      if (p.kind === 'spark') {
        ctx.globalAlpha = Math.min(1, k * 1.6)
        ctx.strokeStyle = p.color
        ctx.lineWidth = p.w
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035)
        ctx.stroke()
      } else if (p.kind === 'glow') {
        const size = p.size * (0.4 + 0.6 * k)
        ctx.globalAlpha = k
        ctx.drawImage(glow(p.color), p.x - size, p.y - size, size * 2, size * 2)
      } else if (p.kind === 'ring') {
        const t = 1 - k
        const r = p.to * (1 - (1 - t) ** 3)
        ctx.globalAlpha = k
        ctx.strokeStyle = p.color
        ctx.lineWidth = p.w * (0.3 + k)
        ctx.beginPath()
        ctx.arc(p.x, p.y, r, 0, TAU)
        ctx.stroke()
      }
    }
    ctx.globalCompositeOperation = 'source-over'
    for (const p of particles) {
      const k = p.life / p.max
      if (p.kind === 'bubble') {
        ctx.globalAlpha = 0.55 * Math.min(1, k * 2)
        ctx.strokeStyle = '#bfefff'
        ctx.lineWidth = 0.6
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.r, 0, TAU)
        ctx.stroke()
      } else if (p.kind === 'shard') {
        ctx.globalAlpha = Math.min(1, k * 2)
        ctx.strokeStyle = p.color
        ctx.lineWidth = 0.9
        const c = Math.cos(p.rot) * p.size
        const s = Math.sin(p.rot) * p.size
        ctx.beginPath()
        ctx.moveTo(p.x + c, p.y + s)
        ctx.lineTo(p.x - s * 0.6, p.y + c * 0.6)
        ctx.lineTo(p.x - c, p.y - s)
        ctx.closePath()
        ctx.stroke()
      } else if (p.kind === 'text') {
        ctx.globalAlpha = Math.min(1, k * 2.5)
        ctx.fillStyle = p.color
        ctx.font = font(9)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(p.text, p.x, p.y)
      }
    }
    ctx.globalAlpha = 1
  }

  // ── the cast ─────────────────────────────────────────────────────────────────────────────────────────
  // each is drawn nose-up around (0, 0); the caller has already moved and turned the canvas

  // the jelly (grunt): a pulsing bell trailing four tentacles
  function jelly(tone, t, lively) {
    const beat = Math.sin(t * 6.5)
    ctx.save()
    ctx.scale(1 + beat * 0.07, 1 - beat * 0.07)
    ctx.strokeStyle = tone.line
    ctx.lineWidth = 0.85
    ctx.globalAlpha *= 0.85
    const reach = 8 + lively * 5
    for (let i = 0; i < 4; i += 1) {
      const x = -4.5 + i * 3
      ctx.beginPath()
      ctx.moveTo(x, 1.5)
      for (let s = 1; s <= 4; s += 1) ctx.lineTo(x + Math.sin(t * 9 - s * 1.1 + i * 1.7) * (0.5 + s * 0.45), 1.5 + (reach * s) / 4)
      ctx.stroke()
    }
    ctx.globalAlpha /= 0.85
    ctx.beginPath()
    ctx.moveTo(-7.2, 1.2)
    ctx.bezierCurveTo(-7.4, -9.6, 7.4, -9.6, 7.2, 1.2)
    ctx.quadraticCurveTo(4.8, 4, 2.4, 1.2)
    ctx.quadraticCurveTo(0, 4, -2.4, 1.2)
    ctx.quadraticCurveTo(-4.8, 4, -7.2, 1.2)
    ctx.fillStyle = tone.fill
    ctx.fill()
    ctx.lineWidth = 1.1
    ctx.stroke()
    // the lit insides: a moon jelly's four-leaf clover, and a rim of light under the dome
    ctx.strokeStyle = tone.hot
    ctx.lineWidth = 0.75
    ctx.beginPath()
    for (const [dx, dy] of [[-1.5, -4.6], [1.5, -4.6], [-1.5, -1.9], [1.5, -1.9]]) {
      ctx.moveTo(dx + 1.05, dy)
      ctx.arc(dx, dy, 1.05, 0, TAU)
    }
    ctx.stroke()
    ctx.strokeStyle = tone.line
    ctx.lineWidth = 0.6
    ctx.beginPath()
    ctx.arc(0, -1.6, 6.2, Math.PI * 1.22, Math.PI * 1.78)
    ctx.stroke()
    ctx.restore()
  }

  // the ray (mid): flapping wings, a whip tail
  function ray(tone, t, lively) {
    const flap = Math.sin(t * (7 + lively * 5))
    const tip = 10.5 - Math.abs(flap) * 1.4
    const lift = -0.5 + flap * 2.8
    ctx.strokeStyle = tone.line
    ctx.lineWidth = 0.85
    ctx.beginPath()
    ctx.moveTo(0, 3.4)
    for (let s = 1; s <= 5; s += 1) ctx.lineTo(Math.sin(t * 8 - s * 0.9) * s * 0.5, 3.4 + s * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, -8.5)
    ctx.quadraticCurveTo(4.4, -5.4, tip, lift)
    ctx.quadraticCurveTo(5, 1.8, 2.2, 5.2)
    ctx.lineTo(0, 3.6)
    ctx.lineTo(-2.2, 5.2)
    ctx.quadraticCurveTo(-5, 1.8, -tip, lift)
    ctx.quadraticCurveTo(-4.4, -5.4, 0, -8.5)
    ctx.fillStyle = tone.fill
    ctx.fill()
    ctx.lineWidth = 1.1
    ctx.stroke()
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.moveTo(-1.7, -7.6)
    ctx.lineTo(-2.9, -10.4)
    ctx.moveTo(1.7, -7.6)
    ctx.lineTo(2.9, -10.4)
    ctx.moveTo(0, -5.6)
    ctx.lineTo(0, 2.6)
    ctx.moveTo(-2.4, -0.6)
    ctx.lineTo(-4.4, 0.6)
    ctx.moveTo(-2.2, 1.1)
    ctx.lineTo(-3.8, 2.1)
    ctx.moveTo(2.4, -0.6)
    ctx.lineTo(4.4, 0.6)
    ctx.moveTo(2.2, 1.1)
    ctx.lineTo(3.8, 2.1)
    ctx.stroke()
    ctx.fillStyle = tone.hot
    ctx.beginPath()
    ctx.arc(-2.6, -4.2, 0.9, 0, TAU)
    ctx.arc(2.6, -4.2, 0.9, 0, TAU)
    ctx.fill()
  }

  // the angler (boss): armoured, toothy, with a lure on a stalk. the lure is where the beam comes from
  function angler(tone, t, lively, lit) {
    const wag = Math.sin(t * (5 + lively * 4))
    ctx.strokeStyle = tone.line
    ctx.fillStyle = tone.fill
    ctx.lineWidth = 1
    // fins and tail
    ctx.beginPath()
    ctx.moveTo(8.6, 0.5)
    ctx.lineTo(14, 3.5 + wag * 2.2)
    ctx.lineTo(8.4, 5.5)
    ctx.moveTo(-8.6, 0.5)
    ctx.lineTo(-14, 3.5 + wag * 2.2)
    ctx.lineTo(-8.4, 5.5)
    ctx.moveTo(-3, 8.6)
    ctx.lineTo(wag * 2.4, 14.5)
    ctx.lineTo(3, 8.6)
    ctx.fill()
    ctx.stroke()
    // body
    ctx.beginPath()
    ctx.ellipse(0, 1.2, 9.6, 8.6, 0, 0, TAU)
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.stroke()
    // the scowl: slanted brows over small hot eyes
    ctx.lineWidth = 1.1
    ctx.beginPath()
    ctx.moveTo(-7, -5)
    ctx.lineTo(-2.4, -2.5)
    ctx.moveTo(7, -5)
    ctx.lineTo(2.4, -2.5)
    ctx.stroke()
    ctx.fillStyle = tone.hot
    ctx.beginPath()
    ctx.arc(-4.4, -1.7, 1.35, 0, TAU)
    ctx.arc(4.4, -1.7, 1.35, 0, TAU)
    ctx.fill()
    ctx.fillStyle = '#04121a'
    ctx.beginPath()
    ctx.arc(-4.1, -1.5, 0.6, 0, TAU)
    ctx.arc(4.1, -1.5, 0.6, 0, TAU)
    ctx.fill()
    // the jaw: a wide dark underbite, fangs pointing up out of it
    ctx.fillStyle = 'rgba(0,0,0,.6)'
    ctx.beginPath()
    ctx.moveTo(-7, 5.2)
    ctx.quadraticCurveTo(0, 0.4, 7, 5.2)
    ctx.quadraticCurveTo(0, 9, -7, 5.2)
    ctx.fill()
    ctx.lineWidth = 0.9
    ctx.stroke()
    ctx.fillStyle = tone.hot
    ctx.beginPath()
    for (const [x, base, tipY] of [[-4.6, 5.4, 2.4], [-2.4, 6.2, 2.2], [0, 6.5, 3.4], [2.4, 6.2, 2.2], [4.6, 5.4, 2.4]]) {
      ctx.moveTo(x - 0.9, base)
      ctx.lineTo(x, tipY)
      ctx.lineTo(x + 0.9, base)
    }
    ctx.fill()
    // the lure
    const bob = Math.sin(t * 3.2) * 2
    ctx.lineWidth = 0.8
    ctx.beginPath()
    ctx.moveTo(0, -7.4)
    ctx.quadraticCurveTo(bob * 1.4, -11.5, bob, -15)
    ctx.stroke()
    const size = (lit ? 9 : 5.5) + Math.sin(t * 9) * 0.8
    ctx.globalCompositeOperation = 'lighter'
    ctx.drawImage(glow(BEAM_COLOR), bob - size, -15 - size, size * 2, size * 2)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#fffbe6'
    ctx.beginPath()
    ctx.arc(bob, -15, 1.3, 0, TAU)
    ctx.fill()
  }

  // the ship: a little deep-sea pod — capsule hull, porthole, two side fins
  function pod(tone, t, engine = true) {
    ctx.strokeStyle = tone.line
    ctx.fillStyle = tone.fill
    ctx.lineWidth = 1
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(-4.4, 0.6)
    ctx.lineTo(-8.8, 5.2)
    ctx.lineTo(-8.8, 8.4)
    ctx.lineTo(-4, 6.2)
    ctx.moveTo(4.4, 0.6)
    ctx.lineTo(8.8, 5.2)
    ctx.lineTo(8.8, 8.4)
    ctx.lineTo(4, 6.2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, -9.4)
    ctx.bezierCurveTo(4.6, -8.2, 5.2, -2, 4.7, 4)
    ctx.lineTo(3, 7.6)
    ctx.lineTo(-3, 7.6)
    ctx.lineTo(-4.7, 4)
    ctx.bezierCurveTo(-5.2, -2, -4.6, -8.2, 0, -9.4)
    ctx.fill()
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.moveTo(-4.4, 2.6)
    ctx.lineTo(4.4, 2.6)
    ctx.moveTo(0, 3.4)
    ctx.lineTo(0, 6.6)
    ctx.stroke()
    ctx.fillStyle = tone.glow
    ctx.beginPath()
    ctx.arc(0, -3.2, 2.5, 0, TAU)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = tone.hot
    ctx.beginPath()
    ctx.arc(-0.8, -4, 0.8, 0, TAU)
    ctx.fill()
    if (engine) {
      const size = 6 + Math.sin(t * 40) * 1.2
      ctx.globalCompositeOperation = 'lighter'
      ctx.drawImage(glow(tone.glow), -size, 8.5 - size * 0.7, size * 2, size * 2)
      ctx.globalCompositeOperation = 'source-over'
    }
  }

  const CAST = { grunt: jelly, mid: ray, boss: angler }

  function halo(x, y, size, color, alpha = 1) {
    ctx.globalAlpha = alpha
    ctx.drawImage(glow(color), x - size, y - size, size * 2, size * 2)
  }

  function drawEnemy(e, a, pulse) {
    const x = lerp(e.px, e.x, a)
    const y = lerp(e.py, e.y, a)
    const rot = e.prot + angDiff(e.prot, e.rot) * a
    const flying = e.state === 'fly'
    let tone = PALETTE[e.kind]
    if (e.kind === 'boss' && e.hp < 2) tone = PALETTE.hurt
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot)
    if (!flying) ctx.scale(pulse, pulse)
    if (e.flash > 0) tone = { ...tone, line: '#ffffff', fill: 'rgba(255,255,255,.75)' }
    const t = clock + e.id * 0.37
    if (e.kind === 'turncoat') pod(tone, t)
    else CAST[e.kind](tone, t, flying ? 1 : 0, e.beaming)
    ctx.restore()
  }

  function drawBeam(e, a) {
    const x = lerp(e.px, e.x, a)
    const y = lerp(e.py, e.y, a) + 15
    const bottom = PLAYER_Y + 14
    const half = BEAM.half * e.beam
    const k = e.beam
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const g = ctx.createLinearGradient(0, y, 0, bottom)
    g.addColorStop(0, rgba(BEAM_COLOR, 0.42 * k))
    g.addColorStop(1, rgba(BEAM_COLOR, 0.06 * k))
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.moveTo(x - 2, y)
    ctx.lineTo(x + 2, y)
    ctx.lineTo(x + half, bottom)
    ctx.lineTo(x - half, bottom)
    ctx.closePath()
    ctx.fill()
    // rungs of light climbing the cone
    ctx.strokeStyle = rgba(BEAM_COLOR, 0.55 * k)
    ctx.lineWidth = 1.1
    for (let i = 0; i < 7; i += 1) {
      const f = ((i / 7 - clock * 0.9) % 1 + 1) % 1
      const yy = lerp(y, bottom, f)
      const hw = lerp(2, half, f)
      ctx.globalAlpha = Math.sin(f * Math.PI)
      ctx.beginPath()
      ctx.ellipse(x, yy, hw, hw * 0.22, 0, 0, TAU)
      ctx.stroke()
    }
    ctx.restore()
    if (Math.random() < 0.5 * k) {
      const f = Math.random()
      dot(x + rnd(-1, 1) * lerp(2, half, f), lerp(y, bottom, f), rnd(2, 4), BEAM_COLOR, 0.5, 0, -60)
    }
  }

  function drawShip(x, y, tone, rot, bank, alpha) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(rot + bank * 0.2)
    ctx.scale(1 - Math.abs(bank) * 0.14, 1)
    ctx.globalAlpha = alpha
    pod(tone, clock)
    ctx.restore()
  }

  // ── text ─────────────────────────────────────────────────────────────────────────────────────────────
  function text(str, x, y, px, color, { align = 'center', weight = 700, italic = false, spacing = 1.5, glowing = 0, alpha = 1 } = {}) {
    ctx.save()
    ctx.font = font(px, weight, italic)
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`
    ctx.globalAlpha = alpha
    if (glowing) {
      ctx.shadowColor = color
      ctx.shadowBlur = glowing * scale
    }
    ctx.fillStyle = color
    ctx.fillText(str, x, y)
    ctx.restore()
  }
  const pad = (n, len = 6) => String(Math.max(0, Math.floor(n))).padStart(len, '0')

  function drawHud(world, view) {
    text('SCORE', 12, 11, 7, DIM, { align: 'left', weight: 600 })
    text(pad(world.score), 12, 22, 12, INK, { align: 'left' })
    text('HIGH', W / 2, 11, 7, DIM, { weight: 600 })
    text(pad(Math.max(view.hi, world.score)), W / 2, 22, 12, world.score > view.hi && view.hi > 0 ? GOLD : INK)
    text('STAGE', W - 12, 11, 7, DIM, { align: 'right', weight: 600 })
    text(String(world.stage).padStart(2, '0'), W - 12, 22, 12, INK, { align: 'right' })
    // ships in reserve, bottom left
    for (let i = 0; i < world.lives; i += 1) {
      ctx.save()
      ctx.translate(16 + i * 15, H - 14)
      ctx.scale(0.62, 0.62)
      ctx.globalAlpha = 0.9
      pod(PALETTE.ship, 0, false)
      ctx.restore()
    }
    // depth markers, bottom right: a diamond per five stages, a tick per one
    let x = W - 12
    const fives = Math.floor(world.stage / 5)
    const ones = world.stage % 5
    ctx.strokeStyle = GOLD
    ctx.fillStyle = rgba(GOLD, 0.25)
    ctx.lineWidth = 1
    for (let i = 0; i < ones; i += 1) {
      ctx.beginPath()
      ctx.moveTo(x, H - 19)
      ctx.lineTo(x, H - 9)
      ctx.stroke()
      x -= 5
    }
    for (let i = 0; i < Math.min(fives, 12); i += 1) {
      x -= 4
      ctx.beginPath()
      ctx.moveTo(x, H - 20)
      ctx.lineTo(x + 4.5, H - 14)
      ctx.lineTo(x, H - 8)
      ctx.lineTo(x - 4.5, H - 14)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      x -= 8
    }
  }

  function veil(alpha) {
    ctx.fillStyle = `rgba(1,6,12,${alpha})`
    ctx.fillRect(0, 0, W, H)
  }

  function drawTitle(view) {
    veil(0.64)
    const bob = Math.sin(clock * 1.4) * 2
    text('DEEP', W / 2 - 3, 142 + bob, 54, '#eaffff', { italic: true, spacing: 8, glowing: 16 })
    text('DIVE', W / 2 + 3, 194 + bob, 54, PALETTE.grunt.glow, { italic: true, spacing: 8, glowing: 16 })
    text('A SHOOT-EM-UP FROM THE BOTTOM OF THE SEA', W / 2, 232, 7, DIM, { weight: 600, spacing: 1.6 })
    // who's down here, and what they're worth (parked / diving)
    const rows = [
      ['grunt', 'JELLY', '50 · 100'],
      ['mid', 'RAY', '80 · 160'],
      ['boss', 'ANGLER', '150 · 400+'],
    ]
    rows.forEach(([kind, name, points], i) => {
      const y = 276 + i * 27
      halo(W / 2 - 76, y, 15, PALETTE[kind].glow, 0.5)
      ctx.globalAlpha = 1
      ctx.save()
      ctx.translate(W / 2 - 76, y)
      CAST[kind](PALETTE[kind], clock + i, 0, false)
      ctx.restore()
      text(name, W / 2 - 50, y, 9, PALETTE[kind].line, { align: 'left' })
      text(points, W / 2 + 92, y, 9, INK, { align: 'right', weight: 600 })
    })
    const blink = 0.35 + 0.65 * (Math.sin(clock * 5) > 0 ? 1 : 0.25)
    text(view.touch ? 'TAP TO DIVE' : 'PRESS ENTER', W / 2, 384, 14, GOLD, { glowing: 8, alpha: blink, spacing: 3 })
    text(view.touch ? 'drag to steer · it fires by itself' : '← → steer · space fires · p pauses', W / 2, 406, 7, DIM, { weight: 600 })
  }

  function drawOver(world, view) {
    veil(0.74)
    const drop = Math.min(1, world.phaseT / 0.5)
    text('GAME OVER', W / 2, lerp(120, 150, 1 - (1 - drop) ** 3), 34, PALETTE.hurt.glow, { italic: true, spacing: 5, glowing: 14, alpha: drop })
    const best = world.score >= view.hi && world.score > 0
    const rows = [
      ['SCORE', pad(world.score)],
      ['STAGE', String(world.stage)],
      ['SHOTS', String(world.stats.shots)],
      ['HITS', String(world.stats.hits)],
      ['ACCURACY', `${accuracy(world.stats).toFixed(1)}%`],
    ]
    rows.forEach(([label, value], i) => {
      const k = Math.min(1, Math.max(0, (world.phaseT - 0.4 - i * 0.12) / 0.3))
      const y = 206 + i * 22
      text(label, W / 2 - 78, y, 9, DIM, { align: 'left', weight: 600, alpha: k })
      text(value, W / 2 + 78, y, 11, i === 0 && best ? GOLD : INK, { align: 'right', alpha: k })
    })
    if (best && world.phaseT > 1) text('NEW HIGH SCORE', W / 2, 330, 11, GOLD, { glowing: 8, spacing: 3 })
    if (world.phaseT > 1.2) {
      const blink = Math.sin(clock * 5) > 0 ? 1 : 0.3
      text(view.touch ? 'TAP TO DIVE AGAIN' : 'ENTER TO DIVE AGAIN', W / 2, 368, 12, INK, { alpha: blink, spacing: 2.5 })
    }
  }

  function drawResults(world) {
    const c = world.challenge
    if (!c || c.bonus == null) return
    const t = world.phaseT
    if (t > 0.3) text('HITS', W / 2 - 50, 200, 11, DIM, { align: 'left', weight: 600 })
    if (t > 0.3) text(`${c.hits} / ${c.total}`, W / 2 + 50, 200, 13, INK, { align: 'right' })
    if (t > 0.9) text('BONUS', W / 2 - 50, 226, 11, DIM, { align: 'left', weight: 600 })
    if (t > 0.9) text(String(c.bonus), W / 2 + 50, 226, 13, GOLD, { align: 'right' })
    if (c.perfect && t > 1.3) text('PERFECT', W / 2, 268, 26, GOLD, { italic: true, glowing: 14, spacing: 5, alpha: 0.75 + 0.25 * Math.sin(clock * 12) })
  }

  // ── a frame ──────────────────────────────────────────────────────────────────────────────────────────
  function render(world, view) {
    const dt = view.paused ? 0 : view.dt
    clock += dt
    const a = world.alpha
    const p = world.player
    stepParticles(dt)
    shake *= Math.max(0, 1 - SHAKE_DECAY * dt)
    if (shake < 0.05) shake = 0
    flash = Math.max(0, flash - dt * 2.2)
    // the water rushes past between stages, like sinking a level deeper
    const wantFlow = world.phase === 'intro' && world.phaseT < 1.3 ? 9 : world.phase === 'clear' ? 4 : 1
    flow += (wantFlow - flow) * Math.min(1, dt * 3)

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    if (water) ctx.drawImage(water, 0, 0)
    const sx = shake ? (Math.random() - 0.5) * 2 * shake : 0
    const sy = shake ? (Math.random() - 0.5) * 2 * shake : 0
    ctx.setTransform(scale, 0, 0, scale, sx * scale, sy * scale)

    // shafts of light from the surface
    ctx.globalCompositeOperation = 'lighter'
    for (const r of rays) {
      const lit = 0.035 + 0.03 * Math.sin(clock * r.sp + r.ph)
      const lean = 60 + Math.sin(clock * r.sp * 0.6 + r.ph) * 16
      const g = ctx.createLinearGradient(0, 0, 0, H * 0.8)
      g.addColorStop(0, `rgba(120,230,240,${lit})`)
      g.addColorStop(1, 'rgba(120,230,240,0)')
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.moveTo(r.x, -4)
      ctx.lineTo(r.x + r.w, -4)
      ctx.lineTo(r.x + r.w * 1.6 - lean, H * 0.8)
      ctx.lineTo(r.x - r.w * 0.6 - lean, H * 0.8)
      ctx.closePath()
      ctx.fill()
    }
    // marine snow, three depths
    for (const s of snow) {
      const speed = (8 + s.z * 34) * flow
      s.y += speed * dt
      s.x += Math.sin(clock * 0.8 + s.ph) * (2 + s.z * 5) * dt
      if (s.y > H + 4) { s.y = -4; s.x = Math.random() * W }
      if (s.x < -4) s.x += W + 8
      if (s.x > W + 4) s.x -= W + 8
      const twinkle = 0.75 + 0.25 * Math.sin(clock * 2 + s.ph * 3)
      if (s.z > 0.82) {
        const size = 2.2 + s.z * 2.4
        ctx.globalAlpha = 0.22 * twinkle
        ctx.drawImage(glow('#9fe9ff'), s.x - size, s.y - size, size * 2, size * 2 + (flow - 1) * 3)
      } else {
        ctx.globalAlpha = (0.12 + s.z * 0.36) * twinkle
        ctx.fillStyle = '#bff1ff'
        const size = 0.6 + s.z * 0.9
        ctx.fillRect(s.x, s.y, size, size + (flow - 1) * (1 + s.z * 3))
      }
    }
    ctx.globalAlpha = 1

    const pulse = 1 + Math.sin(clock * 3.6) * 0.045
    const shown = world.enemies.filter((e) => e.state !== 'wait')

    // halos under everything that lives, and wakes behind whatever is on the move
    trailT += dt
    const trail = trailT > 0.028
    if (trail) trailT = 0
    for (const e of shown) {
      const x = lerp(e.px, e.x, a)
      const y = lerp(e.py, e.y, a)
      const color = e.kind === 'boss' && e.hp < 2 ? PALETTE.hurt.glow : PALETTE[e.kind].glow
      halo(x, y, e.kind === 'boss' ? 22 : 16, color, e.state === 'fly' ? 0.6 : 0.4)
      if (trail && e.state === 'fly' && dt > 0) dot(x - Math.cos(e.a) * 7, y - Math.sin(e.a) * 7, e.kind === 'boss' ? 7 : 5, color, 0.42)
    }
    ctx.globalAlpha = 1
    for (const e of shown) if (e.beam > 0) drawBeam(e, a)

    // their shots: a hot bead with a tail
    for (const s of world.shots) {
      const x = lerp(s.px, s.x, a)
      const y = lerp(s.py, s.y, a)
      halo(x, y, 7 + Math.sin(clock * 30 + s.x) * 1, STING, 0.95)
      halo(x - s.vx * 0.03, y - s.vy * 0.03, 4.5, STING, 0.5)
    }
    // your shots: bright bolts
    for (const b of world.bullets) {
      const y = lerp(b.py, b.y, a)
      ctx.globalAlpha = 0.9
      ctx.drawImage(glow(BOLT), b.x - 5, y - 9, 10, 26)
    }
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    for (const b of world.bullets) {
      const y = lerp(b.py, b.y, a)
      ctx.moveTo(b.x, y - 4)
      ctx.lineTo(b.x, y + 3)
    }
    ctx.stroke()
    ctx.fillStyle = '#fff3e6'
    ctx.beginPath()
    for (const s of world.shots) {
      const x = lerp(s.px, s.x, a)
      const y = lerp(s.py, s.y, a)
      ctx.moveTo(x + 1.5, y)
      ctx.arc(x, y, 1.5, 0, TAU)
    }
    ctx.fill()

    for (const e of shown) drawEnemy(e, a, pulse)

    // the ship somebody took
    const c = world.captive
    if (c) {
      const freed = c.state === 'rescue'
      const x = lerp(c.px, c.x, a)
      const y = lerp(c.py, c.y, a)
      ctx.globalCompositeOperation = 'lighter'
      halo(x, y, 16, freed ? GOLD : PALETTE.taken.glow, 0.55)
      ctx.globalCompositeOperation = 'source-over'
      drawShip(x, y, freed ? PALETTE.ship : PALETTE.taken, c.spin, 0, 1)
      if (freed && Math.random() < 0.5 && dt > 0) dot(x + rnd(-8, 8), y + rnd(-8, 8), 4, GOLD, 0.4)
    }

    // the ship(s)
    if (p.state === 'alive' || p.state === 'rising') {
      const x = lerp(p.px, p.x, a)
      const y = lerp(p.py, p.y, a)
      const rising = p.state === 'rising'
      const blink = p.invuln > 0 && !rising ? (Math.sin(clock * 34) > 0 ? 1 : 0.3) : 1
      const bank = rising ? 0 : Math.max(-1, Math.min(1, p.vx / 215))
      const tone = rising && p.riseT > BEAM.rise * 0.45 ? PALETTE.taken : PALETTE.ship
      const xs = p.dual ? [x - DUAL_OFFSET, x + DUAL_OFFSET] : [x]
      for (const shipX of xs) {
        ctx.globalCompositeOperation = 'lighter'
        halo(shipX, y, 17, tone.glow, 0.5 * blink)
        ctx.globalCompositeOperation = 'source-over'
        drawShip(shipX, y, tone, rising ? p.spin : 0, bank, blink)
      }
      // a thread of bubbles from the engine
      bubbleT += dt
      if (bubbleT > 0.07 && dt > 0 && !rising) {
        bubbleT = 0
        for (const shipX of xs) emit({ kind: 'bubble', x: shipX + rnd(-2, 2), y: y + 9, vx: rnd(-6, 6) - p.vx * 0.15, vy: rnd(26, 52), r: rnd(0.6, 1.5), life: rnd(0.3, 0.6), ph: rnd(0, TAU) })
      }
    }
    ctx.globalAlpha = 1

    drawParticles()

    // overlays: flat, no shake
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    if (flash > 0) {
      ctx.fillStyle = `rgba(210,250,255,${flash * 0.5})`
      ctx.fillRect(0, 0, W, H)
    }
    if (world.phase === 'title') drawTitle(view)
    else {
      drawHud(world, view)
      if (world.phase === 'over') drawOver(world, view)
      if (world.phase === 'results') drawResults(world)
    }
    if (banner && world.phase !== 'title' && world.phase !== 'over') {
      banner.life -= dt
      const k = banner.life / banner.max
      if (banner.life <= 0) banner = null
      else {
        const alpha = Math.min(1, k * 5, (1 - k) * 8)
        const slide = (1 - Math.min(1, (1 - k) * 6)) * 10
        const y = world.phase === 'results' ? 160 : H * 0.44
        text(banner.text, W / 2, y - slide, 20, banner.color, { italic: true, spacing: 4, glowing: 10, alpha })
        if (banner.sub) text(banner.sub.toUpperCase(), W / 2, y + 20 - slide, 7, DIM, { weight: 600, alpha, spacing: 1.4 })
      }
    }
    if (view.paused) {
      veil(0.55)
      text('PAUSED', W / 2, H * 0.44, 24, INK, { italic: true, spacing: 6, glowing: 10 })
      text(view.touch ? 'TAP TO GO ON' : 'P TO GO ON', W / 2, H * 0.44 + 24, 8, DIM, { weight: 600 })
    }
  }

  resize()
  return {
    resize,
    render,
    handle,
    // a pointer's clientX as a playfield x (touch steering)
    toField: (clientX) => {
      const box = canvas.getBoundingClientRect()
      return box.width ? ((clientX - box.left) / box.width) * W : W / 2
    },
    dispose: () => {
      particles.length = 0
      glows.clear()
    },
  }
}
