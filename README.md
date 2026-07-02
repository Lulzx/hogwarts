# WorldHopper

An explorable **WebXR** experience built with [Three.js](https://threejs.org/) —
wander a moody forest, step into a stadium, or roam the **Hogwarts** castle and
grounds, all in the browser. Runs on desktop with mouse + keyboard, and in
immersive VR on headsets like Apple Vision Pro.

> Mirrored from https://hogwarts-production.up.railway.app/

## Worlds

- **Forest** — an atmospheric woodland with terrain, trees, undergrowth, a
  river, wildlife, and volumetric fog. The starting world.
- **Pioneer Field** — a stadium with bowl seating, an outfield, a concourse,
  and interior spaces.
- **Hogwarts** — the castle and grounds, including the Great Hall and
  classroom interiors.
- **Seville** — a town of facades, props, NPCs, and ambience.

## Run it

From this directory, serve the files over HTTP:

```bash
python3 -m http.server 8123
```

Then open http://localhost:8123/

Any static server works. `file://` won't — ES modules + `fetch` need HTTP.

## Controls

**Desktop**
- Click to look around · **WASD** to walk · **Shift** to run · **Esc** frees the mouse

**VR (Vision Pro / WebXR)**
- Enter immersive mode, then pinch once to start walking where you look,
  pinch again to stop, hold to hurry.

## Notes

- Three.js r0.160 loads from the jsdelivr CDN (import map in `index.html`) —
  needs internet for the first load, or swap to a local copy.
- Hosts whose hostname starts with `hogwarts`, plus `localhost` / `127.0.0.1` /
  `[::1]`, boot straight into the Hogwarts castle. Other hosts show the
  WorldHopper title screen and start in the forest.
  Force Hogwarts anywhere with `?world=hogwarts`.
- Dev auto-reload (polling file mtimes) runs only on localhost and reloads the
  page when you edit a source file. Disable it with `?noreload=1`.

## Structure

```
index.html        entry point + import map + intro/dev-reload logic
js/               engine: movement, xr, fog, director, map, transitions, HUD
worlds/           per-world scene modules (forest, stadium, hogwarts, seville)
data/             maps, roster, script, radar JSON
assets/           PBR texture sets
```

## Tech

Vanilla JavaScript ES modules · Three.js · WebXR · WebGL — no build step.

## Credits

Original work by [@mattshumer_](https://x.com/mattshumer_/status/2072511611705692298);
this repo is a crawled/downloaded mirror of that deployment.
