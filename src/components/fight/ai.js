// The CPU for /fight's "vs CPU" mode: turns the world into an input for fighter `me` each frame.
// Walks in, swings on a cooldown when in reach, sometimes blocks when the other one swings, backs off
// for a moment after eating a hit. State it needs between frames lives on fighter.ai (engine.js).
import { MOVES } from './engine.js'

// KNOB: how close it wants to be (px between hips), seconds between swings (min–max), chance it blocks
// a swing it sees coming, how long it backs off after being hit (s), move weights
const REACH = 58
const COOL_MIN = 0.35
const COOL_MAX = 0.9
const BLOCK_CHANCE = 0.4
const RETREAT_S = 0.45
const WEIGHTS = { jab: 5, hook: 2, uppercut: 2, kick: 3 }

const pick = (rng) => {
  const total = Object.values(WEIGHTS).reduce((sum, w) => sum + w, 0)
  let roll = rng() * total
  for (const [move, w] of Object.entries(WEIGHTS)) {
    roll -= w
    if (roll <= 0) return move
  }
  return 'jab'
}

export const cpuInput = (world, me = 1, dt = 1 / 60, rng = Math.random) => {
  const f = world.fighters[me]
  const other = world.fighters[1 - me]
  const input = { left: false, right: false, block: false, attack: null }
  if (world.phase !== 'fight' || f.state === 'ko' || other.state === 'ko') return input

  const ai = f.ai
  ai.cool = Math.max(0, ai.cool - dt)
  if (f.state === 'hitstun') ai.retreat = RETREAT_S
  ai.retreat = Math.max(0, ai.retreat - dt)

  const gap = other.points.hip.x - f.points.hip.x
  const toward = Math.sign(gap) || 1
  const dist = Math.abs(gap)

  if (ai.retreat > 0) {
    // back away, guard up
    if (toward > 0) input.left = true
    else input.right = true
    input.block = dist < REACH + 20 && rng() < 0.5
    return input
  }

  const otherSwinging = other.state === 'attack' && MOVES[other.move] && other.t < MOVES[other.move].windup + MOVES[other.move].hit
  if (otherSwinging && dist < REACH + 30 && rng() < BLOCK_CHANCE * dt * 60) {
    input.block = true
    return input
  }

  if (dist > REACH) {
    if (toward > 0) input.right = true
    else input.left = true
    return input
  }

  if (ai.cool <= 0) {
    input.attack = pick(rng)
    ai.cool = COOL_MIN + rng() * (COOL_MAX - COOL_MIN)
  }
  return input
}
