// /fight: two stick figures, one keyboard (or one player vs the CPU). SIFU-ish combos; every landed
// hit plays a random meme sound from the soundboard (src/fx/sfx.js), and when a combo ends a Fortnite
// flint-knock or heavy sniper shot plays with the horse whinny. hidden page: type "fight" anywhere, or
// `ls -a` + `cd fight` in the terminal. visiting finds the 'fight' egg.
// sim: components/fight/engine.js · cpu: ai.js · canvas: draw.js · styles: .fight in site.css
// design: docs/superpowers/specs/2026-11-29-fight-design.md
import { useEffect, useRef, useState } from 'react'
import { cpuInput } from '../components/fight/ai.js'
import { SPARK_S, draw, readTheme } from '../components/fight/draw.js'
import { HEIGHT, WIDTH, createWorld, startRound, step } from '../components/fight/engine.js'
import { useFx } from '../fx/FxProvider.jsx'
import { playSfx } from '../fx/sfx.js'

// KNOB: the keys. event.key values (lowercase for letters). P1 left hand, P2 right hand
export const KEYS = [
  { left: 'a', right: 'd', block: 's', jab: 'q', hook: 'w', uppercut: 'e', kick: 'r' },
  { left: 'arrowleft', right: 'arrowright', block: 'arrowdown', jab: 'u', hook: 'i', uppercut: 'o', kick: 'p' },
]
const START_KEY = 'enter'
const CLAIMED = new Set([START_KEY, ...KEYS.flatMap((map) => Object.values(map))])

// KNOB: the sounds. a landed hit picks one of HIT_SOUNDS at random; a block plays BLOCK_SOUND; a combo
// ending plays one of FINISHERS plus FINISHER_EXTRA; a KO plays KO_SOUND
const HIT_SOUNDS = ['boom', 'pipe', 'bruh', 'oof', 'augh', 'fahh', 'bong', 'fart', 'grenade', 'sus', 'eating', 'boowomp', 'wilhelm', 'yippee', 'xperror', 'sigma', 'fortnite']
const BLOCK_SOUND = 'boowomp'
const FINISHERS = ['flintknock', 'heavysniper']
const FINISHER_EXTRA = 'horse'
const KO_SOUND = 'ohno'
// KNOB: what the pop over a hit says, per move
const HIT_TEXT = { jab: 'jab', hook: 'HOOK', uppercut: 'UPPER', kick: 'KICK' }
// KNOB: the names over the hp bars
const NAMES = { pvp: ['P1', 'P2'], cpu: ['YOU', 'CPU'] }

const random = (list) => list[Math.floor(Math.random() * list.length)]

export default function FightPage() {
  const { findEgg, toast } = useFx()
  const canvasRef = useRef(null)
  const worldRef = useRef(null)
  const held = useRef(new Set())
  const queued = useRef([null, null])
  const sparks = useRef([])
  const modeRef = useRef('pvp')
  const [mode, setMode] = useState('pvp') // pvp | cpu
  const [phase, setPhase] = useState('ready')
  const [tally, setTally] = useState([0, 0])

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
        if (world && world.phase !== 'fight') {
          startRound(world)
          sparks.current = []
          setPhase('fight')
        }
        return
      }
      held.current.add(key)
      KEYS.forEach((map, i) => {
        for (const move of ['jab', 'hook', 'uppercut', 'kick']) if (map[move] === key) queued.current[i] = move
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

  // the loop
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext?.('2d')
    const world = createWorld()
    worldRef.current = world
    if (!ctx) return undefined

    let theme = readTheme()
    const themeWatch = new MutationObserver(() => { theme = readTheme() })
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-fx-inverted'] })

    // crisp on retina: the canvas is WIDTH×HEIGHT logical px, scaled to fit its box by CSS
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = WIDTH * dpr
    canvas.height = HEIGHT * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const inputFor = (i) => {
      const map = KEYS[i]
      const keys = held.current
      return { left: keys.has(map.left), right: keys.has(map.right), block: keys.has(map.block), attack: queued.current[i] }
    }

    let last = performance.now()
    let frame = 0
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const inputs = [inputFor(0), modeRef.current === 'cpu' ? cpuInput(world, 1, dt) : inputFor(1)]
      queued.current = [null, null]
      const events = step(world, inputs, dt)
      for (const event of events) {
        if (event.type === 'hit') {
          const target = world.fighters[1 - event.by]
          const strike = target.points.head
          playSfx(event.blocked ? BLOCK_SOUND : random(HIT_SOUNDS))
          sparks.current.push({ x: strike.x, y: strike.y, age: 0, text: event.blocked ? 'block' : HIT_TEXT[event.move] })
        } else if (event.type === 'comboEnd') {
          playSfx(random(FINISHERS))
          playSfx(FINISHER_EXTRA)
        } else if (event.type === 'ko') {
          playSfx(KO_SOUND)
          setPhase('over')
          setTally((t) => { const next = [...t]; next[1 - event.who] += 1; return next })
        }
      }
      sparks.current = sparks.current.filter((s) => (s.age += dt) < SPARK_S)
      const names = NAMES[modeRef.current]
      draw(ctx, world, theme, {
        sparks: sparks.current,
        names,
        // KNOB: the text before the first round, and the key hint under it
        readyText: 'press enter',
        hint: modeRef.current === 'cpu' ? 'A D move · S block · Q W E R hit' : 'P1: A D S + Q W E R   ·   P2: ← → ↓ + U I O P',
      })
      frame = window.requestAnimationFrame(loop)
    }
    frame = window.requestAnimationFrame(loop)
    return () => {
      window.cancelAnimationFrame(frame)
      themeWatch.disconnect()
    }
  }, [])

  const pickMode = (next) => {
    setMode(next)
    const world = worldRef.current
    if (world && world.phase === 'fight') {
      // switching mid-round restarts it
      startRound(world)
      sparks.current = []
    }
    setTally([0, 0])
    // KNOB: toast when switching modes
    toast(next === 'cpu' ? 'vs CPU. it hits back.' : 'two players, one keyboard.')
  }

  const names = NAMES[mode]

  return (
    <section className="page fight">
      {/* KNOB: page heading + intro line */}
      <h1>1v1</h1>
      <p className="fight-intro">
        Stick figures, one keyboard. Every hit plays something from the soundboard; finish a combo and
        it's a flint-knock or a heavy sniper, plus the horse. Type <kbd>M</kbd> if the noise gets old.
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
      <div className="fight-stage">
        <canvas aria-label="Stick figure fight" ref={canvasRef} role="img" />
      </div>
      <dl className="fight-keys">
        <div><dt>{names[0]}</dt><dd><kbd>A</kbd><kbd>D</kbd> move · <kbd>S</kbd> block · <kbd>Q</kbd> jab · <kbd>W</kbd> hook · <kbd>E</kbd> uppercut · <kbd>R</kbd> kick</dd></div>
        {mode === 'pvp' && <div><dt>{names[1]}</dt><dd><kbd>←</kbd><kbd>→</kbd> move · <kbd>↓</kbd> block · <kbd>U</kbd> jab · <kbd>I</kbd> hook · <kbd>O</kbd> uppercut · <kbd>P</kbd> kick</dd></div>}
        <div><dt>both</dt><dd><kbd>Enter</kbd> start / rematch · chain moves in the recovery for combos · blocking takes a fifth</dd></div>
      </dl>
      <p className="fight-touch">Keyboard only. Sorry, phone.</p>
    </section>
  )
}
