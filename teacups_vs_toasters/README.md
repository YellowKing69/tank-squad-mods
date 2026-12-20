# TeaCups vs Toasters

A little browser tank-gunnery trainer: teacups (T-34's 76.2 mm F-34) vs toasters (Tiger's 8.8 cm KwK 36) on 1 km of low-poly hills.
Three.js, plain Lambert shading, no build step, no plug-ins.

## Run it
Double-click `run.bat`. Nothing to install: it uses Node if the PC has it, otherwise a tiny PowerShell server built into Windows (`serve.ps1`). It starts a tiny local server and opens
http://localhost:8123. Browsers will not load the `.glb` models straight from a file, so the server is needed.
Close the black window to stop it.

## Controls
| Key | What |
|---|---|
| W A S D | drive |
| Mouse | aim (turret and gun follow at their real traverse speed) |
| Click / Space | fire |
| 1 / 2 | APHE / HE (switching reloads) |
| Shift | gunner sight (toggle); wheel = low / high zoom |
| B | binoculars (toggle); wheel = 7x / 12x, shows range |
| Alt + wheel (or Alt + mouse up/down) | set the sight range in 25-50 m steps (0-1500 m). The gun is raised for that range and the reticle stays on the target, like a real range drum |
| T | pen indicator (off at start): runs the real pen solver on what you aim at (green = kill, yellow = pen, red = bounce/stop) |
| R | range readout on/off: measured range to what the crosshair is on (far right of the sight line; under the set range outside) |
| X | x-ray replays on/off |
| Esc | pause (M in pause = menu) |

## Penetration model (`js/ballistics.js`)
- Flight: gravity + quadratic drag (per-shell drag coefficient), 240 Hz sub-steps.
- Capability: de Marre form, P ~ v^1.43 m^0.71 d^-1.07, calibrated on PzGr 39 at 810 m/s = 145 mm.
- Per plate: obliquity from the face normal, normalisation (4 deg for APHE), overmatch (shell > 2x plate flattens
  the slope effect), ricochet band from 65-70 deg up, residual velocity after a pen, so layers are solved one by one.
- APHE arms on plates >= 12 % of calibre and bursts ~1-1.5 m later. HE breaches ~15-18 mm only.
- What kills: the gingerbread crew. A direct hit, the burst within ~1.9 m, or spall passing close breaks them.
  Other pens cost hit points (weak spot x3). Tread hits break a track for 8 s.

## Armour
- Teacup: cup wall 45 mm porcelain (the curve gives T-34 style slope; edge hits bounce), treads 20 mm.
  (The prepped model's extras say 6 mm china; the game sets 45 mm in `js/tank.js` so it is worth playing.)
- Toaster: front slab 100 mm, body 80 mm front / 60 mm sides and rear / 25 mm top, 8 mm skirts. The smiley mouth is
  an opening: 10 mm, straight inside.

## Sounds (`sounds/`)
- `engine_slow.wav`: engine loop; its speed stretches -20 % .. +20 % with throttle (toaster a touch lower).
- `inside_gunenr_sight_shot.wav`: your own shot while in the gunner sight.
- `outsideexplosion.wav`: any gun heard from outside. Full volume within ~50 m, then quieter, lower-pitched and
  muffled with range (about 3 % at 1 km), and it arrives late at the speed of sound (~3 s at 1 km).
- `hit.wav`: you are hit.
- Optional extras, silent if missing: `hit_pen`, `hit_ricochet`, `hit_nonpen`, `explosion`, `ground_hit`, `crew_break`, `reload_done`.
Originals live in `..\sounds\`; copies are in `game\sounds\`.

## Files
`js/main.js` loop, cameras, HUD · `js/tank.js` vehicles, treads, turret · `js/ballistics.js` shells and pen ·
`js/xray.js` hit replay · `js/terrain.js` hills and trees · `js/fx.js` smoke · `js/ai.js` opponents · `js/audio.js`.
Models are copies of `..\prepped\*.glb` in `models/`; copy them again after re-prepping.

## SketchFab Credits for Models
Toaster: blkelly (CC BY 4.0)
Tea cup: Saba.Lanchava (CC BY 4.0)
Gingerbread man: Jamick C (CC BY 4.0)
Tank helmet: mustard gas (Sketchfab Standard)
Flak 8.8: SlavikMyakish (CC BY 4.0)
PaK 40 / ZiS-3: Pavluha (CC BY 4.0)
Tracks: blaze71643 (CC BY 4.0)
