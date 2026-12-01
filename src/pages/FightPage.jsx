// /fight: two fighters in 3D, one keyboard (or one player vs the CPU). SIFU-ish strings — light/heavy
// chains, a throw, dodge with i-frames and dodge counters, a guard that breaks, a ground-and-pound
// finisher, anime impact frames on a string's last hit — on jointed figures. the sounds are thuds, smacks, a throw and a slam cut from a Sleeping Dogs clip (src/fx/sfx.js).
// hidden page: type "fight" anywhere, or `ls -a` + `cd fight`.
// visiting finds the 'fight' egg.
// sim: components/fight/engine.js · cpu: ai.js · 3D: scene.js (lazy, needs WebGL) · styles: .fight in site.css
// design: docs/superpowers/specs/2026-11-29-fight-design.md
import { useEffect, useRef, useState } from 'react'
import { cpuInput } from '../components/fight/ai.js'
import { MAX_GUARD, MAX_HP, canGrab, createWorld, startRound, step } from '../components/fight/engine.js'
import { useFx } from '../fx/FxProvider.jsx'
import { playSfx } from '../fx/sfx.js'

// KNOB: the keys (event.code, so layouts don't matter). P1: left hand moves on W A S D, right hand hits on
// J K L and dodges on space. P2 (two players): arrows to move, , . / to hit, right shift to dodge
export const KEYS = [
  { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', light: 'KeyJ', heavy: 'KeyK', block: 'KeyL', dodge: 'Space' },
  { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', light: 'Comma', heavy: 'Period', block: 'Slash', dodge: 'ShiftRight' },
]
const START_KEY = 'Enter'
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
// KNOB: the page's fonts (Google Fonts), loaded only while /fight is open. the CSS falls back to Impact /
// Trebuchet until they land. --display / --hud in .fight (site.css) name them
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Bangers&family=Chakra+Petch:wght@500;700&display=swap'
// KNOB: below this share of hp the bar goes red and flickers
const LOW_HP = 0.3
// KNOB: what each state reads as under the name (nothing for the ordinary ones)
const STATUS = { hit: 'stunned', stagger: 'GUARD BROKEN', down: 'down', getup: 'getting up', pinned: 'pinned', grab: 'grab', mount: 'on top', pound: 'on top', dodge: 'dodge', block: 'blocking', ko: 'K.O.' }
// KNOB: the prompt when a grab is on (the square button in the clip)
const GRAB_PROMPT = ['K · MOUNT', '. · MOUNT']
// KNOB: what the move is called in the hit flash
const MOVE_TEXT = { jab: 'jab', cross: 'cross', hook: 'HOOK', uppercut: 'UPPERCUT', kick: 'kick', roundhouse: 'ROUNDHOUSE', sweep: 'sweep', throw: 'THROW', pound: 'pound', backfist: 'BACKFIST', spike: 'SPIKE', superman: 'SUPERMAN', knee: 'FLYING KNEE' }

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

  // the arcade fonts, only here
  useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = FONTS_HREF
    document.head.appendChild(link)
    return () => link.remove()
  }, [])

  // keys: capture phase, and claimed so FxProvider's shortcuts (I invert, 1–5, typed words) stay out of the fight
  useEffect(() => {
    const onDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target?.closest?.('input, textarea, select')) return
      const key = event.code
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
      const key = event.code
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
          } else if (event.type === 'impact') {
            // the anime cut: a string's last hit landing mid-combo, or the KO blow
            sceneApi.impact(event.x, event.y, event.z, event.ko)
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
          const hp = `scaleX(${f.hp / MAX_HP})`
          if (h[`hp${i}`]) {
            h[`hp${i}`].style.transform = hp
            h[`hp${i}`].parentElement.dataset.low = f.hp / MAX_HP < LOW_HP && f.hp > 0
          }
          if (h[`trail${i}`]) h[`trail${i}`].style.transform = hp // the red trail lags (CSS transition)
          if (h[`guard${i}`]) h[`guard${i}`].style.transform = `scaleX(${f.guard / MAX_GUARD})`
          if (h[`combo${i}`]) {
            const el = h[`combo${i}`]
            el.textContent = f.combo.hits >= 2 ? `${f.combo.hits} HIT` : ''
            // every new hit pops the counter
            if (f.combo.hits >= 2 && f.combo.hits !== h[`hits${i}`]) {
              el.classList.remove('is-pop')
              void el.offsetWidth
              el.classList.add('is-pop')
            }
            h[`hits${i}`] = f.combo.hits
          }
          if (h[`status${i}`]) h[`status${i}`].textContent = world.phase === 'fight' ? STATUS[f.state] ?? '' : ''
        })
        // the mount prompt for whichever human can grab right now
        if (hud.current.prompt) {
          const [a, b] = world.fighters
          const who = world.phase !== 'fight' ? -1 : canGrab(a, b) ? 0 : modeRef.current === 'pvp' && canGrab(b, a) ? 1 : -1
          hud.current.prompt.textContent = who < 0 ? '' : GRAB_PROMPT[who]
        }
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
        One keyboard, two fighters. <kbd>J</kbd> and <kbd>K</kbd> chain into strings; space dodges
        through swings, and a hit out of the dodge is a counter; a held <kbd>L</kbd> blocks until the
        guard breaks. Kick into a throw; when it says MOUNT, <kbd>K</kbd> climbs on and <kbd>J</kbd>
        pounds. Land a string's last hit and the frame cuts to flat silhouettes. The moves and the thuds
        are modelled on a Sleeping Dogs clip. <kbd>M</kbd> mutes.
      </p>
      <div className="fight-bar">
        <div className="fight-modes" role="group" aria-label="Mode">
          <button aria-pressed={mode === 'pvp'} className={mode === 'pvp' ? 'is-on' : ''} onClick={() => pickMode('pvp')} type="button"><span>2P versus</span></button>
          <button aria-pressed={mode === 'cpu'} className={mode === 'cpu' ? 'is-on' : ''} onClick={() => pickMode('cpu')} type="button"><span>1P vs CPU</span></button>
        </div>
        <p aria-live="polite" className="fight-score">
          <span>{names[0]} <b>{tally[0]}</b> : <b>{tally[1]}</b> {names[1]}{phase === 'over' ? ' · K.O.' : ''}</span>
        </p>
      </div>
      <div aria-label="Fight arena" className={`fight-stage${gl === 'on' ? ' is-on' : ''}`} ref={stageRef} role="img">
        {gl === 'off' && <p className="fight-nogl">This one needs WebGL. Try a different browser, or hit the soundboard instead (type <kbd>sounds</kbd>).</p>}
        {gl === 'on' && (
          <div aria-hidden="true" className="fight-hud">
            {[0, 1].map((i) => (
              <div className={`fight-side fight-side--${i}`} key={i}>
                <div className="fight-hp"><i ref={ref(`trail${i}`)} /><span ref={ref(`hp${i}`)} /></div>
                <div className="fight-guard"><span ref={ref(`guard${i}`)} /></div>
                <small>{names[i]}</small>
                <em className="fight-status" ref={ref(`status${i}`)} />
                <strong className="fight-combo" ref={ref(`combo${i}`)} />
              </div>
            ))}
            {phase !== 'fight' && (
              <div className="fight-center">
                {phase === 'over' ? (
                  <>
                    <em className="fight-ko">K.O.</em>
                    <small>{names[world.winner] ?? ''} wins · enter for a rematch</small>
                  </>
                ) : (
                  <>
                    <em className="fight-start">press start</em>
                    <small>{mode === 'cpu' ? 'enter · W A S D move · J light · K heavy · L block · space dodge' : 'enter   ·   P1: W A S D + J K L space   ·   P2: arrows + , . / right shift'}</small>
                  </>
                )}
              </div>
            )}
            {flash && <span className={`fight-flash fight-flash--${flash.by}`} key={flash.id}>{flash.text}</span>}
            <strong className="fight-prompt" ref={ref('prompt')} />
          </div>
        )}
      </div>
      <dl className="fight-keys">
        <div><dt>{names[0]}</dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> move · <kbd>J</kbd> light · <kbd>K</kbd> heavy · <kbd>L</kbd> block (hold) · <kbd>space</kbd> dodge</dd></div>
        {mode === 'pvp' && <div><dt>{names[1]}</dt><dd><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> move · <kbd>,</kbd> light · <kbd>.</kbd> heavy · <kbd>/</kbd> block (hold) · <kbd>⇧ right</kbd> dodge</dd></div>}
        <div><dt>strings</dt><dd>J J J hook · J J J J spinning backfist · J J K uppercut (launch) · J J K K spike the launched body · K K roundhouse (knockdown) · J K sweep (low) · K J throw (flies, beats a block) · the next press can come any time during the swing or just after</dd></div>
        <div><dt>counters</dt><dd>hit <kbd>J</kbd> or <kbd>K</kbd> during a dodge: <kbd>J</kbd> superman punch (leaps the gap) · <kbd>K</kbd> flying knee (launch) · then <kbd>K</kbd> spikes</dd></div>
        <div><dt>finisher</dt><dd>when it says MOUNT, <kbd>K</kbd> climbs on · mash <kbd>J</kbd> to pound (6 max) · it ends on its own</dd></div>
        <div><dt>reading it</dt><dd>under each name: stunned, GUARD BROKEN, down, pinned · a body flashes when it's hit · the thin bar is guard; block eats it, empty means wide open</dd></div>
        <div><dt>both</dt><dd><kbd>Enter</kbd> start / rematch · dodge through a swing to slip it · block eats the thin bar; empty it and you're open</dd></div>
      </dl>
      <p className="fight-touch">Keyboard only. Sorry, phone.</p>
    </section>
  )
}
