# /fight throw + mount finisher + clip sounds — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the `H L` throw, the grab → mount → pound finisher, and swap the fight's sounds for ten clips cut from the Sleeping Dogs TikTok, per the addendum in `docs/superpowers/specs/2026-11-29-fight-design.md`.

**Architecture:** The sim (`engine.js`, pure, tested with vitest) gains one move, one reaction and four states; `scene.js` gains poses and a mount camera; `ai.js` learns to mount; `FightPage.jsx` remaps events to sounds. No new files besides the mp3s.

**Tech Stack:** React + Vite, three.js, vitest.

---

### Task 1: sounds in the catalog
**Files:** Modify `src/fx/sfx.js` (SFX table). `public/sfx/{thud1,thud2,thud3,throw,slam,smack1..5}.mp3` already copied.
- [ ] Add ten entries, `tt: '7713833748785155358'` instead of `yt`. Run `npx vitest run src/fx` → green.

### Task 2: throw (engine, TDD)
**Files:** `src/components/fight/engine.js`, `engine.test.js`.
- [ ] Test: `H` then `L` from 1.2 m → hits `kick`, `throw`; other ends `down`, moved > 1.5 m, `down` event. Test: blocking other still gets thrown.
- [ ] Add `REACTIONS.fling`, `MOVES.throw` (`grab: true`), block skip, landing into `down` with `reaction.down`. Green.

### Task 3: mount (engine, TDD)
- [ ] Test: knock other down (H H), heavy within reach → `grab` event, states `grab`/`pinned`; after 0.35 s attacker `mount`. Light ×3 → 3 `hit` events with `move: 'pound'`, hp −15, combo 3. No input 2 s → `mountEnd`, attacker `idle` eventually, other `down` then `idle`. Test: 6 pounds end it. Test: pinned other's inputs do nothing; a jab from a third state can't hit a pinned body (n/a: 2 fighters; assert normal `tryHit` skip via pound only). Test: KO in mount → `ko` event, `flat: true`, phase over.
- [ ] Implement: `MOUNT` knob, `applyInput(f, input, events, who, other)`, states, `pound` hit in `tick`, `animOf` names (`grab`, `mount`, `pound_l`/`pound_r`, `pinned`, `stand`, `ko_flat`). Green.

### Task 4: CPU
**Files:** `src/components/fight/ai.js`.
- [ ] Mount when other floored/staggered in reach; light every frame in mount; return idle input when pinned; add `['H','L']` to STRINGS.

### Task 5: scene
**Files:** `src/components/fight/scene.js`.
- [ ] Poses: `ATTACKS.throw`, `CLIPS.hit_fling`, `grab`, `mount`, `pound_l`, `pound_r`, `pinned`, `stand`, `ko_flat`. `MOUNT` pose constant. `CAM.mount` override when any fighter is in grab/mount/pound.

### Task 6: page
**Files:** `src/pages/FightPage.jsx`.
- [ ] Sound constants per the spec table; `grab` event → `slam` + flash `GRAB`; `MOVE_TEXT` throw/pound; intro paragraph + strings help line; `comboEnd` silent.

### Task 7: verify + commit
- [ ] `npx vitest run` green, `npm run build` green, headless-Chrome harness smoke (optional). Commit by path (engine, ai, scene, page, sfx.js, public/sfx/*.mp3, spec, plan). No push.
