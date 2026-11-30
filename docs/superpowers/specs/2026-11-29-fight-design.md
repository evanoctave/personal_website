# /fight — stick figure 1v1 — design

Date: 2026-11-29. Follows the meme sound effects spec (2026-11-29-meme-sfx-design.md).

## Goal

A hidden page where two stick figures fight, SIFU-style combos, 2D ragdoll physics. Every landed
hit plays a random sound from the soundboard. When a combo ends, a Fortnite flint-knock or heavy
sniper shot plays, plus the horse whinny. Two players on one keyboard, or one player vs a CPU.

## Reaching it

- Route `/fight`, rendered inside SiteShell (header/footer stay). No nav link.
- Type `fight` anywhere (FxProvider WORDS), or terminal `ls -a` → `cd fight`.
- Visiting finds the `fight` egg ("Picked a fight"). Tab title "Fight".

## Controls

| action | P1 | P2 |
|---|---|---|
| move | A / D | ← / → |
| block | S (hold) | ↓ (hold) |
| jab | Q | U |
| hook | W | I |
| uppercut | E | O |
| kick | R | P |
| start / rematch | Enter | Enter |

Mode buttons on the page: **2 players** / **vs CPU**. Default 2 players. In CPU mode P2 is driven by
`ai.js`: walks toward P1, attacks when in range on a cooldown, blocks a hit some of the time, backs
off after taking a combo.

While the page is mounted its key handler runs in the capture phase and sets `event.fxClaimed` for
game keys; FxProvider's handler returns early when that flag is set, so I/T/G/X, 1–5 and typed words
don't fire mid-fight. `/`, `` ` ``, `?`, Esc and 67 still work.

## Simulation (`src/components/fight/engine.js`, pure, no DOM)

- Fixed step (1/120 s, several substeps per frame). World: ground line, left/right walls.
- A fighter is 11 verlet points (head, neck, hip, L/R elbow, hand, knee, foot) joined by distance
  constraints, plus an angle-ish constraint keeping the torso roughly upright while standing.
- **Poses**: a table of target offsets (relative to hip, facing right; mirrored for left) for `idle`,
  `walk` (2 frames), `block`, and each move's `windup` / `hit` / `recover` frames. Points are pulled
  toward targets with a spring whose strength is the fighter's `control` (1 = standing, 0 = ragdoll).
- **Fighter state**: `idle | walk | attack | hitstun | block | ko`. `attack` carries move id + frame
  timer. Moves: jab (fast, short, low damage), hook (slower, spin, knockback sideways), uppercut
  (launches up), kick (long reach, big push). Chaining: starting a new move inside the previous move's
  recover frames is allowed (cancel window), so jab-jab-hook and kick-uppercut flow.
- **Hits**: during a move's `hit` frames the striking hand/foot is a circle (radius ~14) tested against
  the opponent's head circle and torso segment. One hit per move. On hit: damage to hp, impulse on the
  nearest points (direction by move), `control` drops to ~0.15 for the hitstun time and ramps back.
  Blocking (facing the attacker, holding block): damage ×0.2, impulse ×0.3, no hitstun, tiny pushback.
- **Combo**: per attacker, `comboHits` and `comboTimer`. A landed hit sets timer = 0.9 s and increments.
  Timer reaching 0 with `comboHits ≥ 2` emits `comboEnd` and resets. KO ends the combo immediately.
- **KO**: hp ≤ 0 → state `ko`, control 0 forever, body falls and tumbles. Round over; Enter resets both.
- **Events** (array drained each frame): `{ type: 'hit', by, move, blocked }`, `{ type: 'comboEnd', by, hits }`,
  `{ type: 'ko', who }`. The page turns these into sounds and pops.

## Sounds (page)

- `hit` (not blocked) → random id from `HIT_SOUNDS` (boom, pipe, bruh, oof, augh, fahh, bong, fart,
  grenade, sus, eating, boowomp, wilhelm, yippee, xperror, sigma, fortnite). Blocked → `boowomp`.
- `comboEnd` → one of `flintknock` / `heavysniper`, and `horse`.
- `ko` → `ohno`.
- `flintknock` and `heavysniper` join `SFX` (words `flint`, `sniper`) so they're on the soundboard.
- All through `playSfx`, so M / mute applies. First hit finds the `noise` egg via FxProvider `sound`?
  No: hits call `playSfx` directly (no popup, no shake); the page calls `findEgg('fight')` on mount.

## Drawing (`draw.js`)

Canvas 2D, colors from `--fg` / `--bg` / `--muted` / `--line` (re-read when invert changes). Stick
figures as round-capped strokes, head as circle. HP bars top left/right, combo counter near the attacker
("3 HIT"), hit sparks (short-lived rings) at impact, "K.O." in big serif when it ends, hint text
("Enter to start · Q W E R / U I O P") when idle. Canvas sized to its container, 16:9-ish, max ~900 px.

## Files

- `src/components/fight/engine.js`, `engine.test.js` — sim + tests (hit lands, block halves, combo end
  event timing, KO ragdolls, walls).
- `src/components/fight/ai.js` — CPU input from world state.
- `src/components/fight/draw.js` — render.
- `src/pages/FightPage.jsx` — canvas, loop, keys, mode buttons, sounds, egg.
- Edits: `App.jsx` route, `SiteShell.jsx` title, `Terminal.jsx` HIDDEN, `FxProvider.jsx` (egg, `fight`
  word, `fxClaimed`), `sfx.js` (two sounds), `site.css` `.fight`.

## Not doing

No touch controls (desktop keyboard thing; phone shows a note). No online. No sprites. No audio sprite.
