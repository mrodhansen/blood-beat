# BEATBLOOD — Art Direction, Sprites, Textures & Vibes Specification

## Game Vision
**BEATBLOOD** is a high-energy 3D third-person tactical rhythm dueler played across **two attached 5×5 neon arena grids** (10 tiles deep × 5 tiles wide) viewed from a locked 3rd-person camera behind the near player. Players move, shoot, and build energy barriers on beat, and activate character abilities via real-time **Friday Night Funkin' (FNF)** side-lane solos.

**Visual Aesthetic:** Bold cel-shaded cyberpunk rhythm-arcade (*Hi-Fi Rush* × *Jet Set Radio* × *Mega Man Battle Network* × *Friday Night Funkin'*). High contrast silhouettes, electric neon highlights on deep obsidian/midnight concert-arena surfaces, unmistakable readability from a 3rd-person 3D camera.

## Required Tooling: Use Nano Banana 3 through `agy`
Generate ALL textures, sprites, portraits, and arena artwork using Nano Banana 3 via the `agy` CLI:

```bash
agy --dangerously-skip-permissions --no-server -p "Use the image-generator subagent (Nano Banana) to generate <DETAILED PROMPT> and save the image file. Reply with the exact absolute file path of the generated image."
```

After `agy` generates an image, copy it into the target path below.
- For **character sprites** (`web/assets/sprites/*.png`), generate them on a **solid pure chroma-green (`#00FF00`) or pure flat white/black background** (whichever contrasts cleanly with the character's palette — e.g. solid magenta `#FF00FF` for green/cyan characters or solid bright green `#00FF00` for non-green characters, or solid dark `#050508` with clean edge flood-fill) and use Python + `PIL` (Pillow) to cleanly remove the background into a **crisp transparent-background PNG** (512×512, tightly framed with bottom feet aligned near y=490 so billboarded 3D sprites stand cleanly on the 5×5 grid tiles!).
- Inspect every generated image and check its dimensions, alpha channel, and visual cohesion. Regenerate or refine any asset that looks muddy, cropped, or inconsistent.

## Required Deliverables (Exact Paths)

### 1. Character Sprites (512×512 RGBA PNG, transparent background, feet anchored near bottom)
1. `web/assets/sprites/vex_idle.png` — **VEX** (Neon Synth-Sniper): Sleek cyber-punk sharpshooter with glowing electric-cyan visor, dark cropped jacket with magenta neon piping, holding a glowing synth-rail carbine in an athletic ready stance. Bold cel-shaded outlines, crisp full-body silhouette.
2. `web/assets/sprites/vex_cast.png` — **VEX (FNF Solo Stance)**: VEX leaning back shredding a holographic synth-keytar / holding a glowing neon mic, surrounded by electric cyan and magenta soundwave sparks.
3. `web/assets/sprites/bastion_idle.png` — **BASTION** (Heavy Bass Architect): Bulky armored mecha-DJ vanguard in matte obsidian & molten gold/crimson heavy plating, oversized bass-cannon speaker gauntlets, heroic wide stance.
4. `web/assets/sprites/bastion_cast.png` — **BASTION (FNF Solo Stance)**: BASTION slamming glowing golden bass-gauntlets into an airborne shockwave equalizer ring, molten gold & crimson sparks.
5. `web/assets/sprites/lyra_idle.png` — **LYRA** (Phantom Tempo Weaver): Agile cyber-vocalist with glowing acid-violet & emerald holographic scarf/cape, levitating slightly above neon waveform rings, sleek glowing headphones.
6. `web/assets/sprites/lyra_cast.png` — **LYRA (FNF Solo Stance)**: LYRA floating mid-sing into a crystalline emerald/violet mic surrounded by glowing glitch musical notes and beat rings.

### 2. Character Portraits (512×512 RGB/RGBA PNG, dramatic bust-up icon for Character Select & HUD)
7. `web/assets/portraits/vex.png` — Stylized cel-shaded bust portrait of VEX, electric cyan & magenta rim lighting, dark studio backdrop.
8. `web/assets/portraits/bastion.png` — Stylized cel-shaded bust portrait of BASTION, molten gold & crimson rim lighting, dark studio backdrop.
9. `web/assets/portraits/lyra.png` — Stylized cel-shaded bust portrait of LYRA, acid violet & emerald rim lighting, dark studio backdrop.

### 3. 3D Arena & Barrier Textures (512×512 PNG, clean top-down/flat game textures)
10. `web/assets/textures/tile_p1.png` — Flat top-down 2D game texture of a single dark obsidian sci-fi arena floor tile with beveled metallic edges, subtle carbon-hex micro-pattern, and glowing electric-cyan (`#00F0FF`) border circuit lines. Perfectly square, no perspective distortion.
11. `web/assets/textures/tile_p2.png` — Matching flat top-down 2D game texture of a dark obsidian sci-fi arena floor tile with glowing hot-crimson/magenta (`#FF2A6D`) border circuit lines. Perfectly square, no perspective distortion.
12. `web/assets/textures/barrier_p1.png` — Flat front-facing sci-fi energy shield barrier texture: glowing cyan hexagonal hard-light forcefield lattice with bright rim energy and dark translucent center cells.
13. `web/assets/textures/barrier_p2.png` — Flat front-facing sci-fi energy shield barrier texture: glowing hot-crimson/orange hexagonal hard-light forcefield lattice.
14. `web/assets/textures/barrier_gold.png` — Flat front-facing heavy fortified golden-amber hexagonal energy bastion wall texture with glowing metallic frame.
15. `web/assets/textures/seam_floor.png` — Flat top-down neon arena center-line divider strip texture with pulsing white/gold hazard chevrons and cyber audio waveform bars.

### 4. Arena Backdrop (1024×512 PNG, panoramic concert-arena horizon)
16. `web/assets/arena/stage_backdrop.png` — Wide panoramic 3D stage background of a massive dark cyberpunk rhythm concert coliseum at night: towering neon sound-equalizer skyscrapers, volumetric magenta/cyan/gold spotlights cutting through atmospheric haze, starry deep indigo void above. No characters or floor grid in foreground.

### 5. Vibe & Theme Manifest (`web/assets/vibes.json`)
Write `web/assets/vibes.json` matching this schema (feel free to tune colors/intensities to harmonize perfectly with the generated art):
```json
{
  "version": 1,
  "themeName": "Neon Coliseum",
  "arena": {
    "skyColor": "#070612",
    "fogColor": "#0c0920",
    "fogNear": 14,
    "fogFar": 42,
    "ambientColor": "#3a3466",
    "ambientIntensity": 1.1,
    "p1LightColor": "#00f0ff",
    "p2LightColor": "#ff2a6d",
    "seamGlowColor": "#ffe066",
    "equalizerColors": ["#00f0ff", "#ff2a6d", "#b54cff", "#ffb703"]
  },
  "characters": {
    "vex": {
      "primary": "#00f0ff",
      "secondary": "#ff2a9d",
      "glow": "#38f8ff",
      "tagline": "NEON SYNTH-SNIPER"
    },
    "bastion": {
      "primary": "#ffb703",
      "secondary": "#ff3b30",
      "glow": "#ffd166",
      "tagline": "HEAVY BASS ARCHITECT"
    },
    "lyra": {
      "primary": "#b54cff",
      "secondary": "#00f5a0",
      "glow": "#d48cff",
      "tagline": "PHANTOM TEMPO WEAVER"
    }
  },
  "assets": {
    "sprites": {
      "vex_idle": "assets/sprites/vex_idle.png",
      "vex_cast": "assets/sprites/vex_cast.png",
      "bastion_idle": "assets/sprites/bastion_idle.png",
      "bastion_cast": "assets/sprites/bastion_cast.png",
      "lyra_idle": "assets/sprites/lyra_idle.png",
      "lyra_cast": "assets/sprites/lyra_cast.png"
    },
    "portraits": {
      "vex": "assets/portraits/vex.png",
      "bastion": "assets/portraits/bastion.png",
      "lyra": "assets/portraits/lyra.png"
    },
    "textures": {
      "tile_p1": "assets/textures/tile_p1.png",
      "tile_p2": "assets/textures/tile_p2.png",
      "barrier_p1": "assets/textures/barrier_p1.png",
      "barrier_p2": "assets/textures/barrier_p2.png",
      "barrier_gold": "assets/textures/barrier_gold.png",
      "seam_floor": "assets/textures/seam_floor.png"
    },
    "arena": {
      "stage_backdrop": "assets/arena/stage_backdrop.png"
    }
  }
}
```
