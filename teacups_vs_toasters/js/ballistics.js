// Shell flight and armour penetration for TeaCups vs Toasters.
//
// Penetration uses the classic de Marre form, P ~ v^1.43 * m^0.71 * d^-1.07,
// calibrated on one point (8.8 cm PzGr 39, 10.2 kg at 810 m/s -> ~145 mm at 0 deg).
// Per plate: obliquity from the plate normal, shell normalisation, overmatch
// (a shell much wider than the plate ignores most of the slope), ricochet at
// grazing angles, and residual velocity after a penetration so that layered
// armour (skirt + hull, cup wall + far wall) is solved plate by plate.
import * as THREE from 'three';

export const GRAV = 9.81;
const AIR = 1.2;
const VE = 1 / 0.7, ME = 0.5 / 0.7, DE = -0.75 / 0.7;
const PEN_K = 145 / (Math.pow(810, VE) * Math.pow(10.2, ME) * Math.pow(0.088, DE) * 0.95);

export const GUNS = {
  zis3: {
    name: '76.2 mm F-34', reload: 4.5, dispersion: 0.0004,
    shells: [
      { id: 'APHE', name: 'BR-350A APHE', kind: 'APHE', mass: 6.3, cal: 0.076, v0: 662, cd: 0.30, filler: 0.155, norm: 4, color: 0xffd27a },
      { id: 'HE', name: 'OF-350 HE', kind: 'HE', mass: 6.2, cal: 0.076, v0: 680, cd: 0.33, filler: 0.62, norm: 0, color: 0xff9a5a },
    ],
  },
  flak88: {
    name: '8.8 cm KwK 36', reload: 6.0, dispersion: 0.0003,
    shells: [
      { id: 'APHE', name: 'PzGr 39 APCBC-HE', kind: 'APHE', mass: 10.2, cal: 0.088, v0: 810, cd: 0.27, filler: 0.059, norm: 4, color: 0xffd27a },
      { id: 'HE', name: 'Sprgr HE', kind: 'HE', mass: 9.0, cal: 0.088, v0: 820, cd: 0.32, filler: 0.87, norm: 0, color: 0xff9a5a },
    ],
  },
};
for (const g of Object.values(GUNS)) for (const s of g.shells) s.dragK = 0.5 * AIR * s.cd * Math.PI * s.cal * s.cal / 4 / s.mass;

export function capabilityMM(s, v) {
  if (s.kind === 'HE') return 0;
  return PEN_K * Math.pow(Math.max(v, 0), VE) * Math.pow(s.mass, ME) * Math.pow(s.cal, DE) * (s.kind === 'APHE' ? 0.95 : 1);
}
// A contact burst's breach through a flat plate.
export function blastMM(s) { return 19 * Math.sqrt(s.filler); }

// One shell meets one plate.
//   dir: unit flight direction, n: unit plate normal facing the shell, t: plate thickness in mm
export function hitPlate(s, v, dir, n, t, rand = Math.random) {
  const cosT = THREE.MathUtils.clamp(-dir.dot(n), 0, 1);
  const angle = THREE.MathUtils.radToDeg(Math.acos(cosT));
  const r = { angle, t, v, cap: 0, los: t, outcome: 'stopped', vOut: 0, dirOut: dir.clone(), effAngle: angle };
  if (s.kind === 'HE') {
    r.cap = blastMM(s);
    r.outcome = r.cap >= t ? 'breach' : 'held';
    return r;
  }
  const ratio = (s.cal * 1000) / Math.max(t, 0.5);
  const om = THREE.MathUtils.clamp((ratio - 2) / 2, 0, 1);          // 0 below 2x calibre/plate, 1 at 4x
  const eff = Math.max(0, angle - s.norm) * (1 - 0.6 * om);
  const los = t / Math.max(Math.cos(THREE.MathUtils.degToRad(eff)), 0.12);
  const cap = capabilityMM(s, v);
  Object.assign(r, { effAngle: eff, los, cap });

  // ricochet: a 7 degree band where the chance rises, shifted up by overmatch
  const ricAt = 70 + 15 * om;
  let pRic = THREE.MathUtils.clamp((angle - (ricAt - 5)) / 7, 0, 1);
  if (cap > 2.2 * los) pRic = 0;
  if (rand() < pRic) {
    r.outcome = 'ricochet';
    const d = dir.clone().addScaledVector(n, -1.35 * dir.dot(n)).normalize();   // reflect, damped
    r.dirOut = d;
    r.vOut = 0.75 * v;
    return r;
  }
  if (cap >= los) {
    r.outcome = 'pen';
    r.vOut = v * Math.sqrt(Math.max(0, 1 - Math.pow(los / cap, 2 * 0.7)));    // v_limit = v (los/cap)^0.7
    // the shell turns a little toward the plate normal as it bites
    const turn = THREE.MathUtils.degToRad(Math.min(angle, (angle - eff) * 0.5 + s.norm * 0.5));
    const into = n.clone().negate();
    const perp = into.addScaledVector(dir, -into.dot(dir));
    if (perp.lengthSq() > 1e-8 && turn > 0) {
      perp.normalize();
      r.dirOut = dir.clone().multiplyScalar(Math.cos(turn)).addScaledVector(perp, Math.sin(turn)).normalize();
    }
  }
  return r;
}


// Solve the inside of a tank once a shell touches its colliders.
// Returns everything the x-ray replay and damage need.
const _rc = new THREE.Raycaster();
const _n = new THREE.Vector3();
export function resolveTankHit(shell, tank, entry, dir0, v0, rand = Math.random) {
  const s = shell.spec;
  const res = {
    target: tank, spec: s, dir0: dir0.clone(), path: [entry.clone()], events: [], outcome: 'stopped', exit: null,
    crewHit: false, treadHit: null, weakspot: false, detonation: null, pens: 0, firstHit: null,
  };
  let pos = entry.clone().addScaledVector(dir0, -0.05);
  let dir = dir0.clone();
  let v = v0;
  let armed = false, fuzeLeft = 0, penetratedOuter = false, mouthHole = 0;
  const tankUp = new THREE.Vector3(0, 1, 0).applyQuaternion(tank.root.quaternion);
  const tankFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(tank.root.quaternion);
  const crewC = tank.crewCenter();

  for (let iter = 0; iter < 14; iter++) {
    _rc.set(pos, dir); _rc.near = 0.0005; _rc.far = 14;
    const hits = _rc.intersectObjects(tank.colliders, false);
    let h = null, n = null;
    for (const c of hits) {
      const m = c.object;
      _n.copy(c.face.normal).transformDirection(m.matrixWorld);
      const entering = _n.dot(dir) < 0;
      const role = m.userData.role;
      if (role === 'crew') {
        if (res.crewHit) continue;
        h = c; n = _n.clone(); break;
      }
      if (role === 'weak') { if (!entering) continue; h = c; n = _n.clone(); break; }
      if (m.userData.armor.mode === 'solid' && !entering) continue;
      if (mouthHole > 0 && m.userData.armor.mode === 'shell' && c.distance < mouthHole) continue;   // through the open mouth
      h = c; n = _n.clone(); break;
    }
    // weakspot: the smiley mouth is a hole through the front slab
    if (h && h.object.userData.armor && h.object.userData.armor.hasWeak) {
      const w = tank.weak;
      if (w) {
        _rc.far = h.distance + 0.6;
        const wh = _rc.intersectObject(w, false).find(x => x.face.normal.clone().transformDirection(w.matrixWorld).dot(dir) < 0);
        _rc.far = 14;
        if (wh) { h = wh; n = wh.face.normal.clone().transformDirection(w.matrixWorld); }
      }
    }
    if (!h) break;                         // nothing more in the way: the shell leaves the tank

    const travel = h.distance;
    if (armed && travel >= fuzeLeft) {     // fuze runs out before the next plate
      const p = pos.clone().addScaledVector(dir, fuzeLeft);
      res.path.push(p); res.detonation = p;
      res.events.push({ type: 'detonate', p });
      res.outcome = 'detonated';
      return finish(res, tank, crewC);
    }
    if (armed) fuzeLeft -= travel;
    mouthHole = 0;
    pos = h.point.clone();
    res.path.push(pos.clone());
    const m = h.object;
    const nOut = n.clone();                // the face's own outward normal says which wall it is
    if (n.dot(dir) > 0) n.negate();        // face the shell (a single-skin hull seen from inside)

    if (m.userData.role === 'crew') {
      res.crewHit = true;
      res.events.push({ type: 'crew', p: pos.clone() });
      if (s.kind === 'HE') { res.detonation = pos.clone(); res.outcome = penetratedOuter ? 'detonated' : 'he_crew'; return finish(res, tank, crewC); }
      v *= 0.95;
      pos.addScaledVector(dir, 0.02);
      continue;
    }
    const weak = m.userData.role === 'weak';
    const a = m.userData.armor;
    let tt = a.mm;
    if (!weak && a.topMM && nOut.dot(tankUp) > 0.7) tt = a.topMM;
    else if (!weak && a.frontMM && nOut.dot(tankFwd) > 0.6) tt = a.frontMM;
    const r = hitPlate(s, v, dir, n, tt, rand);
    const ev = { type: r.outcome, p: pos.clone(), n: n.clone(), part: m.userData.label || m.name, t: tt, angle: r.angle, los: r.los, cap: r.cap, v };
    res.events.push(ev);
    if (!res.firstHit) res.firstHit = ev;
    if (weak) res.weakspot = true;
    if (m.userData.role === 'tread') res.treadHit = m.userData.side;

    if (s.kind === 'HE') {
      res.detonation = pos.clone();
      if (r.outcome === 'breach') { res.pens++; res.outcome = 'breach'; }
      else res.outcome = res.pens ? 'detonated' : 'held';
      return finish(res, tank, crewC);
    }
    if (r.outcome === 'ricochet') {
      if (res.pens > 0) {                // bouncing about inside: treat as stopped there
        res.outcome = 'stopped_inside';
        if (armed) { res.detonation = pos.clone(); res.outcome = 'detonated'; }
        return finish(res, tank, crewC);
      }
      res.outcome = 'ricochet';
      res.exit = { p: pos.clone().addScaledVector(r.dirOut, 0.05), dir: r.dirOut.clone(), v: r.vOut };
      res.path.push(pos.clone().addScaledVector(r.dirOut, 3));
      return finish(res, tank, crewC);
    }
    if (r.outcome === 'stopped') {
      res.outcome = res.pens ? 'stopped_inside' : 'stopped';
      if (armed) { res.detonation = pos.clone(); res.outcome = 'detonated'; }
      return finish(res, tank, crewC);
    }
    // penetrated this plate
    res.pens++;
    if (m.userData.role !== 'tread') penetratedOuter = true;
    if (weak) mouthHole = 0.6;
    v = r.vOut; dir = r.dirOut.clone();
    if (s.kind === 'APHE' && !armed && tt >= 0.12 * s.cal * 1000) { armed = true; fuzeLeft = Math.max(0.5, v * 0.0015); }
    pos.addScaledVector(dir, 0.01);
  }
  // went all the way through
  if (armed) {
    const p = pos.clone().addScaledVector(dir, fuzeLeft);
    res.path.push(p); res.detonation = p; res.events.push({ type: 'detonate', p });
    res.outcome = 'detonated';
  } else {
    res.outcome = res.pens > 0 ? 'overpen' : 'miss';
    res.exit = { p: pos.clone(), dir: dir.clone(), v };
    res.path.push(pos.clone().addScaledVector(dir, 3));
  }
  return finish(res, tank, crewC);
}

// Damage: the gingerbread crew is what counts.
function finish(res, tank, crewC) {
  const s = res.spec;
  if (res.detonation) {
    const reach = s.kind === 'HE' ? (res.outcome === 'breach' || res.outcome === 'detonated' || res.outcome === 'he_crew' ? 2.4 : 0) : 1.9;
    if (res.detonation.distanceTo(crewC) < reach) res.crewHit = true;
  }
  // spall cone behind a penetrated plate
  if (res.pens > 0 && !res.crewHit) {
    const pts = res.path;
    for (let i = 1; i < pts.length; i++) {
      const d = distPointSeg(crewC, pts[i - 1], pts[i]);
      if (d < 0.55 && tank.insideHull(pts[i])) { res.crewHit = true; break; }
    }
  }
  let dmg = 0;
  const realPen = res.pens > 0 && (res.outcome !== 'stopped' && res.outcome !== 'ricochet' && res.outcome !== 'held');
  if (realPen) dmg += 30;
  if (res.detonation && (res.outcome === 'detonated' || res.outcome === 'breach')) dmg += 40;
  if (res.weakspot && realPen) dmg *= 3;
  if (res.outcome === 'held') dmg += 6;
  if (res.crewHit) dmg = 999;
  res.damage = dmg;
  res.verdict = res.crewHit ? 'CREW BROKEN'
    : res.outcome === 'ricochet' ? 'RICOCHET'
    : res.outcome === 'held' ? 'HE HELD'
    : res.outcome === 'stopped' ? 'NO PENETRATION'
    : res.outcome === 'overpen' ? 'OVERPENETRATION'
    : res.outcome === 'breach' ? 'HE BREACH'
    : 'PENETRATION';
  return res;
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3();
export function distPointSeg(p, a, b) {
  _a.subVectors(b, a); _b.subVectors(p, a);
  const L = _a.lengthSq();
  const t = L > 0 ? THREE.MathUtils.clamp(_b.dot(_a) / L, 0, 1) : 0;
  return _b.addScaledVector(_a, -t).length();
}

// Free flight. Returns positions sampled each 'dt' until 'maxT' for sight tables / AI.
export function flightDrop(s, range) {
  // angle (rad) the gun must be raised above the line of sight to hit at 'range' on the flat
  let e = 0;
  for (let k = 0; k < 6; k++) {
    const y = simulateHeightAt(s, e, range);
    e -= Math.atan2(y, range);
  }
  return e;
}
export function simulateHeightAt(s, elev, range, dy = 0) {
  let x = 0, y = 0, vx = s.v0 * Math.cos(elev), vy = s.v0 * Math.sin(elev);
  const dt = 1 / 240;
  for (let i = 0; i < 4000; i++) {
    const v = Math.hypot(vx, vy);
    const ax = -s.dragK * v * vx, ay = -GRAV - s.dragK * v * vy;
    const nx = x + vx * dt;
    if (nx >= range) { const f = (range - x) / (nx - x); return y + vy * dt * f - dy; }
    x = nx; y += vy * dt; vx += ax * dt; vy += ay * dt;
  }
  return -1e3;
}
export function timeOfFlight(s, range) {
  let x = 0, vx = s.v0, t = 0;
  const dt = 1 / 120;
  while (x < range && t < 10) { x += vx * dt; vx -= s.dragK * vx * vx * dt; t += dt; }
  return t;
}
// elevation above horizontal to hit a point at horizontal range and height difference dy
export function solveElevation(s, range, dy) {
  let e = Math.atan2(dy, range);
  for (let k = 0; k < 8; k++) {
    const y = simulateHeightAt(s, e, range, dy);
    e -= Math.atan2(y, range);
  }
  return e;
}
