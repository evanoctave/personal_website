# /fight — 3D 1v1 — design

Date: 2026-11-29, rewritten 2026-11-30 (the first cut was 2D canvas stick figures; the movement and
animation weren't good enough, so it became 3D, SIFU-style). Follows the meme sound effects spec (2026-11-29-meme-sfx-design.md).

## Goal

A hidden page where two fighters go at it in 3D, SIFU-style: light/heavy strings, dodges with
i-frames, a guard meter that breaks, hitstop, launches and knockdowns, a third-person camera. Every
landed hit plays a random sound from the soundboard. When a combo ends, a Fortnite flint-knock or heavy
sniper shot plays, plus the horse whinny. Two players on one keyboard, or one player vs a CPU.

## Reaching it

- Route `/fight`, rendered inside SiteShell (header/footer stay). No nav link.
- Type `fight` anywhere (FxProvider WORDS), or terminal `ls -a` → `cd fight`.
- Visiting finds the `fight` egg ("Picked a fight"). Tab title "Fight".

## Controls

| action | P1 | P2 |
|---|---|---|
| move (camera-relative, 8-way) | W A S D | ↑ ← ↓ → |
| light | Q | U |
| heavy | E | I |
| block (hold) | R | O |
| dodge | F | P |
| start / rematch | Enter | Enter |

Strings: `L` jab · `L L` cross · `L L L` hook (knockback) · `L L H` uppercut (launch → knockdown) ·
`H` kick · `H H` roundhouse (knockdown) · `L H` sweep (low knockdown). The next press is buffered
during a swing and fires at the move's cancel point; a string forgets itself after 0.35 s of nothing.

Mode buttons on the page: **2 players** / **vs CPU**. In CPU mode P2 is driven by `ai.js`: closes in
with some circling, throws strings on a cooldown, blocks or dodges some swings it sees, backs off after
a knockdown.

While the page is mounted its key handler runs in the capture phase and sets `event.fxClaimed` for
game keys; FxProvider's handler returns early when that flag is set, so I/T/G/X, 1–5 and typed words
don't fire mid-fight. `/`, `` ` ``, `?`, Esc and 67 still work.

## Simulation (`src/components/fight/engine.js`, pure, no DOM)

- Metres and seconds. x/z is the floor (a disc, radius 5), y is up. Fixed step 1/120 s.
- A fighter: position, velocity, a decaying push, facing (lock-on: always turns toward the other),
  hp 100, guard 100, state `idle | walk | block | attack | dodge | hit | down | getup | stagger | ko`,
  the current string, a buffered press.
- **Movement**: acceleration toward the wanted velocity (3 m/s forward, slower backwards and while
  blocking), 8-way. The page turns WASD into world directions with the camera's floor basis.
- **Attacks**: a move has windup / active / recover times, a cancel point, damage, guard damage,
  reach, a lunge (steps toward the other during the windup, never inside them), a reaction and a
  hitstop. A hit connects if, during the active window, the other is within reach and in front,
  not down/getting up, not inside a dodge's i-frames. One hit per move.
- **Reactions**: light / heavy (stun + shove), knockback (long shove), launch (vertical velocity,
  gravity, lands into a knockdown), knockdown (straight to the floor). Down 0.9 s, get up 0.55 s;
  floored bodies can't be hit.
- **Block**: no damage, guard drops by the move's guard damage, short block stun, small shove. Guard
  at 0 → stagger 1.4 s (wide open), then guard refills to 55. Guard regenerates after 0.7 s without
  blocking.
- **Dodge**: 2.1 m dash in the held direction (backwards if none), i-frames from 0.03 to 0.23 s,
  cancelable into an attack late. Dodging an attack emits `dodged`.
- **Hitstop**: on contact the whole sim freezes for the move's hitstop (half if blocked); presses
  during it are still buffered. `world.shake` rises with damage and decays; the camera reads it.
- **Combo**: per attacker, hits landed within 1.0 s of each other. The window closing with ≥2 hits
  emits `comboEnd`; a KO emits it immediately.
- **Events**: `hit` (with the contact point), `guardBreak`, `dodge`, `dodged`, `down`, `comboEnd`, `ko`.
- `animOf(fighter)` tells the renderer which clip to play and how far along it is (plus the move's
  phase boundaries), so the renderer never reads timers itself.

## Sounds (page)

Guns, bombs and the horse only (changed 2026-11-30; the first cut drew from the whole board).

- `hit` (not blocked) → random id from `HIT_SOUNDS`: flintknock, heavysniper, shotgun, awp, deagle,
  pump, ak, cannon, explosion, tnt, rocket, grenade, boom, horse. Blocked → `boom`.
- `guardBreak` → `explosion`. `down` → `cannon`. `comboEnd` → one of `flintknock` / `heavysniper`,
  and `horse`. `ko` → `nuke`.
- The ten gun/bomb clips (explosion, nuke, tnt, shotgun, awp, deagle, pump, ak, rocket, cannon) were
  pulled from public YouTube uploads like the rest, trimmed to 2.5–4 s, normalised, and live in `SFX`
  so the soundboard has them too (ids next to each entry in `sfx.js`).
- All through `playSfx`, so M / mute applies. The page calls `findEgg('fight')` on mount.

## 3D (`scene.js`, three.js, loaded lazily, WebGL only)

- Two figures built from capsules on an Object3D skeleton (hips → chest → neck/head, two arms, two
  legs, a nose). P1 in `--fg`, P2 in `--muted`. Shadows from one key light, a rim light, hemisphere fill.
  A round mat in `--ph` with rings in `--line`. Background and fog in `--bg`. Colors re-read on invert.
- **Posing**: a pose is a flat set of joint angles. Each attack has key poses at start / end of windup
  / contact / end; other states have their own clips (hit reactions, launch, down, get-up, KO fall,
  stagger wobble, dodge roll). Walk and idle are procedural (leg/arm swing from the walk phase and the
  movement direction; breathing). Joint angles ease toward the target each frame (frozen in hitstop).
- **Camera**: side-on to the pair, distance from their gap, low and close; smoothed; never flips
  sides; shakes with `world.shake`. Its floor basis feeds the page's WASD mapping.
- **Bursts**: a ring that grows and fades at each contact; a flat one on the floor on a knockdown.
- HUD (hp bar, thin guard bar, names, combo counter, "press enter" / "K.O.", the move's name flashing
  on a hit) is HTML over the canvas, updated straight from the loop. No WebGL → a note instead.

## Files

- `src/components/fight/engine.js`, `engine.test.js` — sim + tests (walk/strafe/arena, jab lands and
  whiffs, L L L and L L H and H H strings, floored bodies are safe, block + guard break, dodge i-frames,
  hitstop, combo window, KO, animOf).
- `src/components/fight/ai.js` — CPU input from world state.
- `src/components/fight/scene.js` — three.js renderer.
- `src/pages/FightPage.jsx` — stage, loop, keys, mode buttons, sounds, HUD, egg.
- Edits: `App.jsx` route, `SiteShell.jsx` title, `PageWarp.jsx` label, `Terminal.jsx` HIDDEN,
  `FxProvider.jsx` (egg, `fight` word, `fxClaimed`), `sfx.js` (two sounds), `site.css` `.fight`.

## Not doing

No touch controls (desktop keyboard thing; phone shows a note). No online. No imported rigs or
motion capture; all poses are hand-set numbers. No parry.
