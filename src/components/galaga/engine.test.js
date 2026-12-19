import { describe, expect, it } from 'vitest'
import { BEAM, H, KINDS, PLAYER_Y, POINTS, W, accuracy, createWorld, isChallenge, slotPos, startGame, step } from './engine.js'

const idle = { dir: 0, fire: false, firePressed: false, start: false, targetX: null }
const FRAME = 1 / 60
// run the sim for a while; `each` can poke the world before every frame and may return an input
const run = (world, seconds, each) => {
  const events = []
  for (let t = 0; t < seconds - 1e-9; t += FRAME) events.push(...step(world, each?.(world, events) ?? idle, FRAME))
  return events
}
const until = (world, done, max = 120, each) => {
  const events = []
  for (let t = 0; t < max; t += FRAME) {
    events.push(...step(world, each?.(world, events) ?? idle, FRAME))
    if (done(world, events)) return events
  }
  throw new Error(`never happened within ${max}s`)
}
const safe = (world) => { world.player.invuln = 1e9 }
const of = (events, type) => events.filter((e) => e.type === type)
// a fresh run with the whole formation parked
const parked = (seed = 7) => {
  const world = createWorld(seed)
  startGame(world)
  until(world, (w) => w.director.entered, 40, safe)
  return world
}
// drop one of the player's shots right on something
const shootAt = (world, target) => world.bullets.push({ x: target.x, y: target.y + 3, px: target.x, py: target.y + 3 })

describe('deep dive engine', () => {
  it('idles on a title screen with a formation and no ship until someone presses start', () => {
    const world = createWorld(1)
    expect(world.phase).toBe('title')
    expect(world.enemies).toHaveLength(40)
    expect(world.player.state).toBe('gone')
    run(world, 30, () => ({ ...idle, fire: true, firePressed: true, dir: 1 }))
    expect(world.phase).toBe('title')
    expect(world.score).toBe(0)
    expect(world.bullets).toHaveLength(0)
    const events = step(world, { ...idle, start: true }, FRAME)
    expect(of(events, 'stage')).toEqual([{ type: 'stage', n: 1, challenge: false }])
    expect(world.phase).toBe('intro')
    expect(world.player.state).toBe('alive')
    expect(world.lives).toBe(2)
  })

  it('flies all forty in and parks each one on its own seat', () => {
    const world = parked()
    run(world, 0.5, safe)
    const kinds = world.enemies.reduce((count, e) => ({ ...count, [e.kind]: (count[e.kind] ?? 0) + 1 }), {})
    expect(kinds).toEqual({ grunt: 20, mid: 16, boss: 4 })
    const seats = new Set()
    for (const e of world.enemies.filter((o) => o.state === 'form')) {
      const seat = slotPos(world, e.row, e.col)
      expect(e.x).toBeCloseTo(seat.x, 5)
      expect(e.y).toBeCloseTo(seat.y, 5)
      seats.add(`${e.row}:${e.col}`)
    }
    expect(seats.size).toBeGreaterThanOrEqual(38) // a couple may already be off on a dive
    for (const e of world.enemies) {
      expect(e.x).toBeGreaterThan(0)
      expect(e.x).toBeLessThan(W)
    }
  })

  it('steers inside the walls and eases toward a touch target', () => {
    const world = createWorld(2)
    startGame(world)
    run(world, 3, () => ({ ...idle, dir: -1 }))
    expect(world.player.x).toBeCloseTo(14, 5)
    run(world, 3, () => ({ ...idle, dir: 1 }))
    expect(world.player.x).toBeCloseTo(W - 14, 5)
    run(world, 2, () => ({ ...idle, targetX: 120 }))
    expect(world.player.x).toBeCloseTo(120, 0)
    expect(world.player.y).toBeCloseTo(PLAYER_Y, 5)
  })

  it('keeps two volleys on screen at most, and counts the shots', () => {
    const world = createWorld(3)
    startGame(world)
    const events = run(world, 0.4, () => ({ ...idle, fire: true }))
    expect(of(events, 'shoot')).toHaveLength(2)
    expect(world.bullets).toHaveLength(2)
    // once they have flown off the top there is room again
    run(world, 1.2)
    expect(world.bullets).toHaveLength(0)
    expect(of(run(world, 0.1, () => ({ ...idle, fire: true, firePressed: true })), 'shoot').length).toBeGreaterThanOrEqual(1)
    expect(world.stats.shots).toBeGreaterThanOrEqual(3)
  })

  it('pays for a parked jelly, and takes two hits to put an angler down', () => {
    const world = parked()
    const jelly = world.enemies.find((e) => e.kind === 'grunt' && e.state === 'form')
    shootAt(world, jelly)
    let events = step(world, idle, FRAME)
    expect(of(events, 'kill')[0]).toMatchObject({ kind: 'grunt', points: POINTS.grunt[0], diving: false })
    expect(world.score).toBe(50)
    expect(world.enemies).toHaveLength(39)

    const angler = world.enemies.find((e) => e.kind === 'boss' && e.state === 'form')
    shootAt(world, angler)
    events = step(world, idle, FRAME)
    expect(of(events, 'bossHit')).toHaveLength(1)
    expect(of(events, 'kill')).toHaveLength(0)
    expect(angler.hp).toBe(KINDS.boss.hp - 1)
    shootAt(world, angler)
    events = step(world, idle, FRAME)
    expect(of(events, 'kill')[0]).toMatchObject({ kind: 'boss', points: POINTS.boss[0] })
    expect(world.score).toBe(200)
    expect(world.stats.hits).toBe(3)
    expect(accuracy({ shots: 6, hits: 3 })).toBe(50)
  })

  it('sends them diving once the formation is full, and pays double for one shot in the air', () => {
    const world = parked()
    const events = until(world, (w, seen) => of(seen, 'dive').length > 0, 10, safe)
    expect(of(events, 'dive')).toHaveLength(1)
    const diver = world.enemies.find((e) => e.diving)
    expect(diver.state).toBe('fly')
    const before = world.score
    diver.hp = 1
    shootAt(world, diver)
    const kill = of(step(world, idle, FRAME), 'kill')[0]
    expect(kill.diving).toBe(true)
    expect(world.score - before).toBeGreaterThanOrEqual(100)
    // everyone who dives comes home again
    run(world, 40, safe)
    for (const e of world.enemies) {
      expect(Number.isFinite(e.x + e.y + e.rot)).toBe(true)
      expect(e.y).toBeGreaterThan(-60)
      expect(e.y).toBeLessThan(H + 60)
    }
    expect(world.enemies.filter((e) => e.state === 'form').length).toBeGreaterThan(30)
  })

  it('loses a ship to a shot, brings the next one in, and ends when there are none left', () => {
    const world = parked()
    const p = world.player
    const hit = () => {
      p.invuln = 0
      world.shots.push({ x: p.x, y: p.y - 1, px: p.x, py: p.y - 1, vx: 0, vy: 30 })
      return step(world, idle, FRAME)
    }
    expect(of(hit(), 'playerDie')).toHaveLength(1)
    expect(p.state).toBe('dead')
    let events = until(world, (w, seen) => of(seen, 'ready').length > 0, 30)
    expect(world.lives).toBe(1)
    expect(world.player.state).toBe('alive')
    expect(world.player.invuln).toBeGreaterThan(1)
    hit()
    until(world, (w, seen) => of(seen, 'ready').length > 0, 30)
    expect(world.lives).toBe(0)
    hit()
    events = until(world, (w) => w.phase === 'over', 30)
    expect(of(events, 'over')).toHaveLength(1)
    // a mashed start doesn't skip the tally; a second later it starts a clean run
    step(world, { ...idle, start: true }, FRAME)
    expect(world.phase).toBe('over')
    run(world, 1.1)
    step(world, { ...idle, start: true }, FRAME)
    expect(world.phase).toBe('intro')
    expect(world.score).toBe(0)
    expect(world.stage).toBe(1)
    expect(world.lives).toBe(2)
  })

  it('moves on when the last one is gone, and hands out an extra ship at 20,000', () => {
    const world = parked()
    world.score = 19990
    const last = world.enemies.find((e) => e.kind === 'grunt' && e.state === 'form')
    world.enemies = [last]
    shootAt(world, last)
    const events = until(world, (w) => w.stage === 2, 10, safe)
    expect(of(events, 'extra')).toHaveLength(1)
    expect(world.lives).toBe(3)
    expect(of(events, 'clear')).toHaveLength(1)
    expect(of(events, 'stage')[0]).toMatchObject({ n: 2, challenge: false })
    expect(world.enemies).toHaveLength(40)
  })

  it('makes every fourth stage a bonus run where nothing can hurt you', () => {
    expect([1, 2, 3, 4, 7, 11].map(isChallenge)).toEqual([false, false, true, false, true, true])
    const world = createWorld(5)
    startGame(world)
    world.stage = 2
    world.enemies = []
    let events = until(world, (w) => w.stage === 3, 10, safe)
    expect(of(events, 'stage')[0]).toMatchObject({ n: 3, challenge: true })
    expect(world.enemies).toHaveLength(40)
    // sit still, unprotected, right in their way: they all leave, nobody shoots, the ship survives
    events = until(world, (w) => w.phase === 'results', 60, (w) => { w.player.invuln = 0 })
    expect(of(events, 'enemyShot')).toHaveLength(0)
    expect(of(events, 'playerDie')).toHaveLength(0)
    expect(of(events, 'results')[0]).toMatchObject({ hits: 0, total: 40, bonus: 0, perfect: false })
    until(world, (w) => w.stage === 4, 10)
    expect(world.challenge).toBe(null)
  })

  it('pays 10,000 for a clean bonus run', () => {
    const world = createWorld(6)
    startGame(world)
    world.stage = 2
    world.enemies = []
    until(world, (w) => w.stage === 3, 10, safe)
    const events = until(world, (w) => w.phase === 'results', 60, (w) => {
      for (const e of w.enemies) if (e.state === 'fly' && e.y > 0 && e.x > 0 && e.x < W) shootAt(w, e)
    })
    expect(of(events, 'results')[0]).toMatchObject({ hits: 40, bonus: POINTS.perfect, perfect: true })
    expect(world.score).toBe(40 * POINTS.challenge + POINTS.perfect)
  })

  // an angler parks over the ship, switches the light on and reels it in
  const captured = (seed = 7) => {
    const world = parked(seed)
    const sit = (w) => { w.player.invuln = 1e9 }
    const events = until(world, (w, seen) => of(seen, 'captured').length > 0, 120, sit)
    return { world, events }
  }

  it('lets an angler take the ship with its light', () => {
    const { world, events } = captured()
    expect(of(events, 'beamStart').length).toBeGreaterThanOrEqual(1)
    expect(of(events, 'grabbed')).toHaveLength(1)
    expect(world.captive).toMatchObject({ state: 'held' })
    expect(world.player.state).toBe('dead')
    const captor = world.enemies.find((e) => e.id === world.captive.boss)
    expect(captor.kind).toBe('boss')
    // it carries the ship home, and only then does the next one arrive
    until(world, (w, seen) => of(seen, 'ready').length > 0, 30)
    expect(world.lives).toBe(1)
    expect(captor.state).toBe('form')
    expect(world.captive.y).toBeLessThan(captor.y)
    expect(BEAM.half).toBeGreaterThan(0)
  })

  it('gives the ship back as a second gun when its captor is shot mid-dive', () => {
    const { world } = captured()
    until(world, (w, seen) => of(seen, 'ready').length > 0, 30)
    const captor = world.enemies.find((e) => e.id === world.captive.boss)
    until(world, () => captor.state === 'fly' && captor.diving, 240, safe)
    captor.hp = 1
    shootAt(world, captor)
    let events = step(world, idle, FRAME)
    expect(of(events, 'rescue')).toHaveLength(1)
    expect(world.captive.state).toBe('rescue')
    events = until(world, (w, seen) => of(seen, 'dual').length > 0, 30, safe)
    expect(world.player.dual).toBe(true)
    expect(world.captive).toBe(null)
    // two guns: every volley is a pair
    world.bullets = []
    step(world, { ...idle, fire: true, firePressed: true }, FRAME)
    expect(world.bullets).toHaveLength(2)
    // and a hit only costs one of the two
    world.player.invuln = 0
    world.shots = [{ x: world.player.x - 8, y: world.player.y - 1, px: 0, py: 0, vx: 0, vy: 30 }]
    events = step(world, idle, FRAME)
    expect(of(events, 'dualLost')).toHaveLength(1)
    expect(world.player.dual).toBe(false)
    expect(world.player.state).toBe('alive')
  })

  it('turns the ship against you when its captor is shot where it sits', () => {
    const { world } = captured()
    until(world, (w, seen) => of(seen, 'ready').length > 0, 30)
    const captor = world.enemies.find((e) => e.id === world.captive.boss)
    until(world, () => captor.state === 'form', 60, safe)
    captor.hp = 1
    shootAt(world, captor)
    const events = step(world, idle, FRAME)
    expect(of(events, 'turncoat')).toHaveLength(1)
    expect(world.captive).toBe(null)
    const turncoat = world.enemies.find((e) => e.kind === 'turncoat')
    expect(turncoat).toBeTruthy()
    shootAt(world, turncoat)
    expect(of(step(world, idle, FRAME), 'kill')[0]).toMatchObject({ kind: 'turncoat', points: 1000 })
  })

  it('plays the same run twice from the same seed', () => {
    const play = () => {
      const world = createWorld(42)
      startGame(world)
      let frame = 0
      run(world, 45, () => {
        frame += 1
        return { ...idle, dir: Math.sin(frame / 37) > 0 ? 1 : -1, fire: true }
      })
      return [world.score, world.stage, world.lives, world.enemies.length, world.stats.shots, world.stats.hits, world.player.x]
    }
    expect(play()).toEqual(play())
  })

  it('survives a long unattended run without anyone getting lost', () => {
    const world = createWorld(9)
    startGame(world)
    const aloft = new Map()
    let frame = 0
    run(world, 240, (w) => {
      safe(w)
      frame += 1
      for (const e of w.enemies) {
        expect(Number.isFinite(e.x + e.y)).toBe(true)
        const t = e.state === 'fly' ? (aloft.get(e.id) ?? 0) + FRAME : 0
        aloft.set(e.id, t)
        // nobody circles forever: a dive, a beam and the trip home all fit well inside this
        expect(t).toBeLessThan(20)
      }
      return { ...idle, dir: Math.sin(frame / 90), fire: frame % 3 === 0 }
    })
    expect(world.stage).toBeGreaterThanOrEqual(1)
    expect(world.score).toBeGreaterThan(0)
  })
})
