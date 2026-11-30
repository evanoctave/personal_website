import { describe, expect, it } from 'vitest'
import { GROUND, MAX_HP, MOVES, WIDTH, createWorld, startRound, step } from './engine.js'

const idle = { left: false, right: false, block: false, attack: null }
const run = (world, inputs, seconds) => {
  const events = []
  for (let t = 0; t < seconds; t += 1 / 60) events.push(...step(world, inputs, 1 / 60))
  return events
}
const press = (world, who, attack) => {
  const inputs = [{ ...idle }, { ...idle }]
  inputs[who] = { ...idle, attack }
  return step(world, inputs, 1 / 60)
}
const closeUp = (gap = 44) => {
  const world = createWorld()
  startRound(world)
  const [a, b] = world.fighters
  const mid = WIDTH / 2
  for (const [f, x] of [[a, mid - gap / 2], [b, mid + gap / 2]]) {
    const shift = x - f.points.hip.x
    f.x = x
    for (const p of Object.values(f.points)) { p.x += shift; p.px = p.x }
  }
  run(world, [idle, idle], 0.5)
  return world
}

describe('fight engine', () => {
  it('stands both fighters on the floor facing each other', () => {
    const world = createWorld()
    startRound(world)
    run(world, [idle, idle], 1)
    const [a, b] = world.fighters
    expect(a.points.hip.y).toBeLessThan(GROUND - 30)
    expect(a.points.ff.y).toBeGreaterThan(GROUND - 6)
    expect(a.facing).toBe(1)
    expect(b.facing).toBe(-1)
    expect(a.state).toBe('idle')
  })

  it('walks, and the wall stops it', () => {
    const world = createWorld()
    startRound(world)
    const x0 = world.fighters[0].points.hip.x
    run(world, [{ ...idle, left: true }, idle], 0.5)
    expect(world.fighters[0].points.hip.x).toBeLessThan(x0 - 50)
    expect(world.fighters[0].state).toBe('walk')
    run(world, [{ ...idle, left: true }, idle], 4)
    expect(world.fighters[0].points.hip.x).toBeGreaterThanOrEqual(40)
  })

  it('a jab in range lands once, hurts, and stuns', () => {
    const world = closeUp()
    const events = [...press(world, 0, 'jab'), ...run(world, [idle, idle], 0.4)]
    const hits = events.filter((e) => e.type === 'hit')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ by: 0, move: 'jab', blocked: false })
    expect(world.fighters[1].hp).toBe(MAX_HP - MOVES.jab.damage)
    expect(world.fighters[1].state).toBe('idle') // stunned then back
  })

  it('a jab out of range misses', () => {
    const world = closeUp(200)
    const events = [...press(world, 0, 'jab'), ...run(world, [idle, idle], 0.4)]
    expect(events.filter((e) => e.type === 'hit')).toHaveLength(0)
    expect(world.fighters[1].hp).toBe(MAX_HP)
  })

  it('blocking takes a fifth of the damage and no stun', () => {
    const world = closeUp()
    const guard = [idle, { ...idle, block: true }]
    run(world, guard, 0.2)
    const inputs = [{ ...idle, attack: 'hook' }, { ...idle, block: true }]
    const events = [...step(world, inputs, 1 / 60), ...run(world, guard, 0.5)]
    const hit = events.find((e) => e.type === 'hit')
    expect(hit).toMatchObject({ move: 'hook', blocked: true })
    expect(world.fighters[1].hp).toBeCloseTo(MAX_HP - MOVES.hook.damage * 0.2, 5)
    expect(world.fighters[1].state).toBe('block')
  })

  it('two quick hits make a combo that ends after the window', () => {
    const world = closeUp()
    const events = []
    events.push(...press(world, 0, 'jab'), ...run(world, [idle, idle], 0.35))
    events.push(...press(world, 0, 'jab'), ...run(world, [idle, idle], 0.35))
    expect(events.filter((e) => e.type === 'hit')).toHaveLength(2)
    expect(events.filter((e) => e.type === 'comboEnd')).toHaveLength(0)
    events.push(...run(world, [idle, idle], 1))
    expect(events.filter((e) => e.type === 'comboEnd')).toEqual([{ type: 'comboEnd', by: 0, hits: 2 }])
  })

  it('a single hit never counts as a combo', () => {
    const world = closeUp()
    const events = [...press(world, 0, 'kick'), ...run(world, [idle, idle], 2)]
    expect(events.filter((e) => e.type === 'hit')).toHaveLength(1)
    expect(events.filter((e) => e.type === 'comboEnd')).toHaveLength(0)
  })

  it('hp 0 is a KO: ragdoll, round over, finisher fires', () => {
    const world = closeUp()
    world.fighters[1].hp = 5
    const events = [...press(world, 0, 'uppercut'), ...run(world, [idle, idle], 1.5)]
    expect(events.find((e) => e.type === 'ko')).toEqual({ type: 'ko', who: 1 })
    expect(events.find((e) => e.type === 'comboEnd')).toMatchObject({ by: 0, hits: 1 })
    expect(world.phase).toBe('over')
    expect(world.winner).toBe(0)
    expect(world.fighters[1].state).toBe('ko')
    // flat on the floor-ish: head much lower than a standing head
    expect(world.fighters[1].points.head.y).toBeGreaterThan(GROUND - 60)
    // inputs are ignored once it's over
    const after = [...press(world, 0, 'jab'), ...run(world, [idle, idle], 0.3)]
    expect(after.filter((e) => e.type === 'hit')).toHaveLength(0)
  })

  it('nothing happens before the round starts, and startRound resets', () => {
    const world = createWorld()
    expect(world.phase).toBe('ready')
    const events = run(world, [{ ...idle, attack: 'jab', right: true }, idle], 0.5)
    expect(events).toHaveLength(0)
    world.fighters[0].hp = 1
    startRound(world)
    expect(world.fighters[0].hp).toBe(MAX_HP)
    expect(world.phase).toBe('fight')
  })
})
