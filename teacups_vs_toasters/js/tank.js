// A TeaCups vs Toasters vehicle: the prepped GLB, driving, tread animation, turret and gun.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { heightAt, PLAY_HALF } from './terrain.js';
import { GUNS, solveElevation, flightDrop } from './ballistics.js';

const D2R = Math.PI / 180;

export const TYPES = {
  teacup: {
    file: 'models/teacup_tank.glb', title: 'Teacup', gun: 'zis3',
    blurb: "The T-34's 76.2 mm F-34 on a porcelain cup. Quick and nimble; the curved wall makes shots slide off.",
    armorText: 'Cup wall 45 mm porcelain, rounded and sloped like a T-34. Treads 20 mm.',
    maxSpeed: 13, reverse: 5, accel: 5.5, turn: 1.15, traverse: 38, elevMin: -8, elevMax: 25,
    radius: 1.9, length: 3.2, width: 2.4, sightZoom: [3, 6], crewHeight: 1.0,
  },
  toaster: {
    file: 'models/toaster_tank.glb', title: 'Toaster', gun: 'flak88',
    blurb: "The Tiger's 8.8 cm KwK 36 L/56 on a chrome toaster. Slow and heavy, hits like a train.",
    armorText: 'Front 100 mm slab + 80 mm body, sides 8 mm skirts + 60 mm, top 25 mm. Weak spot: the smiley mouth.',
    maxSpeed: 9, reverse: 3.5, accel: 3.2, turn: 0.62, traverse: 22, elevMin: -6, elevMax: 30,
    radius: 2.5, length: 4.1, width: 4.0, sightZoom: [2.5, 5], crewHeight: 0.9,
  },
};

const templates = {};
export async function loadTemplates(onProgress) {
  const loader = new GLTFLoader();
  for (const [key, T] of Object.entries(TYPES)) {
    const g = await loader.loadAsync(T.file);
    // cheap shading: Lambert with the same base colour map
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const old = o.material;
      const hidden = o.userData.visible === false || /armor_invisible/.test(old.name);
      o.material = new THREE.MeshLambertMaterial({
        name: old.name, map: old.map || null, color: old.color ? old.color.clone() : 0xffffff,
        transparent: hidden, opacity: hidden ? 0 : 1, side: old.side,
      });
      if (o.material.map) o.material.map.colorSpace = THREE.SRGBColorSpace;
      if (hidden) o.visible = false;
      o.castShadow = !hidden;
      o.receiveShadow = false;
    });
    templates[key] = g.scene;
    onProgress && onProgress(key);
  }
}
export function getTemplate(key) { return templates[key]; }

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

export class Tank {
  constructor(typeKey, scene, opts = {}) {
    this.type = typeKey;
    this.T = TYPES[typeKey];
    this.gun = GUNS[this.T.gun];
    this.isPlayer = !!opts.isPlayer;
    this.team = opts.team ?? 0;
    this.name = opts.name || this.T.title;
    this.root = new THREE.Group();
    this.model = templates[typeKey].clone(true);
    this.root.add(this.model);
    scene.add(this.root);
    this.scene = scene;

    const find = n => this.model.getObjectByName(n);
    this.turret = find('turret');
    this.gunPivot = find('gun_pivot');
    this.muzzle = find('muzzle');
    this.smokePoint = find('exhaust_smoke_point');
    this.barrel = this.gunPivot.children.find(c => /_barrel$/.test(c.name));
    this.barrelBase = this.barrel.position.clone();
    this.recoilTravel = this.barrel.userData.recoil_travel_m || 0.45;
    this.crewNode = find('crew_gunner') || find('crew_driver');
    this.weak = find('weakspot_mouth') || null;

    // colliders and their armour
    this.colliders = [];
    const add = (m, role, armor, label, extra = {}) => {
      if (!m) return;
      const list = m.isMesh ? [m] : m.children.filter(c => c.isMesh);
      for (const mm of list) {
        mm.userData.role = role; mm.userData.armor = armor; mm.userData.label = label;
        Object.assign(mm.userData, extra);
        this.colliders.push(mm);
      }
    };
    if (typeKey === 'teacup') {
      // The prepped file marks the cup as 6 mm china; for play it is a 45 mm porcelain "T-34" cup.
      add(find('hull_cup'), 'armor', { mm: 45, mode: 'solid' }, 'cup wall');
    } else {
      const hull = find('hull_toaster');
      add(hull, 'armor', { mm: hull.userData.armor_mm || 60, topMM: hull.userData.armor_top_mm || 25, frontMM: 80, mode: 'shell' }, 'toaster body');
      const slab = find('armor_front_slab');
      add(slab, 'armor', { mm: slab.userData.armor_mm || 100, mode: 'solid', hasWeak: true }, 'front slab');
      for (const s of ['L', 'R']) { const k = find('armor_skirt_' + s); add(k, 'armor', { mm: k.userData.armor_mm || 8, mode: 'solid' }, 'side skirt'); }
      if (this.weak) { this.weak.userData.role = 'weak'; this.weak.userData.armor = { mm: this.weak.userData.armor_mm || 10, mode: 'solid' }; this.weak.userData.label = 'smiley mouth (weak spot)'; }
    }
    add(find('tread_L'), 'tread', { mm: 20, mode: 'solid' }, 'left tread', { side: 'L' });
    add(find('tread_R'), 'tread', { mm: 20, mode: 'solid' }, 'right tread', { side: 'R' });
    this.crewMeshes = [];
    this.crewNode.traverse(o => { if (o.isMesh) { o.userData.role = 'crew'; o.userData.label = 'gingerbread crew'; this.colliders.push(o); this.crewMeshes.push(o); } });

    // local-space bounds (root at identity)
    this.root.updateMatrixWorld(true);
    const hullMesh = find('hull_cup') || find('hull_toaster');
    this.hullBox = new THREE.Box3().setFromObject(hullMesh);
    this.box = new THREE.Box3().setFromObject(this.model);
    this.boundCenter = this.box.getCenter(new THREE.Vector3());
    this.boundRadius = this.box.getSize(new THREE.Vector3()).length() / 2 + 0.3;
    const crewBox = new THREE.Box3();
    this.crewMeshes.forEach(m => crewBox.expandByObject(m));
    this.crewLocal = crewBox.getCenter(new THREE.Vector3());
    this.crewLocal.y = crewBox.min.y + (crewBox.max.y - crewBox.min.y) * 0.55;

    this.buildTreads(find('tread_L'), find('tread_R'));

    // state
    this.pos = new THREE.Vector3();
    this.heading = 0;
    this.speed = 0;
    this.yawRate = 0;
    this.turretYaw = 0;
    this.gunElev = 0;
    this.reload = 0;
    this.shellIndex = 0;
    this.alive = true;
    this.hp = 100;
    this.treadBroken = 0;
    this.recoilT = 99;
    this.throttle = 0;
    this.smokeAcc = 0;
    this.upSmooth = new THREE.Vector3(0, 1, 0);
  }

  buildTreads(L, R) {
    this.treads = [];
    const shoeGeo = new THREE.BoxGeometry(1, 0.07, 0.17);
    const mat = new THREE.MeshLambertMaterial({ color: 0x2b2b2e });
    for (const [mesh, side] of [[L, 'L'], [R, 'R']]) {
      if (!mesh) continue;
      const b = new THREE.Box3().setFromObject(mesh);
      const w = b.max.x - b.min.x + 0.05, cx = (b.min.x + b.max.x) / 2;
      const y0 = b.min.y + 0.02, y1 = b.max.y + 0.01;
      const r = (y1 - y0) / 2, yc = (y0 + y1) / 2;
      const zf = b.max.z - r, zb = b.min.z + r;
      const straight = zf - zb, L_ = 2 * straight + 2 * Math.PI * r;
      const spacing = 0.21, count = Math.floor(L_ / spacing);
      const im = new THREE.InstancedMesh(shoeGeo, mat, count);
      im.castShadow = true;
      im.frustumCulled = false;
      this.model.add(im);
      this.treads.push({ im, side, cx, w, r, yc, zf, zb, straight, L: L_, count, spacing: L_ / count, phase: 0 });
    }
    this.updateTreads(0, 0);
  }

  updateTreads(dL, dR) {
    const o = new THREE.Object3D();
    for (const t of this.treads) {
      t.phase = (t.phase + (t.side === 'L' ? dL : dR)) % t.L;
      if (t.phase < 0) t.phase += t.L;
      for (let i = 0; i < t.count; i++) {
        let s = (i * t.spacing + t.phase) % t.L;
        let y, z, ang;
        // top run moves forward, front arc down, bottom run backward, back arc up
        if (s < t.straight) { z = t.zb + s; y = t.yc + t.r; ang = 0; }
        else if ((s -= t.straight) < Math.PI * t.r) { const a = s / t.r; z = t.zf + Math.sin(a) * t.r; y = t.yc + Math.cos(a) * t.r; ang = a; }
        else if ((s -= Math.PI * t.r) < t.straight) { z = t.zf - s; y = t.yc - t.r; ang = Math.PI; }
        else { s -= t.straight; const a = s / t.r; z = t.zb - Math.sin(a) * t.r; y = t.yc - Math.cos(a) * t.r; ang = Math.PI + a; }
        o.position.set(t.cx, y, z);
        o.rotation.set(ang, 0, 0);
        o.scale.set(t.w, 1, 1);
        o.updateMatrix();
        t.im.setMatrixAt(i, o.matrix);
      }
      t.im.instanceMatrix.needsUpdate = true;
    }
  }

  placeAt(x, z, heading) {
    this.pos.set(x, heightAt(x, z), z);
    this.heading = heading;
    this.speed = 0;
    this.upSmooth.set(0, 1, 0);
    this.orient(1);
  }

  forward(out = new THREE.Vector3()) { return out.set(0, 0, 1).applyQuaternion(this.root.quaternion); }

  // drive: throttle -1..1, steer -1..1 (positive = left)
  drive(dt, throttle, steer) {
    const T = this.T;
    if (!this.alive) { throttle = 0; steer = 0; }
    if (this.treadBroken > 0) { this.treadBroken -= dt; throttle = 0; steer = 0; }
    this.throttle = throttle;
    const fwd = this.forward(_v);
    const slope = fwd.y;                          // sine of the hull pitch
    let target = throttle > 0 ? throttle * T.maxSpeed : throttle * T.reverse;
    target *= 1 - Math.max(0, slope) * 1.2;       // hills slow you down
    const a = (Math.abs(target) > Math.abs(this.speed) && Math.sign(target) === Math.sign(this.speed || target)) ? T.accel : T.accel * 1.8;
    this.speed += THREE.MathUtils.clamp(target - this.speed, -a * dt, a * dt);
    this.speed -= slope * 9.81 * 0.15 * dt;
    const turnScale = 1 - 0.35 * Math.min(1, Math.abs(this.speed) / T.maxSpeed);
    this.yawRate += (steer * T.turn * turnScale - this.yawRate) * Math.min(1, dt * 6);
    this.heading += this.yawRate * dt;

    const dx = Math.sin(this.heading) * this.speed * dt, dz = Math.cos(this.heading) * this.speed * dt;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x + dx, -PLAY_HALF, PLAY_HALF);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z + dz, -PLAY_HALF, PLAY_HALF);

    // tread surface speeds
    const half = T.width * 0.4;
    const vL = this.speed - this.yawRate * half, vR = this.speed + this.yawRate * half;
    this.updateTreads(vL * dt, vR * dt);
    this.orient(dt);
  }

  orient(dt) {
    const T = this.T, x = this.pos.x, z = this.pos.z;
    const sh = Math.sin(this.heading), ch = Math.cos(this.heading);
    const hl = T.length * 0.42, hw = T.width * 0.42;
    const hF = heightAt(x + sh * hl, z + ch * hl), hB = heightAt(x - sh * hl, z - ch * hl);
    const hLft = heightAt(x + ch * hw, z - sh * hw), hRgt = heightAt(x - ch * hw, z + sh * hw);
    const fwd = _v.set(sh * 2 * hl, hF - hB, ch * 2 * hl).normalize();
    const left = _v2.set(ch * 2 * hw, hLft - hRgt, -sh * 2 * hw).normalize();
    const up = new THREE.Vector3().crossVectors(fwd, left).normalize();
    this.upSmooth.lerp(up, Math.min(1, dt * 8)).normalize();
    const zA = fwd.clone().addScaledVector(this.upSmooth, -fwd.dot(this.upSmooth)).normalize();
    const xA = new THREE.Vector3().crossVectors(this.upSmooth, zA);
    _m.makeBasis(xA, this.upSmooth, zA);
    this.root.quaternion.setFromRotationMatrix(_m);
    const groundY = Math.max((hF + hB + hLft + hRgt) / 4, heightAt(x, z) - 0.1);
    this.pos.y = groundY;
    this.root.position.copy(this.pos);
    this.root.updateMatrixWorld(true);
  }

  // Turn the turret / raise the gun toward a world point.
  // ballistic: also add the drop for that range (AI, or the training aid).
  // setRange: the sight's range setting (m); the gun is raised by the drop for that range.
  aimAt(P, dt, ballistic = false, setRange = 0) {
    if (!this.alive) return;
    const local = this.model.worldToLocal(_v.copy(P));
    const tp = this.turret.position;
    const dx = local.x - tp.x, dz = local.z - tp.z;
    const yawDes = Math.atan2(dx, dz);
    let d = yawDes - this.turretYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const maxT = this.T.traverse * D2R * dt;
    this.turretYaw += THREE.MathUtils.clamp(d, -maxT, maxT);
    this.turret.rotation.y = this.turretYaw;

    const horiz = Math.hypot(dx, dz);
    const dy = local.y - (tp.y + this.gunPivot.position.y);
    let elev = Math.atan2(dy, horiz);
    if (ballistic) {
      const mw = this.muzzleWorld(_v2);
      const rw = Math.hypot(P.x - mw.x, P.z - mw.z), dyw = P.y - mw.y;
      elev += solveElevation(this.shell(), rw, dyw) - Math.atan2(dyw, rw);
    } else if (setRange > 0) {
      elev += this.dropFor(setRange);
    }
    elev = THREE.MathUtils.clamp(elev, this.T.elevMin * D2R, this.T.elevMax * D2R);
    const maxE = 12 * D2R * dt;
    this.gunElev += THREE.MathUtils.clamp(elev - this.gunElev, -maxE, maxE);
    this.gunPivot.rotation.x = -this.gunElev;
    this.root.updateMatrixWorld(true);
    return Math.abs(d);
  }

  shell() { return this.gun.shells[this.shellIndex]; }
  dropFor(range) {                       // elevation (rad) the current shell needs at 'range' on the flat
    const s = this.shell(), key = s.name + '|' + Math.round(range);
    const c = Tank._drop || (Tank._drop = new Map());
    if (!c.has(key)) c.set(key, flightDrop(s, range));
    return c.get(key);
  }
  muzzleWorld(out = new THREE.Vector3()) { return this.muzzle.getWorldPosition(out); }
  boreDir(out = new THREE.Vector3()) { return this.gunPivot.getWorldDirection(out); }
  sightWorld(out = new THREE.Vector3()) {
    // gunner's sight: just left of and above the breech
    return this.gunPivot.localToWorld(out.set(0.32, 0.22, 0.2));
  }
  // where the tank "looks" from: the toaster's painted eyes on its face, the teacup gingerbread man's eyes over the rim
  eyesWorld(out = new THREE.Vector3()) {
    if (this.type === 'toaster') return this.root.localToWorld(out.set(0, 1.75, 2.1));
    return out.copy(this.crewLocal).add(new THREE.Vector3(0, 0.55, 0)).applyMatrix4(this.root.matrixWorld);
  }
  eyesHalfFov() { return this.type === 'toaster' ? 85 * D2R : Math.PI; }
  // points an enemy has to see to shoot at this tank: the middle and the top of the hull
  visiblePoints() {
    const b = this.hullBox, x = (b.min.x + b.max.x) / 2, z = (b.min.z + b.max.z) / 2;
    return [new THREE.Vector3(x, (b.min.y + b.max.y) / 2, z), new THREE.Vector3(x, b.max.y - 0.15, z)].map(v => v.applyMatrix4(this.root.matrixWorld));
  }
  canSee(target) {
    const eye = this.eyesWorld();
    const to = target.pos.clone().sub(this.pos);
    const fwd = this.forward(new THREE.Vector3());
    const off = Math.abs(Math.atan2(Math.sin(Math.atan2(to.x, to.z) - Math.atan2(fwd.x, fwd.z)), Math.cos(Math.atan2(to.x, to.z) - Math.atan2(fwd.x, fwd.z))));
    if (off > this.eyesHalfFov()) return false;
    return target.visiblePoints().some(p => this.losFn(eye, p));
  }
  commanderWorld(out = new THREE.Vector3()) {
    return out.set(0, this.box.max.y + 0.5, 0).applyMatrix4(this.root.matrixWorld);
  }
  crewCenter(out = new THREE.Vector3()) { return out.copy(this.crewLocal).applyMatrix4(this.root.matrixWorld); }
  insideHull(pWorld) {
    const l = this.root.worldToLocal(_v2.copy(pWorld));
    return this.hullBox.containsPoint(l) || l.distanceTo(this.crewLocal) < 1.0;
  }
  centerWorld(out = new THREE.Vector3()) { return out.copy(this.boundCenter).applyMatrix4(this.root.matrixWorld); }

  canFire() { return this.alive && this.reload <= 0; }
  fire() {
    if (!this.canFire()) return null;
    this.reload = this.gun.reload;
    this.recoilT = 0;
    const s = this.shell();
    const dir = this.boreDir(new THREE.Vector3());
    const disp = this.gun.dispersion;
    dir.x += (Math.random() - 0.5) * 2 * disp; dir.y += (Math.random() - 0.5) * 2 * disp; dir.z += (Math.random() - 0.5) * 2 * disp;
    dir.normalize();
    return { spec: s, pos: this.muzzleWorld(new THREE.Vector3()), vel: dir.multiplyScalar(s.v0), owner: this };
  }

  update(dt) {
    if (this.reload > 0) this.reload -= dt;
    // barrel recoil: snap back, then run out again
    this.recoilT += dt;
    const t = this.recoilT;
    const k = t < 0.05 ? t / 0.05 : Math.max(0, 1 - (t - 0.05) / 0.9) ** 2;
    this.barrel.position.copy(this.barrelBase);
    this.barrel.position.z -= this.recoilTravel * k;
  }

  breakCrew() {
    for (const m of this.crewMeshes) m.visible = false;
  }

  kill() {
    if (!this.alive) return;
    this.alive = false;
    this.speed = 0;
    this.model.traverse(o => {
      if (o.isMesh && o.visible && o.material) {
        o.material = o.material.clone();
        o.material.color.multiplyScalar(0.28);
      }
    });
    this.gunElev = -4 * D2R;
    this.gunPivot.rotation.x = -this.gunElev;
  }

  dispose() {
    this.scene.remove(this.root);
  }
}
