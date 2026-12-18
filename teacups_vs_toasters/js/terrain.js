// Low-poly 1 km arena: faceted green hills, trees and bushes.
import * as THREE from 'three';

// The arena is 1 km square (rim hills from 400 to 500 m); the ground mesh runs on to 800 m
// so there is no bare edge to see past the rim.
export const SIZE = 1600;          // metres, ground mesh
export const HALF = SIZE / 2;
export const PLAY_HALF = 470;      // tanks are kept inside this
const SEG = 200;                   // 8 m cells
const CELL = SIZE / SEG;

// ---------- deterministic noise
function hash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177 | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function smooth(t) { return t * t * (3 - 2 * t); }
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = smooth(x - ix), fz = smooth(z - iz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return (a + (b - a) * fx) * (1 - fz) + (c + (d - c) * fx) * fz;
}
export function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

function rawHeight(x, z) {
  let h = 9 * Math.sin(x * 0.0062 + 1.3) * Math.cos(z * 0.0051 - 0.7)
        + 5 * Math.sin(x * 0.013 + z * 0.0094 + 2.0)
        + 3 * Math.cos(z * 0.017 - x * 0.006);
  h += 7 * (vnoise(x / 90, z / 90) - 0.5) + 2.2 * (vnoise(x / 30 + 17, z / 30 - 9) - 0.5);
  // ring of taller hills round the edge
  const r = Math.max(Math.abs(x), Math.abs(z));
  const rim = THREE.MathUtils.smoothstep(r, 400, 500);
  h += rim * (22 + 12 * vnoise(x / 60, z / 60));
  return h;
}

const N = SEG + 1;
const heights = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = rawHeight(-HALF + i * CELL, -HALF + j * CELL);
const H = (i, j) => heights[THREE.MathUtils.clamp(j, 0, SEG) * N + THREE.MathUtils.clamp(i, 0, SEG)];

// Exact height of the rendered triangle surface (so tanks sit on the facets).
// Cell triangles: (i,j)(i,j+1)(i+1,j) and (i+1,j)(i,j+1)(i+1,j+1).
export function heightAt(x, z) {
  const gx = (x + HALF) / CELL, gz = (z + HALF) / CELL;
  const i = Math.floor(gx), j = Math.floor(gz);
  const fx = gx - i, fz = gz - j;
  if (fx + fz <= 1) {
    const h00 = H(i, j);
    return h00 + (H(i + 1, j) - h00) * fx + (H(i, j + 1) - h00) * fz;
  }
  const h11 = H(i + 1, j + 1);
  return h11 + (H(i, j + 1) - h11) * (1 - fx) + (H(i + 1, j) - h11) * (1 - fz);
}

export function normalAt(x, z, out = new THREE.Vector3()) {
  const e = 1.5;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

// March a ray against the ground. Returns distance or -1.
export function raycastGround(origin, dir, maxDist = 1500, step = 2) {
  let prev = 0, prevAbove = origin.y - heightAt(origin.x, origin.z);
  if (prevAbove < 0) return 0;
  for (let t = step; t <= maxDist; t += step) {
    const x = origin.x + dir.x * t, y = origin.y + dir.y * t, z = origin.z + dir.z * t;
    const above = y - heightAt(x, z);
    if (above < 0) {
      let a = prev, b = t;
      for (let k = 0; k < 12; k++) {
        const m = (a + b) / 2;
        const am = origin.y + dir.y * m - heightAt(origin.x + dir.x * m, origin.z + dir.z * m);
        if (am < 0) b = m; else a = m;
      }
      return (a + b) / 2;
    }
    prev = t; prevAbove = above;
    if (step < 8 && t > 200) step = 4;
  }
  return -1;
}

// ---------- meshes
export function buildTerrain(scene) {
  const tris = SEG * SEG * 2;
  const pos = new Float32Array(tris * 9), col = new Float32Array(tris * 9);
  const c = new THREE.Color();
  const greens = [new THREE.Color(0x7fb34d), new THREE.Color(0x6aa443), new THREE.Color(0x8cbf55), new THREE.Color(0x5f9a3e)];
  let p = 0;
  const put = (i, j) => { pos[p++] = -HALF + i * CELL; pos[p++] = H(i, j); pos[p++] = -HALF + j * CELL; };
  let f = 0;
  const shade = (i0, j0, i1, j1, i2, j2) => {
    const y = (H(i0, j0) + H(i1, j1) + H(i2, j2)) / 3;
    const slope = Math.abs(H(i1, j1) - H(i0, j0)) + Math.abs(H(i2, j2) - H(i0, j0));
    c.copy(greens[Math.floor(hash(i0 * 3 + i1, j0 * 7 + j2) * greens.length)]);
    c.offsetHSL(0.01 * Math.sin(y * 0.1), 0, (y - 5) * 0.003);
    if (slope > 6) c.lerp(new THREE.Color(0x8a8a5c), Math.min(1, (slope - 6) / 8));
    for (let k = 0; k < 3; k++) { col[f++] = c.r; col[f++] = c.g; col[f++] = c.b; }
  };
  for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
    // winding chosen so the faces point up
    put(i, j); put(i, j + 1); put(i + 1, j); shade(i, j, i, j + 1, i + 1, j);
    put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); shade(i + 1, j, i, j + 1, i + 1, j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  scene.add(mesh);

  // outer skirt so the horizon is not a hard edge
  const skirt = new THREE.Mesh(new THREE.RingGeometry(HALF * 0.97, 5000, 64, 1).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x6f9f45 }));
  skirt.position.y = -8;               // always under the mesh where they overlap
  scene.add(skirt);
  return mesh;
}

// trees and bushes; returns obstacle list for collisions
export function buildFoliage(scene) {
  const R = rng(1234);
  const trees = [];
  const spots = (count, minGap, test) => {
    const out = [];
    let tries = 0;
    while (out.length < count && tries++ < count * 30) {
      const x = (R() * 2 - 1) * 480, z = (R() * 2 - 1) * 480;
      if (!test(x, z)) continue;
      if (out.some(o => (o.x - x) ** 2 + (o.z - z) ** 2 < minGap * minGap)) continue;
      out.push({ x, z });
    }
    return out;
  };
  // trees cluster into copses
  const copses = spots(28, 60, (x, z) => normalAt(x, z).y > 0.9);
  const treeSpots = [];
  for (const cp of copses) {
    const n = 4 + Math.floor(R() * 12);
    for (let k = 0; k < n; k++) {
      const a = R() * Math.PI * 2, r = R() * 28;
      const x = cp.x + Math.cos(a) * r, z = cp.z + Math.sin(a) * r;
      if (Math.abs(x) > 490 || Math.abs(z) > 490) continue;
      if (treeSpots.some(o => (o.x - x) ** 2 + (o.z - z) ** 2 < 25)) continue;
      treeSpots.push({ x, z });
    }
  }
  for (const s of spots(90, 12, () => true)) treeSpots.push(s);   // lone trees

  const pines = [], rounds = [];
  for (const s of treeSpots) (R() < 0.55 ? pines : rounds).push(s);

  const dummy = new THREE.Object3D();
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2f });
  const pineMat = new THREE.MeshLambertMaterial({ color: 0x3f7a3a, flatShading: true });
  const leafMat = new THREE.MeshLambertMaterial({ color: 0x5c9a3c, flatShading: true });
  const bushMat = new THREE.MeshLambertMaterial({ color: 0x4f8f36, flatShading: true });

  const total = pines.length + rounds.length;
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.32, 1, 6).translate(0, 0.5, 0), trunkMat, total);
  const cone1 = new THREE.InstancedMesh(new THREE.ConeGeometry(2.4, 4.2, 7).translate(0, 2.1, 0), pineMat, pines.length);
  const cone2 = new THREE.InstancedMesh(new THREE.ConeGeometry(1.8, 3.4, 7).translate(0, 1.7, 0), pineMat, pines.length);
  const blob = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.6, 0), leafMat, rounds.length * 2);
  let ti = 0;
  pines.forEach((s, k) => {
    const y = heightAt(s.x, s.z) - 0.2, sc = 0.8 + R() * 0.7, rot = R() * 6.28;
    dummy.position.set(s.x, y, s.z); dummy.rotation.set(0, rot, 0); dummy.scale.set(sc, 2.6 * sc, sc); dummy.updateMatrix();
    trunks.setMatrixAt(ti++, dummy.matrix);
    dummy.position.y = y + 1.8 * sc; dummy.scale.set(sc, sc, sc); dummy.updateMatrix(); cone1.setMatrixAt(k, dummy.matrix);
    dummy.position.y = y + 4.4 * sc; dummy.updateMatrix(); cone2.setMatrixAt(k, dummy.matrix);
    trees.push({ x: s.x, z: s.z, r: 0.6 * sc, top: y + 8 * sc });
  });
  rounds.forEach((s, k) => {
    const y = heightAt(s.x, s.z) - 0.2, sc = 0.8 + R() * 0.6, rot = R() * 6.28;
    dummy.position.set(s.x, y, s.z); dummy.rotation.set(0, rot, 0); dummy.scale.set(sc, 3.2 * sc, sc); dummy.updateMatrix();
    trunks.setMatrixAt(ti++, dummy.matrix);
    dummy.position.y = y + 4.6 * sc; dummy.rotation.set(R(), rot, R()); dummy.scale.set(sc, sc * 0.9, sc); dummy.updateMatrix();
    blob.setMatrixAt(k * 2, dummy.matrix);
    dummy.position.set(s.x + (R() - 0.5) * 2 * sc, y + 6.0 * sc, s.z + (R() - 0.5) * 2 * sc); dummy.scale.multiplyScalar(0.7); dummy.updateMatrix();
    blob.setMatrixAt(k * 2 + 1, dummy.matrix);
    trees.push({ x: s.x, z: s.z, r: 0.6 * sc, top: y + 8 * sc });
  });
  for (const m of [trunks, cone1, cone2, blob]) { m.castShadow = true; m.receiveShadow = false; scene.add(m); }

  // bushes: scattered, plus a few round each copse
  const bushSpots = spots(700, 4, (x, z) => normalAt(x, z).y > 0.8);
  for (const cp of copses) for (let k = 0; k < 8; k++) bushSpots.push({ x: cp.x + (R() - 0.5) * 70, z: cp.z + (R() - 0.5) * 70 });
  const bushes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), bushMat, bushSpots.length);
  const bc = new THREE.Color();
  bushSpots.forEach((s, k) => {
    const sc = 0.6 + R() * 1.0;
    dummy.position.set(s.x, heightAt(s.x, s.z) + 0.2 * sc, s.z);
    dummy.rotation.set(R(), R() * 6.28, R());
    dummy.scale.set(sc * (1 + R() * 0.6), sc * 0.75, sc * (1 + R() * 0.6));
    dummy.updateMatrix();
    bushes.setMatrixAt(k, dummy.matrix);
    bushes.setColorAt(k, bc.setHSL(0.25 + R() * 0.06, 0.45, 0.3 + R() * 0.12));
  });
  bushes.castShadow = true;
  scene.add(bushes);

  // spatial grid for tree collisions
  const grid = new Map();
  const key = (gx, gz) => gx * 1000 + gz;
  for (const t of trees) {
    const k = key(Math.floor(t.x / 20), Math.floor(t.z / 20));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(t);
  }
  return {
    trees,
    near(x, z) {
      const gx = Math.floor(x / 20), gz = Math.floor(z / 20), out = [];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = grid.get(key(gx + a, gz + b)); if (l) out.push(...l); }
      return out;
    },
  };
}
