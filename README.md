# BLOOD BEAT

A 3D third-person tactical rhythm arena game on two attached 5×5 grids, written in the [Blood](https://github.com/anomalyco/blood) programming language and compiled to WebAssembly with a Blood HTTP/WebSocket multiplayer server.

## Demo Video

A 26-second gameplay trailer is included in the repository: [`blood-beat-demo.mp4`](./blood-beat-demo.mp4).

## How to Play

- **Arrow keys:** Move on the beat across your 5×5 grid (or hit incoming notes during an ability solo).
- **`A`:** Shoot on the beat (2-beat cooldown). Better timing deals more damage; colliding shots cancel each other out.
- **`S`:** Build a barrier on the beat (3-beat cooldown). Better timing gives more barrier health.
- **`Q` / `W` / `E`:** Trigger character abilities (after a 1-beat lead-in, play the real-time rhythm sequence on the side lane to fire the ability).
- **Combo system:** Stay on beat without skipping beats to build your combo streak, scaling action power up to 2.00× and increasing your combo score.

### Characters

- **VEX:** `Q` Volley · `W` Railgun · `E` Barrage
- **BASTION:** `Q` Aegis · `W` Seismic · `E` Reflect
- **LYRA:** `Q` Blink · `W` Mines · `E` Nova

## Architecture

Almost all CPU-side logic is written in Blood:

- `core/`: 5×5 grid rules, beat clock, timing windows, cooldowns, combo scaling, all 9 abilities, rhythm note generation/judging, and CPU opponent.
- `render3d/`: Pure Blood 3D graphics engine (3D math, binary GLB model parser and vertex baker, procedural geometry for the deck and concert venue, two-link inverse kinematics fighter animation, off-axis locked camera, mirrored floor reflection camera, lobby faceoff camera, combat FX, and 480-particle bouncing spark physics). Zero Three.js.
- `ui/`: Pure Blood UI built on Blood's official `ui` and `ui.web` packages (lobby, character/track/difficulty selectors, online room panel with native text field, controls overlay, in-match HUD, life/hype meters, beat track, action keys, FNF rhythm note highways, and match-over screen). Zero Tailwind and zero HTML UI templates.
- `wasm/`: WebAssembly exports compiling `core` + `render3d` + `ui` into `web/beatblood.wasm`.
- `server/`: Blood HTTP static file server and WebSocket online matchmaking/simulation server.
- `web/`: Thin browser host (`gl_renderer.js` for WebGL2 shaders, `ui_host.js` for Blood's `ui.web` canvas surface, `audio.js` for Web Audio/music/announcer, and `app.js` bridge).

The earlier Three.js version is preserved on branch `backup/threejs-v1` (tag `v1-threejs-backup`).

## Build & Run

Requires the `blood` toolchain (`~/.blood/bin/blood`) and LLVM/LLD 22 for WebAssembly builds:

```bash
make all    # typecheck, run Blood tests, build web/beatblood.wasm and dist/beatblood-server
make serve  # build and start server on http://localhost:8787
```
