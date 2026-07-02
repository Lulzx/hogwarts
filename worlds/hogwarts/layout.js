// worlds/hogwarts — shared layout constants. BOTH terrain.js and castle.js
// import these; they are the contract that keeps the rock, the water and the
// architecture agreeing with each other. Compass: castle plateau at the
// origin; the Great Lake fills the basin to the SOUTH (+z); the viaduct runs
// EAST (+x) to a second crag; the boathouse cove is SW; the player spawns on
// the south lawn looking north at the full silhouette.

export const PLATEAU_Y = 26;     // castle stands on a rock plateau (m)
export const PLATEAU_R = 150;    // flat-ish plateau top radius
export const LAKE_Y = 0.0;       // Great Lake water level
export const CRAG_X = 300;       // east crag center (viaduct far end)
export const CRAG_Y = 24;        // east crag top height
export const WORLD_RADIUS = 900; // soft walk boundary
export const SPAWN = { x: 0, z: 175 }; // south lawn, full-castle view
