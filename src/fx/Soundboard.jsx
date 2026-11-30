// The hidden soundboard: every meme sound in sfx.js as a button. Opens by typing `sounds` on any page
// or `sounds` in the terminal (both via FxProvider's soundboardOpen). Esc, the backdrop or Close shuts it.
// Rendered inside Overlays.jsx; styles in site.css under /* soundboard */.
import { useEffect, useRef, useState } from 'react'
import { useFx } from './FxProvider.jsx'
import { SFX, isMuted } from './sfx.js'

export default function Soundboard() {
  const { mute, setSoundboardOpen, sound, soundboardOpen } = useFx()
  const closeRef = useRef(null)
  const [muted, setMutedState] = useState(isMuted)
  const [last, setLast] = useState('')

  useEffect(() => {
    if (soundboardOpen) closeRef.current?.focus()
  }, [soundboardOpen])

  // the M key flips mute from FxProvider; keep the switch here in step
  useEffect(() => {
    const onMute = (event) => setMutedState(event.detail.muted)
    window.addEventListener('fx:sfx-mute', onMute)
    return () => window.removeEventListener('fx:sfx-mute', onMute)
  }, [])

  if (!soundboardOpen) return null
  const close = () => setSoundboardOpen(false)

  return (
    <div className="fx-backdrop" onClick={close}>
      <section
        aria-labelledby="soundboard-title"
        aria-modal="true"
        className="fx-panel fx-soundboard"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <header className="fx-panel-head">
          {/* KNOB: soundboard title and close text */}
          <h2 id="soundboard-title">Soundboard</h2>
          <button onClick={close} ref={closeRef} type="button">Close <kbd>Esc</kbd></button>
        </header>
        {/* KNOB: the hint line under the title */}
        <p className="fx-soundboard-hint">
          {muted ? 'muted. flip the switch or press M.' : 'you can also just type these anywhere on the site.'}
        </p>
        <div className="fx-soundboard-grid">
          {Object.entries(SFX).map(([id, sfx]) => (
            <button
              className={`fx-soundboard-key${last === id ? ' is-hot' : ''}`}
              disabled={muted}
              key={id}
              onClick={() => {
                setLast(id)
                sound(id)
              }}
              type="button"
            >
              <span>{sfx.label}</span>
              <small>{sfx.words[0]}</small>
            </button>
          ))}
        </div>
        <label className="fx-switch">
          <input checked={!muted} onChange={() => mute()} type="checkbox" />
          {/* KNOB: mute switch label */}
          <span>Sounds {muted ? 'off' : 'on'} <kbd>M</kbd></span>
        </label>
      </section>
    </div>
  )
}
