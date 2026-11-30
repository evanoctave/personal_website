// The fight sim for /fight (pages/FightPage.jsx): two verlet stick figures, moves, hits, combos, KO.
// Pure data in, events out — no DOM, no sound (the page turns events into sounds and sparks).
// Design: docs/superpowers/specs/2026-11-29-fight-design.md
//
// createWorld() → world. startRound(world) puts both fighters up. step(world, inputs, dt) advances
// time and returns the events that happened: { type: 'hit', by, move, blocked } · { type: 'comboEnd',
// by, hits } · { type: 'ko', who }. inputs is [p1, p2], each { left, right, block, attack } where
// attack is one of MOVES' keys for the frame the key went down, else null.

// KNOB: arena size (logical px; the canvas scales to fit) and where the floor is
export const WIDTH = 900
export const HEIGHT = 420
export const GROUND = HEIGHT - 48
// KNOB: how far in from each edge a fighter can stand
const WALL = 40
// KNOB: physics step (s), gravity (px/s²), verlet damping (1 = no air drag), constraint passes
const H = 1 / 120
const GRAVITY = 1400
const DAMPING = 0.992
const ITERATIONS = 5
// KNOB: walk speed (px/s), standing hip height above the floor, how close two hips can get
const WALK = 150
const STAND = 50
const MIN_GAP = 36
// KNOB: hits — strike radius, head radius, torso thickness (px); combo window (s); block damage/knockback factors
const STRIKE_R = 14
export const HEAD_R = 9
const TORSO_R = 14
const COMBO_WINDOW = 0.9
const BLOCK_DMG = 0.2
const BLOCK_PUSH = 0.3
// KNOB: hitstun — how much body control is left while stunned (0 = full ragdoll) and how long it takes to come back
const STUN_CONTROL = 0.12
const RECOVER_S = 0.25
// KNOB: hp per fighter
export const MAX_HP = 100

// a fighter's points, all relative to the hip. x is forward (the way it faces), y is down.
// 'f' = front limb (toward the opponent), 'b' = back limb. shoulders sit at the neck.
const BONES = [
  ['hip', 'neck', 44], ['neck', 'head', 16],
  ['neck', 'fe', 20], ['fe', 'fh', 20], ['neck', 'be', 20], ['be', 'bh', 20],
  ['hip', 'fk', 26], ['fk', 'ff', 26], ['hip', 'bk', 26], ['bk', 'bf', 26],
]
// KNOB: poses — where each point wants to be, relative to the hip, facing right. keep each limb's
// segments close to the bone lengths above (20/20 arms, 26/26 legs): a target the bones can't reach
// becomes a constant push on the body, and it drifts
const IDLE = { neck: [0, -44], head: [2, -60], fe: [12, -28], fh: [24, -44], be: [-10, -27], bh: [6, -39], fk: [10, 24], ff: [14, STAND], bk: [-8, 24], bf: [-14, STAND] }
const WALK_A = { ...IDLE, fk: [16, 22], ff: [24, STAND], bk: [-12, 22], bf: [-22, STAND] }
const WALK_B = { ...IDLE, fk: [4, 24], ff: [2, STAND], bk: [0, 24], bf: [-4, STAND] }
const BLOCK = { ...IDLE, fe: [12, -36], fh: [8, -56], be: [2, -34], bh: [4, -52], head: [-2, -58] }

// KNOB: the moves. times in seconds (windup → hit → recover), damage, which point strikes, the pose
// during the hit frames (the windup pose is a mild version of it), the shove given to whoever gets hit
// (x forward, y up is negative), how long they're stunned. `cancel` = seconds into recover when the
// next move may start (the combo flow)
export const MOVES = {
  jab: {
    windup: 0.06, hit: 0.08, recover: 0.16, cancel: 0.02, damage: 6, strike: 'fh', stun: 0.2,
    pose: { ...IDLE, fe: [20, -44], fh: [40, -44], head: [6, -58] }, shove: [260, -40],
  },
  hook: {
    windup: 0.14, hit: 0.1, recover: 0.3, cancel: 0.1, damage: 12, strike: 'bh', stun: 0.38,
    pose: { ...IDLE, be: [22, -54], bh: [42, -50], fe: [4, -30], fh: [10, -48], neck: [6, -42], head: [10, -56] }, shove: [520, -140],
  },
  uppercut: {
    windup: 0.16, hit: 0.1, recover: 0.34, cancel: 0.12, damage: 14, strike: 'fh', stun: 0.5,
    pose: { ...IDLE, fe: [24, -52], fh: [30, -76], neck: [4, -42], head: [6, -58], fk: [14, 22], ff: [18, STAND] }, shove: [160, -620],
  },
  kick: {
    windup: 0.14, hit: 0.1, recover: 0.32, cancel: 0.1, damage: 10, strike: 'ff', stun: 0.32,
    pose: { ...IDLE, fk: [24, -10], ff: [48, -20], neck: [-8, -44], head: [-8, -60], fe: [2, -30], fh: [10, -46], bh: [-16, -36] }, shove: [620, -90],
  },
}
const WINDUP_POSE = {}
for (const [id, move] of Object.entries(MOVES)) {
  // the windup leans halfway between idle and the hit pose
  WINDUP_POSE[id] = Object.fromEntries(Object.keys(IDLE).map((k) => [k, [(IDLE[k][0] + move.pose[k][0]) / 2, (IDLE[k][1] + move.pose[k][1]) / 2]]))
}

const point = (x, y) => ({ x, y, px: x, py: y })

const makeFighter = (x, facing) => {
  const points = { hip: point(x, GROUND - STAND) }
  for (const [name, [dx, dy]] of Object.entries(IDLE)) points[name] = point(x + dx * facing, GROUND - STAND + dy)
  return {
    points,
    // where the fighter means to stand. walking moves it; while standing the hip is pulled to it, so a
    // swing's recoil can't slide the body away. a shove moves the hip and the anchor follows
    x,
    facing,
    hp: MAX_HP,
    state: 'idle', // idle | walk | attack | block | hitstun | ko
    move: null,
    t: 0, // seconds in the current state
    hitDone: false,
    control: 1,
    stun: 0,
    walkPhase: 0,
    combo: { hits: 0, timer: 0 },
    ai: { cool: 0.6, retreat: 0 },
  }
}

export const createWorld = () => ({
  phase: 'ready', // ready | fight | over
  time: 0,
  acc: 0,
  fighters: [makeFighter(WIDTH * 0.32, 1), makeFighter(WIDTH * 0.68, -1)],
  winner: null,
})

export const startRound = (world) => {
  world.fighters = [makeFighter(WIDTH * 0.32, 1), makeFighter(WIDTH * 0.68, -1)]
  world.phase = 'fight'
  world.winner = null
  world.time = 0
}

const setState = (f, state, move = null) => {
  f.state = state
  f.move = move
  f.t = 0
  f.hitDone = false
}

const moveLength = (move) => move.windup + move.hit + move.recover

// the pose a fighter is reaching for right now
const poseOf = (f) => {
  if (f.state === 'attack') {
    const move = MOVES[f.move]
    if (f.t < move.windup) return WINDUP_POSE[f.move]
    if (f.t < move.windup + move.hit) return move.pose
    return IDLE
  }
  if (f.state === 'block') return BLOCK
  if (f.state === 'walk') return Math.floor(f.walkPhase) % 2 ? WALK_A : WALK_B
  return IDLE
}

// how hard the pose pulls each step: 1 while standing, ~0 in hitstun / ko
const controlOf = (f) => {
  if (f.state === 'ko') return 0
  if (f.state === 'hitstun') return STUN_CONTROL
  return f.control
}

const canAct = (f) => {
  if (f.state === 'idle' || f.state === 'walk' || f.state === 'block') return true
  if (f.state === 'attack') {
    const move = MOVES[f.move]
    return f.t >= move.windup + move.hit + move.cancel
  }
  return false
}

const applyInput = (f, input, dt) => {
  if (f.state === 'ko' || f.state === 'hitstun') return
  const wantsMove = (input.left ? -1 : 0) + (input.right ? 1 : 0)
  if (input.attack && MOVES[input.attack] && canAct(f)) {
    setState(f, 'attack', input.attack)
    return
  }
  if (f.state === 'attack') return
  if (input.block) {
    if (f.state !== 'block') setState(f, 'block')
    return
  }
  if (wantsMove) {
    if (f.state !== 'walk') setState(f, 'walk')
    f.x = Math.max(WALL, Math.min(WIDTH - WALL, f.x + wantsMove * WALK * dt))
    f.walkPhase += dt * 7
  } else if (f.state !== 'idle') {
    setState(f, 'idle')
  }
}

const shove = (f, [fx, fy], facing, scale) => {
  // a shove is a velocity change on the upper body, which the constraints spread to the rest
  for (const name of ['head', 'neck', 'hip']) {
    const p = f.points[name]
    const w = name === 'hip' ? 0.6 : 1
    p.px -= fx * facing * H * scale * w
    p.py -= fy * H * scale * w
  }
}

const distToSegment = (p, a, b) => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy || 1
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  const cx = a.x + dx * t
  const cy = a.y + dy * t
  return Math.hypot(p.x - cx, p.y - cy)
}

const landsOn = (strike, target) => {
  const head = target.points.head
  if (Math.hypot(strike.x - head.x, strike.y - head.y) < STRIKE_R + HEAD_R) return true
  return distToSegment(strike, target.points.neck, target.points.hip) < STRIKE_R + TORSO_R
}

const resolveHit = (world, attacker, by, defender, events) => {
  const move = MOVES[attacker.move]
  attacker.hitDone = true
  // blocking only counts if they face the attacker (they always do, auto-face) and aren't mid-swing
  const blocked = defender.state === 'block'
  const dmg = blocked ? move.damage * BLOCK_DMG : move.damage
  defender.hp = Math.max(0, defender.hp - dmg)
  shove(defender, move.shove, attacker.facing, blocked ? BLOCK_PUSH : 1)
  events.push({ type: 'hit', by, move: attacker.move, blocked })
  if (!blocked) {
    setState(defender, 'hitstun')
    defender.stun = move.stun
    defender.control = STUN_CONTROL
  }
  attacker.combo.hits += 1
  attacker.combo.timer = COMBO_WINDOW
  if (defender.hp <= 0) {
    setState(defender, 'ko')
    world.phase = 'over'
    world.winner = by
    events.push({ type: 'ko', who: 1 - by })
    // the finisher plays right on the KO
    events.push({ type: 'comboEnd', by, hits: attacker.combo.hits })
    attacker.combo = { hits: 0, timer: 0 }
  }
}

const integrate = (f) => {
  const control = controlOf(f)
  const pose = poseOf(f)
  const hip = f.points.hip
  // standing: the hip floats at standing height and the pose pulls every point to its spot
  if (control > 0) {
    const targetY = GROUND - STAND
    // the hip is pinned to the anchor while in control, so swings can't walk the body around
    hip.x += (f.x - hip.x) * control
    hip.y += (targetY - hip.y) * 0.18 * control
    for (const [name, [dx, dy]] of Object.entries(pose)) {
      const p = f.points[name]
      const tx = hip.x + dx * f.facing
      const ty = hip.y + dy
      p.x += (tx - p.x) * 0.22 * control
      p.y += (ty - p.y) * 0.22 * control
    }
  }
  for (const p of Object.values(f.points)) {
    const vx = (p.x - p.px) * DAMPING
    const vy = (p.y - p.py) * DAMPING
    p.px = p.x
    p.py = p.y
    p.x += vx
    // gravity bites harder the less control there is, so a standing fighter doesn't sag
    p.y += vy + GRAVITY * H * H * (1 - control * 0.85)
  }
  for (let i = 0; i < ITERATIONS; i += 1) {
    for (const [a, b, len] of BONES) {
      const pa = f.points[a]
      const pb = f.points[b]
      const dx = pb.x - pa.x
      const dy = pb.y - pa.y
      const d = Math.hypot(dx, dy) || 0.0001
      const diff = (d - len) / d / 2
      pa.x += dx * diff
      pa.y += dy * diff
      pb.x -= dx * diff
      pb.y -= dy * diff
    }
    for (const p of Object.values(f.points)) {
      if (p.y > GROUND) {
        // floor: stop, and lose most sideways speed (friction)
        p.y = GROUND
        p.px = p.x + (p.x - p.px) * 0.4
      }
      if (p.x < WALL) p.x = WALL
      if (p.x > WIDTH - WALL) p.x = WIDTH - WALL
    }
  }
  // knocked around: the anchor follows the body, so it stands back up wherever it landed
  if (control < 0.5) f.x = hip.x
}

const tick = (world, inputs, events) => {
  const [a, b] = world.fighters
  const fighting = world.phase === 'fight'

  world.fighters.forEach((f, i) => {
    const other = world.fighters[1 - i]
    f.t += H
    // always square up to the opponent, except mid-swing or while flopping
    if (f.state !== 'attack' && f.state !== 'hitstun' && f.state !== 'ko') f.facing = other.points.hip.x >= f.points.hip.x ? 1 : -1

    if (f.state === 'hitstun') {
      f.stun -= H
      if (f.stun <= 0) {
        setState(f, 'idle')
        f.control = STUN_CONTROL
      }
    } else if (f.state !== 'ko' && f.control < 1) {
      f.control = Math.min(1, f.control + H / RECOVER_S)
    }

    if (fighting) applyInput(f, inputs[i] ?? {}, H)

    if (f.state === 'attack') {
      const move = MOVES[f.move]
      const inHit = f.t >= move.windup && f.t < move.windup + move.hit
      if (inHit && !f.hitDone && fighting && other.state !== 'ko' && landsOn(f.points[move.strike], other)) {
        resolveHit(world, f, i, other, events)
      }
      if (f.t >= moveLength(move)) setState(f, 'idle')
    }

    // combo clock
    if (f.combo.timer > 0) {
      f.combo.timer -= H
      if (f.combo.timer <= 0) {
        if (f.combo.hits >= 2) events.push({ type: 'comboEnd', by: i, hits: f.combo.hits })
        f.combo = { hits: 0, timer: 0 }
      }
    }
  })

  // don't stand inside each other
  const gap = b.points.hip.x - a.points.hip.x
  if (Math.abs(gap) < MIN_GAP && a.state !== 'ko' && b.state !== 'ko') {
    const push = (MIN_GAP - Math.abs(gap)) / 2 * Math.sign(gap || 1)
    a.x -= push
    b.x += push
    a.points.hip.x -= push
    b.points.hip.x += push
  }

  world.fighters.forEach(integrate)
  world.time += H
}

// advance by dt seconds (capped so a background tab doesn't explode on return). returns the events
export const step = (world, inputs, dt) => {
  const events = []
  world.acc += Math.min(dt, 0.05)
  while (world.acc >= H) {
    tick(world, inputs, events)
    world.acc -= H
    // attack presses are one-shot: only the first substep sees them
    inputs = inputs.map((input) => ({ ...input, attack: null }))
  }
  return events
}
