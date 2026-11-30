# Meme sound effects (soundboard) — design

Date: 2026-11-29

## Goal

Gen Z / TikTok meme sound effects hidden around the site as easter eggs: typed words,
existing fx actions, a hidden soundboard panel, and terminal commands. Same spirit as the
"67" clip (SixSeven.jsx) but audio-only and many more of them.

## Assets

Nineteen short clips (a twentieth, "erm what the sigma", was cut later) pulled from public YouTube sound-effect uploads with yt-dlp, then
trimmed (leading silence removed, capped at 5–7 s), loudness-normalised (-14 LUFS, -1.5 dBTP),
faded out, and encoded as mono 96 kbps mp3 in `public/sfx/`. ~770 KB total.
Source video ids are recorded in `src/fx/sfx.js` next to each entry.

| id | sound | YouTube id |
|---|---|---|
| fahh | FAHH scream (Taileons) | VP6eZu3SAak |
| horse | horse whinny | 8H299dMuZ8M |
| grenade | BlueRyai "GRENADE" | qgLm4AHJ4_Y |
| boom | Vine boom | Oc7Cin_87H4 |
| pipe | metal pipe falling | iDLmYZ5HqgM |
| bruh | Bruh sound effect #2 | 2ZIpFytCSVc |
| sus | Among Us sting | OXXoI2MF-Gs |
| fart | reverb fart | Q_9VMaX61nI |
| bong | Taco Bell bong | umqA5IMx_2I |
| xperror | Windows XP error | 0lhhrUuw2N8 |
| yippee | Yippee (tbh creature) | d1NjkYjRn34 |
| violin | sad violin | 7ODcC5z6Ca0 |
| ohno | oh no no no laugh | MHfiNSsqOF0 |
| augh | AUGHHH | gft2w1d6gZE |
| oof | Roblox oof | 3w-2gUSus34 |
| wilhelm | Wilhelm scream | r6JK-gRELI0 |
| fortnite | Fortnite death | la2tCfiXZYw |
| eating | Minecraft eating | Fiaf796kieI |
| boowomp | SpongeBob boo-womp | Xsrjy7140Lw |

## Components

- `src/fx/sfx.js` — the catalog (`SFX`), `playSfx(id)`, mute state (`isMuted`, `setMuted`,
  `toggleMuted`, saved in localStorage `eo-sfx-muted`), and `matchSoundWord(buffer)` which maps
  the FxProvider letter buffer to a sound. One `Audio` element per sound, created on first play
  and reused (rewind + play). Autoplay refusals are swallowed.
- `src/fx/Soundboard.jsx` — the hidden panel: a grid of buttons, one per sound. Opens by typing
  `sounds` or terminal `sounds`/`soundboard`. Esc or backdrop closes. Has the mute switch.
  Opening it finds the `soundboard` egg.
- `FxProvider.jsx` — typed words from the catalog trigger `playSfx` + a popup (first one finds the
  `noise` egg); `M` toggles mute; `X` shockwave plays `boom`; god mode plays `yippee`.
- `Terminal.jsx` — `sounds`, `play <name>`, `mute` commands; `rm` plays `xperror`,
  `sudo` is quiet.
- `NotFoundPage.jsx` plays `violin`; `SiteShell.jsx` logo egg plays `bruh`.
- `Overlays.jsx` — `M` in the shortcuts list; renders `<Soundboard />`.

## Not doing

No audio sprite, no Web Audio API, no volume slider. Sounds never autoplay without a prior
user gesture (browsers block it; we just fail quietly).
