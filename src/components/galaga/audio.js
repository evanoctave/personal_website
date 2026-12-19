// The sounds for /galaga ("Deep Dive"), made on the spot with the Web Audio API: bloops, pings and
// rumbles built from oscillators and filtered noise. No files, so nothing to download and nothing to cut.
// Obeys the site-wide mute (fx/sfx.js, the M key). pages/GalagaPage.jsx calls play(name) for the engine's
// events and beam(true/false) while an angler's light is on.
import { isMuted } from '../../fx/sfx.js'

// KNOB: overall loudness of the game's sounds (0–1)
const VOLUME = 0.5

export function createAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return null
  let ac = null
  let out = null
  let hiss = null
  let hum = null

  // browsers only let sound start after a click or a key, so the context is made on first use
  const wake = () => {
    if (!ac) {
      ac = new Ctx()
      const squash = ac.createDynamicsCompressor()
      out = ac.createGain()
      out.gain.value = VOLUME
      out.connect(squash)
      squash.connect(ac.destination)
      // a second of white noise, reused for every splash and boom
      hiss = ac.createBuffer(1, ac.sampleRate, ac.sampleRate)
      const data = hiss.getChannelData(0)
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {})
    return ac
  }

  // one note: a wave sliding from one pitch to another, fading out
  const tone = ({ type = 'sine', from, to = from, t = 0.12, gain = 0.2, at = 0, wobble = 0, rate = 0 }) => {
    const start = ac.currentTime + at
    const osc = ac.createOscillator()
    const amp = ac.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(from, start)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + t)
    if (wobble) {
      const lfo = ac.createOscillator()
      const depth = ac.createGain()
      lfo.frequency.value = rate
      depth.gain.value = wobble
      lfo.connect(depth)
      depth.connect(osc.frequency)
      lfo.start(start)
      lfo.stop(start + t + 0.05)
    }
    amp.gain.setValueAtTime(0.0001, start)
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.006)
    amp.gain.exponentialRampToValueAtTime(0.0001, start + t)
    osc.connect(amp)
    amp.connect(out)
    osc.start(start)
    osc.stop(start + t + 0.05)
  }

  // a burst of noise through a filter that sweeps (a splash, a thump, a roar)
  const burst = ({ from = 2000, to = 200, t = 0.2, gain = 0.3, at = 0, kind = 'lowpass', q = 0.8 }) => {
    const start = ac.currentTime + at
    const src = ac.createBufferSource()
    const filter = ac.createBiquadFilter()
    const amp = ac.createGain()
    src.buffer = hiss
    src.loop = true
    filter.type = kind
    filter.Q.value = q
    filter.frequency.setValueAtTime(from, start)
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, to), start + t)
    amp.gain.setValueAtTime(gain, start)
    amp.gain.exponentialRampToValueAtTime(0.0001, start + t)
    src.connect(filter)
    filter.connect(amp)
    amp.connect(out)
    src.start(start, Math.random() * 0.5)
    src.stop(start + t + 0.05)
  }

  // a little run of notes (Hz), one after another
  const run = (notes, { step = 0.1, len = 0.14, type = 'triangle', gain = 0.16, at = 0 } = {}) => {
    notes.forEach((hz, i) => {
      if (!hz) return
      tone({ type, from: hz, to: hz * 0.995, t: len, gain, at: at + i * step })
      tone({ type: 'sine', from: hz * 2, to: hz * 2, t: len * 0.7, gain: gain * 0.3, at: at + i * step })
    })
  }

  // KNOB: every sound in the game. tweak the numbers, or swap a whole recipe
  const SOUNDS = {
    shoot: () => {
      tone({ type: 'triangle', from: 1500, to: 420, t: 0.09, gain: 0.13 })
      burst({ from: 5000, to: 1500, t: 0.035, gain: 0.05, kind: 'highpass' })
    },
    grunt: () => {
      tone({ from: 620, to: 130, t: 0.16, gain: 0.2 })
      burst({ from: 2600, to: 500, t: 0.1, gain: 0.16, kind: 'bandpass', q: 1.2 })
    },
    mid: () => {
      tone({ type: 'triangle', from: 880, to: 200, t: 0.18, gain: 0.18 })
      tone({ from: 1320, to: 520, t: 0.1, gain: 0.1, at: 0.02 })
      burst({ from: 3200, to: 600, t: 0.12, gain: 0.14, kind: 'bandpass', q: 1.2 })
    },
    boss: () => {
      burst({ from: 1400, to: 60, t: 0.55, gain: 0.5 })
      tone({ from: 190, to: 38, t: 0.5, gain: 0.34 })
      tone({ type: 'square', from: 260, to: 60, t: 0.28, gain: 0.08 })
    },
    bossHit: () => {
      tone({ type: 'square', from: 340, to: 320, t: 0.09, gain: 0.09 })
      tone({ type: 'square', from: 512, to: 490, t: 0.07, gain: 0.06 })
      burst({ from: 4000, to: 2000, t: 0.04, gain: 0.08, kind: 'highpass' })
    },
    dive: () => tone({ from: 980, to: 300, t: 0.5, gain: 0.055, wobble: 60, rate: 17 }),
    enemyShot: () => tone({ type: 'triangle', from: 460, to: 240, t: 0.08, gain: 0.05 }),
    die: () => {
      burst({ from: 2600, to: 40, t: 1.0, gain: 0.6 })
      tone({ type: 'sawtooth', from: 320, to: 28, t: 0.85, gain: 0.2 })
      tone({ from: 110, to: 30, t: 0.9, gain: 0.3, at: 0.05 })
    },
    grabbed: () => tone({ from: 300, to: 1200, t: 0.9, gain: 0.1, wobble: 90, rate: 11 }),
    captured: () => run([523, 440, 349, 262, 208], { step: 0.14, len: 0.2 }),
    captiveLost: () => {
      burst({ from: 1800, to: 80, t: 0.5, gain: 0.4 })
      run([330, 277, 220], { step: 0.12, type: 'sawtooth', gain: 0.07 })
    },
    rescue: () => run([392, 523, 659, 784], { step: 0.09, len: 0.16 }),
    dual: () => run([523, 659, 784, 1047, 1319], { step: 0.075, len: 0.16, gain: 0.18 }),
    turncoat: () => run([220, 208, 196], { step: 0.11, type: 'sawtooth', gain: 0.07 }),
    start: () => run([294, 392, 440, 587, 494, 587, 740, 880], { step: 0.115, len: 0.17, gain: 0.17 }),
    stage: () => run([330, 392, 494, 587], { step: 0.1, len: 0.15 }),
    bonus: () => run([392, 494, 587, 784, 587, 784], { step: 0.09, len: 0.14 }),
    ready: () => run([660, 880], { step: 0.11, len: 0.12, type: 'sine', gain: 0.14 }),
    clear: () => run([587, 740, 880], { step: 0.1, len: 0.18 }),
    extra: () => run([880, 1109, 1319, 1760], { step: 0.065, len: 0.12, type: 'sine', gain: 0.16 }),
    tally: () => run([440, 554, 659], { step: 0.12, len: 0.16 }),
    perfect: () => run([523, 659, 784, 1047, 784, 1047, 1319], { step: 0.1, len: 0.2, gain: 0.2 }),
    over: () => run([392, 330, 262, 196], { step: 0.24, len: 0.34, gain: 0.16 }),
  }

  const beam = (on) => {
    if (!on || isMuted()) {
      if (!hum) return
      const { osc, lfo, amp } = hum
      hum = null
      amp.gain.cancelScheduledValues(ac.currentTime)
      amp.gain.setTargetAtTime(0.0001, ac.currentTime, 0.05)
      osc.stop(ac.currentTime + 0.3)
      lfo.stop(ac.currentTime + 0.3)
      return
    }
    if (hum) return
    wake()
    const osc = ac.createOscillator()
    const lfo = ac.createOscillator()
    const depth = ac.createGain()
    const amp = ac.createGain()
    osc.type = 'triangle'
    osc.frequency.value = 196
    lfo.frequency.value = 7
    depth.gain.value = 46
    amp.gain.value = 0.0001
    amp.gain.setTargetAtTime(0.11, ac.currentTime, 0.12)
    lfo.connect(depth)
    depth.connect(osc.frequency)
    osc.connect(amp)
    amp.connect(out)
    osc.start()
    lfo.start()
    hum = { osc, lfo, amp }
  }

  return {
    // call from a key or tap so the browser lets sound through
    unlock: () => { wake() },
    play: (name) => {
      if (isMuted() || !SOUNDS[name]) return false
      wake()
      SOUNDS[name]()
      return true
    },
    beam,
    dispose: () => {
      if (hum) beam(false)
      const closing = ac
      ac = null
      window.setTimeout(() => closing?.close?.().catch?.(() => {}), 350)
    },
  }
}
