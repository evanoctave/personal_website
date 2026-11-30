// Meme sound effects. The catalog below, playSfx(id), a site-wide mute, and matchSoundWord() which
// turns the letters someone just typed into a sound. FxProvider.jsx fires these for typed words and
// fx actions, Terminal.jsx for commands, Soundboard.jsx shows them all as buttons.
// Files live in public/sfx/ (mono 96k mp3, each a few seconds). Design: docs/superpowers/specs/2026-11-29-meme-sfx-design.md

// KNOB: the catalog — id: { label shown on the soundboard, typed words that fire it, pop text, yt = where it came from }.
// to add a sound: drop public/sfx/<id>.mp3, add a line here. words are lowercase letters, 3–12 long
// (FxProvider keeps the last 12 letters typed). the id itself doesn't need to be in words.
// a word that is the start of another word (fah / fahh) would eat it, so don't do that.
export const SFX = {
  fahh: { label: 'FAHH', words: ['fahh', 'faah', 'faaah'], pop: 'FAHH', yt: 'VP6eZu3SAak' },
  horse: { label: 'horse', words: ['horse', 'neigh'], pop: '🐴', yt: '8H299dMuZ8M' },
  grenade: { label: 'GRENADE', words: ['grenade'], pop: 'GRENADE', shake: true, yt: 'qgLm4AHJ4_Y' },
  boom: { label: 'vine boom', words: ['boom', 'vine'], pop: 'BOOM', yt: 'Oc7Cin_87H4' },
  pipe: { label: 'metal pipe', words: ['pipe'], pop: 'CLANG', shake: true, yt: 'iDLmYZ5HqgM' },
  bruh: { label: 'bruh', words: ['bruh'], pop: 'bruh', yt: '2ZIpFytCSVc' },
  sus: { label: 'sus', words: ['sus', 'amogus'], pop: 'ඞ', yt: 'OXXoI2MF-Gs' },
  fart: { label: 'reverb fart', words: ['fart'], pop: 'pfft', yt: 'Q_9VMaX61nI' },
  bong: { label: 'taco bell', words: ['bong', 'taco'], pop: 'bong', yt: 'umqA5IMx_2I' },
  xperror: { label: 'xp error', words: ['error', 'windows'], pop: '⚠', yt: '0lhhrUuw2N8' },
  yippee: { label: 'yippee', words: ['yippee', 'yipee'], pop: 'yippee', yt: 'd1NjkYjRn34' },
  violin: { label: 'sad violin', words: ['violin', 'sad'], pop: ':(', yt: '7ODcC5z6Ca0' },
  ohno: { label: 'oh no no no', words: ['ohno', 'nonono'], pop: 'oh no', yt: 'MHfiNSsqOF0' },
  augh: { label: 'AUGHHH', words: ['augh'], pop: 'AUGH', yt: 'gft2w1d6gZE' },
  oof: { label: 'oof', words: ['oof', 'roblox'], pop: 'oof', yt: '3w-2gUSus34' },
  wilhelm: { label: 'wilhelm', words: ['wilhelm', 'scream'], pop: 'AAAA', yt: 'r6JK-gRELI0' },
  fortnite: { label: 'fortnite', words: ['fortnite'], pop: '#1', yt: 'la2tCfiXZYw' },
  eating: { label: 'minecraft eat', words: ['eat', 'yum'], pop: 'yum', yt: 'Fiaf796kieI' },
  boowomp: { label: 'boo-womp', words: ['boowomp', 'womp'], pop: 'womp', yt: 'Xsrjy7140Lw' },
  flintknock: { label: 'flint-knock', words: ['flint'], pop: 'KNOCK', yt: 'JvtsOCmCxqQ' },
  heavysniper: { label: 'heavy sniper', words: ['sniper'], pop: 'BANG', shake: true, yt: 'MLHuzRDp8S8' },
  // the loud ones: the fight page (pages/FightPage.jsx) draws its hit sounds from these
  explosion: { label: 'explosion', words: ['explosion', 'explode'], pop: 'KABOOM', shake: true, yt: 'HTXiJpCDiH4' },
  nuke: { label: 'nuke', words: ['nuke', 'bomb'], pop: '☢', shake: true, yt: 'YI6PbKl1QDA' },
  tnt: { label: 'minecraft tnt', words: ['tnt', 'creeper'], pop: 'tnt', shake: true, yt: 'tUlthCngK9U' },
  shotgun: { label: 'shotgun', words: ['shotgun'], pop: 'BLAM', shake: true, yt: 'GSLVp9zCdeg' },
  awp: { label: 'awp', words: ['awp'], pop: 'AWP', shake: true, yt: 'XLaJIXZ5QUc' },
  deagle: { label: 'deagle', words: ['deagle'], pop: 'BANG', shake: true, yt: 'bdjxBg55mRk' },
  pump: { label: 'fortnite pump', words: ['pump'], pop: 'PUMP', shake: true, yt: 'x5Kr5ubQZmU' },
  ak: { label: 'ak-47', words: ['akfortyseven', 'rifle'], pop: 'brrrt', shake: true, yt: 'GAWKHBycWvQ' },
  rocket: { label: 'rocket launcher', words: ['rocket', 'rpg'], pop: 'RPG', shake: true, yt: 'bAm42Cjd-SQ' },
  cannon: { label: 'cannon', words: ['cannon'], pop: 'BOOM', shake: true, yt: 'WdFxHb9wpW8' },
  // the fight's own hits (2026-11-30): cut from a Sleeping Dogs TikTok (tt = the video id). thud = a
  // standing punch, smack = a ground-and-pound punch, throw = a body flung, slam = a body hitting the floor
  thud1: { label: 'thud', words: ['thud'], pop: 'thud', tt: '7713833748785155358' },
  thud2: { label: 'thud 2', words: ['thudd'], pop: 'thud', tt: '7713833748785155358' },
  thud3: { label: 'thud 3', words: ['thuddd'], pop: 'thud', tt: '7713833748785155358' },
  throw: { label: 'throw', words: ['throw', 'yeet'], pop: 'YEET', shake: true, tt: '7713833748785155358' },
  slam: { label: 'slam', words: ['slam'], pop: 'SLAM', shake: true, tt: '7713833748785155358' },
  smack1: { label: 'smack', words: ['smack'], pop: 'smack', tt: '7713833748785155358' },
  smack2: { label: 'smack 2', words: ['smackk'], pop: 'smack', tt: '7713833748785155358' },
  smack3: { label: 'smack 3', words: ['smackkk'], pop: 'smack', tt: '7713833748785155358' },
  smack4: { label: 'smack 4', words: ['whap'], pop: 'whap', tt: '7713833748785155358' },
  smack5: { label: 'smack 5', words: ['whapp'], pop: 'whap', tt: '7713833748785155358' },
}

for (const [id, sound] of Object.entries(SFX)) sound.src = `/sfx/${id}.mp3`

// every typed word, longest first so "aughh" wins over "augh" when both would match
export const SOUND_WORDS = Object.entries(SFX)
  .flatMap(([id, sound]) => sound.words.map((word) => [word, id]))
  .sort((a, b) => b[0].length - a[0].length)

// the sound whose word the typed buffer ends with, or null
export const matchSoundWord = (buffer) => {
  if (!buffer) return null
  const hit = SOUND_WORDS.find(([word]) => buffer.endsWith(word))
  return hit ? hit[1] : null
}

// KNOB: localStorage key for the mute switch
const MUTE_KEY = 'eo-sfx-muted'
// KNOB: playback volume 0–1 (files are already normalised to the same loudness)
const VOLUME = 0.8

// read from storage every time (cheap) so nothing is cached across tabs or tests; `fallback` only
// matters when storage is unavailable (private mode)
let fallback = false
const elements = new Map()

export const isMuted = () => {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return fallback
  }
}

export const setMuted = (value) => {
  const muted = Boolean(value)
  fallback = muted
  try {
    if (muted) window.localStorage.setItem(MUTE_KEY, '1')
    else window.localStorage.removeItem(MUTE_KEY)
  } catch {
    // private mode: `fallback` keeps it for this visit
  }
  if (muted) elements.forEach((audio) => audio.pause?.())
  window.dispatchEvent(new CustomEvent('fx:sfx-mute', { detail: { muted } }))
  return muted
}

export const toggleMuted = () => setMuted(!isMuted())

const element = (id) => {
  let audio = elements.get(id)
  if (!audio) {
    audio = new Audio(SFX[id].src)
    audio.preload = 'auto'
    elements.set(id, audio)
  }
  return audio
}

// warm the browser cache so the first play isn't late. called once the page has had a gesture
export const preloadSfx = () => {
  if (typeof Audio === 'undefined') return
  Object.keys(SFX).forEach(element)
}

// plays a sound from the top. returns true if it tried, false if muted/unknown/no Audio.
// browsers refuse audio before the first click or key; that refusal is swallowed
export const playSfx = (id) => {
  if (!SFX[id] || isMuted() || typeof Audio === 'undefined') return false
  const audio = element(id)
  try {
    audio.currentTime = 0
  } catch {
    // not loaded yet; play() starts from the top anyway
  }
  audio.volume = VOLUME
  audio.play?.()?.catch?.(() => {})
  return true
}

export const _resetForTests = () => {
  fallback = false
  elements.clear()
}
