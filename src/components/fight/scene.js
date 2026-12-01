// scene.js: the 3D half of /fight. two jointed capsule figures on a round mat, a third-person camera that
// frames both (SIFU-ish: low, close, swings round as they circle), keyframed poses per move, hit
// bursts, camera shake. FightPage.jsx loads this lazily so three.js only downloads on /fight, and only
// with WebGL. the sim is engine.js; this file only looks at the world, never changes it.
import {
  AdditiveBlending, BufferGeometry, CapsuleGeometry, CircleGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute,
  Fog, Group, HemisphereLight, Line, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PCFSoftShadowMap, PerspectiveCamera, RingGeometry, Scene, SphereGeometry, Vector3, WebGLRenderer,
} from 'three'
import { ARENA_R, animOf } from './engine.js'

// KNOB: camera — field of view, how far it sits for a given gap between fighters, height, how fast it follows
const FOV = 40
const CAM = { base: 3.4, perGap: 0.95, min: 3.8, max: 8.5, height: 1.45, rise: 0.16, follow: 4.5 }
// KNOB: the camera in the mount — how far out, how high, where on the pinned body it looks (m)
const CAM_MOUNT = { dist: 2.3, height: 1.9, lookY: 0.3 }
// KNOB: how fast joints ease toward the pose they want (1/s). higher = snappier, lower = floatier
const JOINT_RATE = 26
// KNOB: figure proportions (m)
const BODY = { hip: 0.95, spine: 0.3, chest: 0.3, head: 0.12, upperArm: 0.28, forearm: 0.26, thigh: 0.44, shin: 0.44, limbR: 0.05 }
// KNOB: how long a hit burst lives (s) and how big it grows (m)
const BURST_S = 0.32
const BURST_R = 0.5
// KNOB: impact frames — the anime cut on a string's last hit: the frame inverts to black silhouettes on a
// white (fg) ground with speed lines converging on the hit. s = how long (s); beats = when it's inverted
// (s from the start, [on, off]); zoom = how far the camera punches in (fov scale); lines = wedge count,
// near/far = where they start and end (m), width = how fat the far end is (m). ko stretches it all
const IMPACT = { s: 0.18, beats: [[0, 0.07], [0.09, 0.16]], zoom: 0.84, lines: 34, near: 0.3, far: [1.4, 3.2], width: [0.04, 0.14], koScale: 1.8 }
const TAU = Math.PI * 2

const cssColor = (el, name, fallback) =>
  toHex((typeof getComputedStyle === 'function' && getComputedStyle(el).getPropertyValue(name).trim()) || fallback)

// the colours come off the element the scene lives in, so the page can re-point the site's tokens for the
// arena alone (.fight in site.css). p1/p2 colour the two figures (fall back to fg / muted)
// three's Color only parses hex / rgb / hsl / names; oklch() and friends get painted onto a 1px canvas and
// read back as rgb
let swatch = null
const toHex = (color) => {
  if (/^#/.test(color) || !/[(]/.test(color)) return color
  try {
    swatch ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    swatch.clearRect(0, 0, 1, 1)
    swatch.fillStyle = color
    swatch.fillRect(0, 0, 1, 1)
    const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data
    return `rgb(${r}, ${g}, ${b})`
  } catch {
    return color
  }
}
export const readTheme = (el = document.documentElement) => {
  const fg = cssColor(el, '--fg', '#e8e6e1')
  const muted = cssColor(el, '--muted', '#8a8884')
  return {
    fg,
    bg: cssColor(el, '--bg', '#0d0d0d'),
    muted,
    line: cssColor(el, '--line', '#2a2a2a'),
    ph: cssColor(el, '--ph', '#1a1a1a'),
    p1: cssColor(el, '--fight-p1', fg),
    p2: cssColor(el, '--fight-p2', muted),
  }
}

// ---------- poses ----------
// a pose is a flat set of joint angles (radians). a fighter faces +x in its own space, y is up, +z is its
// left. for arms/legs: swing = forward, out = away from the body, elbow/knee = bend. lean = forward
// tilt of that body part, twist = turn about the spine. y = hip height offset (crouch < 0)
const REST = {
  y: 0, lean: 0, twist: 0, roll: 0, chestLean: 0, chestTwist: 0, headNod: 0, headTurn: 0,
  lSwing: 0, lOut: 0.08, lElbow: 0.2, rSwing: 0, rOut: 0.08, rElbow: 0.2,
  lLegSwing: 0, lLegOut: 0.04, lKnee: 0.05, rLegSwing: 0, rLegOut: 0.04, rKnee: 0.05,
  lying: 0, // 0 standing … 1 flat on the back
}
const P = (over) => ({ ...REST, ...over })

// KNOB: the stance everything comes back to. modelled on Wei Shen's: low, knees bent, open hands out
// front at chest height, left foot forward
const IDLE = P({
  y: -0.12, lean: 0.22, twist: 0.4, chestTwist: 0.1, headNod: 0.08,
  lSwing: 1.1, lOut: 0.25, lElbow: 1.7, rSwing: 0.8, rOut: 0.25, rElbow: 2.0,
  lLegSwing: 0.45, lLegOut: 0.12, lKnee: 0.6, rLegSwing: -0.3, rLegOut: 0.12, rKnee: 0.5,
})
const BLOCK = P({ ...IDLE, y: -0.16, lean: 0.3, lSwing: 1.4, lOut: 0.05, lElbow: 2.5, rSwing: 1.25, rOut: 0.1, rElbow: 2.6, headNod: 0.3 })
const CROUCH = P({ ...IDLE, y: -0.42, lean: 0.9, lKnee: 1.7, rKnee: 1.7, lLegSwing: 0.9, rLegSwing: 0.6, lSwing: 0.4, rSwing: 0.4, lElbow: 2.6, rElbow: 2.6, headNod: 0.4 })
const LYING = P({ y: -0.78, lying: 1, lSwing: 0.4, rSwing: 0.4, lOut: 0.5, rOut: 0.5, lElbow: 0.4, rElbow: 0.4, lLegSwing: 0.15, rLegSwing: 0.1, lKnee: 0.3, rKnee: 0.2, headNod: -0.3 })
// KNOB: on the back with the arms up guarding the face (pinned), and kneeling astride someone (the mount)
const PINNED = P({ ...LYING, lSwing: 1.3, rSwing: 1.1, lOut: 0.3, rOut: 0.35, lElbow: 1.5, rElbow: 1.7, lKnee: 0.8, rKnee: 0.5, lLegSwing: 0.4, rLegSwing: 0.2, headNod: -0.1 })
const MOUNT = P({ y: -0.44, lean: 0.45, lLegSwing: 0.1, rLegSwing: 0.1, lLegOut: 0.6, rLegOut: 0.6, lKnee: 1.6, rKnee: 1.6, lSwing: 0.9, rSwing: 0.9, lElbow: 1.9, rElbow: 1.9, headNod: 0.45 })
// a stumble: the frame before a standing fall
const STUMBLE = P({ ...IDLE, lean: -0.55, chestLean: -0.3, headNod: -0.5, y: -0.18, lSwing: 0.2, rSwing: 0.0, lOut: 0.9, rOut: 0.9, lElbow: 0.7, rElbow: 0.7, lLegSwing: 0.9, rLegSwing: -0.3, lKnee: 0.5, rKnee: 0.9 })

// KNOB: the moves' key poses. each attack is a list of [at, pose] with `at` in 0–1 of the move; W/A mark
// the end of the windup and of the active window (filled in from the engine's phases). the frame after
// A is the follow-through: the swing carries past the target before the stance comes back. a numbered frame
// before W must sit below W's fraction (windup / move length) or the sampler skips the windup pose
const W = 'windup'
const A = 'active'
const ATTACKS = {
  jab: [
    [0, IDLE],
    [W, P({ ...IDLE, twist: 0.6, chestTwist: 0.3, lSwing: 0.8, lElbow: 2.2, lean: 0.15 })],
    [A, P({ ...IDLE, twist: -0.3, chestTwist: -0.5, lean: 0.3, lSwing: 1.6, lOut: 0.02, lElbow: 0.05, rSwing: 0.7, rElbow: 2.5, headNod: 0.15, lLegSwing: 0.6, lKnee: 0.7 })],
    [0.7, P({ ...IDLE, twist: -0.1, chestTwist: -0.3, lean: 0.28, lSwing: 1.45, lElbow: 0.5, lOut: 0.1 })],
    [1, IDLE],
  ],
  cross: [
    [0, IDLE],
    [W, P({ ...IDLE, twist: 0.8, chestTwist: 0.45, rSwing: 0.4, rElbow: 2.5, lean: 0.15, rKnee: 0.7 })],
    [A, P({ ...IDLE, twist: -0.7, chestTwist: -0.8, lean: 0.35, rSwing: 1.62, rOut: 0.02, rElbow: 0.05, lSwing: 1.1, lElbow: 2.5, rLegSwing: -0.6, rKnee: 0.15, headNod: 0.2 })],
    [0.7, P({ ...IDLE, twist: -0.5, chestTwist: -0.5, lean: 0.3, rSwing: 1.4, rElbow: 0.6, rOut: 0.15, rLegSwing: -0.5 })],
    [1, IDLE],
  ],
  hook: [
    [0, IDLE],
    [W, P({ ...IDLE, twist: 1.1, chestTwist: 0.7, rSwing: 0.9, rOut: 1.3, rElbow: 1.6, lean: 0.2, y: -0.18, rKnee: 0.8 })],
    [A, P({ ...IDLE, twist: -1.0, chestTwist: -1.0, lean: 0.25, rSwing: 1.45, rOut: 1.35, rElbow: 1.5, lSwing: 1.0, lElbow: 2.4, rLegSwing: -0.5, headNod: 0.2 })],
    [0.7, P({ ...IDLE, twist: -1.2, chestTwist: -0.8, lean: 0.2, rSwing: 1.3, rOut: 0.9, rElbow: 1.8, rLegSwing: -0.4 })],
    [1, IDLE],
  ],
  uppercut: [
    [0, IDLE],
    [W, P({ ...IDLE, y: -0.32, lean: 0.6, twist: 0.6, chestTwist: 0.3, rSwing: -0.3, rElbow: 1.4, lKnee: 1.1, rKnee: 1.0, lLegSwing: 0.6 })],
    [A, P({ ...IDLE, y: 0.06, lean: -0.25, twist: -0.6, chestTwist: -0.6, rSwing: 2.4, rOut: 0.1, rElbow: 1.7, lSwing: 1.1, lElbow: 2.4, rLegSwing: -0.6, lKnee: 0.1, headNod: -0.2 })],
    [0.7, P({ ...IDLE, y: 0.0, lean: -0.1, twist: -0.4, rSwing: 2.6, rElbow: 1.4, rOut: 0.2, lKnee: 0.3 })],
    [1, IDLE],
  ],
  kick: [
    [0, IDLE],
    [W, P({ ...IDLE, lean: -0.05, twist: 0.4, rLegSwing: 1.3, rKnee: 2.2, lKnee: 0.3, y: -0.06, lSwing: 1.0, rSwing: 0.2, rOut: 0.8 })],
    [A, P({ ...IDLE, lean: -0.45, twist: 0.1, rLegSwing: 1.75, rKnee: 0.05, rLegOut: 0.05, lKnee: 0.2, y: 0.02, lSwing: 1.1, lElbow: 1.9, rSwing: -0.6, rOut: 0.9, rElbow: 0.6, headNod: 0.1 })],
    [0.7, P({ ...IDLE, lean: -0.2, rLegSwing: 1.1, rKnee: 1.6, y: -0.05, rSwing: -0.3, rOut: 0.7 })],
    [1, IDLE],
  ],
  roundhouse: [
    [0, IDLE],
    [W, P({ ...IDLE, twist: 1.4, chestTwist: 0.5, lean: 0.15, rLegSwing: 0.7, rLegOut: 1.0, rKnee: 2.0, lKnee: 0.5, rSwing: 0.4, rOut: 1.2, lSwing: 1.3 })],
    [A, P({ ...IDLE, twist: -1.3, chestTwist: -0.5, lean: -0.5, roll: 0.5, rLegSwing: 1.5, rLegOut: 1.3, rKnee: 0.1, lKnee: 0.3, rSwing: -0.8, rOut: 1.3, rElbow: 0.5, lSwing: 1.2, lOut: 0.6, lElbow: 1.0 })],
    [0.7, P({ ...IDLE, twist: -1.8, chestTwist: -0.3, lean: -0.3, roll: 0.3, rLegSwing: 0.6, rLegOut: 1.1, rKnee: 1.2, lKnee: 0.4, rSwing: -0.4, rOut: 1.0 })],
    [1, IDLE],
  ],
  sweep: [
    [0, IDLE],
    [W, P({ ...CROUCH, twist: 1.0, rLegSwing: -0.3, rKnee: 0.3, lKnee: 2.0, lLegSwing: 1.4, y: -0.55 })],
    [A, P({ ...CROUCH, twist: -1.3, chestTwist: -0.4, rLegSwing: 1.3, rLegOut: 0.9, rKnee: 0.1, lKnee: 2.1, lLegSwing: 1.4, y: -0.58, lSwing: -0.6, lElbow: 0.4, rSwing: 0.6, rElbow: 1.0 })],
    [1, IDLE],
  ],
  // the throw as in the clip: both hands to the collar, pull the head down, whip them across the body and
  // let go with the lead arm carried high
  throw: [
    [0, IDLE],
    [0.14, P({ ...IDLE, lean: 0.35, twist: 0.2, lSwing: 1.55, rSwing: 1.55, lOut: 0.25, rOut: 0.25, lElbow: 0.25, rElbow: 0.25, y: -0.1, lLegSwing: 0.6 })],
    [W, P({ ...IDLE, lean: 0.75, twist: 0.5, chestTwist: 0.2, lSwing: 0.7, rSwing: 0.7, lOut: 0.2, rOut: 0.2, lElbow: 0.9, rElbow: 0.9, y: -0.26, lKnee: 1.1, rKnee: 0.9, headNod: 0.5 })],
    [A, P({ ...IDLE, lean: 0.4, twist: -1.0, chestTwist: -0.7, roll: 0.25, lSwing: 0.9, rSwing: 0.5, lOut: 1.0, rOut: 0.4, lElbow: 0.5, rElbow: 0.5, y: -0.2, lKnee: 0.9, rKnee: 0.7, rLegSwing: -0.6 })],
    [0.62, P({ ...IDLE, lean: 0.05, twist: -1.5, chestTwist: -0.8, roll: 0.4, lSwing: 2.5, rSwing: 0.3, lOut: 0.6, rOut: 0.3, lElbow: 0.3, rElbow: 1.2, y: -0.12, rLegSwing: -0.6, lKnee: 0.5 })],
    [1, IDLE],
  ],
  // the spinning backfist: coil, then one full turn — back to them halfway, the arm whipping round level
  // at the end — and the stance comes back a whole turn on (twist wraps in the renderer)
  backfist: [
    [0, IDLE],
    [0.1, P({ ...IDLE, twist: 1.1, chestTwist: 0.4, lean: 0.2, y: -0.2, rSwing: 0.2, rOut: 0.6, rElbow: 1.6, lSwing: 1.2, rKnee: 0.8, lKnee: 0.8 })],
    [0.2, P({ ...IDLE, twist: IDLE.twist - 2.6, chestTwist: 0.2, lean: 0.1, roll: 0.2, y: -0.16, rSwing: 0.5, rOut: 1.45, rElbow: 0.9, lSwing: 0.9, lOut: 0.9, lElbow: 1.6, rLegSwing: -0.4, lLegSwing: 0.7, rKnee: 0.5 })],
    [W, P({ ...IDLE, twist: IDLE.twist - 4.9, chestTwist: -0.1, lean: 0.2, roll: 0.05, y: -0.14, rSwing: 0.9, rOut: 1.5, rElbow: 0.4, lSwing: 1.0, lOut: 0.5, lElbow: 2.0, rLegSwing: -0.5, lLegSwing: 0.6, rKnee: 0.5 })],
    [A, P({ ...IDLE, twist: IDLE.twist - TAU - 0.5, chestTwist: -0.6, lean: 0.3, roll: -0.1, y: -0.14, rSwing: 1.5, rOut: 1.55, rElbow: 0.1, lSwing: 1.1, lElbow: 2.3, rLegSwing: -0.6, lLegSwing: 0.6, headNod: 0.15 })],
    [0.72, P({ ...IDLE, twist: IDLE.twist - TAU - 0.8, chestTwist: -0.4, lean: 0.2, y: -0.16, rSwing: 1.3, rOut: 1.0, rElbow: 1.0, rLegSwing: -0.5 })],
    [1, P({ ...IDLE, twist: IDLE.twist - TAU })],
  ],
  // the spike: an axe kick — the leg swings straight up past the head, then chops down through the body
  spike: [
    [0, IDLE],
    [W, P({ ...IDLE, lean: -0.5, chestLean: -0.2, twist: 0.3, y: 0.02, rLegSwing: 2.7, rKnee: 0.15, rLegOut: 0.1, lKnee: 0.25, lLegSwing: 0.1, lSwing: 1.4, lElbow: 1.6, rSwing: 2.2, rOut: 0.5, rElbow: 0.6, headNod: -0.3 })],
    [A, P({ ...IDLE, lean: 0.6, chestLean: 0.3, twist: -0.3, y: -0.2, rLegSwing: 0.9, rKnee: 0.05, rLegOut: 0.05, lKnee: 0.7, lLegSwing: 0.3, lSwing: 0.3, lElbow: 1.5, rSwing: -0.9, rOut: 0.5, rElbow: 0.4, headNod: 0.6 })],
    [0.7, P({ ...IDLE, lean: 0.7, chestLean: 0.2, y: -0.28, rLegSwing: 0.2, rKnee: 0.3, lKnee: 0.9, lLegSwing: 0.4, rSwing: -0.6, lSwing: 0.2, headNod: 0.6 })],
    [1, IDLE],
  ],
  // the superman punch: crouch and load the arm, then both feet leave the floor — legs trailing, body
  // stretched out over the gap — and the overhand lands as the feet come back down
  superman: [
    [0, IDLE],
    [0.11, P({ ...IDLE, y: -0.34, lean: 0.55, twist: 0.7, chestTwist: 0.4, rSwing: -0.6, rElbow: 1.0, rOut: 0.4, lSwing: 0.9, lElbow: 1.9, lKnee: 1.4, rKnee: 1.3, lLegSwing: 0.9, rLegSwing: 0.4, headNod: 0.3 })],
    [W, P({ ...IDLE, y: 0.36, lean: 0.65, twist: 0.5, chestTwist: 0.3, rSwing: 2.9, rElbow: 1.2, rOut: 0.45, lSwing: 1.6, lElbow: 1.2, lOut: 0.3, lLegSwing: -0.9, rLegSwing: -1.2, lKnee: 1.3, rKnee: 1.0, headNod: -0.1 })],
    [A, P({ ...IDLE, y: 0.18, lean: 0.75, twist: -0.6, chestTwist: -0.7, rSwing: 1.5, rElbow: 0.05, rOut: 0.05, lSwing: 1.0, lElbow: 2.2, lLegSwing: -0.3, rLegSwing: -0.8, lKnee: 1.0, rKnee: 1.2, headNod: 0.3 })],
    [0.72, P({ ...IDLE, y: -0.3, lean: 0.5, twist: -0.4, chestTwist: -0.3, rSwing: 1.0, rElbow: 0.9, lKnee: 1.4, rKnee: 1.2, lLegSwing: 0.7, rLegSwing: -0.2, headNod: 0.4 })],
    [1, IDLE],
  ],
  // the flying knee: dip, spring up with the knee driven high, both hands dragging the head down onto it
  knee: [
    [0, IDLE],
    [0.1, P({ ...IDLE, y: -0.3, lean: 0.35, lKnee: 1.3, rKnee: 1.2, lLegSwing: 0.7, rLegSwing: 0.2, lSwing: 1.5, rSwing: 1.5, lElbow: 0.6, rElbow: 0.6, lOut: 0.2, rOut: 0.2 })],
    [W, P({ ...IDLE, y: 0.42, lean: 0.1, chestLean: 0.1, twist: 0.2, rLegSwing: 1.9, rKnee: 2.5, rLegOut: 0.1, lLegSwing: -0.7, lKnee: 0.9, lSwing: 1.4, rSwing: 1.4, lElbow: 1.3, rElbow: 1.3, lOut: 0.15, rOut: 0.15, headNod: -0.1 })],
    [A, P({ ...IDLE, y: 0.3, lean: 0.4, chestLean: 0.3, twist: -0.1, rLegSwing: 2.1, rKnee: 2.6, rLegOut: 0.05, lLegSwing: -0.6, lKnee: 1.0, lSwing: 0.6, rSwing: 0.6, lElbow: 1.9, rElbow: 1.9, lOut: 0.1, rOut: 0.1, headNod: 0.5 })],
    [0.72, P({ ...IDLE, y: -0.22, lean: 0.4, rLegSwing: 0.5, rKnee: 1.2, lKnee: 1.2, lLegSwing: 0.6, lSwing: 0.9, rSwing: 0.9, lElbow: 1.8, rElbow: 1.8, headNod: 0.4 })],
    [1, IDLE],
  ],
}

// KNOB: the rest of the animations, as [at, pose] lists over their own 0–1 (clips without a length,
// like pinned/mount/ko, run over seconds)
const CLIPS = {
  blockhit: [[0, BLOCK], [0.3, P({ ...BLOCK, lean: 0.0, y: -0.2, headNod: 0.4, lSwing: 1.5, rSwing: 1.35 })], [1, BLOCK]],
  hit_light: [[0, IDLE], [0.22, P({ ...IDLE, chestLean: -0.45, headNod: -0.55, twist: 0.7, lSwing: 0.5, rSwing: 0.3, lElbow: 1.6, rElbow: 1.8, y: -0.16 })], [0.6, P({ ...IDLE, chestLean: -0.15, headNod: -0.2, twist: 0.5 })], [1, IDLE]],
  hit_heavy: [[0, IDLE], [0.28, P({ ...IDLE, lean: -0.35, chestLean: -0.6, headNod: -0.7, twist: -0.5, lSwing: 0.2, rSwing: -0.2, lOut: 0.7, rOut: 0.7, lElbow: 1.0, rElbow: 1.0, lKnee: 0.8, rKnee: 0.7, y: -0.2 })], [0.65, P({ ...IDLE, lean: -0.1, chestLean: -0.2, headNod: -0.25, y: -0.16, lKnee: 0.7, rKnee: 0.6 })], [1, IDLE]],
  hit_knockback: [[0, IDLE], [0.3, STUMBLE], [0.75, P({ ...IDLE, lean: -0.35, lOut: 0.6, rOut: 0.6, lElbow: 1.2, rElbow: 1.2, y: -0.2, lKnee: 0.9, rKnee: 0.9 })], [1, IDLE]],
  // spun out: the head whips round first, the whole body follows through a full turn, arms flung wide,
  // reeling with the back to them, and comes round the long way to face up again
  hit_spinout: [
    [0, IDLE],
    [0.12, P({ ...IDLE, twist: IDLE.twist + 1.0, chestTwist: 0.6, headTurn: 0.8, chestLean: -0.3, lSwing: 0.6, rSwing: 0.4, lOut: 0.9, rOut: 0.7, lElbow: 0.9, rElbow: 1.1, y: -0.14 })],
    [0.4, P({ ...IDLE, twist: IDLE.twist + 3.4, chestTwist: 0.2, roll: 0.25, lean: -0.3, headNod: -0.3, lSwing: 0.2, rSwing: 0.1, lOut: 1.3, rOut: 1.2, lElbow: 0.5, rElbow: 0.5, lLegSwing: 0.6, rLegSwing: -0.4, lKnee: 0.5, rKnee: 0.9, y: -0.2 })],
    [0.7, P({ ...IDLE, twist: IDLE.twist + 5.4, roll: -0.2, lean: 0.25, headNod: 0.3, lSwing: 0.4, rSwing: 0.3, lOut: 0.8, rOut: 0.9, lElbow: 0.8, rElbow: 0.8, lKnee: 1.0, rKnee: 0.7, lLegSwing: 0.2, rLegSwing: 0.3, y: -0.26 })],
    [1, P({ ...IDLE, twist: IDLE.twist + TAU, lean: 0.15, y: -0.18, lKnee: 0.8, rKnee: 0.7 })],
  ],
  // spiked: folded in half by the heel, then driven flat onto the back with a bounce
  hit_slam: [
    [0, IDLE],
    [0.3, P({ ...IDLE, lean: 1.25, chestLean: 0.3, headNod: 0.7, lSwing: 0.2, rSwing: 0.2, lOut: 0.5, rOut: 0.5, lElbow: 0.5, rElbow: 0.5, lKnee: 1.4, rKnee: 1.4, lLegSwing: 0.9, rLegSwing: 0.7, y: -0.42 })],
    [0.6, P({ ...LYING, y: -0.86, lSwing: 0.9, rSwing: 0.9, lOut: 0.9, rOut: 0.9, lLegSwing: 0.5, rLegSwing: 0.4, lKnee: 0.6, rKnee: 0.5 })],
    [0.78, P({ ...LYING, y: -0.7 })],
    [1, LYING],
  ],
  hit_launch: [[0, IDLE], [0.35, P({ ...REST, lean: -1.1, chestLean: -0.4, headNod: -0.6, lSwing: 1.4, rSwing: 1.2, lOut: 1.2, rOut: 1.1, lElbow: 1.0, rElbow: 1.0, lLegSwing: 1.1, rLegSwing: 1.3, lKnee: 1.3, rKnee: 1.0 })], [1, P({ ...LYING, y: -0.6, lying: 0.85 })]],
  // thrown: folded double by the collar, then spinning through the air legs-up, then flat
  hit_fling: [
    [0, IDLE],
    [0.12, P({ ...IDLE, lean: 1.3, headNod: 0.6, lSwing: 0.3, rSwing: 0.3, lOut: 0.4, rOut: 0.4, lElbow: 0.6, rElbow: 0.6, lKnee: 0.9, rKnee: 0.9, y: -0.3 })],
    [0.45, P({ ...REST, lying: 0.55, lean: -0.6, chestLean: -0.3, headNod: -0.6, lSwing: 1.9, rSwing: 1.7, lOut: 1.1, rOut: 1.1, lElbow: 0.5, rElbow: 0.5, lLegSwing: 2.3, rLegSwing: 2.0, lKnee: 0.6, rKnee: 0.9, y: -0.2 })],
    [0.8, P({ ...LYING, y: -0.7, lying: 0.95, lLegSwing: 0.6, rLegSwing: 0.4, lKnee: 0.9, rKnee: 0.6 })],
    [1, LYING],
  ],
  // a standing fall: stumble, go over backwards, bounce; and the same without the stumble when the body
  // is already on the floor (a landing, the end of a mount)
  down: [[0, STUMBLE], [0.3, P({ ...LYING, y: -0.55, lying: 0.8, lSwing: 1.0, rSwing: 0.9, lOut: 0.8, rOut: 0.8 })], [0.42, P({ ...LYING, y: -0.84 })], [0.58, P({ ...LYING, y: -0.74 })], [1, LYING]],
  down_flat: [[0, P({ ...LYING, y: -0.74 })], [0.3, P({ ...LYING, y: -0.8 })], [1, LYING]],
  getup: [[0, LYING], [0.45, P({ ...CROUCH, y: -0.5, lying: 0.15 })], [1, IDLE]],
  ko: [[0, IDLE], [0.18, P({ ...IDLE, lean: -0.5, headNod: -0.6, lSwing: 0.3, rSwing: 0.2, lOut: 0.6, rOut: 0.7, lElbow: 0.9, rElbow: 0.9, lKnee: 0.9, rKnee: 0.7, y: -0.1 })], [0.6, P({ ...LYING, y: -0.74, lying: 0.95 })], [0.72, P({ ...LYING, y: -0.8 })], [1, LYING]],
  stagger: [[0, P({ ...IDLE, lean: 0.4, headNod: 0.5, lSwing: -0.2, rSwing: -0.3, lElbow: 0.6, rElbow: 0.5, lKnee: 0.5, rKnee: 0.5, y: -0.1 })], [0.5, P({ ...IDLE, lean: -0.1, roll: 0.3, headNod: 0.3, lSwing: -0.1, rSwing: 0.1, lElbow: 0.7, rElbow: 0.6, lKnee: 0.6, rKnee: 0.4, y: -0.12 })], [1, P({ ...IDLE, lean: 0.3, roll: -0.2, headNod: 0.4, lSwing: 0.2, rSwing: 0.1, lElbow: 1.0, rElbow: 0.8, y: -0.08 })]],
  dodge: [[0, IDLE], [0.3, CROUCH], [0.7, P({ ...CROUCH, y: -0.3, lean: 0.5 })], [1, IDLE]],
  // the takedown as in the clip: drop low and scoop, heave them up and over, then drop onto the chest
  grab: [
    [0, IDLE],
    [0.3, P({ ...IDLE, y: -0.36, lean: 0.85, lSwing: 1.0, rSwing: 1.0, lOut: 0.3, rOut: 0.3, lElbow: 0.4, rElbow: 0.4, lKnee: 1.4, rKnee: 1.2, lLegSwing: 0.9, headNod: 0.4 })],
    [0.6, P({ ...IDLE, y: -0.05, lean: -0.15, twist: 0.3, lSwing: 2.5, rSwing: 2.5, lOut: 0.4, rOut: 0.4, lElbow: 0.5, rElbow: 0.5, lKnee: 0.3, rKnee: 0.3, headNod: -0.2 })],
    [0.85, P({ ...MOUNT, y: -0.3, lean: 0.7, lSwing: 1.3, rSwing: 1.3, lElbow: 0.8, rElbow: 0.8, headNod: 0.5 })],
    [1, MOUNT],
  ],
  mount: [[0, MOUNT], [1, MOUNT]],
  // the pounds: cock the arm over the shoulder, drive it down into the face, drag it back
  pound_l: [[0, MOUNT], [0.18, P({ ...MOUNT, lean: 0.2, twist: 0.45, chestTwist: 0.2, lSwing: 2.7, lElbow: 1.3, lOut: 0.5, rSwing: 0.6, rElbow: 2.1, headNod: 0.15 })], [0.4, P({ ...MOUNT, lean: 1.05, twist: 0.25, chestTwist: 0.3, lSwing: 1.7, lOut: 0.08, lElbow: 0.05, rSwing: 0.5, rElbow: 2.0, headNod: 0.7, y: -0.49 })], [0.72, P({ ...MOUNT, lean: 0.5, twist: -0.1, lSwing: -0.2, lElbow: 1.3, lOut: 0.5 })], [1, MOUNT]],
  pound_r: [[0, MOUNT], [0.18, P({ ...MOUNT, lean: 0.2, twist: -0.45, chestTwist: -0.2, rSwing: 2.7, rElbow: 1.3, rOut: 0.5, lSwing: 0.6, lElbow: 2.1, headNod: 0.15 })], [0.4, P({ ...MOUNT, lean: 1.05, twist: -0.25, chestTwist: -0.3, rSwing: 1.7, rOut: 0.08, rElbow: 0.05, lSwing: 0.5, lElbow: 2.0, headNod: 0.7, y: -0.49 })], [0.72, P({ ...MOUNT, lean: 0.5, twist: 0.1, rSwing: -0.2, rElbow: 1.3, rOut: 0.5 })], [1, MOUNT]],
  // pinned runs over seconds: scooped and flipped legs-up in the first third of a second, then flat with
  // the arms up
  pinned: [
    [0, P({ ...IDLE, lean: 0.5, headNod: 0.4, lKnee: 1.0, rKnee: 1.0, y: -0.3 })],
    [0.16, P({ ...REST, lying: 0.7, lean: -0.3, headNod: -0.5, lSwing: 1.6, rSwing: 1.5, lOut: 0.9, rOut: 0.9, lElbow: 0.4, rElbow: 0.4, lLegSwing: 2.6, rLegSwing: 2.3, lKnee: 0.3, rKnee: 0.6, y: -0.45 })],
    [0.34, P({ ...PINNED, y: -0.82 })],
    [0.5, PINNED],
    [1, PINNED],
  ],
  // the same flip for a body scooped up off the floor
  pinned_flat: [
    [0, P({ ...LYING, y: -0.74 })],
    [0.18, P({ ...REST, lying: 0.7, lean: -0.3, headNod: -0.5, lSwing: 1.6, rSwing: 1.5, lOut: 0.9, rOut: 0.9, lElbow: 0.4, rElbow: 0.4, lLegSwing: 2.6, rLegSwing: 2.3, lKnee: 0.3, rKnee: 0.6, y: -0.45 })],
    [0.34, P({ ...PINNED, y: -0.82 })],
    [0.5, PINNED],
    [1, PINNED],
  ],
  stand: [[0, MOUNT], [0.5, CROUCH], [1, IDLE]],
  ko_flat: [[0, PINNED], [0.4, LYING], [1, LYING]],
}

const easeOut = (t) => 1 - (1 - t) ** 3
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)
const lerp = (a, b, t) => a + (b - a) * t

const mixPose = (a, b, t) => {
  const out = {}
  for (const key of Object.keys(REST)) out[key] = lerp(a[key], b[key], t)
  return out
}

// sample a [at, pose] list at k. the frame into the hit (toward A) snaps (ease-out), the rest ease in-out
const sample = (frames, k, phases) => {
  const at = (mark) => (mark === W ? phases[0] : mark === A ? phases[1] : mark)
  let prev = frames[0]
  for (let i = 1; i < frames.length; i += 1) {
    const next = frames[i]
    const a = at(prev[0])
    const b = at(next[0])
    if (k <= b || i === frames.length - 1) {
      const span = Math.max(1e-6, b - a)
      const t = Math.max(0, Math.min(1, (k - a) / span))
      const eased = next[0] === A ? easeOut(t) : easeInOut(t)
      return mixPose(prev[1], next[1], eased)
    }
    prev = next
  }
  return prev[1]
}

// KNOB: the got-hit flinch: head snap (rad) and, pinned, how far the arms fly up; the body flash (0–1)
const FLINCH = { head: 0.7, arms: 0.5, flash: 0.7, s: 0.3 }

// a got-hit flinch on top of whatever the pose is: the head snaps to the side the punch came from, a pinned
// body's arms fly up
const flinch = (pose, f) => {
  if (f.hitFlash <= 0) return pose
  const k = Math.min(1, f.hitFlash / FLINCH.s)
  const out = { ...pose, headTurn: pose.headTurn + f.hitSide * FLINCH.head * k, roll: pose.roll + f.hitSide * 0.12 * k }
  if (f.state === 'pinned') {
    out.lSwing += FLINCH.arms * k
    out.rSwing += FLINCH.arms * k
    out.lElbow -= 0.5 * k
    out.rElbow -= 0.5 * k
  }
  return out
}

// the pose a fighter wants right now
const targetPose = (f, time) => flinch(rawPose(f, time), f)
const rawPose = (f, time) => {
  const { anim, k, phases } = animOf(f)
  if (ATTACKS[anim]) return sample(ATTACKS[anim], k, phases)
  if (CLIPS[anim]) return sample(CLIPS[anim], k, phases)
  if (anim === 'block') return { ...BLOCK, y: BLOCK.y + Math.sin(time * 2.2) * 0.006 }
  if (anim === 'mount') return { ...MOUNT, chestLean: Math.sin(time * 3) * 0.05, y: MOUNT.y + Math.sin(time * 3) * 0.01 }
  if (anim === 'walk') {
    const speed = Math.hypot(f.moveRel.f, f.moveRel.s)
    const s = Math.sin(f.walkPhase)
    const c = Math.cos(f.walkPhase)
    const fwd = f.moveRel.f
    const side = f.moveRel.s
    return {
      ...IDLE,
      y: IDLE.y - 0.025 + Math.abs(c) * 0.03 * speed,
      lean: 0.1 + fwd * 0.08,
      lLegSwing: 0.1 + s * 0.55 * fwd,
      rLegSwing: -0.1 - s * 0.55 * fwd,
      lLegOut: 0.04 + Math.max(0, s) * 0.6 * Math.abs(side) * (side > 0 ? 1 : 0.3),
      rLegOut: 0.04 + Math.max(0, -s) * 0.6 * Math.abs(side) * (side < 0 ? 1 : 0.3),
      lKnee: 0.3 + Math.max(0, -c) * 0.9 * speed,
      rKnee: 0.3 + Math.max(0, c) * 0.9 * speed,
      lSwing: IDLE.lSwing - s * 0.18 * fwd,
      rSwing: IDLE.rSwing + s * 0.18 * fwd,
      twist: IDLE.twist + s * 0.12,
    }
  }
  // idle: breathe, sway the guard a touch
  return {
    ...IDLE,
    y: IDLE.y + Math.sin(time * 2.4) * 0.008,
    chestLean: Math.sin(time * 2.4) * 0.03,
    lSwing: IDLE.lSwing + Math.sin(time * 1.7) * 0.05,
    rSwing: IDLE.rSwing + Math.cos(time * 1.9) * 0.05,
    twist: IDLE.twist + Math.sin(time * 0.9) * 0.04,
  }
}

// ---------- the figure ----------
const capsule = (length, r, material) => {
  const mesh = new Mesh(new CapsuleGeometry(r, Math.max(0.01, length - r * 2), 4, 10), material)
  mesh.position.y = -length / 2
  mesh.castShadow = true
  return mesh
}

const limb = (parent, material, upper, lower, side, shoulderZ, shoulderY, r) => {
  const joint = new Object3D()
  joint.position.set(0, shoulderY, shoulderZ)
  joint.add(capsule(upper, r, material))
  const mid = new Object3D()
  mid.position.y = -upper
  mid.add(capsule(lower, r * 0.9, material))
  const tip = new Mesh(new SphereGeometry(r * 1.15, 10, 8), material)
  tip.position.y = -lower
  tip.castShadow = true
  mid.add(tip)
  joint.add(mid)
  parent.add(joint)
  return { joint, mid, side }
}

const makeFigure = (material) => {
  const root = new Group()
  const hips = new Object3D()
  hips.position.y = BODY.hip
  root.add(hips)
  const pelvis = new Mesh(new CapsuleGeometry(0.1, 0.1, 4, 10), material)
  pelvis.rotation.x = Math.PI / 2
  pelvis.castShadow = true
  hips.add(pelvis)
  const chest = new Object3D()
  chest.position.y = BODY.spine
  hips.add(chest)
  const torso = new Mesh(new CapsuleGeometry(0.13, BODY.chest - 0.05, 4, 12), material)
  torso.position.y = BODY.chest / 2 - 0.05
  torso.castShadow = true
  chest.add(torso)
  const spine = new Mesh(new CapsuleGeometry(0.09, BODY.spine - 0.1, 4, 10), material)
  spine.position.y = BODY.spine / 2
  hips.add(spine)
  const neck = new Object3D()
  neck.position.y = BODY.chest + 0.02
  chest.add(neck)
  const head = new Mesh(new SphereGeometry(BODY.head, 14, 12), material)
  head.position.y = BODY.head + 0.04
  head.castShadow = true
  neck.add(head)
  // a nose, so you can read which way a head is turned
  const nose = new Mesh(new SphereGeometry(BODY.head * 0.3, 8, 6), material)
  nose.position.set(BODY.head * 0.95, -0.01, 0)
  head.add(nose)
  const r = BODY.limbR
  const lArm = limb(chest, material, BODY.upperArm, BODY.forearm, 1, 0.2, BODY.chest - 0.02, r)
  const rArm = limb(chest, material, BODY.upperArm, BODY.forearm, -1, -0.2, BODY.chest - 0.02, r)
  const lLeg = limb(hips, material, BODY.thigh, BODY.shin, 1, 0.1, 0, r * 1.15)
  const rLeg = limb(hips, material, BODY.thigh, BODY.shin, -1, -0.1, 0, r * 1.15)
  // the shadow blob keeps the body grounded when it's in the air
  return { root, hips, chest, neck, lArm, rArm, lLeg, rLeg, pose: { ...IDLE } }
}

const applyPose = (fig, pose, f) => {
  const { hips, chest, neck, lArm, rArm, lLeg, rLeg } = fig
  // lying: the whole body tips back around the hips; y drops with it
  const tip = pose.lying * (Math.PI / 2)
  hips.position.y = BODY.hip + pose.y
  hips.rotation.set(pose.roll, pose.twist, -pose.lean + tip)
  chest.rotation.set(0, pose.chestTwist, -pose.chestLean)
  neck.rotation.set(0, pose.headTurn, -pose.headNod)
  const arm = (a, swing, out, elbow) => {
    a.joint.rotation.set(-out * a.side, 0, swing)
    a.mid.rotation.set(0, 0, elbow)
  }
  const leg = (l, swing, out, knee) => {
    l.joint.rotation.set(-out * l.side, 0, swing)
    l.mid.rotation.set(0, 0, -knee)
  }
  arm(lArm, pose.lSwing, pose.lOut, pose.lElbow)
  arm(rArm, pose.rSwing, pose.rOut, pose.rElbow)
  leg(lLeg, pose.lLegSwing, pose.lLegOut, pose.lKnee)
  leg(rLeg, pose.rLegSwing, pose.rLegOut, pose.rKnee)
  fig.root.position.set(f.x, f.y, f.z)
  fig.root.rotation.y = -f.facing
}

// ---------- the scene ----------
export function createFightScene(container) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFSoftShadowMap
  container.appendChild(renderer.domElement)

  const scene = new Scene()
  const camera = new PerspectiveCamera(FOV, 16 / 9, 0.1, 60)
  const theme = { current: readTheme(container) }

  const hemi = new HemisphereLight(0xffffff, 0x000000, 0.55)
  scene.add(hemi)
  const key = new DirectionalLight(0xffffff, 2.2)
  key.position.set(3, 7, 4)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.camera.left = key.shadow.camera.bottom = -6
  key.shadow.camera.right = key.shadow.camera.top = 6
  key.shadow.camera.near = 1
  key.shadow.camera.far = 20
  key.shadow.bias = -0.0015
  scene.add(key)
  const rim = new DirectionalLight(0xffffff, 0.8)
  rim.position.set(-4, 3, -5)
  scene.add(rim)

  const matFloor = new MeshStandardMaterial({ roughness: 0.96, metalness: 0 })
  const floor = new Mesh(new CircleGeometry(ARENA_R, 72), matFloor)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  // KNOB: the rings on the mat (radii in m)
  const matLine = new LineBasicMaterial({ transparent: true, opacity: 0.9 })
  const rings = []
  for (const r of [ARENA_R, ARENA_R * 0.5, 0.6]) {
    const pts = []
    for (let i = 0; i < 96; i += 1) {
      const a = (i / 96) * Math.PI * 2
      pts.push(Math.cos(a) * r, 0.004, Math.sin(a) * r)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pts, 3))
    const ring = new LineLoop(g, matLine)
    scene.add(ring)
    rings.push(ring)
  }
  const cross = new Line(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([-ARENA_R, 0.004, 0, ARENA_R, 0.004, 0], 3)), matLine)
  scene.add(cross)

  const matA = new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 })
  const matB = new MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 })
  const figures = [makeFigure(matA), makeFigure(matB)]
  figures.forEach((fig) => scene.add(fig.root))

  const flashColor = new Color('#ffffff')
  const matBurst = new MeshBasicMaterial({ transparent: true, opacity: 1, depthWrite: false, blending: AdditiveBlending })
  const bursts = []

  // impact frames: the state of the current one, the speed-line wedges, and whether the frame is inverted
  const matLines = new MeshBasicMaterial({ side: DoubleSide, depthTest: false })
  const impactState = { age: Infinity, scale: 1, lines: null, inverted: false }

  const applyTheme = () => {
    const t = theme.current
    scene.background = new Color(t.bg)
    scene.fog = new Fog(new Color(t.bg), 9, 22)
    matFloor.color.set(t.ph)
    matLine.color.set(t.line)
    matA.color.set(t.p1)
    matB.color.set(t.p2)
    flashColor.set(t.fg)
    matBurst.color.set(t.fg)
    matLines.color.set(t.bg)
    hemi.color.set(t.fg)
    hemi.groundColor.set(t.bg)
    floor.visible = true
    rings.forEach((ring) => { ring.visible = true })
    cross.visible = true
  }
  applyTheme()

  // the inverted frame: fg ground, no floor, both bodies flat black (the bg), speed lines on
  const applyInverted = () => {
    const t = theme.current
    scene.background = new Color(t.fg)
    scene.fog = null
    matA.color.set(t.bg)
    matB.color.set(t.bg)
    floor.visible = false
    rings.forEach((ring) => { ring.visible = false })
    cross.visible = false
  }
  const setInverted = (on) => {
    if (on === impactState.inverted) return
    impactState.inverted = on
    if (on) applyInverted()
    else applyTheme()
    if (impactState.lines) impactState.lines.visible = on
  }

  // camera state: where it is and where it looks, both smoothed. `side` keeps it from flipping sides
  const camPos = new Vector3(0, 2.2, 6)
  const camLook = new Vector3(0, 1, 0)
  const wantPos = new Vector3()
  const wantLook = new Vector3()
  let side = 1
  const tmp = new Vector3()

  const resize = () => {
    const width = container.clientWidth || 800
    const height = Math.round(width * 9 / 16)
    renderer.setSize(width, height, false)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = 'auto'
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  resize()

  let time = 0
  const render = (world, dt) => {
    time += dt
    const [a, b] = world.fighters

    // poses ease toward the target (frozen in hitstop)
    const rate = world.hitstop > 0 ? 0 : 1 - Math.exp(-dt * JOINT_RATE)
    world.fighters.forEach((f, i) => {
      const fig = figures[i]
      const want = targetPose(f, time + i * 1.3)
      // a full spin ends a whole turn on: take the short way round to the next pose, never unwind
      fig.pose.twist += Math.round((want.twist - fig.pose.twist) / TAU) * TAU
      for (const k of Object.keys(REST)) fig.pose[k] = lerp(fig.pose[k], want[k], rate)
      applyPose(fig, fig.pose, f)
      // the body lights up for a beat when hit (not in an inverted frame: silhouettes stay black)
      const mat = i === 0 ? matA : matB
      mat.emissive.copy(flashColor).multiplyScalar(f.hitFlash > 0 && !impactState.inverted ? FLINCH.flash * Math.min(1, f.hitFlash / FLINCH.s) : 0)
    })

    // the impact frame: flicker inverted on its beats, punch the camera in and ease it back out
    impactState.age += dt
    const impactK = impactState.age / (IMPACT.s * impactState.scale)
    if (impactK < 1) {
      setInverted(IMPACT.beats.some(([on, off]) => impactState.age >= on * impactState.scale && impactState.age < off * impactState.scale))
      camera.fov = FOV * lerp(IMPACT.zoom, 1, easeOut(impactK))
    } else {
      setInverted(false)
      if (impactState.lines) {
        scene.remove(impactState.lines)
        impactState.lines.geometry.dispose()
        impactState.lines = null
      }
      camera.fov = FOV
    }
    camera.updateProjectionMatrix()

    // camera: side-on to the pair, pulled back by their gap, never flipping across
    const mx = (a.x + b.x) / 2
    const mz = (a.z + b.z) / 2
    const dx = b.x - a.x
    const dz = b.z - a.z
    const gap = Math.hypot(dx, dz) || 0.001
    const px = -dz / gap
    const pz = dx / gap
    // keep the camera on the side it's already on
    tmp.set(camPos.x - mx, 0, camPos.z - mz)
    if (tmp.x * px + tmp.z * pz < 0) side = -1
    else side = 1
    const mounting = world.fighters.find((f) => f.state === 'grab' || f.state === 'mount' || f.state === 'pound')
    if (mounting) {
      // low and close on the pinned body
      const victim = world.fighters[1 - world.fighters.indexOf(mounting)]
      wantPos.set(victim.x + px * side * CAM_MOUNT.dist, CAM_MOUNT.height, victim.z + pz * side * CAM_MOUNT.dist)
      wantLook.set(victim.x, CAM_MOUNT.lookY, victim.z)
    } else {
      const distance = Math.max(CAM.min, Math.min(CAM.max, CAM.base + gap * CAM.perGap))
      wantPos.set(mx + px * side * distance, CAM.height + distance * CAM.rise + Math.max(a.y, b.y) * 0.3, mz + pz * side * distance)
      wantLook.set(mx, 0.95 + Math.max(a.y, b.y) * 0.4, mz)
    }
    const follow = 1 - Math.exp(-dt * CAM.follow)
    camPos.lerp(wantPos, follow)
    camLook.lerp(wantLook, follow)
    camera.position.copy(camPos)
    if (world.shake > 0.002 && !impactState.inverted) {
      camera.position.x += (Math.random() - 0.5) * world.shake * 0.25
      camera.position.y += (Math.random() - 0.5) * world.shake * 0.25
    }
    camera.lookAt(camLook)

    // bursts
    for (let i = bursts.length - 1; i >= 0; i -= 1) {
      const burst = bursts[i]
      burst.age += dt
      const k = burst.age / BURST_S
      if (k >= 1) {
        scene.remove(burst.mesh)
        burst.mesh.geometry.dispose()
        bursts.splice(i, 1)
        continue
      }
      const s = 0.15 + easeOut(k) * BURST_R * burst.size
      burst.mesh.scale.set(s, s, s)
      burst.mesh.material.opacity = 1 - k
      if (!burst.flat) burst.mesh.lookAt(camera.position)
    }

    renderer.render(scene, camera)
  }

  // an impact frame at a hit: speed-line wedges converge on the spot in the camera's plane, then the
  // frame flickers inverted for a few beats (see IMPACT). ko = the big one
  const impact = (x, y, z, ko = false) => {
    if (impactState.lines) {
      scene.remove(impactState.lines)
      impactState.lines.geometry.dispose()
    }
    const spot = new Vector3(x, y, z)
    const toCam = new Vector3().subVectors(camera.position, spot).normalize()
    const up = new Vector3(0, 1, 0)
    const right = new Vector3().crossVectors(up, toCam).normalize()
    const upP = new Vector3().crossVectors(toCam, right).normalize()
    const n = Math.round(IMPACT.lines * (ko ? 1.4 : 1))
    const pts = []
    const dir = new Vector3()
    const perp = new Vector3()
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU + (Math.random() - 0.5) * (TAU / n)
      dir.copy(right).multiplyScalar(Math.cos(a)).addScaledVector(upP, Math.sin(a))
      perp.copy(right).multiplyScalar(-Math.sin(a)).addScaledVector(upP, Math.cos(a))
      const near = IMPACT.near * (0.7 + Math.random() * 0.6)
      const far = lerp(IMPACT.far[0], IMPACT.far[1], Math.random()) * (ko ? 1.3 : 1)
      const w = lerp(IMPACT.width[0], IMPACT.width[1], Math.random())
      const tip = spot.clone().addScaledVector(dir, near).addScaledVector(toCam, 0.3)
      const b1 = spot.clone().addScaledVector(dir, far).addScaledVector(perp, w).addScaledVector(toCam, 0.3)
      const b2 = spot.clone().addScaledVector(dir, far).addScaledVector(perp, -w).addScaledVector(toCam, 0.3)
      pts.push(tip.x, tip.y, tip.z, b1.x, b1.y, b1.z, b2.x, b2.y, b2.z)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(pts, 3))
    const lines = new Mesh(g, matLines)
    lines.renderOrder = 10
    lines.visible = false
    scene.add(lines)
    impactState.lines = lines
    impactState.age = 0
    impactState.scale = ko ? IMPACT.koScale : 1
    setInverted(true)
  }

  // a ring that grows and fades at a hit. flat = on the floor (knockdown dust)
  const burst = (x, y, z, size = 1, flat = false) => {
    const mesh = new Mesh(new RingGeometry(0.55, 1, 28), matBurst.clone())
    mesh.position.set(x, flat ? 0.01 : y, z)
    if (flat) mesh.rotation.x = -Math.PI / 2
    scene.add(mesh)
    bursts.push({ mesh, age: 0, size, flat })
  }

  // the camera's floor-plane forward and right, for turning WASD into world directions
  const basis = () => {
    const fx = camLook.x - camPos.x
    const fz = camLook.z - camPos.z
    const len = Math.hypot(fx, fz) || 1
    const f = { x: fx / len, z: fz / len }
    return { forward: f, right: { x: -f.z, z: f.x } }
  }

  const setTheme = () => {
    theme.current = readTheme(container)
    if (impactState.inverted) applyInverted()
    else applyTheme()
  }

  const dispose = () => {
    renderer.dispose()
    renderer.domElement.remove()
    scene.traverse((obj) => obj.geometry?.dispose?.())
  }

  return { render, resize, burst, impact, basis, setTheme, dispose, canvas: renderer.domElement }
}
