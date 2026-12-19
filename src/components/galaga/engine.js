// The sim for /galaga (pages/GalagaPage.jsx): "Deep Dive", a fixed shooter in the Galaga mould. Waves fly in
// along curves and park in a formation, then peel off and dive at you; the big ones can hook your ship with a
// light beam, and shooting that one mid-dive gives the ship back as a second gun. Every fourth stage is a
// no-danger bonus run. Pure data in, events out — no canvas, no sound here (render.js draws it, audio.js
// plays it, the page wires them up).
// Design: docs/superpowers/specs/2026-12-18-galaga-design.md
//
// createWorld(seed) → world, sitting on the title screen with a formation idling behind it.
// startGame(world) starts a run. step(world, input, dt) advances time and returns the events:
//   { type: 'shoot', x, y } · { type: 'kill', kind, x, y, points, diving, popup } · { type: 'bossHit', x, y }
//   · { type: 'dive', kind } · { type: 'enemyShot', x, y } · { type: 'playerDie', x, y } · { type: 'dualLost', x, y }
//   · { type: 'beamStart', id } · { type: 'beamEnd', id } · { type: 'grabbed' } · { type: 'captured' }
//   · { type: 'captiveLost', x, y } · { type: 'rescue', x, y } · { type: 'dual' } · { type: 'turncoat' }
//   · { type: 'stage', n, challenge } · { type: 'ready' } · { type: 'clear' } · { type: 'results', hits, total, bonus, perfect }
//   · { type: 'extra' } · { type: 'over' }
// input is { dir, fire, firePressed, start, targetX }: dir -1..1, fire true while held, firePressed and start
// true on the frame the key went down, targetX a playfield x to slide to (touch) or null.
//
// units: playfield pixels and seconds. 360 wide, 480 tall, y grows downward. headings are radians
// (0 = right, π/2 = down). everything moves on a fixed 1/120 s step; px/py hold the previous step's
// position so the renderer can draw in between (world.alpha) and stay smooth at any refresh rate.

// KNOB: playfield size (the canvas scales this up)
export const W = 360
export const H = 480
// KNOB: fixed sim step (s)
const STEP = 1 / 120
const TAU = Math.PI * 2
const UP = -Math.PI / 2
const DOWN = Math.PI / 2

// KNOB: the player — where the ship sits, top speed (px/s), how fast it gets there (px/s²), body radius
export const PLAYER_Y = H - 46
const PLAYER_SPEED = 215
const PLAYER_ACCEL = 2600
const PLAYER_R = 6.5
// KNOB: how far apart the two ships of a dual fighter sit (px, centre to centre is twice this)
export const DUAL_OFFSET = 9
// KNOB: your shots — speed (px/s), how many volleys can be on screen, seconds between shots while holding fire
const BULLET_SPEED = 540
const MAX_VOLLEYS = 2
const REFIRE = 0.15
const TAP_GAP = 0.05
// KNOB: ships in reserve at the start (so 3 in total), and the scores that hand out another
const START_LIVES = 2
const EXTRA_AT = [20000, 70000]
const EXTRA_EVERY = 70000
const MAX_LIVES = 7
// KNOB: seconds of blinking safety after a new ship arrives, and how long a wreck waits before the next one
const SPAWN_SAFE = 2.0
const RESPAWN_S = 1.7

// KNOB: the formation — columns, gaps (px), y of the top row, how far it sways while filling up (px),
// and how much it spreads once everyone is in (0.2 = 20% wider at full breath)
const COLS = 10
const COL_GAP = 26
const ROW_GAP = 22
const FORM_TOP = 66
const SWAY = 15
const SPREAD = 0.2
// KNOB: who sits where. rows top to bottom; boss = the angler (2 hits), mid = the ray, grunt = the jelly
const ROWS = [
  { kind: 'boss', cols: [3, 4, 5, 6] },
  { kind: 'mid', cols: [1, 2, 3, 4, 5, 6, 7, 8] },
  { kind: 'mid', cols: [1, 2, 3, 4, 5, 6, 7, 8] },
  { kind: 'grunt', cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  { kind: 'grunt', cols: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
]
// KNOB: body radius per kind (px) and hits to kill
export const KINDS = {
  grunt: { r: 8, hp: 1 },
  mid: { r: 9, hp: 1 },
  boss: { r: 11, hp: 2 },
  turncoat: { r: 7, hp: 1 },
}
// KNOB: points — parked / diving. a diving boss pays by how many escorts left with it (0, 1, 2)
export const POINTS = {
  grunt: [50, 100],
  mid: [80, 160],
  boss: [150, 400],
  bossEscorted: [400, 800, 1600],
  turncoat: [1000, 1000],
  challenge: 100,
  perfect: 10000,
}

// KNOB: difficulty by stage number n (bonus stages don't count). speed in px/s
const enemySpeed = (n) => Math.min(275, 178 + 9 * n)
const diveGap = (n) => Math.max(0.7, 2.7 - 0.2 * n) // seconds between attack runs
const maxDivers = (n) => Math.min(6, 2 + Math.floor(n / 2)) // how many can be off the formation at once
const ammoFor = (n) => (n >= 7 ? 3 : n >= 3 ? 2 : 1) // shots per dive
const shotSpeed = (n) => Math.min(270, 140 + 10 * n)
// KNOB: this few left and they stop taking turns: everyone dives, fast
const ENRAGE_AT = 5
// KNOB: every Nth stage is the bonus run (3, 7, 11, …)
const CHALLENGE_EVERY = 4
export const isChallenge = (n) => n % CHALLENGE_EVERY === CHALLENGE_EVERY - 1

// KNOB: the beam — how high above the ship the angler parks, the cone's half width at the ship (px), seconds
// opening / held / closing, how long the ship takes to be reeled in, and how often a boss picks the beam
// over a plain dive when it could
export const BEAM = { above: 150, half: 30, open: 0.5, hold: 2.5, close: 0.4, rise: 1.25, chance: 0.5 }
// KNOB: seconds a stage's banner shows before the first wave, the pause after the last kill, and how
// long the bonus-run tally stays up
const INTRO_S = 1.8
const CLEAR_S = 1.3
const RESULTS_S = 3.8
// KNOB: wave timing — seconds between waves, seconds between ships in one stream
const WAVE_GAP = 2.05
const TRAIN_GAP = 0.125

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
// shortest way round from heading a to heading b, in -π..π
export const angDiff = (a, b) => {
  let d = (b - a) % TAU
  if (d > Math.PI) d -= TAU
  if (d < -Math.PI) d += TAU
  return d
}
const ease = (k) => k * k * (3 - 2 * k)

// small seeded generator, so a run can be replayed exactly (the tests lean on this)
const mulberry32 = (seed) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── flight scripts ─────────────────────────────────────────────────────────────────────────────────────
// a ship in the air runs a list of steps, one at a time:
//   fly  — hold a turn rate (rad/s; + is clockwise on screen) for t seconds
//   aim  — steer at the player's column with a capped turn rate, optionally weaving, until it is past untilY
//          (no untilY = fly off the bottom, come back in at the top)
//   hover / beam — the angler parking over the ship and switching the light on
//   slot — fly home to its place in the formation and park
//   gone — keep going until it is off the screen, then leave for good (bonus runs)
// every script is written for a ship on the left; one on the right runs it mirrored (e.m = -1).
const fly = (t, turn = 0) => ({ op: 'fly', t, turn })
const aim = (rate, extra = {}) => ({ op: 'aim', rate, ...extra })
const SLOT = { op: 'slot' }
const GONE = { op: 'gone' }

// KNOB: how the waves arrive. x/y/a = where a left-hand ship starts and which way it points
const ENTRY = {
  // down from the top middle, out to the side, hook back under and up
  top: { x: W / 2 - 22, y: -14, a: DOWN + 0.38, script: [fly(1.3), fly(0.92, -4.0), SLOT] },
  // in from low on the side, one full loop, then up
  side: { x: -14, y: H * 0.8, a: -0.25, script: [fly(0.55), fly(1.43, -4.4), fly(0.08), SLOT] },
  // down the edge from the corner, swing in underneath
  corner: { x: 48, y: -14, a: DOWN, script: [fly(0.9), fly(0.78, -3.0), SLOT] },
}
// KNOB: a normal stage's five waves: which entry, which side (1 left, -1 right, 0 = one stream each side),
// and which seats ([row, col]) fly in, in order
const WAVES = [
  { entry: 'top', side: 0, seats: [[3, 4], [1, 4], [3, 5], [1, 5], [4, 4], [2, 4], [4, 5], [2, 5]] },
  { entry: 'side', side: 1, seats: [[0, 3], [1, 3], [0, 4], [2, 3], [0, 5], [1, 6], [0, 6], [2, 6]] },
  { entry: 'side', side: -1, seats: [[1, 1], [1, 2], [2, 1], [2, 2], [1, 7], [1, 8], [2, 7], [2, 8]] },
  { entry: 'corner', side: 1, seats: [[3, 2], [3, 3], [4, 2], [4, 3], [3, 6], [3, 7], [4, 6], [4, 7]] },
  { entry: 'corner', side: -1, seats: [[3, 0], [3, 1], [4, 0], [4, 1], [3, 8], [3, 9], [4, 8], [4, 9]] },
]
// KNOB: the bonus run's five waves of eight. nobody parks, nobody shoots; each stream does its figure and leaves
const BONUS = [
  { kind: 'grunt', side: 0, x: W / 2 - 22, y: -14, a: DOWN, script: [fly(0.55), fly(0.5, 2.6), fly(0.35), fly(1.5, -4.2), fly(0.3), fly(0.6, 2.4), GONE] },
  { kind: 'mid', side: 1, x: -14, y: H * 0.62, a: -0.5, script: [fly(0.7), fly(1.5, -4.2), fly(0.25), fly(1.5, 4.2), fly(0.3), GONE] },
  { kind: 'mid', side: -1, x: -14, y: H * 0.62, a: -0.5, script: [fly(0.7), fly(1.5, -4.2), fly(0.25), fly(1.5, 4.2), fly(0.3), GONE] },
  { kind: 'boss', side: 0, x: 40, y: -14, a: DOWN, script: [fly(1.0), fly(0.8, -2.6), fly(0.2), fly(1.55, 4.1), fly(0.5, -1.6), GONE] },
  { kind: 'grunt', side: 0, x: -14, y: 120, a: 0.35, script: [fly(0.5), fly(0.75, 2.2), fly(1.5, -4.2), fly(0.2), fly(0.7, -2.0), GONE] },
]

// the dives. written for a ship peeling off to the right (clockwise); mirrored for the left
const peel = () => fly(0.5, 6.6) // up and over, ending nose-down
const DIVES = {
  // jelly: wobble down the screen and off the bottom…
  grunt: () => [peel(), aim(2.0, { weave: 1.5, hz: 1.3 }), SLOT],
  // …or swoop to just above the ship and pull out
  gruntSwoop: () => [peel(), aim(2.2, { untilY: H * 0.68 }), fly(0.82, -4.6), SLOT],
  // ray: wide S-curves
  mid: () => [peel(), aim(1.7, { weave: 3.3, hz: 0.85 }), SLOT],
  // angler: halfway down, a full loop, then the rest of the way
  boss: () => [peel(), aim(1.9, { untilY: H * 0.46 }), fly(TAU / 5.2, 5.2), aim(2.3), SLOT],
  // angler with the light: park over the ship, beam, then carry on down
  beam: () => [peel(), { op: 'hover' }, { op: 'beam' }, aim(2.0), SLOT],
}

// ── building a world ───────────────────────────────────────────────────────────────────────────────────
const newPlayer = () => ({
  x: W / 2, y: PLAYER_Y, px: W / 2, py: PLAYER_Y, vx: 0,
  state: 'gone', // gone | alive | rising (in the beam) | dead
  dual: false, invuln: 0, cooldown: 0, deadT: 0, riseT: 0, spin: 0, capBy: 0, taken: false,
})

export function createWorld(seed = (Date.now() ^ (Math.random() * 2 ** 32)) >>> 0) {
  const world = {
    rand: mulberry32(seed),
    phase: 'title', // title | intro | play | clear | results | over
    phaseT: 0, time: 0, acc: 0, alpha: 1,
    stage: 0, score: 0, lives: 0, nextExtra: EXTRA_AT[0],
    player: newPlayer(), bullets: [], shots: [], enemies: [],
    form: { t: 0, sway: 0, breathe: 0, full: 0, fullAt: 0 },
    director: { entered: false, t: 0, n: 0 },
    captive: null, // { x, y, px, py, spin, state: 'held' | 'rescue', boss, t }
    challenge: null, // { hits, total } during a bonus run, plus { bonus, perfect } once it is tallied
    stats: { shots: 0, hits: 0 },
    speed: 0, diveGap: 0, maxDivers: 0, ammo: 0, shotSpeed: 0,
    nextId: 1,
  }
  // the title screen: a stage-one formation going about its business with nobody to shoot at
  buildStage(world, 1)
  return world
}

// where seat (row, col) is right now (the formation sways while it fills, then breathes in and out)
export function slotPos(world, row, col) {
  const f = world.form
  return {
    x: W / 2 + (col - (COLS - 1) / 2) * COL_GAP * (1 + f.breathe * SPREAD) + f.sway,
    y: FORM_TOP + row * ROW_GAP * (1 + f.breathe * 0.1),
  }
}

const newEnemy = (world, kind, row, col, start, m, script, delay) => ({
  id: world.nextId++, kind, hp: KINDS[kind].hp, row, col,
  state: 'wait', // wait (not on screen yet) | fly | settle | form
  x: m > 0 ? start.x : W - start.x, y: start.y, px: 0, py: 0,
  a: m > 0 ? start.a : Math.PI - start.a, rot: 0, prot: 0, m,
  script, si: 0, st: 0, delay, entering: true, diving: false, bonus: false,
  tx: W / 2, txo: 0, ammo: 0, shotT: 0, escorts: 0, beam: 0, beaming: false, holding: false, flash: 0,
  sx: 0, sy: 0, dead: false,
})

function buildStage(world, n) {
  const flip = n % 2 === 0 ? -1 : 1 // even stages come in mirrored
  world.enemies = []
  world.shots = []
  world.form = { t: 0, sway: 0, breathe: 0, full: 0, fullAt: 0 }
  world.director = { entered: false, t: 0, n: 0 }
  const level = n - Math.floor(n / CHALLENGE_EVERY) // bonus stages don't make it harder
  world.speed = enemySpeed(level)
  world.diveGap = diveGap(level)
  world.maxDivers = maxDivers(level)
  world.ammo = ammoFor(level)
  world.shotSpeed = shotSpeed(level)
  world.challenge = null
  if (isChallenge(n) && world.phase !== 'title') {
    world.challenge = { hits: 0, total: 0 }
    BONUS.forEach((wave, w) => {
      for (let i = 0; i < 8; i += 1) {
        const m = (wave.side === 0 ? (i % 2 === 0 ? 1 : -1) : wave.side) * flip
        const place = wave.side === 0 ? Math.floor(i / 2) : i
        const e = newEnemy(world, wave.kind, 0, 0, wave, m, wave.script, w * (WAVE_GAP + 0.75) + place * TRAIN_GAP)
        e.bonus = true
        world.enemies.push(e)
        world.challenge.total += 1
      }
    })
    return
  }
  const gap = Math.max(1.5, WAVE_GAP - 0.04 * level)
  WAVES.forEach((wave, w) => {
    const entry = ENTRY[wave.entry]
    wave.seats.forEach(([row, col], i) => {
      const m = (wave.side === 0 ? (i % 2 === 0 ? 1 : -1) : wave.side) * flip
      const place = wave.side === 0 ? Math.floor(i / 2) : i
      world.enemies.push(newEnemy(world, ROWS[row].kind, row, col, entry, m, entry.script, w * gap + place * TRAIN_GAP))
    })
  })
}

export function startGame(world) {
  world.score = 0
  world.lives = START_LIVES
  world.nextExtra = EXTRA_AT[0]
  world.stage = 0
  world.stats = { shots: 0, hits: 0 }
  world.captive = null
  world.bullets = []
  world.player = newPlayer()
  world.phase = 'intro'
  const events = []
  nextStage(world, events)
  spawnPlayer(world)
  return events
}

function nextStage(world, events) {
  world.stage += 1
  world.phase = 'intro'
  world.phaseT = 0
  buildStage(world, world.stage)
  // nobody flies in until the banner has gone
  for (const e of world.enemies) e.delay += INTRO_S
  events.push({ type: 'stage', n: world.stage, challenge: Boolean(world.challenge) })
}

function spawnPlayer(world) {
  const p = world.player
  const dual = p.dual
  Object.assign(p, newPlayer(), { state: 'alive', invuln: SPAWN_SAFE, dual })
}

// ── one fixed step ─────────────────────────────────────────────────────────────────────────────────────
export function step(world, input, dt) {
  const events = []
  const inp = { dir: 0, fire: false, firePressed: false, start: false, targetX: null, ...input }
  // start: from the title, or from game over once the tally has had a second on screen
  if (inp.start && (world.phase === 'title' || world.phase === 'over' && world.phaseT > 1)) events.push(...startGame(world))
  world.acc += Math.min(dt, 0.1)
  while (world.acc >= STEP) {
    tick(world, inp, STEP, events)
    world.acc -= STEP
    inp.firePressed = false
  }
  world.alpha = world.acc / STEP
  return events
}

function tick(world, input, dt, events) {
  world.time += dt
  world.phaseT += dt
  const p = world.player
  p.px = p.x
  p.py = p.y
  for (const b of world.bullets) { b.px = b.x; b.py = b.y }
  for (const s of world.shots) { s.px = s.x; s.py = s.y }
  for (const e of world.enemies) { e.px = e.x; e.py = e.y; e.prot = e.rot }
  if (world.captive) { world.captive.px = world.captive.x; world.captive.py = world.captive.y }

  if (world.phase === 'intro' && world.phaseT >= INTRO_S) { world.phase = 'play'; world.phaseT = 0 }
  if (world.phase === 'clear' && world.phaseT >= CLEAR_S) nextStage(world, events)
  if (world.phase === 'results' && world.phaseT >= RESULTS_S) nextStage(world, events)

  movePlayer(world, input, dt, events)
  moveFormation(world, dt)
  for (const e of world.enemies) moveEnemy(world, e, dt, events)
  direct(world, dt, events)
  moveShots(world, dt)
  collide(world, events)
  moveCaptive(world, dt, events)
  if (world.enemies.some((e) => e.dead)) world.enemies = world.enemies.filter((e) => !e.dead)
  finish(world, events)
}

// the column the divers go for: the ship, or a slow sweep when there is nothing to chase
const targetX = (world) => (world.player.state === 'alive' ? world.player.x : W / 2 + Math.sin(world.time * 0.7) * 110)

function movePlayer(world, input, dt, events) {
  const p = world.player
  if (p.state === 'alive') {
    let want = clamp(input.dir, -1, 1) * PLAYER_SPEED
    if (input.targetX != null) want = clamp((input.targetX - p.x) * 14, -PLAYER_SPEED * 1.3, PLAYER_SPEED * 1.3)
    p.vx += clamp(want - p.vx, -PLAYER_ACCEL * dt, PLAYER_ACCEL * dt)
    p.x += p.vx * dt
    const edge = 14 + (p.dual ? DUAL_OFFSET : 0)
    if (p.x < edge) { p.x = edge; p.vx = 0 }
    if (p.x > W - edge) { p.x = W - edge; p.vx = 0 }
    p.y += (PLAYER_Y - p.y) * Math.min(1, 8 * dt)
    p.invuln = Math.max(0, p.invuln - dt)
    p.cooldown -= dt
    const ready = input.firePressed ? p.cooldown <= REFIRE - TAP_GAP : p.cooldown <= 0
    const perVolley = p.dual ? 2 : 1
    if (input.fire && ready && world.bullets.length + perVolley <= MAX_VOLLEYS * perVolley && world.phase !== 'results') {
      p.cooldown = REFIRE
      const xs = p.dual ? [p.x - DUAL_OFFSET, p.x + DUAL_OFFSET] : [p.x]
      for (const x of xs) world.bullets.push({ x, y: p.y - 10, px: x, py: p.y - 10 })
      world.stats.shots += perVolley
      events.push({ type: 'shoot', x: p.x, y: p.y - 10, dual: p.dual })
    }
  } else if (p.state === 'rising') {
    // caught in the beam: reeled up to the angler, spinning
    const boss = world.enemies.find((e) => e.id === p.capBy && !e.dead)
    if (!boss) {
      p.state = 'alive'
      p.invuln = 1
      return
    }
    p.riseT += dt
    const k = Math.min(1, p.riseT / BEAM.rise)
    p.vx = 0
    p.x += (boss.x - p.x) * Math.min(1, 6 * dt)
    p.y = PLAYER_Y + (boss.y + 22 - PLAYER_Y) * ease(k)
    p.spin += dt * 15
    if (k >= 1) {
      world.captive = { x: p.x, y: p.y, px: p.x, py: p.y, spin: p.spin, state: 'held', boss: boss.id, t: 0 }
      p.state = 'dead'
      p.taken = true
      p.deadT = 0
      boss.holding = false
      boss.st = BEAM.open + BEAM.hold // light off, take it home
      events.push({ type: 'captured' })
    }
  } else if (p.state === 'dead') {
    p.deadT += dt
  }
}

function moveFormation(world, dt) {
  const f = world.form
  f.t += dt
  // sways while it fills up; once everyone has arrived the sway settles and it starts to breathe
  if (world.director.entered) f.full = Math.min(1, f.full + dt / 1.6)
  f.sway = Math.sin(f.t * 1.15) * SWAY * (1 - ease(f.full))
  f.breathe = world.director.entered ? (0.5 - 0.5 * Math.cos((f.t - f.fullAt) * 1.9)) * ease(f.full) : 0
}

const advance = (e) => { e.si += 1; e.st = 0 }
const forward = (e, speed, dt) => { e.x += Math.cos(e.a) * speed * dt; e.y += Math.sin(e.a) * speed * dt }
// turn the drawn body toward where it is flying (rot 0 = nose up), the short way round
const turnBody = (e, to, rate, dt) => { e.rot += angDiff(e.rot, to) * Math.min(1, rate * dt) }

function moveEnemy(world, e, dt, events) {
  if (e.dead) return
  if (e.flash > 0) e.flash -= dt
  if (e.state === 'wait') {
    e.delay -= dt
    if (e.delay > 0) return
    e.state = 'fly'
    e.px = e.x
    e.py = e.y
    e.rot = e.prot = e.a + DOWN
  }
  if (e.state === 'form') {
    const s = slotPos(world, e.row, e.col)
    e.x = s.x
    e.y = s.y
    turnBody(e, 0, 10, dt)
    return
  }
  if (e.state === 'settle') {
    // the last few pixels: glide onto the (moving) seat and straighten up
    e.st += dt
    const k = Math.min(1, e.st / 0.18)
    const s = slotPos(world, e.row, e.col)
    e.x = e.sx + (s.x - e.sx) * ease(k)
    e.y = e.sy + (s.y - e.sy) * ease(k)
    turnBody(e, 0, 16, dt)
    if (k >= 1) {
      e.state = 'form'
      e.entering = false
      e.diving = false
      e.escorts = 0
    }
    return
  }

  const s = e.script[e.si] ?? SLOT
  const speed = world.speed * (e.entering ? 1.12 : 1.05)
  e.st += dt
  switch (s.op) {
    case 'fly':
      e.a += s.turn * e.m * dt
      forward(e, speed, dt)
      if (e.st >= s.t) advance(e)
      break
    case 'aim': {
      // chase the ship's column, lazily, so a moving ship can slip it
      e.tx += (targetX(world) + e.txo - e.tx) * Math.min(1, 1.6 * dt)
      const want = Math.atan2(H + 60 - e.y, e.tx - e.x)
      let turn = clamp(angDiff(e.a, want) * 5, -s.rate, s.rate)
      if (s.weave) turn += s.weave * Math.cos(TAU * s.hz * e.st) * e.m
      e.a += turn * dt
      forward(e, speed, dt)
      if (e.ammo > 0 && world.phase === 'play' && world.player.state === 'alive' && e.y > 96 && e.y < H * 0.66) {
        e.shotT -= dt
        if (e.shotT <= 0) {
          e.ammo -= 1
          e.shotT = 0.3
          fireShot(world, e, events)
        }
      }
      if (s.untilY) {
        if (e.y > s.untilY) advance(e)
      } else if (e.y > H + 26) {
        // off the bottom: come back in from the top, over its own seat
        e.y = e.py = -26
        e.x = e.px = clamp(slotPos(world, e.row, e.col).x, 20, W - 20)
        e.a = DOWN
        e.rot = e.prot = Math.PI
        advance(e)
      }
      break
    }
    case 'hover': {
      // the angler lines up over the ship and stops
      const ty = PLAYER_Y - BEAM.above
      const d = Math.hypot(e.tx - e.x, ty - e.y)
      const want = Math.atan2(ty - e.y, e.tx - e.x)
      e.a += clamp(angDiff(e.a, want) * 8, -(5 + e.st * 4), 5 + e.st * 4) * dt
      forward(e, Math.min(speed, 40 + d * 4), dt)
      if (d < 4 || e.st > 4) {
        e.a = DOWN
        e.beaming = true
        events.push({ type: 'beamStart', id: e.id })
        advance(e)
      }
      break
    }
    case 'beam': {
      // light on: opens, holds (longer if it has hooked something), closes
      turnBody(e, Math.PI, 8, dt)
      const p = world.player
      if (e.holding) e.st = Math.min(e.st, BEAM.open + BEAM.hold * 0.5)
      const t = e.st
      e.beam = t < BEAM.open ? t / BEAM.open : t < BEAM.open + BEAM.hold ? 1 : Math.max(0, 1 - (t - BEAM.open - BEAM.hold) / BEAM.close)
      const caught = Math.abs(p.x - e.x) < BEAM.half * e.beam - 4
      if (!e.holding && e.beam > 0.6 && t < BEAM.open + BEAM.hold && p.state === 'alive' && !p.dual && caught && world.phase === 'play') {
        e.holding = true
        p.state = 'rising'
        p.capBy = e.id
        p.riseT = 0
        p.spin = 0
        events.push({ type: 'grabbed' })
      }
      if (t >= BEAM.open + BEAM.hold + BEAM.close) {
        e.beam = 0
        e.beaming = false
        events.push({ type: 'beamEnd', id: e.id })
        e.a = DOWN
        // got one: straight home with it. missed: carry on down
        if (world.captive?.boss === e.id) e.si = e.script.length - 1
        else advance(e)
        e.st = 0
      }
      return
    }
    case 'gone':
      forward(e, speed, dt)
      if (e.x < -40 || e.x > W + 40 || e.y < -40 || e.y > H + 40) e.dead = true
      break
    default: {
      // slot: home to the seat. the longer it takes, the tighter it is allowed to turn, so nobody orbits
      const seat = slotPos(world, e.row, e.col)
      const d = Math.hypot(seat.x - e.x, seat.y - e.y)
      const rate = 5.5 + Math.max(0, e.st - 0.9) * 9
      const want = Math.atan2(seat.y - e.y, seat.x - e.x)
      e.a += clamp(angDiff(e.a, want) * 10, -rate, rate) * dt
      forward(e, speed, dt)
      if (d < 9 || e.st > 6) {
        e.state = 'settle'
        e.st = 0
        e.sx = e.x
        e.sy = e.y
      }
      break
    }
  }
  turnBody(e, e.a + DOWN, 18, dt)
}

function fireShot(world, e, events) {
  const p = world.player
  const vy = world.shotSpeed
  const time = Math.max(0.2, (p.y - e.y) / vy)
  const vx = clamp((p.x - e.x) / time, -70, 70)
  world.shots.push({ x: e.x, y: e.y + 6, px: e.x, py: e.y + 6, vx, vy })
  events.push({ type: 'enemyShot', x: e.x, y: e.y + 6 })
}

// who dives next, and when
function direct(world, dt, events) {
  const d = world.director
  if (world.challenge) return
  if (!d.entered) {
    if (world.enemies.length && world.enemies.every((e) => !e.entering)) {
      d.entered = true
      d.t = 0.9
      world.form.fullAt = world.form.t
    }
    return
  }
  if (world.phase !== 'play' && world.phase !== 'title') return
  if (world.phase === 'play' && world.player.state !== 'alive') return
  if (world.captive?.state === 'rescue') return
  d.t -= dt
  if (d.t > 0) return
  const parked = world.enemies.filter((e) => e.state === 'form')
  const out = world.enemies.reduce((n, e) => n + (e.diving ? 1 : 0), 0)
  const enraged = world.enemies.length <= ENRAGE_AT
  if (!parked.length || out >= (enraged ? world.enemies.length : world.maxDivers)) {
    d.t = 0.15
    return
  }
  launch(world, parked, events)
  d.t = (enraged ? 0.4 : world.diveGap) * (0.7 + world.rand() * 0.6)
}

// KNOB: the order attack runs come in
const TURNS = ['grunt', 'mid', 'grunt', 'boss', 'mid', 'grunt', 'mid', 'boss']

function launch(world, parked, events) {
  const d = world.director
  const kind = TURNS[d.n % TURNS.length]
  d.n += 1
  const role = (e) => (e.kind === 'turncoat' ? 'grunt' : e.kind)
  let pool = parked.filter((e) => role(e) === kind)
  if (!pool.length) pool = parked
  const e = pool[Math.floor(world.rand() * pool.length)]
  const p = world.player
  if (e.kind === 'boss') {
    // one light at a time, and never while a ship is already held or doubled up
    const canBeam = world.phase === 'play' && !world.captive && !p.dual && p.state === 'alive'
      && !world.enemies.some((o) => o.diving && o.script.some((s) => s.op === 'beam'))
    if (canBeam && world.rand() < BEAM.chance) {
      dive(world, e, DIVES.beam())
      e.txo = (world.rand() - 0.5) * 24
      e.tx = clamp(p.x + e.txo, 44, W - 44)
      e.ammo = 0
      events.push({ type: 'dive', kind: 'beam' })
      return
    }
    // a plain dive takes up to two rays from the row below along with it
    const script = DIVES.boss()
    dive(world, e, script)
    const escorts = parked.filter((o) => o.kind === 'mid' && o.row === 1 && Math.abs(o.col - e.col) <= 1).slice(0, 2)
    for (const o of escorts) {
      dive(world, o, script)
      o.m = e.m
      o.txo = e.txo + (o.col - e.col) * COL_GAP
    }
    e.escorts = escorts.length
    events.push({ type: 'dive', kind: 'boss' })
    return
  }
  const swoop = e.kind !== 'mid' && world.rand() < 0.45
  dive(world, e, e.kind === 'mid' ? DIVES.mid() : swoop ? DIVES.gruntSwoop() : DIVES.grunt())
  events.push({ type: 'dive', kind: e.kind })
}

function dive(world, e, script) {
  e.state = 'fly'
  e.diving = true
  e.script = script
  e.si = 0
  e.st = 0
  e.a = UP
  // peel off toward the nearer wall, now and then the other way
  e.m = (e.x < W / 2 ? -1 : 1) * (world.rand() < 0.2 ? -1 : 1)
  e.txo = (world.rand() - 0.5) * 44
  e.tx = targetX(world) + e.txo
  e.ammo = world.ammo
  e.shotT = 0.15 + world.rand() * 0.35
}

function moveShots(world, dt) {
  for (const b of world.bullets) b.y -= BULLET_SPEED * dt
  for (const s of world.shots) { s.x += s.vx * dt; s.y += s.vy * dt }
  if (world.bullets.some((b) => b.y < -12)) world.bullets = world.bullets.filter((b) => b.y >= -12)
  if (world.shots.some((s) => s.y > H + 12)) world.shots = world.shots.filter((s) => s.y <= H + 12)
}

function addScore(world, points, events) {
  if (world.phase === 'title') return
  world.score += points
  while (world.score >= world.nextExtra) {
    world.nextExtra = world.nextExtra < EXTRA_AT[1] ? EXTRA_AT[1] : world.nextExtra + EXTRA_EVERY
    if (world.lives < MAX_LIVES) {
      world.lives += 1
      events.push({ type: 'extra' })
    }
  }
}

function kill(world, e, events) {
  e.dead = true
  const out = e.state === 'fly' // in the air (flying in, diving, heading home) pays more than parked
  let points
  if (e.bonus) points = POINTS.challenge
  else if (e.kind === 'boss' && out) points = POINTS.bossEscorted[e.escorts] ?? POINTS.boss[1]
  else points = POINTS[e.kind][out ? 1 : 0]
  addScore(world, points, events)
  if (world.challenge) world.challenge.hits += 1
  events.push({ type: 'kill', kind: e.kind, x: e.x, y: e.y, points, diving: out, popup: out && points >= 400 })
  if (e.beaming) events.push({ type: 'beamEnd', id: e.id })
  const c = world.captive
  if (c && c.boss === e.id && c.state === 'held') {
    if (out) {
      // shot it out of the sky: the ship comes home
      c.state = 'rescue'
      c.t = 0
      events.push({ type: 'rescue', x: c.x, y: c.y })
    } else {
      // shot it where it sat: the ship stays with them, and now it's theirs
      const turncoat = newEnemy(world, 'turncoat', -1, e.col, { x: c.x, y: c.y, a: UP }, 1, [SLOT], 0)
      turncoat.state = 'form'
      turncoat.entering = false
      world.enemies.push(turncoat)
      world.captive = null
      events.push({ type: 'turncoat' })
    }
  }
}

function hurtPlayer(world, x, events) {
  const p = world.player
  if (p.dual) {
    // lose the ship on the side that was hit; the other one carries on
    const side = x < p.x ? -1 : 1
    events.push({ type: 'dualLost', x: p.x + side * DUAL_OFFSET, y: p.y })
    p.dual = false
    p.x -= side * DUAL_OFFSET
    p.px = p.x
    p.invuln = 1.2
    return
  }
  p.state = 'dead'
  p.taken = false
  p.deadT = 0
  events.push({ type: 'playerDie', x: p.x, y: p.y })
}

function collide(world, events) {
  const p = world.player
  const live = world.enemies.filter((e) => e.state !== 'wait' && !e.dead)
  // your shots against them
  for (const b of world.bullets) {
    for (const e of live) {
      if (e.dead) continue
      const r = KINDS[e.kind].r + 2
      const dx = e.x - b.x
      const dy = e.y - b.y
      if (dx * dx + dy * dy > r * r) continue
      b.hit = true
      world.stats.hits += 1
      if (e.hp > 1) {
        e.hp -= 1
        e.flash = 0.12
        events.push({ type: 'bossHit', x: e.x, y: e.y })
      } else {
        kill(world, e, events)
      }
      break
    }
    // …and against your own captured ship, if you're careless
    const c = world.captive
    if (!b.hit && c && c.state === 'held' && Math.abs(c.x - b.x) < 8 && Math.abs(c.y - b.y) < 8) {
      b.hit = true
      world.captive = null
      events.push({ type: 'captiveLost', x: c.x, y: c.y })
    }
  }
  if (world.bullets.some((b) => b.hit)) world.bullets = world.bullets.filter((b) => !b.hit)
  if (p.state !== 'alive' || p.invuln > 0 || world.phase === 'title') return
  // their shots and their bodies against you
  const reach = PLAYER_R + (p.dual ? DUAL_OFFSET : 0)
  for (const s of world.shots) {
    if (Math.abs(s.x - p.x) < reach + 1.5 && Math.abs(s.y - p.y) < PLAYER_R + 2.5) {
      s.hit = true
      hurtPlayer(world, s.x, events)
      break
    }
  }
  if (world.shots.some((s) => s.hit)) world.shots = world.shots.filter((s) => !s.hit)
  if (p.state !== 'alive' || p.invuln > 0 || world.challenge) return
  for (const e of live) {
    if (e.dead || e.state === 'form') continue
    const r = KINDS[e.kind].r + PLAYER_R - 2
    if (Math.abs(e.x - p.x) < r + (p.dual ? DUAL_OFFSET : 0) && Math.abs(e.y - p.y) < r) {
      kill(world, e, events)
      hurtPlayer(world, e.x, events)
      break
    }
  }
}

function moveCaptive(world, dt, events) {
  const c = world.captive
  if (!c) return
  const p = world.player
  if (c.state === 'held') {
    // rides just above the angler that took it
    const boss = world.enemies.find((e) => e.id === c.boss && !e.dead)
    if (!boss) { world.captive = null; return }
    const k = Math.min(1, 9 * dt)
    c.x += (boss.x - c.x) * k
    c.y += (boss.y - 20 - c.y) * k
    c.spin += angDiff(c.spin, 0) * Math.min(1, 6 * dt)
    return
  }
  // rescue: spin where it was freed, then sink down beside the ship and lock on
  c.t += dt
  if (c.t < 0.8) {
    c.spin += dt * 14
    return
  }
  c.spin += angDiff(c.spin, 0) * Math.min(1, 8 * dt)
  if (p.state !== 'alive') return // wait for a ship to dock with
  const tx = clamp(p.x + DUAL_OFFSET * 2, 14, W - 14)
  c.x += clamp(tx - c.x, -330 * dt, 330 * dt) // faster than the ship, so it always catches up
  c.y += Math.min(PLAYER_Y - c.y, 190 * dt)
  if (c.y >= PLAYER_Y - 0.5 && Math.abs(c.x - tx) < 2) {
    p.dual = true
    p.x = clamp((p.x + c.x) / 2, 14 + DUAL_OFFSET, W - 14 - DUAL_OFFSET)
    p.px = p.x
    world.captive = null
    events.push({ type: 'dual' })
  }
}

// stage over? ship gone? game over?
function finish(world, events) {
  const p = world.player
  if (world.phase === 'title') return
  const quiet = !world.enemies.some((e) => e.diving) && !world.shots.length
  if (p.state === 'dead' && world.phase !== 'over') {
    if (world.lives > 0) {
      if (p.deadT > RESPAWN_S && quiet) {
        world.lives -= 1
        spawnPlayer(world)
        events.push({ type: 'ready' })
      }
    } else if (p.deadT > RESPAWN_S + 0.4) {
      world.phase = 'over'
      world.phaseT = 0
      events.push({ type: 'over' })
    }
    return
  }
  if (world.phase !== 'play' || world.enemies.length) return
  if (world.challenge) {
    const c = world.challenge
    c.perfect = c.hits === c.total
    c.bonus = c.perfect ? POINTS.perfect : c.hits * 100
    world.phase = 'results'
    world.phaseT = 0
    addScore(world, c.bonus, events)
    events.push({ type: 'results', hits: c.hits, total: c.total, bonus: c.bonus, perfect: c.perfect })
    return
  }
  if (world.shots.length || world.captive?.state === 'rescue' || p.state !== 'alive') return
  world.phase = 'clear'
  world.phaseT = 0
  events.push({ type: 'clear' })
}

export const accuracy = (stats) => (stats.shots ? Math.round((stats.hits / stats.shots) * 1000) / 10 : 0)
