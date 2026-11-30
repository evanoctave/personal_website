import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SFX, isMuted, matchSoundWord, playSfx, setMuted, toggleMuted, _resetForTests } from './sfx.js'

describe('sfx catalog', () => {
  it('every sound has a label, a word and a file under /sfx/', () => {
    for (const [id, sound] of Object.entries(SFX)) {
      expect(sound.label, id).toBeTruthy()
      expect(sound.src, id).toBe(`/sfx/${id}.mp3`)
      expect(sound.words.length, id).toBeGreaterThan(0)
      for (const word of sound.words) expect(word).toMatch(/^[a-z]{3,12}$/)
    }
  })

  it('matches the typed buffer by its ending', () => {
    expect(matchSoundWord('xxfahh')).toBe('fahh')
    expect(matchSoundWord('faah')).toBe('fahh')
    expect(matchSoundWord('grenade')).toBe('grenade')
    expect(matchSoundWord('hors')).toBeNull()
    expect(matchSoundWord('')).toBeNull()
  })
})

describe('mute + play', () => {
  let play
  beforeEach(() => {
    window.localStorage.clear()
    _resetForTests()
    play = vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
  })
  afterEach(() => play.mockRestore())

  it('starts unmuted, toggles, and remembers in localStorage', () => {
    expect(isMuted()).toBe(false)
    expect(toggleMuted()).toBe(true)
    expect(window.localStorage.getItem('eo-sfx-muted')).toBe('1')
    _resetForTests()
    expect(isMuted()).toBe(true)
    setMuted(false)
    expect(isMuted()).toBe(false)
  })

  it('plays a known sound once and reuses the element', () => {
    expect(playSfx('boom')).toBe(true)
    expect(playSfx('boom')).toBe(true)
    expect(play).toHaveBeenCalledTimes(2)
    expect(play.mock.instances[0]).toBe(play.mock.instances[1])
    expect(play.mock.instances[0].src).toContain('/sfx/boom.mp3')
  })

  it('is quiet when muted or for unknown ids', () => {
    setMuted(true)
    expect(playSfx('boom')).toBe(false)
    setMuted(false)
    expect(playSfx('nope')).toBe(false)
    expect(play).not.toHaveBeenCalled()
  })
})
