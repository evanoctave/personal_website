// /galaga: "Deep Dive", a Galaga-style shooter with its own cast. jellies, rays and anglers fly in, park
// in a formation and dive at you; an angler's light can take your ship, and shooting that angler mid-dive
// wins it back as a second gun. every fourth stage is a bonus run. keyboard, mouse or touch.
// hidden page: type "galaga" anywhere, or `ls -a` + `cd galaga`. visiting finds the 'galaga' egg.
// sim: components/galaga/engine.js · drawing + particles: render.js · sounds: audio.js (both lazy)
// styles: .galaga in site.css · design: docs/superpowers/specs/2026-12-18-galaga-design.md
import { useEffect, useRef, useState } from 'react'
import { W, createWorld, step } from '../components/galaga/engine.js'
import { prefersReducedMotion, useFx } from '../fx/FxProvider.jsx'
import { isMuted } from '../fx/sfx.js'

// KNOB: the keys (event.code, so layouts don't matter). several keys per action; hold fire to keep shooting
export const KEYS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  fire: ['Space', 'KeyJ', 'KeyZ', 'ArrowUp', 'KeyW'],
  start: ['Enter'],
  pause: ['KeyP'],
}
const CLAIMED = new Set(Object.values(KEYS).flat())
// KNOB: the HUD typeface (Google Fonts), loaded only while this page is open. without it the canvas
// falls back to the site's mono (--galaga-hud in site.css names both)
const FONT_URL = 'https://fonts.googleapis.com/css2?family=Chakra+Petch:ital,wght@0,600;0,700;1,700&display=swap'
// KNOB: localStorage key for the high score — renaming it resets it
const HI_KEY = 'eo-deepdive-hi'
// KNOB: touch steering — how far the ship moves per pixel of finger travel (1 = sticks to the finger)
const DRAG_GAIN = 1.3
// KNOB: the drama. losing a ship runs time at SLOW speed for SLOW_S seconds; an angler's death freezes
// the frame for FREEZE_S. both are skipped for reduced motion
const SLOW = 0.35
const SLOW_S = 0.7
const FREEZE_S = 0.06
// KNOB: which sound (components/galaga/audio.js SOUNDS) each engine event plays
const SOUND_FOR = {
  shoot: 'shoot', bossHit: 'bossHit', dive: 'dive', enemyShot: 'enemyShot', playerDie: 'die', dualLost: 'boss',
  grabbed: 'grabbed', captured: 'captured', captiveLost: 'captiveLost', rescue: 'rescue', dual: 'dual',
  turncoat: 'turncoat', ready: 'ready', clear: 'clear', extra: 'extra', over: 'over',
}

const readHi = () => {
  try {
    return Number(window.localStorage.getItem(HI_KEY)) || 0
  } catch {
    return 0
  }
}
const saveHi = (score) => {
  try {
    window.localStorage.setItem(HI_KEY, String(score))
  } catch {
    // private mode: the score lasts for this visit only
  }
}
const isTouch = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches)

export default function GalagaPage() {
  const { findEgg, mute } = useFx()
  const stageRef = useRef(null)
  const canvasRef = useRef(null)
  const worldRef = useRef(null)
  if (!worldRef.current) worldRef.current = createWorld()
  const held = useRef(new Set())
  const taps = useRef({ fire: false, start: false })
  const drag = useRef(null) // { id, fromX, shipX, x } while a finger or the mouse button is down
  const pausedRef = useRef(false)
  const apiRef = useRef({})
  const [canvasOk, setCanvasOk] = useState('loading') // loading | on | off
  const [paused, setPaused] = useState(false)
  const [muted, setMutedState] = useState(isMuted)
  const [status, setStatus] = useState('Press Enter or tap the screen to start.')
  const [touch] = useState(isTouch)

  useEffect(() => { findEgg('galaga') }, [findEgg])

  useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = FONT_URL
    document.head.appendChild(link)
    return () => link.remove()
  }, [])

  // the site's mute switch (M, the terminal, the button below) silences the game too
  useEffect(() => {
    const onMute = (event) => {
      setMutedState(Boolean(event.detail?.muted))
      if (event.detail?.muted) apiRef.current.audio?.beam(false)
    }
    window.addEventListener('fx:sfx-mute', onMute)
    return () => window.removeEventListener('fx:sfx-mute', onMute)
  }, [])

  const setPause = (value) => {
    const world = worldRef.current
    const next = Boolean(value) && world.phase !== 'title' && world.phase !== 'over'
    pausedRef.current = next
    setPaused(next)
    if (next) apiRef.current.audio?.beam(false)
  }

  // keys: capture phase, and claimed so FxProvider's shortcuts (1–5, typed words, the konami arrows) stay out of the game
  useEffect(() => {
    const onDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.target?.closest?.('input, textarea, select')) return
      // a button or link reached with Tab keeps its own space/enter; one that was only clicked doesn't
      const control = event.target?.closest?.('button, a')
      try {
        if (control?.matches(':focus-visible')) return
      } catch {
        // no :focus-visible in this browser: the game gets the key
      }
      const key = event.code
      if (!CLAIMED.has(key)) return
      event.fxClaimed = true
      event.preventDefault()
      if (event.repeat) return
      apiRef.current.audio?.unlock()
      if (KEYS.pause.includes(key)) {
        setPause(!pausedRef.current)
        return
      }
      if (KEYS.start.includes(key)) {
        if (pausedRef.current) setPause(false)
        else taps.current.start = true
        return
      }
      held.current.add(key)
      if (KEYS.fire.includes(key)) {
        taps.current.fire = true
        // space starts a run too, the way an arcade's fire button would
        if (key === 'Space') taps.current.start = true
      }
    }
    const onUp = (event) => {
      if (CLAIMED.has(event.code)) event.fxClaimed = true
      held.current.delete(event.code)
    }
    const away = () => {
      held.current.clear()
      drag.current = null
      setPause(true)
    }
    const onHide = () => { if (document.hidden) away() }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('blur', away)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('blur', away)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])

  // the canvas + the loop
  useEffect(() => {
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!canvas || !stage || !canvas.getContext('2d')) {
      setCanvasOk('off')
      return undefined
    }
    let live = true
    let frame = 0
    let renderer = null
    let audio = null
    let observer = null
    Promise.all([import('../components/galaga/render.js'), import('../components/galaga/audio.js')]).then(([draw, sound]) => {
      if (!live) return
      const calm = prefersReducedMotion()
      renderer = draw.createRenderer(canvas, { reducedMotion: calm })
      if (!renderer) {
        setCanvasOk('off')
        return
      }
      audio = sound.createAudio()
      apiRef.current = { renderer, audio }
      setCanvasOk('on')
      observer = new ResizeObserver(() => renderer.resize())
      observer.observe(stage)
      // the HUD's typeface, if it has arrived (fonts load only while this page is open)
      document.fonts?.load?.('700 12px "Chakra Petch"').catch(() => {})

      const world = worldRef.current
      const view = { dt: 0, hi: readHi(), paused: false, touch }
      let last = performance.now()
      let slowT = 0
      let freezeT = 0
      const loop = (now) => {
        const real = Math.min(0.05, (now - last) / 1000)
        last = now
        frame = window.requestAnimationFrame(loop)
        view.paused = pausedRef.current
        if (view.paused) {
          view.dt = 0
          renderer.render(world, view)
          return
        }
        slowT = Math.max(0, slowT - real)
        freezeT = Math.max(0, freezeT - real)
        const dt = freezeT > 0 ? 0 : real * (slowT > 0 ? SLOW : 1)
        const keys = held.current
        const pointer = drag.current
        const input = {
          dir: (KEYS.right.some((k) => keys.has(k)) ? 1 : 0) - (KEYS.left.some((k) => keys.has(k)) ? 1 : 0),
          fire: KEYS.fire.some((k) => keys.has(k)) || Boolean(pointer),
          firePressed: taps.current.fire,
          start: taps.current.start,
          targetX: pointer ? pointer.x : null,
        }
        taps.current.fire = false
        taps.current.start = false
        const events = step(world, input, dt)
        for (const event of events) {
          if (event.type === 'kill') {
            audio?.play(event.kind === 'boss' ? 'boss' : event.kind === 'mid' ? 'mid' : 'grunt')
            if (event.kind === 'boss' && !calm) freezeT = FREEZE_S
          } else if (event.type === 'stage') {
            audio?.play(event.challenge ? 'bonus' : event.n === 1 ? 'start' : 'stage')
            setStatus(event.challenge ? `Stage ${event.n}: bonus run.` : `Stage ${event.n}.`)
            if (event.n === 1) stage.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' })
          } else if (event.type === 'results') {
            audio?.play(event.perfect ? 'perfect' : 'tally')
            setStatus(`Bonus run: ${event.hits} of ${event.total} hit. Bonus ${event.bonus}.`)
          } else if (event.type === 'beamStart') {
            audio?.beam(true)
          } else if (event.type === 'beamEnd') {
            audio?.beam(false)
          } else if (SOUND_FOR[event.type]) {
            audio?.play(SOUND_FOR[event.type])
          }
          if (event.type === 'playerDie' && !calm) slowT = SLOW_S
          if (event.type === 'captured') setStatus('Your ship was taken.')
          if (event.type === 'dual') setStatus('Ship rescued. Twin ships.')
          if (event.type === 'over') {
            audio?.beam(false)
            if (world.score > view.hi) {
              view.hi = world.score
              saveHi(world.score)
            }
            setStatus(`Game over. Score ${world.score}, stage ${world.stage}. Press Enter to play again.`)
          }
        }
        renderer.handle(events, world)
        view.dt = dt
        renderer.render(world, view)
      }
      frame = window.requestAnimationFrame(loop)
    }).catch(() => { if (live) setCanvasOk('off') })
    return () => {
      live = false
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      audio?.dispose()
      renderer?.dispose()
      apiRef.current = {}
    }
  }, [touch])

  // pointer: press to start, then drag sideways to steer (the ship follows the drag, not the finger's
  // spot, so a thumb never has to cover it). it fires by itself while the finger is down
  const onPointerDown = (event) => {
    if (event.button > 0) return
    const world = worldRef.current
    apiRef.current.audio?.unlock()
    if (pausedRef.current) {
      setPause(false)
      return
    }
    if (world.phase === 'title' || world.phase === 'over') {
      taps.current.start = true
      return
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    drag.current = { id: event.pointerId, fromX: event.clientX, shipX: world.player.x, x: world.player.x }
    taps.current.fire = true
  }
  const onPointerMove = (event) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const width = event.currentTarget.getBoundingClientRect().width || W
    d.x = Math.max(0, Math.min(W, d.shipX + ((event.clientX - d.fromX) / width) * W * DRAG_GAIN))
  }
  const onPointerUp = (event) => {
    if (drag.current?.id === event.pointerId) drag.current = null
  }

  return (
    <section className="page galaga">
      {/* KNOB: page heading + intro line */}
      <h1>Deep Dive</h1>
      <p className="galaga-intro">
        A shooter from the bottom of the sea, in the Galaga mould. They fly in, line up, then dive.
        An angler&rsquo;s light can take your ship; shoot that angler while it&rsquo;s diving and you get
        the ship back as a second gun. Every fourth stage is a bonus run.
      </p>
      <div className="galaga-bar">
        <p aria-live="polite" className="galaga-status">{status}</p>
        <div className="galaga-buttons">
          <button aria-pressed={paused} onClick={() => setPause(!pausedRef.current)} type="button">{paused ? 'resume' : 'pause'}</button>
          <button aria-pressed={muted} onClick={() => mute()} type="button">{muted ? 'sound off' : 'sound on'}</button>
        </div>
      </div>
      <div
        aria-label="Deep Dive playfield"
        className={`galaga-stage${canvasOk === 'on' ? ' is-on' : ''}`}
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        ref={stageRef}
        role="img"
      >
        <canvas aria-hidden="true" ref={canvasRef} />
        {canvasOk === 'off' && <p className="galaga-nocanvas">This one needs a canvas, and this browser wouldn&rsquo;t give it one. Try another browser, or pick a <kbd>fight</kbd> instead.</p>}
      </div>
      <dl className="galaga-keys">
        <div><dt>steer</dt><dd><kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd></dd></div>
        <div><dt>fire</dt><dd><kbd>space</kbd> (hold it) · also <kbd>J</kbd> <kbd>Z</kbd> <kbd>↑</kbd> · two shots on screen at a time, so aim</dd></div>
        <div><dt>run</dt><dd><kbd>Enter</kbd> start · <kbd>P</kbd> pause · <kbd>M</kbd> mute</dd></div>
        <div><dt>the light</dt><dd>an angler that stops and shines is fishing for you. step out of the cone. if it takes your ship, shoot that angler <em>while it dives</em> to get the ship back and fly two at once. shoot it while it sits and it keeps the ship</dd></div>
        <div><dt>points</dt><dd>anything in the air pays double · a diving angler pays 400, 800 with one escort, 1600 with two · a clean bonus run pays 10,000 · extra ship at 20,000 and 70,000</dd></div>
      </dl>
      <p className="galaga-touch">Drag anywhere on the screen to steer. It fires by itself while your finger is down.</p>
    </section>
  )
}
