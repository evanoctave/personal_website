# /galaga — "Deep Dive" — design

Date: 2026-12-18. A second hidden game, next to /fight (2026-11-29-fight-design.md).

## Goal

A Galaga-style fixed shooter that plays like the original and looks like nothing in it: the rules
(waves that fly in and park, dives, a capture beam, a rescued ship as a second gun, bonus stages) are
the arcade game's; the cast, the art, the name, the sounds and the effects are this site's own. Set at
the bottom of the sea: jellies, rays and anglers, lit like bioluminescence. It has to feel smooth on
any screen, and work with a keyboard, a mouse or a thumb.

## Reaching it

- Route `/galaga`, rendered inside SiteShell (header/footer stay). No nav link.
- Type `galaga` anywhere (FxProvider WORDS), or terminal `ls -a` → `cd galaga`. The word starts with
  the grid shortcut's letter, so the handler switches the dev grid back off on the way in.
- Visiting finds the `galaga` egg ("Went for a deep dive"). Tab title "Deep Dive".

## Controls

| action | keys | touch / mouse |
|---|---|---|
| steer | ← → or A D | press and drag sideways (relative, so a thumb never covers the ship) |
| fire | space, J, Z, ↑ (hold to keep firing) | fires by itself while pressed |
| start | Enter, space | tap |
| pause | P, the pause button | the pause button; tap to resume |
| mute | M (the site's switch), the sound button | the sound button |

Keys are matched by `event.code` in the capture phase and marked `event.fxClaimed`, the same way
/fight keeps FxProvider's shortcuts out. A button reached with Tab keeps its own space/enter
(`:focus-visible`); one that was only clicked does not swallow the fire key. The game pauses itself
when the window loses focus or the tab is hidden.

## Simulation (`src/components/galaga/engine.js`, pure, no DOM)

- Playfield 360 × 480, y down, pixels and seconds. Fixed step 1/120 s; every moving thing keeps its
  previous position so the renderer can draw between steps (`world.alpha`). A seeded generator
  (mulberry32) makes a run repeatable.
- **Formation**: 4 anglers (boss, 2 hits), 16 rays (mid), 20 jellies (grunt) in a 10-column grid. It
  sways while it fills, then breathes in and out.
- **Flight** is steering, not splines: a ship has a heading and a speed and runs a short script of
  steps — `fly` (hold a turn rate), `aim` (steer at the player's column with a capped turn rate and an
  optional weave), `hover`/`beam`, `slot` (home to its seat; the allowed turn rate grows with time so
  nobody orbits), `gone`. Scripts are written for the left and mirrored for the right. Entry paths,
  dives and the bonus run's figures are all tables of these (`ENTRY`, `WAVES`, `DIVES`, `BONUS`).
- **Dives**: once everyone is parked a director launches attack runs in a fixed rotation (jelly, ray,
  jelly, angler, …) at a stage-dependent pace, capped by how many may be out at once. Jellies wobble
  down or swoop and pull out; rays fly S-curves; an angler loops mid-screen and takes up to two rays
  along as escorts. Anything that leaves the bottom re-enters at the top over its seat. Five or fewer
  left and they all dive.
- **The light**: an angler can instead park above the ship and open a cone of light. A single ship
  inside it is reeled in and carried home (it rides above its captor); the player loses that ship.
  Shoot the captor while it is in the air and the ship is freed, sinks back down and docks: a twin
  ship, two shots per volley, one hit costs one of the two. Shoot the captor where it sits and the
  ship turns on you. Shoot the captured ship itself and it is gone. One light at a time, never while
  a ship is held or doubled.
- **Player**: 215 px/s with a short acceleration, two volleys on screen, hold-to-fire with a tap
  override. Three ships; extras at 20,000, 70,000 and every 70,000 after.
- **Bonus run** every fourth stage (3, 7, 11, …): forty fly five figures and leave; nothing shoots,
  nothing collides; 100 each, 10,000 for all forty.
- **Scoring**: parked / in the air — jelly 50/100, ray 80/160, angler 150/400 (800 with one escort,
  1600 with two), turned ship 1000.
- **Difficulty** per stage (bonus stages don't count): faster ships, shorter gaps between runs, more
  out at once, more and faster shots. All `KNOB:` functions at the top of the file.
- `step(world, input, dt)` returns events (`kill`, `bossHit`, `dive`, `beamStart`, `captured`,
  `rescue`, `dual`, `stage`, `results`, `over`, …); the page and the renderer react to those.

## Rendering (`src/components/galaga/render.js`, lazy)

- 2D canvas, no engine and no image files: bodies are paths, light is a handful of pre-rendered
  radial sprites drawn additively. No `shadowBlur` in the hot path. Device pixel ratio capped at 2.
- Water: a cached depth gradient + vignette, slow shafts of light, three depths of marine snow that
  streaks past between stages.
- Cast, all animated from one clock: jelly (pulsing bell, four trailing tentacles), ray (flapping
  wings, whip tail), angler (scowl, underbite, a lure on a stalk — the beam comes from the lure; it
  turns red after the first hit), the ship (a small pod with a porthole; banks as it moves).
- Particles (one pooled list, capped): sparks, glows, bubbles, shock rings, ink puffs, shards, score
  pop-ups; wakes behind anything in flight; an engine bubble trail. Screen shake and a white flash on
  a lost ship. Slow motion on a lost ship and a short freeze on an angler kill come from the page.
- HUD and all banners are drawn on the canvas; the page mirrors the important ones in an
  `aria-live` line. Title screen runs a live formation behind a score table.
- `prefers-reduced-motion`: shake cut to a fifth, no flash, no slow motion or freeze.

## Sound (`src/components/galaga/audio.js`, lazy)

Web Audio, synthesised: oscillators and filtered noise, no files. Obeys the site mute.

## Tests

`engine.test.js`: title idle, entry and seating, steering, volley cap, kills and points, dives and
homecoming, losing ships and game over, stage clear and the extra ship, the bonus run (harmless, and
perfect), capture, rescue into twin ships, the turned ship, same-seed determinism, a four-minute soak.
`App.test.jsx`: the typed word, the egg, claimed keys, the buttons, the terminal listing.
