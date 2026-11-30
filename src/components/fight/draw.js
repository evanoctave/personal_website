// Draws a fight world onto a 2D canvas: floor, two stick figures, hp bars, combo counters, hit sparks,
// the ready / K.O. text. Colors come from the site's CSS variables so invert mode just works.
// Called every frame by pages/FightPage.jsx with the world from engine.js.
import { GROUND, HEAD_R, HEIGHT, MAX_HP, WIDTH } from './engine.js'

// KNOB: line weights (px) for limbs and the floor
const LIMB = 4
const FLOOR = 1
// KNOB: how long a hit spark lives (s) and how big it gets
export const SPARK_S = 0.35
const SPARK_R = 34

export const readTheme = () => {
  const style = getComputedStyle(document.documentElement)
  const get = (name, fallback) => style.getPropertyValue(name).trim() || fallback
  return {
    fg: get('--fg', '#e8e6e1'),
    bg: get('--bg', '#0d0d0d'),
    muted: get('--muted', '#8a8884'),
    line: get('--line', '#2a2a2a'),
    serif: get('--serif', 'Georgia, serif'),
    mono: get('--mono', 'monospace'),
    sans: get('--sans', 'sans-serif'),
  }
}

const seg = (ctx, a, b) => {
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
}

const figure = (ctx, f, theme, alpha = 1) => {
  const p = f.points
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = theme.fg
  ctx.lineWidth = LIMB
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  seg(ctx, p.hip, p.neck)
  seg(ctx, p.neck, p.fe)
  seg(ctx, p.fe, p.fh)
  seg(ctx, p.neck, p.be)
  seg(ctx, p.be, p.bh)
  seg(ctx, p.hip, p.fk)
  seg(ctx, p.fk, p.ff)
  seg(ctx, p.hip, p.bk)
  seg(ctx, p.bk, p.bf)
  // head: a filled disc, with a notch for the face so you can tell which way it looks
  ctx.fillStyle = theme.fg
  ctx.beginPath()
  ctx.arc(p.head.x, p.head.y, HEAD_R, 0, Math.PI * 2)
  ctx.fill()
  if (f.state !== 'ko') {
    ctx.fillStyle = theme.bg
    ctx.beginPath()
    ctx.arc(p.head.x + f.facing * 4, p.head.y - 2, 1.6, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

const bar = (ctx, x, y, w, hp, theme, rightAligned) => {
  const h = 8
  ctx.fillStyle = theme.line
  ctx.fillRect(x, y, w, h)
  const fill = (w * Math.max(0, hp)) / MAX_HP
  ctx.fillStyle = theme.fg
  ctx.fillRect(rightAligned ? x + w - fill : x, y, fill, h)
}

export const draw = (ctx, world, theme, fx) => {
  ctx.clearRect(0, 0, WIDTH, HEIGHT)
  const [a, b] = world.fighters

  // floor
  ctx.strokeStyle = theme.muted
  ctx.lineWidth = FLOOR
  seg(ctx, { x: 0, y: GROUND + 0.5 }, { x: WIDTH, y: GROUND + 0.5 })

  // hp
  const pad = 20
  const barW = Math.min(300, WIDTH * 0.36)
  bar(ctx, pad, pad, barW, a.hp, theme, false)
  bar(ctx, WIDTH - pad - barW, pad, barW, b.hp, theme, true)
  ctx.fillStyle = theme.muted
  ctx.font = `11px ${theme.mono}`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  ctx.fillText(fx.names[0], pad, pad + 13)
  ctx.textAlign = 'right'
  ctx.fillText(fx.names[1], WIDTH - pad, pad + 13)

  // combo counters, over whoever is landing them
  ctx.font = `700 22px ${theme.sans}`
  ctx.textBaseline = 'alphabetic'
  world.fighters.forEach((f) => {
    if (f.combo.hits >= 2) {
      ctx.textAlign = 'center'
      ctx.fillStyle = theme.fg
      ctx.fillText(`${f.combo.hits} HIT`, f.points.hip.x, f.points.head.y - 28)
    }
  })

  // sparks
  for (const s of fx.sparks) {
    const k = s.age / SPARK_S
    ctx.save()
    ctx.globalAlpha = 1 - k
    ctx.strokeStyle = theme.fg
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(s.x, s.y, 6 + SPARK_R * k, 0, Math.PI * 2)
    ctx.stroke()
    if (s.text) {
      ctx.fillStyle = theme.fg
      ctx.font = `700 ${14 + 10 * k}px ${theme.sans}`
      ctx.textAlign = 'center'
      ctx.fillText(s.text, s.x, s.y - 20 - 20 * k)
    }
    ctx.restore()
  }

  figure(ctx, a, theme)
  figure(ctx, b, theme)

  // center text
  ctx.textAlign = 'center'
  ctx.fillStyle = theme.fg
  if (world.phase === 'ready') {
    ctx.font = `italic 30px ${theme.serif}`
    ctx.fillText(fx.readyText, WIDTH / 2, HEIGHT * 0.38)
    ctx.fillStyle = theme.muted
    ctx.font = `12px ${theme.mono}`
    ctx.fillText(fx.hint, WIDTH / 2, HEIGHT * 0.38 + 26)
  } else if (world.phase === 'over') {
    ctx.font = `italic 64px ${theme.serif}`
    ctx.fillText('K.O.', WIDTH / 2, HEIGHT * 0.36)
    ctx.fillStyle = theme.muted
    ctx.font = `12px ${theme.mono}`
    ctx.fillText(`${fx.names[world.winner]} wins · enter for a rematch`, WIDTH / 2, HEIGHT * 0.36 + 26)
  }
}
