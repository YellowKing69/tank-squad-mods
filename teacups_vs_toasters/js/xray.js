// A simple fake x-ray replay of a hit: plain see-through tank, the shell's path,
// the crew breaking or the shell bouncing off.
import * as THREE from 'three';
import { getTemplate } from './tank.js';

const COLORS = {
  hull: 0x8fd0ff, plate: 0xffb050, weak: 0xff4d6d, tread: 0x9aa3ad, gun: 0xb8c4d0, crew: 0xc8793a, helmet: 0x2f3338,
};

// where a shot came from, seen from the tank: d is the shell's flight direction in the tank's own frame (+Z = nose, +X = left)
export function hitAspect(d) {
  const fx = -d.x, fz = -d.z;                       // towards the shooter
  const deg = Math.atan2(fx, fz) * 180 / Math.PI;    // 0 = dead ahead, + = to the left
  let clock = Math.round(12 - deg / 30) % 12; if (clock <= 0) clock += 12;
  const a = Math.abs(deg);
  const face = a < 35 ? 'front' : a > 145 ? 'rear' : (deg > 0 ? 'left side' : 'right side');
  return `${face} (${clock} o'clock)`;
}

export class XRay {
  constructor(el) {
    this.el = el;                         // HTML overlay box (caption etc.)
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 16 / 10, 0.05, 100);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x334455, 2.2));
    const d = new THREE.DirectionalLight(0xffffff, 1.5); d.position.set(3, 6, 4); this.scene.add(d);
    const grid = new THREE.GridHelper(16, 16, 0x2f6b8f, 0x1d4058);
    grid.material.transparent = true; grid.material.opacity = 0.5;
    this.scene.add(grid);
    this.active = false;
    this.group = null;
  }

  clear() {
    if (this.group) { this.scene.remove(this.group); this.group = null; }
    this.active = false;
    this.locked = false;
    this.el.style.display = 'none';
    this.el.classList.remove('death');
  }

  // seconds left before this replay closes
  remaining() { return this.active ? Math.max(0, (this.total - this.s) / this.speed + this.hold - Math.max(0, this.t - this.total / this.speed)) : 0; }

  show(res, invMatrix, title, opts = {}) {
    this.clear();
    this.locked = !!opts.death;
    this.el.classList.toggle('death', !!opts.death);
    const tank = res.target;
    const g = new THREE.Group();
    this.group = g;
    this.scene.add(g);

    // the ghost
    const ghost = getTemplate(tank.type).clone(true);
    g.add(ghost);
    const tur = ghost.getObjectByName('turret'), piv = ghost.getObjectByName('gun_pivot');
    tur.rotation.y = tank.turretYaw; piv.rotation.x = -tank.gunElev;
    this.crew = [];
    const mk = (color, opacity) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
    ghost.traverse(o => {
      if (!o.isMesh) return;
      const n = o.name;
      let mat, edges = 0, ec = COLORS.hull;
      if (/ginger/.test(n)) { mat = new THREE.MeshLambertMaterial({ color: COLORS.crew }); this.crew.push(o); }
      else if (/helmet/.test(n)) { mat = new THREE.MeshLambertMaterial({ color: COLORS.helmet }); this.crew.push(o); }
      else if (/rail/.test(n)) { o.visible = false; return; }
      else if (/weakspot/.test(n)) { mat = mk(COLORS.weak, 0.55); edges = 1; ec = COLORS.weak; }
      else if (/^armor_/.test(n)) { mat = mk(COLORS.plate, 0.18); edges = 1; ec = COLORS.plate; }
      else if (/^hull_/.test(n)) { mat = mk(COLORS.hull, 0.07); edges = 1; }
      else if (/tread/.test(n)) { mat = mk(COLORS.tread, 0.1); edges = 1; ec = COLORS.tread; }
      else { mat = mk(COLORS.gun, 0.22); }
      o.material = mat;
      o.visible = true;
      o.castShadow = false;
      if (edges) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 28),
          new THREE.LineBasicMaterial({ color: ec, transparent: true, opacity: 0.55 }));
        o.add(e);
      }
    });

    // path in the tank's own space
    const pts = res.path.map(p => p.clone().applyMatrix4(invMatrix));
    // the shell's real incoming direction, in the tank's frame (not from the first two path points: they coincide)
    const d0 = res.dir0.clone().transformDirection(invMatrix).normalize();
    this.aspect = hitAspect(d0);
    const pre = pts[0].clone().addScaledVector(d0, -5);
    this.pts = [pre, ...pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-3)];
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) this.cum.push(this.cum[i - 1] + this.pts[i].distanceTo(this.pts[i - 1]));
    this.total = this.cum[this.cum.length - 1];
    const at = p => {               // arc length of the path vertex nearest p
      let best = 0, bd = 1e9;
      this.pts.forEach((q, i) => { const dd = q.distanceTo(p); if (dd < bd) { bd = dd; best = i; } });
      return this.cum[best];
    };
    this.events = res.events.map(e => ({ ...e, lp: e.p.clone().applyMatrix4(invMatrix), done: false }))
      .map(e => ({ ...e, s: at(e.lp) }));
    this.detonation = res.detonation ? res.detonation.clone().applyMatrix4(invMatrix) : null;
    this.crewBreak = res.crewHit;
    this.crewBroken = false;
    this.crewS = this.crewBreak ? (this.events.find(e => e.type === 'crew')?.s ?? (this.detonation ? at(this.detonation) : this.total * 0.8)) : Infinity;

    // shell and trail
    const shellCol = res.spec.kind === 'HE' ? 0xff8a3d : 0xffe066;
    this.shell = new THREE.Mesh(new THREE.CylinderGeometry(res.spec.cal * 0.6, res.spec.cal * 0.6, 0.45, 8).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: shellCol }));
    g.add(this.shell);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailPos = new Float32Array(64 * 3);
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3));
    this.trailGeo.setDrawRange(0, 0);
    g.add(new THREE.Line(this.trailGeo, new THREE.LineBasicMaterial({ color: 0xff5040 })));

    this.flashes = [];
    this.crumbs = [];
    this.speed = opts.death ? Math.max(1.6, this.total / 4.5) : Math.max(2.2, this.total / 3.0);   // slow motion
    this.s = 0;
    this.t = 0;
    this.hold = opts.death ? 5 : 3.2;
    this.focus = this.events[0]?.lp.clone() ?? pts[0].clone();
    const side = new THREE.Vector3().crossVectors(d0, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    // start behind the shell, looking the way it flew (the shooter's view), a little off to one side
    this.camAngle0 = Math.atan2(-d0.x, -d0.z) + 0.55;
    this.camR = tank.type === 'toaster' ? 9 : 7.5;
    this.active = true;

    // caption
    const lines = this.events.filter(e => e.los !== undefined).map(e => {
      const verdict = { pen: 'PEN', stopped: 'STOP', ricochet: 'BOUNCE', breach: 'BREACH', held: 'HELD' }[e.type] || e.type;
      const shellMM = e.cap ? `${e.cap.toFixed(0)} mm` : '';
      return res.spec.kind === 'HE'
        ? `<div>${e.part}: ${e.t} mm vs blast ${shellMM} &rarr; <b>${verdict}</b></div>`
        : `<div>${e.part}: ${e.t} mm @ ${e.angle.toFixed(0)}&deg; = ${e.los.toFixed(0)} mm eff. &middot; shell ${shellMM} @ ${e.v.toFixed(0)} m/s &rarr; <b>${verdict}</b></div>`;
    }).join('');
    const vcls = res.crewHit ? 'bad' : (res.outcome === 'ricochet' || res.outcome === 'stopped' || res.outcome === 'held') ? 'ok' : 'mid';
    this.el.innerHTML = `<div class="xr-title">X-RAY &middot; ${title} &middot; came in from the ${this.aspect}</div><div class="xr-lines">${lines}</div><div class="xr-verdict ${vcls}">${res.verdict}</div>${opts.tip ? `<div class="xr-tip">${opts.tip}</div>` : ''}`;
    this.el.style.display = 'block';
  }

  update(dt) {
    if (!this.active) return;
    this.t += dt;
    const prevS = this.s;
    this.s = Math.min(this.total, this.s + this.speed * dt);
    // shell position
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < this.s) i++;
    const a = this.pts[i - 1], b = this.pts[i];
    const f = (this.s - this.cum[i - 1]) / Math.max(1e-6, this.cum[i] - this.cum[i - 1]);
    const p = a.clone().lerp(b, THREE.MathUtils.clamp(f, 0, 1));
    this.shell.position.copy(p);
    this.shell.lookAt(p.clone().add(b.clone().sub(a)));
    const shellDone = this.s >= this.total - 1e-6 && this.detonation;
    this.shell.visible = !shellDone;
    // trail
    const trail = this.pts.slice(0, i).concat([p]).slice(-60);
    trail.forEach((q, k) => this.trailPos.set([q.x, q.y, q.z], k * 3));
    this.trailGeo.setDrawRange(0, trail.length);
    this.trailGeo.attributes.position.needsUpdate = true;

    for (const e of this.events) {
      if (e.done || this.s < e.s) continue;
      e.done = true;
      const big = e.type === 'detonate' || (e.type === 'breach');
      const col = e.type === 'ricochet' ? 0x7fd0ff : e.type === 'pen' || e.type === 'breach' ? 0xff5a3c : e.type === 'crew' ? 0xffb070 : 0xffe08a;
      this.flash(e.lp, col, big ? 1.6 : 0.5);
    }
    if (this.detonation && this.s >= this.total - 1e-6 && !this.detDone) { this.detDone = true; this.flash(this.detonation, 0xff7a2a, 1.9); }
    if (this.crewBreak && !this.crewBroken && this.s >= this.crewS - 1e-6) this.breakCrew();

    for (const fl of this.flashes) {
      fl.t += dt;
      const k = Math.min(1, fl.t / 0.35);
      fl.m.scale.setScalar(0.05 + fl.size * k);
      fl.m.material.opacity = 0.85 * (1 - Math.min(1, fl.t / 1.2));
    }
    for (const c of this.crumbs) {
      c.v.y -= 9.81 * dt * 0.5;
      c.m.position.addScaledVector(c.v, dt * 0.5);
      if (c.m.position.y < 0.02) { c.m.position.y = 0.02; c.v.multiplyScalar(0.4); c.v.y = Math.abs(c.v.y) * 0.3; }
      c.m.rotation.x += c.w.x * dt; c.m.rotation.z += c.w.z * dt;
    }

    // camera orbit
    const ang = this.camAngle0 + 0.4 * Math.sin(this.t * 0.6);
    this.camera.position.set(this.focus.x + Math.sin(ang) * this.camR, this.focus.y + this.camR * 0.45, this.focus.z + Math.cos(ang) * this.camR);
    this.camera.lookAt(this.focus);

    if (this.s >= this.total && this.t > this.total / this.speed + this.hold) this.clear();
  }

  flash(p, color, size) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false }));
    m.position.copy(p);
    this.group.add(m);
    this.flashes.push({ m, t: 0, size });
  }

  breakCrew() {
    this.crewBroken = true;
    const c = new THREE.Vector3();
    const box = new THREE.Box3();
    for (const m of this.crew) { box.expandByObject(m); m.visible = false; }
    box.getCenter(c);
    const size = box.getSize(new THREE.Vector3());
    const mats = [0xc8793a, 0xa9612b, 0xe09a55, 0xffffff, 0x3a46c8].map(x => new THREE.MeshLambertMaterial({ color: x }));
    // chunky gingerbread pieces
    for (let i = 0; i < 26; i++) {
      const s = i < 8 ? 0.18 + Math.random() * 0.14 : 0.05 + Math.random() * 0.07;
      const m = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.5, s * (0.7 + Math.random() * 0.6)), mats[i < 8 ? i % 3 : (i % 5)]);
      m.position.set(c.x + (Math.random() - 0.5) * size.x * 0.6, c.y + (Math.random() - 0.5) * size.y * 0.7, c.z + (Math.random() - 0.5) * 0.2);
      this.group.add(m);
      this.crumbs.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 5, 1 + Math.random() * 4, (Math.random() - 0.5) * 5), w: new THREE.Vector3(Math.random() * 6, 0, Math.random() * 6) });
    }
  }

  render(renderer, x, y, w, h) {
    if (!this.active) return;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    renderer.setScissorTest(true);
    renderer.setViewport(x, y, w, h);
    renderer.setScissor(x, y, w, h);
    renderer.setClearColor(0x0a1724, 1);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);
    renderer.setScissorTest(false);
  }
}
