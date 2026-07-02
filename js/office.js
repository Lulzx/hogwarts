// js/office.js — placeholder manager's office at the stadium's office anchor.
//
// Upstream ("Baseball Stadium"/) is building real interiors; until they land,
// this little room behind home plate hosts the lineup lesson (PLAN.md anchor
// contract: beats ship against placeholder geometry at the anchor fallback,
// and when the real office arrives we re-sync, retire this file, and point
// the anchor at the real room). The whiteboard renders data/roster.json —
// the same file the director grades against, so the wall and the answers can
// never disagree.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const ANCHOR = { x: 7.5, y: 0, z: -9 }; // = stadium adapter managersOffice fallback (open foul ground: r=11.7, bowl front at 15.85)

export async function createOffice(app, director) {
  const stadium = app.worlds.stadium;
  if (!stadium) return null;

  let roster = null;
  try {
    roster = await (await fetch('./data/roster.json')).json();
  } catch (e) {
    console.warn('[office] roster.json missing — whiteboard will be blank');
  }

  const group = new THREE.Group();
  group.name = 'managers-office';
  group.position.set(ANCHOR.x, 0, ANCHOR.z);
  // door (local +z wall gap) faces the GATE SPAWN — that's where kids
  // actually approach from, so the doorway + glowing welcome mat greet them.
  // (QA found the original +Math.PI flipped the doorway away entirely.)
  const FACE = { x: 0, z: -13 }; // stadium 'gate' spawn
  group.rotation.y = Math.atan2(FACE.x - ANCHOR.x, FACE.z - ANCHOR.z);

  // --- materials (stadium scene = classic fog; standard materials, no tags)
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x8a8378, roughness: 0.9 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x5d5046, roughness: 0.95 });
  const deskMat = new THREE.MeshStandardMaterial({ color: 0x6e4f33, roughness: 0.7 });

  const W = 5, D = 4.2, H = 2.7, T = 0.12; // fits fully inside open foul ground
  // [hopper-perf round 3] identical geometry, merged by material+shadow flags
  // (this little room was 24 draw calls of individual boxes).
  const box = (w, h, d, x, y, z, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    return g;
  };
  const floor = new THREE.Mesh(box(W, T, D, 0, T / 2, 0), floorMat);
  floor.receiveShadow = true;
  group.add(floor);

  // back wall (whiteboard wall), two side walls, front wall with a doorway gap
  const wallY = (H - T) / 2 + T;
  const walls = new THREE.Mesh(mergeGeometries([
    box(W, H - T, T, 0, wallY, -D / 2),                        // back
    box(D, H - T, T, -W / 2, wallY, 0, Math.PI / 2),           // left
    box(D, H - T, T, W / 2, wallY, 0, Math.PI / 2),            // right
    box(W / 2 - 0.7, H - T, T, -(W / 4 + 0.35), wallY, D / 2), // front-left of door
    box(W / 2 - 0.7, H - T, T, W / 4 + 0.35, wallY, D / 2),    // front-right of door
  ]), wallMat);
  walls.castShadow = walls.receiveShadow = true;
  group.add(walls);
  // roof + lintel never had shadow flags — kept in their own merged mesh
  const roofLintel = new THREE.Mesh(mergeGeometries([
    box(W, T, D, 0, H, 0),
    box(1.4, H - 2.1, T, 0, 2.1 + (H - 2.1) / 2, D / 2),
  ]), wallMat);
  group.add(roofLintel);

  // --- make the doorway READ as a door (playtest: "there's no door — you
  // have to walk through a wall"): dark-green jambs + header, an open door
  // leaf parked against the wall, and a glowing MANAGER'S OFFICE sign.
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x2e4434, roughness: 0.6 });
  group.add(new THREE.Mesh(mergeGeometries([
    box(0.14, 2.16, 0.22, -0.77, 1.08 + T, D / 2),
    box(0.14, 2.16, 0.22, 0.77, 1.08 + T, D / 2),
    box(1.7, 0.16, 0.22, 0, 2.18 + T, D / 2),
  ]), trimMat));
  // open door leaf, swung flat against the outside wall — says "come in"
  const leaf = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 2.05, 0.66),
    new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 0.55 })
  );
  leaf.position.set(-1.1, 1.06 + T, D / 2 + 0.36);
  leaf.rotation.y = Math.PI / 9;
  group.add(leaf);
  // glowing sign over the door
  const signCv = document.createElement('canvas');
  signCv.width = 512; signCv.height = 96;
  const sg = signCv.getContext('2d');
  sg.fillStyle = '#1d2a20'; sg.fillRect(0, 0, 512, 96);
  sg.strokeStyle = '#caa84e'; sg.lineWidth = 6; sg.strokeRect(5, 5, 502, 86);
  sg.font = 'bold 46px Georgia, serif'; sg.textAlign = 'center'; sg.textBaseline = 'middle';
  sg.shadowColor = '#ffd98a'; sg.shadowBlur = 16; sg.fillStyle = '#ffe2a8';
  sg.fillText("MANAGER'S OFFICE", 256, 50);
  const signTex = new THREE.CanvasTexture(signCv);
  signTex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(1.9, 0.36),
    new THREE.MeshBasicMaterial({ map: signTex, toneMapped: false })
  );
  sign.position.set(0, 2.48 + T, D / 2 + 0.13);
  group.add(sign);
  // small arrow signs on the back + side walls so an approach from the field
  // never dead-ends at a blank wall
  const arrowCv = document.createElement('canvas');
  arrowCv.width = 384; arrowCv.height = 80;
  const ag = arrowCv.getContext('2d');
  ag.fillStyle = '#1d2a20'; ag.fillRect(0, 0, 384, 80);
  ag.font = 'bold 40px Georgia, serif'; ag.textAlign = 'center'; ag.textBaseline = 'middle';
  ag.fillStyle = '#ffe2a8';
  ag.fillText('OFFICE DOOR →', 192, 42);
  const arrowTex = new THREE.CanvasTexture(arrowCv);
  arrowTex.colorSpace = THREE.SRGBColorSpace;
  const arrowGeo = (x, z, ry) => {
    const g = new THREE.PlaneGeometry(1.5, 0.31);
    g.rotateY(ry);
    g.translate(x, 1.7, z);
    return g;
  };
  group.add(new THREE.Mesh(mergeGeometries([
    arrowGeo(0, -D / 2 - 0.08, Math.PI),       // back wall, facing the field
    arrowGeo(W / 2 + 0.08, 0, Math.PI / 2),    // right side
    arrowGeo(-W / 2 - 0.08, 0, -Math.PI / 2),  // left side
  ]), new THREE.MeshBasicMaterial({ map: arrowTex, toneMapped: false })));

  // desk + chair silhouette (desk casts shadow; legs never did) — parked
  // lengthwise against the LEFT side wall, clear of the door→whiteboard
  // sightline (playtest: "the table blocks the view of the screen")
  const DESK_X = -W / 2 + 0.62, DESK_Z = 0.4;
  const desk = new THREE.Mesh(box(0.9, 0.08, 2.0, DESK_X, 0.78, DESK_Z), deskMat);
  desk.castShadow = true;
  group.add(desk);
  group.add(new THREE.Mesh(mergeGeometries(
    [[-0.35, -0.9], [0.35, -0.9], [-0.35, 0.9], [0.35, 0.9]].map(([dx, dz]) =>
      box(0.07, 0.74, 0.07, DESK_X + dx, 0.37, DESK_Z + dz)),
  ), deskMat));

  // --- whiteboard: the lesson surface ---
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 640;
  drawWhiteboard(canvas, roster);
  const boardTex = new THREE.CanvasTexture(canvas);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 2.0),
    // polygonOffset as belt-and-braces: the board must ALWAYS win depth
    // against its frame (they were coplanar — z-fighting white/dark blocks
    // across the text depending on view angle; Matt's recording, 2026-06-10)
    new THREE.MeshBasicMaterial({ map: boardTex, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  );
  board.position.set(0, 1.55, -D / 2 + T / 2 + 0.05);
  group.add(board);
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(3.36, 2.16, 0.04),
    new THREE.MeshStandardMaterial({ color: 0x3b3b3b, roughness: 0.5 })
  );
  frame.position.set(0, 1.55, -D / 2 + T / 2);
  group.add(frame);

  // warm interior light so the room reads at golden hour
  const lamp = new THREE.PointLight(0xffe2b0, 7, 9, 1.8); // warm, not blown out
  lamp.position.set(0, H - 0.35, 0);
  group.add(lamp);

  // welcome mat glow at the door so kids spot the entrance from the field
  const mat = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 32),
    new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.35, toneMapped: false, depthWrite: false })
  );
  mat.rotation.x = -Math.PI / 2;
  mat.position.set(0, 0.14, D / 2 + 0.7);
  group.add(mat);

  // projector dock: clips played inside the office mount ON the whiteboard
  // wall like a real screen — a free-floating camera-relative hologram in a
  // 5x4m room clipped through walls and furniture (playtest). The projector
  // checks world.projectorDock and snaps here when the player is inside.
  {
    const c = Math.cos(group.rotation.y), s = Math.sin(group.rotation.y);
    const lx = 0, lz = -D / 2 + T / 2 + 0.16;
    stadium.world.projectorDock = {
      x: ANCHOR.x + c * lx + s * lz,
      y: 1.5,
      z: ANCHOR.z + (-s * lx + c * lz),
      faceX: ANCHOR.x,
      faceZ: ANCHOR.z,
      radius: 5.5,
    };
  }

  stadium.scene.add(group);

  let pulse = 0;
  return {
    update(t, dt) {
      pulse = 0.3 + 0.12 * Math.sin(t * 2.1);
      mat.material.opacity = pulse;
    },
  };
}

function drawWhiteboard(canvas, roster) {
  const x = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  x.fillStyle = '#f4f6f2';
  x.fillRect(0, 0, W, H);
  x.strokeStyle = '#d7dbd2';
  x.lineWidth = 6;
  x.strokeRect(6, 6, W - 12, H - 12);

  x.fillStyle = '#1d4ed8';
  x.font = 'bold 52px "Comic Sans MS", "Chalkboard SE", sans-serif';
  x.fillText('TODAY’S LINEUP — HELP!', 40, 76);
  x.strokeStyle = '#1d4ed8';
  x.lineWidth = 3;
  x.beginPath(); x.moveTo(40, 92); x.lineTo(640, 92); x.stroke();

  if (!roster) {
    x.fillStyle = '#444';
    x.font = '40px sans-serif';
    x.fillText('(roster missing)', 60, 200);
    return;
  }

  // DH candidates — the graded task
  x.fillStyle = '#b91c1c';
  x.font = 'bold 40px "Comic Sans MS", "Chalkboard SE", sans-serif';
  x.fillText('Designated Hitter — pick ONE:', 40, 160);
  x.fillStyle = '#222';
  x.font = '36px "Comic Sans MS", "Chalkboard SE", sans-serif';
  roster.dhCandidates.forEach((c, i) => {
    x.fillText(`${c.name}:  ${c.hits} hits in ${c.atBats} at-bats   =  ${c.hits}/${c.atBats}  =  ____ %`, 70, 215 + i * 56);
  });

  // pitchers
  x.fillStyle = '#b91c1c';
  x.font = 'bold 40px "Comic Sans MS", "Chalkboard SE", sans-serif';
  x.fillText('Starting Pitcher — LOWEST runs-per-inning:', 40, 430);
  x.fillStyle = '#222';
  x.font = '36px "Comic Sans MS", "Chalkboard SE", sans-serif';
  roster.pitchers.forEach((p, i) => {
    x.fillText(`${p.name}:  ${p.runsAllowed} runs  ÷  ${p.inningsPitched} innings  =  ____`, 70, 485 + i * 52);
  });
}
