// The CPU for /fight's "vs CPU" mode: an input for fighter `me` each frame, from the world alone.
// Closes in, circles a bit, throws strings (L L L L, L L H H, H H, L H, H L …), blocks or dodges some of
// what it sees coming — and a dodge usually comes back with a counter (superman punch or flying knee,
// then the spike) — backs off for a beat after eating a combo, grabs you when you're floored or
// staggered and pounds. Its memory lives on fighter.ai.
import { DODGE, MOUNT, MOVES } from './engine.js'

// KNOB: distance it likes (m), seconds between strings (min–max), chance per second it answers a swing
// with a block / a dodge, how long it retreats after being knocked down (s), the strings it throws
const REACH = 1.05
const COOL = [0.5, 1.2]
const BLOCK_RATE = 5
const DODGE_RATE = 2
const RETREAT_S = 0.6
const STRINGS = [['L', 'L', 'L'], ['L', 'L', 'H'], ['H', 'H'], ['L', 'H'], ['L', 'L'], ['H'], ['H', 'L'], ['L', 'L', 'L', 'L'], ['L', 'L', 'H', 'H']]
// KNOB: how often a dodge comes back with a counter (0–1), and which
const COUNTER_RATE = 0.7
const COUNTERS = ['L', 'H', 'H']
// KNOB: how often it changes circling direction (s) and how much it strafes vs walks in
const STRAFE_EVERY = 1.4
const STRAFE = 0.55

const between = (rng, [lo, hi]) => lo + rng() * (hi - lo)

export const cpuInput = (world, me = 1, dt = 1 / 60, rng = Math.random) => {
  const f = world.fighters[me]
  const other = world.fighters[1 - me]
  const input = { mx: 0, mz: 0, light: false, heavy: false, block: false, dodge: false }
  if (world.phase !== 'fight' || f.state === 'ko' || other.state === 'ko' || f.state === 'pinned') return input
  // on top: mash
  if (f.state === 'mount' || f.state === 'pound') {
    input.light = true
    return input
  }

  const ai = f.ai
  ai.cool = Math.max(0, ai.cool - dt)
  ai.retreat = Math.max(0, ai.retreat - dt)
  ai.strafe -= dt
  if (ai.strafe <= 0) {
    ai.strafe = STRAFE_EVERY * (0.6 + rng() * 0.8)
    ai.side = rng() < 0.5 ? -1 : 1
  }
  if (f.state === 'down') ai.retreat = RETREAT_S

  const dx = other.x - f.x
  const dz = other.z - f.z
  const d = Math.hypot(dx, dz) || 0.001
  const tx = dx / d
  const tz = dz / d
  // a sideways unit vector for circling
  const sx = -tz * ai.side
  const sz = tx * ai.side

  // mid-string (or mid-dodge, for a counter): keep feeding the next press at the right moment
  if ((f.state === 'attack' || f.state === 'dodge') && ai.plan.length) {
    const ready = f.state === 'dodge' ? f.t > DODGE.time * 0.6 : f.t >= MOVES[f.move].windup + MOVES[f.move].active
    if (ready && !f.buffered) {
      const next = ai.plan.shift()
      if (next === 'L') input.light = true
      else input.heavy = true
    }
    return input
  }
  if (f.state !== 'attack' && f.state !== 'dodge') ai.plan = []

  if (ai.retreat > 0) {
    input.mx = -tx
    input.mz = -tz
    input.block = d < REACH + 0.4
    return input
  }

  // they're floored or wide open and in reach: the grab
  const free = f.state === 'idle' || f.state === 'walk' || f.state === 'block' || (f.state === 'attack' && f.t >= MOVES[f.move].windup + MOVES[f.move].active)
  if ((other.state === 'down' || other.state === 'stagger') && d <= MOUNT.reach && free) {
    ai.plan = []
    input.heavy = true
    return input
  }

  const theirSwing = other.state === 'attack' && other.t < MOVES[other.move].windup + MOVES[other.move].active
  if (theirSwing && d < MOVES[other.move].reach + 0.3) {
    if (rng() < DODGE_RATE * dt) {
      input.dodge = true
      input.mx = sx
      input.mz = sz
      // slip it, then come back in: the knee chains into the spike
      if (rng() < COUNTER_RATE) {
        const counter = COUNTERS[Math.floor(rng() * COUNTERS.length)]
        ai.plan = counter === 'H' ? ['H', 'H'] : ['L']
      }
      return input
    }
    if (rng() < BLOCK_RATE * dt) {
      input.block = true
      return input
    }
  }

  if (d > REACH) {
    // walk in, with some circling so it isn't a straight line
    input.mx = tx + sx * STRAFE
    input.mz = tz + sz * STRAFE
    return input
  }

  if (ai.cool <= 0 && (f.state === 'idle' || f.state === 'walk')) {
    const string = STRINGS[Math.floor(rng() * STRINGS.length)]
    ai.plan = string.slice(1)
    if (string[0] === 'L') input.light = true
    else input.heavy = true
    ai.cool = between(rng, COOL)
    return input
  }

  // in range, waiting: drift sideways
  input.mx = sx * 0.6
  input.mz = sz * 0.6
  return input
}
