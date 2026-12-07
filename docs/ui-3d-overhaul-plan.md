# UI overhaul plan: 3D campus → laundry room

Branch: `ui/3d-campus`. Nothing here touches `main` or the live site until we decide to merge.

## What we're building

1. **Campus view.** A stylised, pastel 3D model of the University of Nottingham Malaysia campus slowly rotates. The five laundry buildings (i3 Main Laundry, Pangkor, Kapas, Nexus, Radius) stand out, each with a small floating badge showing live status, e.g. "2/4 washers free".
2. **Hyperlapse.** Tap a building and the camera flies in fast: it swoops down, rushes towards the door, flashes white, and lands inside.
3. **Laundry room.** A made-up, clean, aesthetic laundry room (not a copy of the real one). Each washer and dryer is a 3D machine that shows its live state: idle, running with the drum spinning and the time left floating above it, or done with an amber pulse. Tapping a machine opens the same start / ping / "I collected it" sheet we already have.
4. **Back** reverses the flight to the campus.

The current 2D board stays as the default page and as the fallback. The 3D version lives at a new route, `/3d`, until we're happy with it.

## Deadline reality

Submission is **8 Dec, 12:00**. That leaves about 12 hours, and some of that is sleep. So the plan has two tiers:

- **Demo cut (must ship):** campus with simple blocky buildings at the five real coordinates, tap → camera flight → one shared laundry room scene that lays out 2+2 or 4+4 machines from the database, with live states and the existing start sheet.
- **Stretch (only if the demo cut is done by ~09:00):** real building footprints from OpenStreetMap, day/night lighting by local time, post-processing (bloom, depth of field), sound effects, steam particles.

If something is late, cut from the stretch list first, then simplify the flight to a plain zoom. Never cut the 2D fallback.

## Look and feel: pastel

| Token | Hex | Used for |
|---|---|---|
| `--bg` | `#FDF6F0` | sky / page background (cream) |
| `--ground` | `#E8F3E8` | grass (mint) |
| `--path` | `#F3E9DC` | walkways (sand) |
| `--building` | `#F6F1FA` | buildings (lilac white) |
| `--laundry` | `#C9E4F6` | highlighted laundry buildings (baby blue) |
| `--idle` | `#E9E6F2` | idle machine (soft grey-lilac) |
| `--running` | `#A8D8F0` | running machine glow (sky blue) |
| `--done` | `#FFD6A5` | done / waiting for pickup (peach) |
| `--mine` | `#CDB4DB` | your machine outline (lavender) |
| `--ping` | `#FFADAD` | someone pinged (rose) |

- **Materials:** matte (`MeshToonMaterial` or `MeshStandardMaterial` with roughness ≈ 0.9), no harsh specular. Soft ambient light plus one warm directional light with soft shadows.
- **Shapes:** rounded edges everywhere (drei `RoundedBox`), chunky and toy-like, like a clean miniature.
- **Text:** keep the current font. Machine labels and timers are drei `<Html>` overlays, so they stay crisp and readable.

## Tech

All free, open-source, no API keys:

- `three`, `@react-three/fiber` (v9 supports React 19), `@react-three/drei` (camera controls, `RoundedBox`, `Html`, `Instances`, `Environment`).
- Optional stretch: `@react-three/postprocessing`.
- Load the 3D bundle only on `/3d` with `next/dynamic(..., { ssr: false })`, so the 2D page doesn't get heavier. Check `node_modules/next/dist/docs` for how dynamic import works in Next 16.5 before writing it (see AGENTS.md).
- Render on demand (`frameloop="demand"`) except while something animates, so phones don't burn battery.

## Architecture

**Step 0 (blocks everything else; do it first):** move the data logic out of `src/components/Board.tsx` into a hook, `src/lib/useLaundry.ts`. It returns:

```ts
{
  blocks, machines, types, sessions, pings, mine,
  statusOf(machine): Status,        // none | running | done (as today)
  start(machine, minutes), end(session, reason), ping(session),
  alarmInfo, stopAlarm, push, turnOnPush, error, setError, loading, live,
}
```

The 2D `Board` then uses the hook, with no visible change. The 3D views use the same hook, so both views always show the same live data, alarm and push behaviour.

New files:

```
src/app/3d/page.tsx               route shell, dynamic-imports <Experience/>
src/components/3d/Experience.tsx  <Canvas>, which scene is showing, overlays (back button, 2D toggle, alarm banner)
src/components/3d/CampusScene.tsx ground, paths, trees, buildings, status badges
src/components/3d/campus.ts       building list: id, lat/lng → x/z metres, size, colour
src/components/3d/CameraRig.tsx   orbit + flyTo(target) / flyBack()
src/components/3d/RoomScene.tsx   room shell, machine layout from the DB
src/components/3d/Machine.tsx     one washer/dryer: body, door, drum, state visuals
src/components/3d/palette.ts      the colour tokens above
```

### Contracts between the parts

Agree these first so everyone can build at the same time:

```ts
// CampusScene
props: { statusByBlock: Record<string, { washersFree: number; washers: number; dryersFree: number; dryers: number }>;
         onSelect(blockId: string, doorPosition: Vector3): void }

// RoomScene
props: { block: Block; machines: Machine[]; statusOf(m: Machine): Status; isMine(s: Session): boolean;
         onMachineTap(m: Machine): void }

// CameraRig (imperative ref)
flyTo(door: Vector3, durationMs?: number): Promise<void>   // resolves when inside
flyBack(): Promise<void>
```

`Experience` owns `view: "campus" | "flying" | "room"` and `selectedBlockId`. `onMachineTap` opens the existing `StartSheet`, ping and collect actions, rendered as normal HTML over the canvas.

## Campus model

**Demo cut:** hand-placed stylised blocks.

- Use the five laundry coordinates we already have. Put i3 Main Laundry at the origin and convert to metres:
  - `x = (lng − 101.87578945) × 111 320 × cos(2.9429°)`
  - `z = −(lat − 2.94288350) × 110 540`
- All five fit inside about 800 m.
- Add 10–20 filler buildings around them (rough sizes, pastel), so it reads as a campus rather than five boxes.
- Add a lake or plaza, paths, and instanced low-poly trees.
- Laundry buildings are slightly taller, coloured `--laundry`, and carry the floating status badge.
- Hover or tap highlights a building and shows its name.

**Stretch:** real footprints.

- A one-off script, `scripts/fetch-campus.mjs`, queries OpenStreetMap (free Overpass API) for building outlines in the campus area. It saves them to `public/campus.json`, and we extrude them with three's `ExtrudeGeometry`.
- Fetch once and commit the JSON. Overpass timed out twice when we tried it tonight, so don't depend on it live.
- OSM data needs the credit line "© OpenStreetMap contributors" on screen.

**Live elements:**
- Each badge updates from the same live data as the board.
- A building's glow gets stronger the busier it is.
- The campus auto-rotates slowly and pauses while someone is touching it.

Don't use the university crest or logo. Use plain text for names.

## Hyperlapse camera

- **Path:** a smooth curve from the current camera position → above the building → down to door height → through the door. About 1.8 s, slow-fast-slow easing.
- **Feel:**
  - Widen the camera's field of view slightly mid-flight (65° → 80° → 50°) for a "rush" feeling.
  - Optionally add faint speed lines.
  - In the last 200 ms, a white fade swaps the campus scene for the room scene. The room scene starts with the camera just inside the doorway and eases into its resting view.
- **Back:** the same in reverse.
- **Reduced motion** (`prefers-reduced-motion`): skip the flight and simply cross-fade.
- **Preload:** start loading the room scene while the flight runs, so there's no pause at the end.

## Laundry room

- **Room:**
  - Floor with soft tiles, two walls, a window with daylight and a folding table.
  - A laundry basket and a plant for charm.
  - Small (a few hundred triangles of decoration), so it stays fast.
- **Layout:** washers along the back wall and dryers along the side wall. 2+2 for Pangkor and Kapas, 4+4 elsewhere, read from `machines`.
- **`Machine.tsx`:** a front-loader built from primitives: a rounded body, a circular door with a glass ring, a drum, and a small control panel. Dryers have a slightly different panel colour and no detergent drawer.

**States:**
- **None:** `--idle`, still. Label: "No timer".
- **Running:**
  - The drum spins.
  - The door glass glows `--running`.
  - A floating `<Html>` timer counts down (reuse `fmtClock`).
  - A thin progress ring around the door.
- **Done:** `--done` with a gentle pulse, and a bell icon. If pinged, a rose dot shows "pinged N×".
- **Mine:** `--mine` outline, plus a "yours" tag.

**Tap a machine:** the camera nudges towards it and the existing sheet opens: start, ping, collect or cancel, exactly as on the 2D board. The location check, alarms and pushes all keep working because the logic is unchanged.

## Performance and fallbacks

- **Budgets:**
  - 3D JavaScript ≤ ~300 KB gzipped.
  - Under 150 draw calls (use `Instances` for trees and machines).
  - Pixel ratio capped at 2.
  - Shadows only from the one main light.
- **Test devices:** a mid-range Android phone and an iPhone, over the deployed preview link.
- **Fallback to the 2D board:**
  - Automatically, if WebGL isn't available or frame rate stays under ~30 fps for 3 s.
  - Always available through a "2D view" button.
- **Accessibility:**
  - The 2D board remains the accessible version.
  - In 3D, every machine also has an `<Html>` button, so it can be tapped and reached by keyboard.

## Who does what

Everyone branches off `ui/3d-campus` and opens pull requests back into `ui/3d-campus`, never into `main`.

| Who | Branch | Owns | Done when |
|---|---|---|---|
| **omark-22** | `ui/3d-room` | **Step 0:** `useLaundry` hook extraction (first 1–2 h, then tell the others). Then `RoomScene.tsx`, `Machine.tsx`, and wiring taps to the start / ping / collect sheet. | 2D board unchanged after the refactor. In `/3d`, the room shows the right 2+2 or 4+4 machines with live states, and you can start and collect a timer from 3D. |
| **Mylakoid** | `ui/3d-campus-scene` | `CampusScene.tsx`, `campus.ts`, `palette.ts`: buildings at the real coordinates, filler buildings, trees and paths, live status badges, hover/tap highlight, auto-rotate. Stretch: OSM footprints. | Campus rotates, the five laundry buildings show live counts, and tapping one calls `onSelect`. |
| **RandomGuyBlack** | `ui/3d-camera` | `Experience.tsx`, `CameraRig.tsx`, `src/app/3d/page.tsx`: view state, hyperlapse flyTo/flyBack, white-fade scene swap, preload, reduced-motion path, WebGL/FPS fallback, back button and 2D toggle. | Campus → room → campus flight is smooth on a phone, and the fallback works with WebGL disabled. |
| **zkp6c4vr89-coder** (lead) | `ui/3d-campus` | Reviews and merges the three pull requests, fixes integration seams, and deploys a **preview** (`vercel deploy`, without `--prod`) for phone testing. Final call on merging to `main`. | Preview link works end to end on two phones. |

Until Step 0 lands, Mylakoid and RandomGuyBlack can build against fake data that matches the contracts above.

## Timeline (8 Dec)

| Time | Milestone |
|---|---|
| now → 02:00 | Install three/R3F/drei on `ui/3d-campus`. Step 0 hook (omark-22). Grey-box campus and camera flight with placeholder boxes. |
| 02:00 → 06:00 | Sleep (seriously; a broken demo at 12:00 is worse than a simpler one). |
| 06:00 → 09:00 | Room + machines with live states. Pastel pass on the campus. Flight polish. Merge all three into `ui/3d-campus`, then a preview deploy. |
| 09:00 → 10:30 | Phone testing, bug fixes, performance pass. Stretch items only if everything above works. |
| 10:30 → 11:15 | Decide: merge `/3d` into `main` and deploy to production, or demo it from the preview link and keep the 2D board live. |
| 11:15 → 12:00 | Demo run-through, screenshots or recording, submit. |

## Keeping the live site safe

- `main` is the only branch that goes to production. Vercel is **not** connected to GitHub, so pushing branches deploys nothing.
- Preview links come only from running `vercel deploy` (without `--prod`) on this branch. They use the same Supabase database. That's fine, because the 3D view calls the same functions with the same rules.
- If someone later connects Vercel to GitHub, branch pushes become preview deployments, not production, so `main` still stays safe.
- To test without touching real rooms, use the **Test Laundry** room (no location check).

## Risks

| Risk | Mitigation |
|---|---|
| Not enough time | Demo-cut tier, cut order above, 2D fallback always there |
| Slow on phones | On-demand rendering, instancing, pixel ratio cap, auto fallback |
| Step 0 refactor breaks the live 2D board | It's on this branch only; check that the 2D page behaves the same before merging |
| OSM data missing or Overpass down | Hand-placed blocks are the default; OSM is stretch only |
| Merge conflicts | Each person owns separate files; only `Experience.tsx` imports everyone's work |

## Demo script (60 seconds)

1. Open `/3d`: the campus rotates and the badges show live counts.
2. Tap Nexus: the hyperlapse flight into the laundry room.
3. Point out the spinning drums and timers. Tap a free washer in the Test room and type 2 minutes. The countdown skips warnings that aren't shorter than the timer, so 1 minute would give no "1 min left".
4. The "1 min left" push arrives, then the "done" alarm. A second phone pings, and the owner's phone rings.
5. Tap "I collected it". The machine goes idle, and Back flies out to the campus.
