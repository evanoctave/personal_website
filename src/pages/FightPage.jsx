// /fight: two fighters in 3D, one keyboard (or one player vs the CPU). SIFU-ish strings — light/heavy
// chains, a throw, dodge with i-frames, a guard that breaks, a ground-and-pound finisher — on jointed
// figures. the sounds are thuds, smacks, a throw and a slam cut from a Sleeping Dogs clip (src/fx/sfx.js).
// hidden page: type "fight" anywhere, or `ls -a` + `cd fight`.
// visiting finds the 'fight' egg.
// sim: components/fight/engine.js · cpu: ai.js · 3D: scene.js (lazy, needs WebGL) · styles: .fight in site.css
// design: docs/superpowers/specs/2026-11-29-fight-design.md
import { useEffect, useRef, useState } from 'react'
import { cpuInput } from '../components/fight/ai.js'
import { MAX_GUARD, MAX_HP, createWorld, startRound, step } from '../components/fight/engine.js'
import { useFx } from '../fx/FxProvider.jsx'
import { playSfx } from '../fx/sfx.js'

// KNOB: the keys (event.key, lowercase). P1 left hand, P2 right hand on arrows + left hand on U I O P
export const KEYS = [
  { up: 'w', down: 's', left: 'a', right: 'd', light: 'q', heavy: 'e', block: 'r', dodge: 'f' },
  { up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', light: 'u', heavy: 'i', block: 'o', dodge: 'p' },
]
const START_KEY = 'enter'
const CLAIMED = new Set([START_KEY, ...KEYS.flatMap((map) => Object.values(map))])

// KNOB: the sounds — all cut from the Sleeping Dogs clip (ids in src/fx/sfx.js). a standing hit picks one
// of HIT_SOUNDS; a pound one of POUND_SOUNDS; a block plays BLOCK_SOUND; the throw landing THROW_SOUND;
// a knockdown, a guard break, a grab and the KO play SLAM
const HIT_SOUNDS = ['thud1', 'thud2', 'thud3']
const POUND_SOUNDS = ['smack1', 'smack2', 'smack3', 'smack4', 'smack5']
const BLOCK_SOUND = 'thud1'
const THROW_SOUND = 'throw'
const SLAM = 'slam'
// KNOB: the names over the bars
const NAMES = { pvp: ['P1', 'P2'], cpu: ['YOU', 'CPU'] }
// KNOB: what the move is called in the hit flash
const MOVE_TEXT = { jab: 'jab', cross: 'cross', hook: 'HOOK', uppercut: 'UPPERCUT', kick: 'kick', roundhouse: 'ROUNDHOUSE', sweep: 'sweep', throw: 'THROW', pound: 'pound' }

const random = (list) => list[Math.floor(Math.random() * list.length)]

const canWebGL = () => {
  try {
    const c = document.createElement('canvas')
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

export default function FightPage() {
  const { findEgg, toast } = useFx()
  const stageRef = useRef(null)
  const worldRef = useRef(createWorld())
  const held = useRef(new Set())
  const pressed = useRef([{}, {}])
  const modeRef = useRef('pvp')
  const hud = useRef({})
  const [mode, setMode] = useState('pvp') // pvp | cpu
  const [phase, setPhase] = useState('ready')
  const [tally, setTally] = useState([0, 0])
  const [gl, setGl] = useState('loading') // loading | on | off
  const [flash, setFlash] = useState(null)

  useEffect(() => { findEgg('fight') }, [findEgg])
  useEffect(() => { modeRef.current = mode }, [mode])

  // keys: capture phase, and claimed so FxProvider's shortcuts (I invert, 1–5, typed words) stay out of the fight
  useEffect(() => {
    const onDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target?.closest?.('input, textarea, select')) return
      const key = event.key.toLowerCase()
      if (!CLAIMED.has(key)) return
      event.fxClaimed = true
      event.preventDefault()
      if (event.repeat) return
      const world = worldRef.current
      if (key === START_KEY) {
        if (world.phase !== 'fight') {
          startRound(world)
          setPhase('fight')
          setFlash(null)
        }
        return
      }
      held.current.add(key)
      KEYS.forEach((map, i) => {
        for (const action of ['light', 'heavy', 'dodge']) if (map[action] === key) pressed.current[i][action] = true
      })
    }
    const onUp = (event) => {
      const key = event.key.toLowerCase()
      if (CLAIMED.has(key)) event.fxClaimed = true
      held.current.delete(key)
    }
    const clear = () => held.current.clear()
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', clear)
    }
  }, [])

  // the 3D scene + loop
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || !canWebGL()) {
      setGl('off')
      return undefined
    }
    let live = true
    let frame = 0
    let sceneApi = null
    let flashTimer = 0
    import('../components/fight/scene.js').then(({ createFightScene }) => {
      if (!live) return
      sceneApi = createFightScene(stage)
      setGl('on')
      const world = worldRef.current
      const observer = new ResizeObserver(() => sceneApi.resize())
      observer.observe(stage)
      const themeWatch = new MutationObserver(() => sceneApi.setTheme())
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fx-inverted'] })

      // WASD is relative to the camera: W walks away from the camera, D walks right on screen
      const inputFor = (i) => {
        const map = KEYS[i]
        const keys = held.current
        const { forward, right } = sceneApi.basis()
        const f = (keys.has(map.up) ? 1 : 0) - (keys.has(map.down) ? 1 : 0)
        const r = (keys.has(map.right) ? 1 : 0) - (keys.has(map.left) ? 1 : 0)
        const taps = pressed.current[i]
        return {
          mx: forward.x * f + right.x * r,
          mz: forward.z * f + right.z * r,
          light: Boolean(taps.light),
          heavy: Boolean(taps.heavy),
          dodge: Boolean(taps.dodge),
          block: keys.has(map.block),
        }
      }

      let last = performance.now()
      const loop = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000)
        last = now
        const inputs = [inputFor(0), modeRef.current === 'cpu' ? cpuInput(world, 1, dt) : inputFor(1)]
        pressed.current = [{}, {}]
        const events = step(world, inputs, dt)
        for (const event of events) {
          if (event.type === 'hit') {
            const pound = event.move === 'pound'
            playSfx(event.blocked ? BLOCK_SOUND : pound ? random(POUND_SOUNDS) : event.reaction === 'fling' ? THROW_SOUND : random(HIT_SOUNDS))
            sceneApi.burst(event.x, event.y, event.z, event.blocked ? 0.5 : pound ? 0.7 : 0.6 + (event.reaction === 'light' ? 0 : 0.5))
            if (!event.blocked) {
              setFlash({ text: MOVE_TEXT[event.move], by: event.by, id: now })
              window.clearTimeout(flashTimer)
              flashTimer = window.setTimeout(() => setFlash(null), 500)
            }
          } else if (event.type === 'guardBreak') {
            playSfx(SLAM)
            toast(`${NAMES[modeRef.current][event.who]}'s guard is gone`)
          } else if (event.type === 'down') {
            playSfx(SLAM)
            const f = world.fighters[event.who]
            sceneApi.burst(f.x, 0, f.z, 1.4, true)
          } else if (event.type === 'grab') {
            playSfx(SLAM)
            const f = world.fighters[1 - event.by]
            sceneApi.burst(f.x, 0, f.z, 1.2, true)
            setFlash({ text: 'GRAB', by: event.by, id: now })
            window.clearTimeout(flashTimer)
            flashTimer = window.setTimeout(() => setFlash(null), 500)
          } else if (event.type === 'ko') {
            playSfx(SLAM)
            setPhase('over')
            setTally((t) => { const next = [...t]; next[1 - event.who] += 1; return next })
          }
        }
        // the bars, straight to the DOM (every frame; React would be too chatty)
        world.fighters.forEach((f, i) => {
          const h = hud.current
          if (h[`hp${i}`]) h[`hp${i}`].style.transform = `scaleX(${f.hp / MAX_HP})`
          if (h[`guard${i}`]) h[`guard${i}`].style.transform = `scaleX(${f.guard / MAX_GUARD})`
          if (h[`combo${i}`]) h[`combo${i}`].textContent = f.combo.hits >= 2 ? `${f.combo.hits} HIT` : ''
        })
        sceneApi.render(world, dt)
        frame = window.requestAnimationFrame(loop)
      }
      frame = window.requestAnimationFrame(loop)
      sceneApi.cleanup = () => {
        observer.disconnect()
        themeWatch.disconnect()
      }
    }).catch(() => setGl('off'))
    return () => {
      live = false
      window.cancelAnimationFrame(frame)
      window.clearTimeout(flashTimer)
      sceneApi?.cleanup?.()
      sceneApi?.dispose?.()
    }
  }, [])

  const pickMode = (next) => {
    setMode(next)
    const world = worldRef.current
    if (world.phase === 'fight') startRound(world)
    setTally([0, 0])
    // KNOB: toast when switching modes
    toast(next === 'cpu' ? 'vs CPU. it hits back.' : 'two players, one keyboard.')
  }

  const names = NAMES[mode]
  const world = worldRef.current
  const ref = (key) => (el) => { hud.current[key] = el }

  return (
    <section className="page fight">
      {/* KNOB: page heading + intro line */}
      <h1>1v1</h1>
      <p className="fight-intro">
        One keyboard, two fighters. Light and heavy chain into strings; dodge has i-frames; a guard
        can break. Kick into a throw; heavy on a floored or staggered body climbs on top and lights
        pound. The thuds, smacks and slams are from a Sleeping Dogs clip. <kbd>M</kbd> mutes.
      </p>
      <div className="fight-bar">
        <div className="fight-modes" role="group" aria-label="Mode">
          <button aria-pressed={mode === 'pvp'} className={mode === 'pvp' ? 'is-on' : ''} onClick={() => pickMode('pvp')} type="button">2 players</button>
          <button aria-pressed={mode === 'cpu'} className={mode === 'cpu' ? 'is-on' : ''} onClick={() => pickMode('cpu')} type="button">vs CPU</button>
        </div>
        <p aria-live="polite" className="fight-score">
          {names[0]} {tally[0]} — {tally[1]} {names[1]}{phase === 'over' ? ' · K.O.' : ''}
        </p>
      </div>
      <div aria-label="Fight arena" className={`fight-stage${gl === 'on' ? ' is-on' : ''}`} ref={stageRef} role="img">
        {gl === 'off' && <p className="fight-nogl">This one needs WebGL. Try a different browser, or hit the soundboard instead (type <kbd>sounds</kbd>).</p>}
        {gl === 'on' && (
          <div aria-hidden="true" className="fight-hud">
            {[0, 1].map((i) => (
              <div className={`fight-side fight-side--${i}`} key={i}>
                <div className="fight-hp"><span ref={ref(`hp${i}`)} /></div>
                <div className="fight-guard"><span ref={ref(`guard${i}`)} /></div>
                <small>{names[i]}</small>
                <strong className="fight-combo" ref={ref(`combo${i}`)} />
              </div>
            ))}
            {phase !== 'fight' && (
              <div className="fight-center">
                {phase === 'over' ? (
                  <>
                    <em>K.O.</em>
                    <small>{names[world.winner] ?? ''} wins · enter for a rematch</small>
                  </>
                ) : (
                  <>
                    <em>press enter</em>
                    <small>{mode === 'cpu' ? 'W A S D move · Q light · E heavy · R block · F dodge' : 'P1: W A S D + Q E R F   ·   P2: arrows + U I O P'}</small>
                  </>
                )}
              </div>
            )}
            {flash && <span className={`fight-flash fight-flash--${flash.by}`} key={flash.id}>{flash.text}</span>}
          </div>
        )}
      </div>
      <dl className="fight-keys">
        <div><dt>{names[0]}</dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>Q</kbd> light · <kbd>E</kbd> heavy · <kbd>R</kbd> block · <kbd>F</kbd> dodge</dd></div>
        {mode === 'pvp' && <div><dt>{names[1]}</dt><dd><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> move · <kbd>U</kbd> light · <kbd>I</kbd> heavy · <kbd>O</kbd> block · <kbd>P</kbd> dodge</dd></div>}
        <div><dt>strings</dt><dd>L L L hook · L L H uppercut (launch) · H H roundhouse (knockdown) · L H sweep (low) · H L throw (flies, beats a block) · press the next one during the swing</dd></div>
        <div><dt>finisher</dt><dd>heavy on a floored or staggered body = the mount · mash light to pound (6 max) · it ends on its own</dd></div>
        <div><dt>both</dt><dd><kbd>Enter</kbd> start / rematch · dodge through a swing to slip it · block eats the thin bar; empty it and you're open</dd></div>
      </dl>
      <p className="fight-touch">Keyboard only. Sorry, phone.</p>
    </section>
  )
}
