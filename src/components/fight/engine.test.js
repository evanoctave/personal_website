import { describe, expect, it } from 'vitest'
import { ARENA_R, MAX_GUARD, MAX_HP, MOUNT, MOVES, REACTIONS, animOf, canGrab, createWorld, startRound, step } from './engine.js'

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
    events.push(...run(world, [idle, idle], 0.5)) // the uppercut ends the string mid-combo: an impact frame's freeze is in here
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
    run(world, guard, 0.8) // let the string forget the kick, or L would be the throw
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

describe('throw and mount (2026-11-30 addendum)', () => {
  it('H L is kick then throw: the other flies, lands down for longer, and a block does not stop it', () => {
    const world = closeUp(1.2)
    const b = world.fighters[1]
    const events = []
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.4))
    const x0 = b.x
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.55))
    expect(hits(events).map((e) => e.move)).toEqual(['kick', 'throw'])
    expect(hits(events)[1].reaction).toBe('fling')
    expect(b.y).toBeGreaterThan(0.2)
    events.push(...run(world, [idle, idle], 0.8))
    expect(b.x - x0).toBeGreaterThan(1.5)
    expect(b.state).toBe('down')
    expect(events.find((e) => e.type === 'down')).toEqual({ type: 'down', who: 1 })
    // a guard up does nothing against a grab
    const guarded = closeUp(1.2)
    const guard = [idle, { ...idle, block: true }]
    run(guarded, guard, 0.2)
    const more = [...step(guarded, [{ ...idle, heavy: true }, guard[1]], 1 / 60), ...run(guarded, guard, 0.4)]
    more.push(...step(guarded, [{ ...idle, light: true }, guard[1]], 1 / 60), ...run(guarded, guard, 0.5))
    expect(hits(more).map((e) => e.move)).toEqual(['kick', 'throw'])
    expect(hits(more)[1].blocked).toBe(false)
    expect(guarded.fighters[1].hp).toBe(MAX_HP - MOVES.throw.damage)
  })

  const floored = () => {
    const world = closeUp(1.2)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], 0.4)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], 0.6)
    expect(world.fighters[1].state).toBe('down')
    return world
  }

  it('heavy on a floored body is a grab into a mount; lights there pound, and it ends after a quiet 2 s', () => {
    const world = floored()
    const [a, b] = world.fighters
    const events = [...press(world, 0, { heavy: true })]
    expect(events).toEqual([{ type: 'grab', by: 0 }])
    expect(a.state).toBe('grab')
    expect(b.state).toBe('pinned')
    events.push(...run(world, [idle, idle], 0.4))
    expect(a.state).toBe('mount')
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(0.4)
    const hp = b.hp
    for (let i = 0; i < 3; i += 1) events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    const pounds = hits(events).filter((e) => e.move === 'pound')
    expect(pounds).toHaveLength(3)
    expect(pounds[0]).toMatchObject({ by: 0, reaction: 'pound', blocked: false })
    expect(b.hp).toBe(hp - 3 * MOUNT.damage)
    expect(a.combo.hits).toBeGreaterThanOrEqual(3) // the kick and roundhouse may still be in the string
    // the pinned one can't do anything
    events.push(...run(world, [idle, { ...idle, light: true, dodge: true, mx: 1 }], 0.1))
    expect(b.state).toBe('pinned')
    events.push(...run(world, [idle, idle], 2.1))
    expect(events.find((e) => e.type === 'mountEnd')).toEqual({ type: 'mountEnd', by: 0 })
    expect(['stand', 'idle']).toContain(a.state)
    expect(b.state).toBe('down')
    run(world, [idle, idle], 2)
    expect(a.state).toBe('idle')
    expect(b.state).toBe('idle')
  })

  it('six pounds end the mount; a KO in the mount leaves the loser flat', () => {
    const world = floored()
    const [a, b] = world.fighters
    const events = [...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.4)]
    for (let i = 0; i < 8; i += 1) events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    expect(hits(events).filter((e) => e.move === 'pound')).toHaveLength(MOUNT.maxPounds)
    expect(events.filter((e) => e.type === 'mountEnd')).toHaveLength(1)
    expect(a.state).not.toBe('mount')
    const ko = floored()
    ko.fighters[1].hp = 4
    const end = [...press(ko, 0, { heavy: true }), ...run(ko, [idle, idle], 0.4), ...press(ko, 0, { light: true }), ...run(ko, [idle, idle], 0.3)]
    expect(end.find((e) => e.type === 'ko')).toEqual({ type: 'ko', who: 1, flat: true })
    expect(ko.phase).toBe('over')
    expect(animOf(ko.fighters[1]).anim).toBe('ko_flat')
  })

  it('heavy on a staggered guard also grabs; the renderer gets the new clip names', () => {
    const world = closeUp(1.0)
    world.fighters[1].guard = 3
    const guard = [idle, { ...idle, block: true }]
    run(world, guard, 0.2)
    const events = [...step(world, [{ ...idle, light: true }, guard[1]], 1 / 60), ...run(world, guard, 0.4)]
    expect(world.fighters[1].state).toBe('stagger')
    events.push(...press(world, 0, { heavy: true }))
    expect(events.find((e) => e.type === 'grab')).toEqual({ type: 'grab', by: 0 })
    expect(animOf(world.fighters[0]).anim).toBe('grab')
    expect(animOf(world.fighters[1]).anim).toBe('pinned') // tripped from standing
    const scooped = floored()
    press(scooped, 0, { heavy: true })
    expect(animOf(scooped.fighters[1]).anim).toBe('pinned_flat') // scooped off the floor
    run(world, [idle, idle], 0.4)
    expect(animOf(world.fighters[0]).anim).toBe('mount')
    press(world, 0, { light: true })
    expect(animOf(world.fighters[0]).anim).toBe('pound_l')
    run(world, [idle, idle], 0.4)
    press(world, 0, { light: true })
    expect(animOf(world.fighters[0]).anim).toBe('pound_r')
  })

  it('tells the page when a grab is on, flags floor-landings as flat, and flinches the one who got hit', () => {
    const world = floored()
    const [a, b] = world.fighters
    expect(b.flat).toBe(false) // a roundhouse knockdown falls from standing
    expect(canGrab(a, b)).toBe(true)
    expect(canGrab(b, a)).toBe(false)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], 0.4)
    press(world, 0, { light: true })
    run(world, [idle, idle], 0.15)
    expect(b.hitFlash).toBeGreaterThan(0)
    run(world, [idle, idle], 2.2)
    expect(b.state).toBe('down')
    expect(b.flat).toBe(true) // left on the floor by the mount: no standing fall
    expect(animOf(b).anim).toBe('down_flat')
    const thrown = closeUp(1.2)
    press(thrown, 0, { heavy: true })
    run(thrown, [idle, idle], 0.4)
    press(thrown, 0, { light: true })
    run(thrown, [idle, idle], 1.4)
    expect(thrown.fighters[1].state).toBe('down')
    expect(thrown.fighters[1].flat).toBe(true)
  })
})

describe('more moves and impact frames (2026-11-30 addendum 3)', () => {
  const dodgeThen = (world, button) => {
    const events = [...press(world, 0, { dodge: true, mz: 1 })]
    events.push(...run(world, [idle, idle], 0.25))
    events.push(...press(world, 0, { [button]: true })) // buffered in the dodge's second half
    events.push(...run(world, [idle, idle], 0.5))
    return events
  }

  it('L L L L is jab, cross, hook, spinning backfist: the fourth connects after the knockback and spins them out', () => {
    const world = closeUp(1.0)
    const b = world.fighters[1]
    const events = []
    for (let i = 0; i < 4; i += 1) events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    events.push(...run(world, [idle, idle], 0.3))
    expect(hits(events).map((e) => e.move)).toEqual(['jab', 'cross', 'hook', 'backfist'])
    expect(hits(events)[3].reaction).toBe('spinout')
    expect(b.state).toBe('hit')
    expect(animOf(b).anim).toBe('hit_spinout')
    expect(world.fighters[0].chain).toBe('LLLL')
    run(world, [idle, idle], 1.2)
    expect(b.state).toBe('idle')
  })

  it('L L H H spikes the launched body out of the air into a long flat knockdown', () => {
    const world = closeUp(1.0)
    const b = world.fighters[1]
    const events = []
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.3))
    events.push(...press(world, 0, { heavy: true })) // buffered during the uppercut
    let airborneAtSpike = false
    for (let t = 0; t < 1.0; t += 1 / 60) {
      const got = step(world, [idle, idle], 1 / 60)
      if (got.some((e) => e.type === 'hit' && e.move === 'spike') && b.y > 0.05) airborneAtSpike = true
      events.push(...got)
    }
    expect(hits(events).map((e) => e.move)).toEqual(['jab', 'cross', 'uppercut', 'spike'])
    expect(hits(events)[3].reaction).toBe('slam')
    expect(airborneAtSpike).toBe(true)
    expect(b.y).toBe(0)
    expect(b.state).toBe('down')
    expect(b.flat).toBe(true)
    expect(b.dur).toBe(REACTIONS.slam.down)
  })

  it('an attack out of a dodge is a counter: L the superman punch, H the flying knee, then H again spikes', () => {
    const world = closeUp(1.0)
    const events = dodgeThen(world, 'light')
    expect(hits(events).map((e) => e.move)).toEqual(['superman'])
    expect(world.fighters[0].chain).toBe('DL')
    expect(hits(events)[0].reaction).toBe('knockback')
    const knee = closeUp(1.0)
    const b = knee.fighters[1]
    const more = dodgeThen(knee, 'heavy')
    expect(hits(more).map((e) => e.move)).toEqual(['knee'])
    expect(hits(more)[0].reaction).toBe('launch')
    expect(knee.fighters[0].chain).toBe('DH')
    expect(b.y).toBeGreaterThan(0) // still in the air
    more.push(...press(knee, 0, { heavy: true }), ...run(knee, [idle, idle], 0.5))
    expect(hits(more).map((e) => e.move)).toEqual(['knee', 'spike'])
    expect(knee.fighters[0].chain).toBe('DHH')
    // a plain press with no dodge is still the string
    const plain = closeUp(1.0)
    press(plain, 0, { light: true })
    expect(plain.fighters[0].move).toBe('jab')
  })

  it('impact frames: a string ender that lands as the second hit or later, and any KO; not a lone finisher', () => {
    const world = closeUp(1.2)
    const events = []
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.4))
    events.push(...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.5))
    expect(hits(events).map((e) => e.move)).toEqual(['kick', 'roundhouse'])
    const impacts = events.filter((e) => e.type === 'impact')
    expect(impacts).toHaveLength(1)
    expect(impacts[0]).toMatchObject({ by: 0, who: 1, move: 'roundhouse', ko: false })
    expect(impacts[0].y).toBeGreaterThan(1)
    // the hit event says it was a finisher
    expect(hits(events)[1].finisher).toBe(true)
    expect(hits(events)[0].finisher).toBe(false)
    const solo = closeUp(1.0)
    solo.fighters[0].chain = 'H' // pretend a kick that whiffed
    const only = [...press(solo, 0, { heavy: true }), ...run(solo, [idle, idle], 0.6)]
    expect(hits(only).map((e) => e.move)).toEqual(['roundhouse'])
    expect(only.filter((e) => e.type === 'impact')).toHaveLength(0)
    const ko = closeUp(1.0)
    ko.fighters[1].hp = 2
    const end = [...press(ko, 0, { light: true }), ...run(ko, [idle, idle], 0.3)]
    expect(end.find((e) => e.type === 'impact')).toMatchObject({ by: 0, who: 1, ko: true })
    expect(end.find((e) => e.type === 'ko')).toEqual({ type: 'ko', who: 1 })
  })

  it('a KO in the mount is an impact too, and the finishers are marked', () => {
    const world = closeUp(1.2)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], 0.4)
    press(world, 0, { heavy: true })
    run(world, [idle, idle], 0.7)
    world.fighters[1].hp = 3
    const events = [...press(world, 0, { heavy: true }), ...run(world, [idle, idle], 0.4), ...press(world, 0, { light: true }), ...run(world, [idle, idle], 0.3)]
    expect(events.find((e) => e.type === 'impact')).toMatchObject({ ko: true, move: 'pound' })
    for (const id of ['hook', 'uppercut', 'roundhouse', 'sweep', 'throw', 'backfist', 'spike', 'superman', 'knee']) expect(MOVES[id].finisher).toBe(true)
    for (const id of ['jab', 'cross', 'kick']) expect(MOVES[id].finisher).toBeFalsy()
  })
})
