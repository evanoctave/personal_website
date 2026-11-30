import { describe, expect, it } from 'vitest'
import { ARENA_R, MAX_GUARD, MAX_HP, MOVES, REACTIONS, animOf, createWorld, startRound, step } from './engine.js'

const idle = { mx: 0, mz: 0, light: false, heavy: false, block: false, dodge: false }
const run = (world, inputs, seconds) => {
  const events = []
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) events.push(...step(world, inputs, 1 / 60))
  return events
}
const press = (world, who, keys) => {
  const inputs = [{ ...idle }, { ...idle }]
  inputs[who] = { ...idle, ...keys }
  return step(world, inputs, 1 / 60)
}
// both standing `gap` metres apart, facing each other, settled
const closeUp = (gap = 1.0) => {
  const world = createWorld()
  startRound(world)
  world.fighters[0].x = -gap / 2
  world.fighters[1].x = gap / 2
  run(world, [idle, idle], 0.3)
  return world
}
const hits = (events) => events.filter((e) => e.type === 'hit')

describe('fight engine', () => {
  it('starts both on the floor facing each other and does nothing before the round', () => {
    const world = createWorld()
    expect(world.phase).toBe('ready')
    const events = run(world, [{ ...idle, light: true, mx: 1 }, idle], 0.3)
    expect(events).toHaveLength(0)
    startRound(world)
    const [a, b] = world.fighters
    expect(a.x).toBeLessThan(b.x)
    expect(Math.cos(a.facing)).toBeGreaterThan(0.99)
    expect(Math.cos(b.facing)).toBeLessThan(-0.99)
  })

  it('walks with acceleration, strafes slower, and the round floor stops it', () => {
    const world = createWorld()
    startRound(world)
    const a = world.fighters[0]
    const x0 = a.x
    run(world, [{ ...idle, mx: -1 }, idle], 0.1)
    const early = x0 - a.x
    run(world, [{ ...idle, mx: -1 }, idle], 0.4)
    expect(a.state).toBe('walk')
    expect(x0 - a.x).toBeGreaterThan(early * 3)
    run(world, [{ ...idle, mx: -1 }, idle], 3)
    expect(Math.hypot(a.x, a.z)).toBeLessThanOrEqual(ARENA_R)
    // sideways is slower than forward
    const w2 = closeUp(3)
    const f = w2.fighters[0]
    const z0 = f.z
    run(w2, [{ ...idle, mz: 1 }, idle], 0.6)
    const sideways = f.z - z0
    const w3 = closeUp(3)
    const g = w3.fighters[0]
    const gx = g.x
    run(w3, [{ ...idle, mx: 1 }, idle], 0.6)
    expect(gx - g.x).toBeLessThan(0) // moved toward
    expect(Math.abs(g.x - gx)).toBeGreaterThan(sideways * 0.9)
  })

  it('a jab in range lands once and stuns; out of range it whiffs', () => {
    const world = closeUp(1.0)
    const events = [...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.5)]
    expect(hits(events)).toHaveLength(1)
    expect(hits(events)[0]).toMatchObject({ by: 0, move: 'jab', reaction: 'light', blocked: false })
    expect(world.fighters[1].hp).toBe(MAX_HP - MOVES.jab.damage)
    expect(world.fighters[1].state).toBe('idle')
    const far = closeUp(2.2)
    const none = [...press(far, 0, { light: true }), ...run(far, [idle, idle], 0.5)]
    expect(hits(none)).toHaveLength(0)
  })

  it('chains L L L into jab, cross, hook when the presses are buffered', () => {
    const world = closeUp(1.0)
    const events = []
    events.push(...press(world, 0, { light: true }))
    events.push(...run(world, [idle, idle], 0.05))
    events.push(...press(world, 0, { light: true })) // early: buffered
    events.push(...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { light: true }))
    events.push(...run(world, [idle, idle], 0.8))
    expect(hits(events).map((e) => e.move)).toEqual(['jab', 'cross', 'hook'])
    expect(hits(events)[2].reaction).toBe('knockback')
  })

  it('L L H is an uppercut that launches, lands into a knockdown, then gets up', () => {
    const world = closeUp(1.0)
    const events = []
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { heavy: true }))
    events.push(...run(world, [idle, idle], 0.4))
    const b = world.fighters[1]
    expect(hits(events).map((e) => e.move)).toEqual(['jab', 'cross', 'uppercut'])
    expect(b.y).toBeGreaterThan(0.2)
    events.push(...run(world, [idle, idle], 1.0))
    expect(b.y).toBe(0)
    expect(events.find((e) => e.type === 'down')).toEqual({ type: 'down', who: 1 })
    expect(['down', 'getup']).toContain(b.state)
    run(world, [idle, idle], 1.6)
    expect(b.state).toBe('idle')
  })

  it('H H is kick then roundhouse; the roundhouse knocks down and the floored body is safe', () => {
    const world = closeUp(1.2)
    const events = []
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.4))
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.5))
    expect(hits(events).map((e) => e.move)).toEqual(['kick', 'roundhouse'])
    expect(world.fighters[1].state).toBe('down')
    const hp = world.fighters[1].hp
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.4))
    expect(world.fighters[1].hp).toBe(hp)
  })

  it('blocking takes no damage but eats guard; a broken guard staggers', () => {
    const world = closeUp(1.0)
    const guard = [idle, { ...idle, block: true }]
    run(world, guard, 0.2)
    const events = [...step(world, [{ ...idle, heavy: true }, { ...idle, block: true }], 1 / 60), ...run(world, guard, 0.6)]
    expect(hits(events)[0]).toMatchObject({ move: 'kick', blocked: true })
    expect(world.fighters[1].hp).toBe(MAX_HP)
    expect(world.fighters[1].guard).toBeCloseTo(MAX_GUARD - MOVES.kick.guard, 5)
    world.fighters[1].guard = 5
    const more = [...step(world, [{ ...idle, light: true }, { ...idle, block: true }], 1 / 60), ...run(world, guard, 0.2)]
    expect(more.find((e) => e.type === 'guardBreak')).toEqual({ type: 'guardBreak', who: 1 })
    expect(world.fighters[1].state).toBe('stagger')
  })

  it('a dodge has i-frames and moves you', () => {
    const world = closeUp(1.0)
    const b = world.fighters[1]
    const z0 = b.z
    const events = [...step(world, [{ ...idle, light: true }, { ...idle, dodge: true, mz: 1 }], 1 / 60), ...run(world, [idle, idle], 0.5)]
    expect(hits(events)).toHaveLength(0)
    expect(events.find((e) => e.type === 'dodged')).toEqual({ type: 'dodged', who: 1 })
    expect(b.z - z0).toBeGreaterThan(1.2)
    expect(b.hp).toBe(MAX_HP)
  })

  it('hitstop freezes both for a beat after contact', () => {
    const world = closeUp(1.0)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], MOVES.kick.windup + 0.02)
    expect(world.hitstop).toBeGreaterThan(0)
    const t = world.fighters[0].t
    step(world, [idle, idle], 1 / 60)
    expect(world.fighters[0].t).toBe(t)
  })

  it('two quick hits are a combo that ends after the window; one hit is not', () => {
    const world = closeUp(1.0)
    const events = []
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.4))
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.4))
    expect(hits(events)).toHaveLength(2)
    expect(events.filter((e) => e.type === 'comboEnd')).toHaveLength(0)
    events.push(...run(world, [idle, idle], 1.2))
    expect(events.filter((e) => e.type === 'comboEnd')).toEqual([{ type: 'comboEnd', by: 0, hits: 2 }])
    const single = closeUp(1.2)
    const one = [...press(single, 0, { heavy: true }), ...run(single, [idle, idle], 2)]
    expect(hits(one)).toHaveLength(1)
    expect(one.filter((e) => e.type === 'comboEnd')).toHaveLength(0)
  })

  it('hp 0 is a KO: round over, finisher fires, inputs ignored', () => {
    const world = closeUp(1.0)
    world.fighters[1].hp = 3
    const events = [...press(world, 0, { light: true }), ...run(world, [idle, idle], 1)]
    expect(events.find((e) => e.type === 'ko')).toEqual({ type: 'ko', who: 1 })
    expect(events.find((e) => e.type === 'comboEnd')).toMatchObject({ by: 0, hits: 1 })
    expect(world.phase).toBe('over')
    expect(world.fighters[1].state).toBe('ko')
    const after = [...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.4)]
    expect(hits(after)).toHaveLength(0)
    startRound(world)
    expect(world.fighters[1].hp).toBe(MAX_HP)
  })

  it('describes the animation for the renderer', () => {
    const world = closeUp(1.0)
    press(world, 0, { light: true })
    const a = animOf(world.fighters[0])
    expect(a.anim).toBe('jab')
    expect(a.k).toBeGreaterThanOrEqual(0)
    expect(a.phases[0]).toBeLessThan(a.phases[1])
    expect(animOf(world.fighters[1]).anim).toBe('idle')
    expect(Object.keys(REACTIONS)).toContain('launch')
  })
})
