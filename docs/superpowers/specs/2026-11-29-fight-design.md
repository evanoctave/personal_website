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
| light | J | , |
| heavy | K | . |
| block (hold) | L | / |
| dodge | space | right shift |
| start / rematch | Enter | Enter |

(Changed 2026-11-30: was Q E R F / U I O P, which was cramped. Keys are matched by `event.code`.)

Strings: `L` jab · `L L` cross · `L L L` hook (knockback) · `L L H` uppercut (launch → knockdown) ·
`H` kick · `H H` roundhouse (knockdown) · `L H` sweep (low knockdown). The next press is buffered
during a swing and fires at the move's cancel point; a string forgets itself after 0.6 s of nothing.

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

## Addendum 2026-11-30: throw, mount finisher, clip sounds

Modelled on a Sleeping Dogs (Definitive Edition) TikTok (Wei Shen vs three thugs in an alley, 21 s):
standing trades with bassy thuds (1–7 s), a throw that sends a body ~3 m (4.5 s), a grab → trip →
mount with ~7 ground punches, camera low and close, wet mid-range smacks (9–19 s).

### Throw — `H L`

Kick, then `throw`: windup 0.18 s, active 0.08, recover 0.5, reach 1.0 m, lunge 0.25, damage 14,
hitstop 0.12. A grab, so a block doesn't stop it (`grab: true` skips the block branch; a dodge's
i-frames still do). Reaction `fling`: 16 m/s shove (decays like every push, ≈2.7 m), 3 m/s up, no
control until landing, then down for 1.3 s (`REACTIONS.fling.down`). Pose: both arms reach, then
the hips whip round and the arms sweep across. Sound `throw`. Shake 0.6.

### Mount finisher

Heavy while the other is **staggered** (guard broke) or **down**, within 1.25 m (also allowed out of a swing's recovery, so a knockdown flows into it), starts `grab`
(0.35 s): the attacker slides onto the other, who becomes `pinned` (on the back, arms up, no input,
can't be hit by normal moves). Then the attacker is in `mount` (kneeling over them). Each light press
there is a `pound` (0.25 s, lands at 40 %, 5 damage, unblockable, counts toward the combo, hitstop
0.06, shake 0.35); left and right alternate. The mount ends after 6 pounds, or 2 s without one: the
attacker goes `stand` (0.4 s, kneel → crouch → idle), the other goes `down` (0.9 s) then gets up.
Events: `grab { by }`, `hit { move: 'pound', reaction: 'pound' }`, `mountEnd { by }`. A KO mid-mount
ends the round as usual; the pinned loser stays flat (`ko` with `flat: true` → clip `ko_flat`).
CPU: heavy when you're floored or staggered in reach; mashes light in mount; does nothing pinned.

Camera during grab/mount/pound: 2.6 m out, 0.9 m up, looking at the pinned body (`CAM.mount`).

Bodies in grab/mount/pound/pinned are "floored" for the overlap push (they're meant to overlap).
Lock-on turning is off while pinned.

### Sounds — from the clip only

Ten clips cut from the TikTok's audio into `public/sfx/` (mono 48k 96k mp3): `thud1 thud2 thud3`
(standing hits, 1.01 / 2.41 / 3.67 s), `throw` (4.53 s), `slam` (6.61 s), `smack1`–`smack5` (ground
punches, 12.90 / 13.75 / 14.38 / 17.94 / 18.61 s). All in `SFX` so the soundboard has them (source `tt`, not `yt`).

Recut 2026-12-17: the first cut was flat 0.4 s windows that were mostly the video's music (3–6 dB
crest, no attack), so the hits sounded mushy. Now each clip starts on the measured transient, the
music is spectral-subtracted using the 0.35 s just before the hit (median-smoothed mask, first ~15 ms
left dry so the attack stays sharp), then a 30 ms hold and an exponential tail (standing 120 ms,
throw 180 ms, slam 200 ms, ground smacks 70 ms), 35 Hz highpass, levelled on the first 150 ms with a
−1 dBFS limiter. Crest went from ~10 dB to 15–24 dB.

| event | sound |
|---|---|
| hit, standing, not blocked | random `thud1-3` |
| hit, blocked | `thud1` |
| hit, `pound` | random `smack1-5` |
| `throw` lands | `throw` |
| `down`, `guardBreak`, `grab` | `slam` |
| `ko` | `slam` |
| `comboEnd` | nothing |

Guns, bombs and the horse are out of /fight (still on the soundboard).

## Addendum 2026-11-30 (later): poses from the clip, readability, keys

- **Keys** J K L space (P1) and , . / right shift (P2), see the table above. Chains forget after 0.6 s
  (was 0.35) and every attack lunges further (0.35–0.5 m) so strings connect instead of whiffing.
- **Poses** remodelled on the clip: Wei's low open-hand stance is the idle; every attack has a
  follow-through frame after contact; the throw is a two-hand collar grab, head pulled down, whipped
  across the body with the lead arm carried high, the thrown body folding then spinning legs-up; the
  grab drops low, scoops, heaves them up and over (`pinned` / `pinned_flat` clips run over seconds:
  legs in the air at 0.16 s, flat at 0.34 s), then drops onto the chest; pounds cock over the shoulder
  and drive down; a standing knockdown stumbles, goes over backwards and bounces (`down`), while a body
  already on the floor stays there (`down_flat`, `flat: true` on the fighter).
- **Readability**: a hit sets `hitFlash` (0.3 s) and `hitSide` on the one hit; the renderer snaps the
  head that way, flies a pinned body's arms up, and lights the body's material up (emissive). Under each
  name the HUD reads the state (stunned / GUARD BROKEN / down / pinned / on top …). When a grab is on
  for a human player the centre pulses `K · MOUNT` (the clip's square-button prompt); `canGrab` is
  exported for it. Mount camera sits higher (1.9 m) looking down at the pinned body.

## Addendum 2026-11-30 (evening): more moves, dodge counters, impact frames

- **Strings go longer.** `L L L L` spinning backfist (a full 360° turn, reaction `spinout`: the body
  hit whips round a whole turn and reels for 0.9 s). `L L H H` spike: an axe kick that connects with the
  launched body in the air (reaction `slam`: `up: -9` drives it straight into the floor, 1.2 s flat
  knockdown; from standing the heel just folds them). The uppercut's cancel is 0.22 s so the spike
  catches the body before it lands.
- **Dodge counters.** A press buffered in a dodge's second half fires out of the dodge as a counter,
  whatever string came before: the chain becomes `D` + the button. `D L` superman punch (1.3 m leap,
  knockback). `D H` flying knee (launch), then `D H H` is the spike again — a move's `chain` may be a
  list of routes, and the fighter's `chain` remembers the one it took.
- **Finishers.** `finisher: true` on hook, uppercut, roundhouse, sweep, throw, backfist, spike, superman,
  knee. A hit event carries it.
- **Impact frames.** The engine emits `{ type: 'impact', by, who, move, ko, x, y, z }` when a finisher
  lands as the second hit or later of a combo, or on the blow that KOs (the mount's pound included), and
  stretches the hitstop to 0.16 s (×1.5 on a KO). The scene answers with the anime cut: the frame
  inverts — fg ground, no floor, both bodies flat bg-colour silhouettes, hit flash off — with 34
  speed-line wedges converging on the hit in the camera plane, flickering on two beats (0–70 ms,
  90–160 ms) over 0.18 s, while the camera punches in (fov × 0.84) and eases back. A KO stretches every
  time by 1.8 and throws more, longer lines. `IMPACT` at the top of scene.js.
- **Renderer twist wrap.** A spin ends a whole turn on; the figure's smoothed `twist` is shifted by
  multiples of 2π toward the wanted pose before easing so nothing unwinds.
- **CPU.** Knows the two longer strings; 70 % of its dodges come back with a counter (knee → spike more
  often than the punch).

## Addendum 2026-11-30 (night): the arcade skin

- **This page only.** `.fight` in site.css owns a palette, two fonts and re-pointed site tokens (`--bg`,
  `--fg`, `--muted`, `--line`, `--ph`, plus `--fight-p1` / `--fight-p2` for the figures); nothing outside
  the section changes, and the site's light/dark invert doesn't reach in. The field runs edge to edge
  behind the section (`.fight::before`, 100vw, below the header).
- **Look.** SF2-Turbo select screen meets a Tekken HUD: navy field with a sunset glow top-left, K.O.
  yellow with a red hard shadow for every shout (title, PRESS START, K.O., hit names, combo counter),
  P1 orange vs P2 cyan on the names, guard bars and the two figures. Fonts: Bangers for shouts, Chakra
  Petch for the HUD and move list, loaded from Google Fonts only while the page is open (`FONTS_HREF` in
  FightPage.jsx), with Impact / Trebuchet fallbacks.
- **HUD.** Health bars slant 22°, yellow over a red trail that lags 0.3 s so a hit reads twice; under
  30 % the bar goes red and flickers (`LOW_HP`). Mode select and tally are slanted plates. The combo
  counter pops on every new hit. Keys in the move list are round arcade buttons. PRESS START blinks;
  K.O. slams in. All of it still under `prefers-reduced-motion`.
- **Scene.** `readTheme(el)` reads the tokens off the stage element and converts any CSS colour (oklch)
  to rgb through a 1 px canvas, since three's Color only parses hex / rgb / hsl.
