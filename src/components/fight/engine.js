// The fight sim for /fight (pages/FightPage.jsx): two fighters on a round floor, SIFU-style chain
// strings, dodges with i-frames, a guard meter, hitstop, knockdowns. Pure data in, events out — no
// three.js, no sound here (scene.js draws it, the page plays the sounds).
// Design: docs/superpowers/specs/2026-11-29-fight-design.md
//
// createWorld() → world. startRound(world) puts both up. step(world, inputs, dt) advances time and
// returns the events: { type: 'hit', by, move, reaction, blocked, x, y, z } · { type: 'guardBreak', who }
// · { type: 'dodged', who } · { type: 'dodge', who } · { type: 'down', who } · { type: 'comboEnd', by, hits }
// · { type: 'ko', who, flat? } · { type: 'grab', by } · { type: 'mountEnd', by } · { type: 'impact', by, who, move,
// ko, x, y, z } (a string's last hit landing as part of a combo, or the KO blow: the renderer's impact frames).
// a hit with move 'pound' is a ground punch in the mount (see MOUNT); a hit carries `finisher` when the move ends
// a string. inputs is [p1, p2], each { mx, mz, light, heavy, block, dodge }: mx/mz a
// world-space move direction (-1..1), light/heavy/dodge true on the frame the key went down, block
// true while held.
//
// units: metres and seconds. x/z is the floor, y is up. facing is a yaw in radians (0 = +x).

// KNOB: arena radius (m) and where the two start
export const ARENA_R = 5
const START_X = 1.3
// KNOB: fixed sim step (s)
const H = 1 / 120
// KNOB: body radius (m) and how close two fighters can stand (m, centre to centre)
export const BODY_R = 0.34
const MIN_GAP = 0.78
// KNOB: movement — top speed (m/s), how much slower backing off is, acceleration (1/s), turn rate (rad/s)
const SPEED = 3.0
const BACK_PENALTY = 0.8
const ACCEL = 14
const TURN = 14
// KNOB: dodge — distance (m), duration (s), i-frame window (s from start), recovery after (s)
export const DODGE = { dist: 2.1, time: 0.32, iStart: 0.03, iEnd: 0.23, recover: 0.1 }
// KNOB: guard meter — max, regen per second (after REGEN_DELAY s without blocking), stagger length (s),
// what it refills to after a guard break
export const MAX_GUARD = 100
const GUARD_REGEN = 14
const REGEN_DELAY = 0.7
const STAGGER_S = 1.4
const GUARD_AFTER_BREAK = 55
// KNOB: block stun (s) and how hard a block shoves you (m/s)
const BLOCKSTUN = 0.16
const BLOCK_PUSH = 1.2
// KNOB: how long a knockdown keeps you on the floor, and the get-up (s)
const DOWN_S = 0.9
const GETUP_S = 0.55
// KNOB: the chain window — idle longer than this and the next press starts a fresh string (s)
const CHAIN_RESET = 0.6
// KNOB: combo window (s between hits that still count as one combo)
const COMBO_WINDOW = 1.0
// KNOB: gravity for launches (m/s²)
const GRAVITY = 16
export const MAX_HP = 100

// KNOB: the reactions a hit can cause. stun = seconds locked, push = shove speed (m/s, decays)
export const REACTIONS = {
  light: { stun: 0.3, push: 1.0 },
  heavy: { stun: 0.46, push: 1.8 },
  knockback: { stun: 0.6, push: 5 },
  launch: { stun: 0.5, push: 1.5, up: 4.6 }, // lands into a knockdown
  knockdown: { stun: 0.4, push: 2.6 }, // straight to the floor
  fling: { stun: 0.5, push: 16, up: 4.0, down: 1.3 }, // thrown: flies, lands into a long knockdown
  spinout: { stun: 0.9, push: 2.4 }, // spun right round, reeling with the back turned
  slam: { stun: 0.3, push: 1.2, up: -9, down: 1.2 }, // spiked out of the air: driven straight into the floor
  pound: { stun: 0 }, // a ground punch on a pinned body: no movement
}

// KNOB: the mount finisher — grab reach (m), grab length (s), one pound (s, lands at 40%), pound damage,
// pounds before it ends, how long without a pound ends it (s), standing back up (s), hitstop, shake
export const MOUNT = { reach: 1.25, grab: 0.35, pound: 0.25, damage: 5, maxPounds: 6, idle: 2.0, stand: 0.4, hitstop: 0.06, shake: 0.35 }
// KNOB: how long the got-hit flinch / flash lasts (s)
const FLINCH_S = 0.3
// KNOB: the freeze on an impact frame (s): a string ender landing mid-combo, or the KO
const IMPACT_HITSTOP = 0.16
const MOUNT_OFFSET = -0.25 // where the attacker kneels: past the pinned hips, over the chest (negative = beyond them)

// KNOB: the moves. times in s (windup → active → recover); `cancel` = s after the active window opens
// when a buffered next press fires (the chain flow). reach = max centre-to-centre distance that connects
// (m). lunge = how far the attacker steps in during the windup (m). hitstop = freeze on contact (s).
// chain is the string that gets here (a list when several do); 'D' at the front means out of a dodge.
// finisher = ends a string: landing one mid-combo is an impact frame
export const MOVES = {
  jab: { chain: 'L', windup: 0.08, active: 0.07, recover: 0.22, cancel: 0.1, damage: 5, guard: 8, reach: 1.2, lunge: 0.35, reaction: 'light', hitstop: 0.05 },
  cross: { chain: 'LL', windup: 0.1, active: 0.07, recover: 0.26, cancel: 0.12, damage: 7, guard: 10, reach: 1.25, lunge: 0.4, reaction: 'light', hitstop: 0.06 },
  hook: { chain: 'LLL', windup: 0.16, active: 0.08, recover: 0.38, cancel: 0.2, damage: 12, guard: 16, reach: 1.25, lunge: 0.45, reaction: 'knockback', hitstop: 0.09, finisher: true },
  uppercut: { chain: 'LLH', windup: 0.18, active: 0.08, recover: 0.46, cancel: 0.22, damage: 14, guard: 18, reach: 1.15, lunge: 0.4, reaction: 'launch', hitstop: 0.1, finisher: true },
  kick: { chain: 'H', windup: 0.16, active: 0.09, recover: 0.34, cancel: 0.16, damage: 9, guard: 14, reach: 1.45, lunge: 0.4, reaction: 'heavy', hitstop: 0.07 },
  roundhouse: { chain: 'HH', windup: 0.22, active: 0.1, recover: 0.5, cancel: 0.3, damage: 16, guard: 22, reach: 1.5, lunge: 0.5, reaction: 'knockdown', hitstop: 0.11, finisher: true },
  sweep: { chain: 'LH', windup: 0.16, active: 0.1, recover: 0.42, cancel: 0.24, damage: 8, guard: 20, reach: 1.3, lunge: 0.2, reaction: 'knockdown', low: true, hitstop: 0.08, finisher: true },
  // a grab: a block doesn't stop it (a dodge still does). shake overrides the damage-based default
  throw: { chain: 'HL', windup: 0.26, active: 0.1, recover: 0.55, cancel: 0.45, damage: 14, guard: 30, reach: 1.2, lunge: 0.3, reaction: 'fling', hitstop: 0.12, grab: true, shake: 0.6, finisher: true },
  // past the hook: a full spin, the back of the fist whipping round into the reeling body
  backfist: { chain: 'LLLL', windup: 0.26, active: 0.08, recover: 0.5, cancel: 0.3, damage: 15, guard: 20, reach: 1.5, lunge: 0.8, reaction: 'spinout', hitstop: 0.11, finisher: true, shake: 0.5 },
  // past the uppercut or the flying knee: an axe kick that spikes the launched body into the floor
  spike: { chain: ['LLHH', 'DHH'], windup: 0.14, active: 0.1, recover: 0.5, cancel: 0.3, damage: 12, guard: 16, reach: 1.4, lunge: 0.35, reaction: 'slam', hitstop: 0.13, finisher: true, shake: 0.7 },
  // the dodge counters: slip a swing, then leap back in with an overhand (superman punch) or a knee
  superman: { chain: 'DL', windup: 0.2, active: 0.1, recover: 0.5, cancel: 0.28, damage: 14, guard: 22, reach: 1.9, lunge: 1.3, reaction: 'knockback', hitstop: 0.1, finisher: true, shake: 0.45 },
  knee: { chain: 'DH', windup: 0.18, active: 0.1, recover: 0.46, cancel: 0.22, damage: 13, guard: 20, reach: 1.7, lunge: 1.1, reaction: 'launch', hitstop: 0.1, finisher: true, shake: 0.45 },
}
const chainsOf = (move) => [].concat(move.chain)
const BY_CHAIN = {}
for (const [id, move] of Object.entries(MOVES)) for (const chain of chainsOf(move)) BY_CHAIN[chain] = id
export const moveLength = (move) => move.windup + move.active + move.recover

const makeFighter = (x, facing) => ({
  x, y: 0, z: 0,
  vx: 0, vy: 0, vz: 0,
  facing,
  hp: MAX_HP,
  guard: MAX_GUARD,
  state: 'idle', // idle | walk | block | attack | dodge | hit | down | getup | stagger | ko | grab | mount | pound | pinned | stand
  move: null,
  reaction: null,
  t: 0, // seconds in the current state
  dur: 0, // how long the current state lasts (0 = until something changes)
  chain: '',
  chainIdle: 0,
  buffered: null,
  hitDone: false,
  dodgeDir: { x: 0, z: 0 },
  pushX: 0, pushZ: 0,
  sinceBlock: 0,
  walkPhase: 0,
  moveRel: { f: 0, s: 0 }, // movement relative to facing (forward, sideways) for the walk animation
  combo: { hits: 0, timer: 0 },
  pounds: 0, // ground punches thrown in the current mount
  flat: false, // down or KO'd while already on the floor (a landing, a pin): no standing fall
  hitFlash: 0, // seconds left of the just-got-hit flinch (the renderer reads it)
  hitSide: 1, // which way the head snapped (+1 / -1)
  ai: { cool: 0.8, plan: [], side: 1, retreat: 0, strafe: 0 },
})

export const createWorld = () => ({
  phase: 'ready', // ready | fight | over
  time: 0,
  acc: 0,
  hitstop: 0,
  shake: 0,
  fighters: [makeFighter(-START_X, 0), makeFighter(START_X, Math.PI)],
  winner: null,
})

export const startRound = (world) => {
  world.fighters = [makeFighter(-START_X, 0), makeFighter(START_X, Math.PI)]
  world.phase = 'fight'
  world.winner = null
  world.time = 0
  world.hitstop = 0
}

const setState = (f, state, extra = {}) => {
  f.state = state
  f.t = 0
  f.dur = 0
  f.move = null
  f.reaction = null
  f.hitDone = false
  Object.assign(f, extra)
}

// `button` is the press that got here: the string remembers the route it took (LLHH vs DHH)
const startMove = (f, id, button) => {
  const move = MOVES[id]
  const chains = chainsOf(move)
  const chain = chains.includes(f.chain + button) ? f.chain + button : chains[0]
  setState(f, 'attack', { move: id, dur: moveLength(move) })
  f.chain = chain
  f.buffered = null
}

const startPound = (f) => {
  setState(f, 'pound', { dur: MOUNT.pound, pounds: f.pounds + 1 })
  f.buffered = null
}

// what the next press would do given the current string
export const nextMove = (f, button) => BY_CHAIN[f.chain + button] ?? BY_CHAIN[button]

const canAct = (f) => f.state === 'idle' || f.state === 'walk' || f.state === 'block'
// on the floor, or on top of someone on the floor: no lock-on turning, no overlap push
const floored = (f) => f.state === 'ko' || f.state === 'down' || f.state === 'pinned' || f.state === 'grab' || f.state === 'mount' || f.state === 'pound'
const grabbable = (other) => other.state === 'down' || other.state === 'stagger'
// heavy right now would start the mount (also out of a swing's recovery, so a knockdown flows into it)
export const canGrab = (f, other) => {
  const recovering = f.state === 'attack' && f.t >= MOVES[f.move].windup + MOVES[f.move].active
  return (canAct(f) || recovering) && grabbable(other) && dist(f, other) <= MOUNT.reach
}

const dist = (a, b) => Math.hypot(b.x - a.x, b.z - a.z)
const angleTo = (a, b) => Math.atan2(b.z - a.z, b.x - a.x)
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle))

const applyInput = (f, input, events, who, other) => {
  // in the mount: light is a pound (one at a time), nothing else
  if (f.state === 'mount') {
    if (input.light) startPound(f)
    return
  }
  // mashing mid-pound: the next one is queued
  if (f.state === 'pound') {
    if (input.light) f.buffered = 'L'
    return
  }
  if (!canAct(f) && f.state !== 'attack' && f.state !== 'dodge') return
  const button = input.light ? 'L' : input.heavy ? 'H' : null

  // heavy on a floored or staggered body: the grab into the mount
  if (input.heavy && canGrab(f, other)) {
    setState(f, 'grab', { dur: MOUNT.grab, pounds: 0 })
    f.chain = ''
    f.buffered = null
    setState(other, 'pinned', { flat: other.state === 'down' }) // scooped off the floor, or tripped from standing
    events.push({ type: 'grab', by: who })
    return
  }

  // attacks: now if free, buffered if mid-move (fires at the cancel point)
  if (button) {
    if (canAct(f)) {
      startMove(f, nextMove(f, button), button)
      return
    }
    if (f.state === 'attack' || (f.state === 'dodge' && f.t > DODGE.time * 0.5)) f.buffered = button
  }

  if (input.dodge && (canAct(f) || (f.state === 'attack' && f.t >= MOVES[f.move].windup + MOVES[f.move].active))) {
    const len = Math.hypot(input.mx, input.mz)
    const dir = len > 0.2
      ? { x: input.mx / len, z: input.mz / len }
      : { x: -Math.cos(f.facing), z: -Math.sin(f.facing) } // no direction = back off
    setState(f, 'dodge', { dur: DODGE.time + DODGE.recover, dodgeDir: dir })
    f.buffered = null
    events.push({ type: 'dodge', who })
    return
  }

  if (!canAct(f)) return

  if (input.block) {
    if (f.state !== 'block') setState(f, 'block')
    f.sinceBlock = 0
    return
  }

  const len = Math.hypot(input.mx, input.mz)
  if (len > 0.2) {
    if (f.state !== 'walk') setState(f, 'walk')
  } else if (f.state !== 'idle') {
    setState(f, 'idle')
  }
}

const moveFighter = (f, other, input) => {
  const toOther = angleTo(f, other)
  // lock-on: always square up, smoothly, unless flat on the floor
  if (!floored(f) && f.state !== 'getup') {
    const delta = wrap(toOther - f.facing)
    f.facing = wrap(f.facing + Math.max(-TURN * H, Math.min(TURN * H, delta)))
  }

  let tx = 0
  let tz = 0
  f.moveRel = { f: 0, s: 0 }
  if (f.state === 'walk' || f.state === 'block') {
    const len = Math.hypot(input.mx, input.mz)
    if (len > 0.2) {
      const dx = input.mx / len
      const dz = input.mz / len
      // slower backwards/sideways, slower while guarding
      const fwd = dx * Math.cos(f.facing) + dz * Math.sin(f.facing)
      const side = -dx * Math.sin(f.facing) + dz * Math.cos(f.facing)
      const speed = (SPEED - BACK_PENALTY * Math.max(0, -fwd) - 0.4 * (1 - Math.abs(fwd))) * (f.state === 'block' ? 0.45 : 1)
      tx = dx * speed
      tz = dz * speed
      f.walkPhase += H * speed * 2.6
      f.moveRel = { f: fwd, s: side }
    }
  }
  if (f.state === 'attack') {
    const move = MOVES[f.move]
    // the lunge: step toward them during the windup, but never into them
    if (f.t < move.windup && dist(f, other) > MIN_GAP + 0.1) {
      const v = move.lunge / move.windup
      tx = Math.cos(f.facing) * v
      tz = Math.sin(f.facing) * v
    }
  }
  if (f.state === 'grab' || f.state === 'mount' || f.state === 'pound') {
    // slide onto them during the grab, then stay put
    const gx = other.x - Math.cos(f.facing) * MOUNT_OFFSET
    const gz = other.z - Math.sin(f.facing) * MOUNT_OFFSET
    const k = f.state === 'grab' ? Math.min(1, H / Math.max(H, MOUNT.grab - f.t)) : 1
    f.x += (gx - f.x) * k
    f.z += (gz - f.z) * k
    f.vx = 0
    f.vz = 0
    f.pushX = 0
    f.pushZ = 0
    return
  }
  if (f.state === 'pinned') {
    f.vx = 0
    f.vz = 0
    f.pushX = 0
    f.pushZ = 0
    return
  }
  if (f.state === 'dodge' && f.t < DODGE.time) {
    // ease out: fast at first
    const k = 1 - f.t / DODGE.time
    const v = (DODGE.dist / DODGE.time) * 2 * k
    tx = f.dodgeDir.x * v
    tz = f.dodgeDir.z * v
  }
  const stiff = f.state === 'dodge' || f.state === 'attack' ? 1 : Math.min(1, ACCEL * H)
  f.vx += (tx - f.vx) * stiff
  f.vz += (tz - f.vz) * stiff

  // being shoved: a decaying push on top
  f.x += (f.vx + f.pushX) * H
  f.z += (f.vz + f.pushZ) * H
  const decay = Math.exp(-H * 6)
  f.pushX *= decay
  f.pushZ *= decay

  // in the air (launched)
  if (f.y > 0 || f.vy > 0) {
    f.vy -= GRAVITY * H
    f.y += f.vy * H
    if (f.y <= 0) {
      f.y = 0
      f.vy = 0
    }
  }

  // the floor is round
  const r = Math.hypot(f.x, f.z)
  if (r > ARENA_R - BODY_R) {
    const s = (ARENA_R - BODY_R) / r
    f.x *= s
    f.z *= s
  }
}

const inFront = (f, other) => Math.abs(wrap(angleTo(f, other) - f.facing)) < Math.PI / 3

const tryHit = (world, f, who, other, events) => {
  const move = MOVES[f.move]
  if (f.hitDone || other.state === 'ko') return
  const inActive = f.t >= move.windup && f.t < move.windup + move.active
  if (!inActive) return
  if (other.state === 'down' || other.state === 'getup' || other.state === 'pinned') return
  if (dist(f, other) > move.reach) return
  if (!inFront(f, other)) return
  // airborne targets can still be hit (juggles), but a low sweep can't reach them
  if (move.low && other.y > 0.3) return
  f.hitDone = true

  if (other.state === 'dodge' && other.t >= DODGE.iStart && other.t <= DODGE.iEnd) {
    events.push({ type: 'dodged', who: 1 - who })
    return
  }

  const blocked = !move.grab && other.state === 'block' && inFront(other, f)
  const dir = { x: Math.cos(f.facing), z: Math.sin(f.facing) }
  const spot = { x: other.x, y: 1.35 + other.y, z: other.z }
  world.hitstop = Math.max(world.hitstop, blocked ? move.hitstop * 0.5 : move.hitstop)
  const finisher = Boolean(move.finisher)

  if (blocked) {
    other.guard -= move.guard
    other.sinceBlock = 0
    other.pushX += dir.x * BLOCK_PUSH
    other.pushZ += dir.z * BLOCK_PUSH
    events.push({ type: 'hit', by: who, move: f.move, reaction: 'block', blocked: true, finisher, ...spot })
    if (other.guard <= 0) {
      other.guard = 0
      setState(other, 'stagger', { dur: STAGGER_S })
      events.push({ type: 'guardBreak', who: 1 - who })
    } else {
      setState(other, 'hit', { reaction: 'block', dur: BLOCKSTUN })
    }
    return
  }

  const reaction = REACTIONS[move.reaction]
  other.hp = Math.max(0, other.hp - move.damage)
  other.hitFlash = FLINCH_S
  other.hitSide = f.combo.hits % 2 ? -1 : 1
  other.pushX += dir.x * reaction.push
  other.pushZ += dir.z * reaction.push
  // a launch sends them up; a spike only drives them down if they're off the floor
  if (reaction.up) other.vy = reaction.up > 0 || other.y > 0 ? reaction.up : 0
  f.combo.hits += 1
  f.combo.timer = COMBO_WINDOW
  world.shake = Math.max(world.shake, move.shake ?? move.damage / 40)
  events.push({ type: 'hit', by: who, move: f.move, reaction: move.reaction, blocked: false, finisher, ...spot })
  impact(world, f, who, other, finisher, events, spot)

  if (other.hp <= 0) {
    knockOut(world, f, who, other, events)
    return
  }
  if (move.reaction === 'knockdown') {
    setState(other, 'down', { dur: DOWN_S, flat: false })
    events.push({ type: 'down', who: 1 - who })
  } else {
    setState(other, 'hit', { reaction: move.reaction, dur: reaction.stun })
  }
}

// the impact frame: a string ender landing as the second hit or later of a combo, or the blow that KOs
const impact = (world, f, who, other, finisher, events, spot) => {
  const ko = other.hp <= 0
  if (!ko && !(finisher && f.combo.hits >= 2)) return
  world.hitstop = Math.max(world.hitstop, IMPACT_HITSTOP * (ko ? 1.5 : 1))
  events.push({ type: 'impact', by: who, who: 1 - who, move: f.move ?? 'pound', ko, ...spot })
}

const knockOut = (world, f, who, other, events) => {
  const flat = other.state === 'pinned'
  setState(other, 'ko', { flat })
  world.phase = 'over'
  world.winner = who
  events.push(flat ? { type: 'ko', who: 1 - who, flat } : { type: 'ko', who: 1 - who })
  events.push({ type: 'comboEnd', by: who, hits: f.combo.hits })
  f.combo = { hits: 0, timer: 0 }
}

// the mount is over: the attacker stands, the other is left on the floor
const endMount = (f, who, other, events) => {
  setState(f, 'stand', { dur: MOUNT.stand })
  if (other.state === 'pinned') setState(other, 'down', { dur: DOWN_S, flat: true })
  events.push({ type: 'mountEnd', by: who })
}

// a ground punch: lands partway through, no block, no dodge
const tryPound = (world, f, who, other, events) => {
  if (f.hitDone || f.t < MOUNT.pound * 0.4 || other.state !== 'pinned') return
  f.hitDone = true
  other.hp = Math.max(0, other.hp - MOUNT.damage)
  other.hitFlash = FLINCH_S
  other.hitSide = f.pounds % 2 ? 1 : -1
  f.combo.hits += 1
  f.combo.timer = COMBO_WINDOW
  world.hitstop = Math.max(world.hitstop, MOUNT.hitstop)
  world.shake = Math.max(world.shake, MOUNT.shake)
  const spot = { x: other.x, y: 0.35, z: other.z }
  events.push({ type: 'hit', by: who, move: 'pound', reaction: 'pound', blocked: false, finisher: false, ...spot })
  impact(world, f, who, other, false, events, spot)
  if (other.hp <= 0) {
    knockOut(world, f, who, other, events)
    setState(f, 'stand', { dur: MOUNT.stand })
  }
}

const advanceState = (f, who, other, events) => {
  f.t += H
  if (f.state === 'attack') {
    const move = MOVES[f.move]
    const cancelAt = move.windup + move.active + move.cancel
    if (f.buffered && f.t >= cancelAt) startMove(f, nextMove(f, f.buffered), f.buffered)
    else if (f.t >= f.dur) setState(f, 'idle')
    return
  }
  if (f.state === 'dodge' && f.t >= f.dur) {
    // a press out of a dodge is a counter, whatever string came before
    if (f.buffered) {
      f.chain = 'D'
      startMove(f, nextMove(f, f.buffered), f.buffered)
    } else setState(f, 'idle')
    return
  }
  if (f.state === 'hit') {
    if (REACTIONS[f.reaction]?.up) {
      // a launch lasts until you land, then it's a knockdown
      if (f.t >= f.dur && f.y <= 0 && f.vy <= 0) {
        setState(f, 'down', { dur: REACTIONS[f.reaction].down ?? DOWN_S, flat: true })
        events.push({ type: 'down', who })
      }
    } else if (f.t >= f.dur) {
      setState(f, 'idle')
    }
    return
  }
  if (f.state === 'down' && f.t >= f.dur) {
    setState(f, 'getup', { dur: GETUP_S })
    return
  }
  if ((f.state === 'getup' || f.state === 'stagger' || f.state === 'stand') && f.t >= f.dur) {
    if (f.state === 'stagger') f.guard = GUARD_AFTER_BREAK
    setState(f, 'idle')
    return
  }
  if (f.state === 'grab' && f.t >= f.dur) {
    setState(f, 'mount')
    return
  }
  if (f.state === 'pound' && f.t >= f.dur) {
    if (f.pounds >= MOUNT.maxPounds) endMount(f, who, other, events)
    else if (f.buffered) startPound(f)
    else setState(f, 'mount')
    return
  }
  if (f.state === 'mount' && f.t >= MOUNT.idle) endMount(f, who, other, events)
}

const tick = (world, inputs, events) => {
  const fighting = world.phase === 'fight'
  const [a, b] = world.fighters

  if (world.hitstop > 0) {
    // frozen: only the presses get remembered
    world.hitstop -= H
    if (fighting) {
      world.fighters.forEach((f, i) => {
        const input = inputs[i] ?? {}
        const button = input.light ? 'L' : input.heavy ? 'H' : null
        if (button && f.state === 'attack') f.buffered = button
        if (input.light && f.state === 'pound') f.buffered = 'L'
      })
    }
    return
  }

  world.fighters.forEach((f, i) => {
    const other = world.fighters[1 - i]
    const input = inputs[i] ?? { mx: 0, mz: 0 }
    if (fighting) applyInput(f, input, events, i, other)
    advanceState(f, i, other, events)
    if (f.state === 'attack' && fighting) tryHit(world, f, i, other, events)
    if (f.state === 'pound' && fighting) tryPound(world, f, i, other, events)
    moveFighter(f, other, input)

    f.hitFlash = Math.max(0, f.hitFlash - H)

    // the string forgets itself after a moment of nothing
    if (f.state === 'attack' || f.state === 'dodge') f.chainIdle = 0
    else {
      f.chainIdle += H
      if (f.chainIdle > CHAIN_RESET) f.chain = ''
    }

    // guard comes back when you're not leaning on it
    f.sinceBlock += H
    if (f.state !== 'block' && f.state !== 'stagger' && f.sinceBlock > REGEN_DELAY) f.guard = Math.min(MAX_GUARD, f.guard + GUARD_REGEN * H)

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
  const d = dist(a, b)
  if (d < MIN_GAP && !floored(a) && !floored(b)) {
    const nx = d > 0.001 ? (b.x - a.x) / d : 1
    const nz = d > 0.001 ? (b.z - a.z) / d : 0
    const push = (MIN_GAP - d) / 2
    a.x -= nx * push
    a.z -= nz * push
    b.x += nx * push
    b.z += nz * push
  }

  world.shake *= Math.exp(-H * 9)
  world.time += H
}

// advance by dt seconds (capped so a background tab doesn't explode on return). returns the events
export const step = (world, inputs, dt) => {
  const events = []
  world.acc += Math.min(dt, 0.05)
  while (world.acc >= H) {
    tick(world, inputs, events)
    world.acc -= H
    // presses are one-shot: only the first substep sees them
    inputs = inputs.map((input) => ({ ...input, light: false, heavy: false, dodge: false }))
  }
  return events
}

// what the renderer needs to pose a fighter: the animation name and how far through it we are (0–1),
// plus, for moves, the phase boundaries as fractions (end of windup, end of active)
export const animOf = (f) => {
  if (f.state === 'attack') {
    const move = MOVES[f.move]
    const len = moveLength(move)
    return { anim: f.move, k: Math.min(1, f.t / len), phases: [move.windup / len, (move.windup + move.active) / len] }
  }
  if (f.state === 'hit') return { anim: f.reaction === 'block' ? 'blockhit' : `hit_${f.reaction}`, k: Math.min(1, f.t / f.dur) }
  if (f.state === 'dodge') return { anim: 'dodge', k: Math.min(1, f.t / DODGE.time) }
  if (f.state === 'pound') return { anim: f.pounds % 2 ? 'pound_l' : 'pound_r', k: Math.min(1, f.t / f.dur) }
  if (f.state === 'ko' && f.flat) return { anim: 'ko_flat', k: f.t }
  if (f.state === 'down' && f.flat) return { anim: 'down_flat', k: Math.min(1, f.t / f.dur) }
  if (f.state === 'pinned' && f.flat) return { anim: 'pinned_flat', k: f.t }
  if (f.dur) return { anim: f.state, k: Math.min(1, f.t / f.dur) }
  return { anim: f.state, k: f.t }
}
