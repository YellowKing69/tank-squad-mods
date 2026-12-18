// Cheap particle smoke, dust, fire and crumbs; tracers; muzzle flashes.
import * as THREE from 'three';

const MAX = 2500;

const vert = `
attribute float size;
attribute vec4 rgba;
varying vec4 vC;
uniform float scale;
uniform float fogFar;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * scale / max(0.1, -mv.z);
  float fog = clamp(-mv.z / fogFar, 0.0, 1.0);
  vC = vec4(mix(rgba.rgb, vec3(0.72, 0.83, 0.92), fog * 0.85), rgba.a * (1.0 - fog * 0.6));
}`;
const frag = `
varying vec4 vC;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = dot(d, d) * 4.0;
  if (r > 1.0) discard;
  gl_FragColor = vec4(vC.rgb, vC.a * (1.0 - r));
}`;

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.p = [];
    for (let i = 0; i < MAX; i++) this.p.push({ life: 0 });
    this.cursor = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new Float32Array(MAX * 3); this.aSize = new Float32Array(MAX); this.aCol = new Float32Array(MAX * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.aPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.aSize, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('rgba', new THREE.BufferAttribute(this.aCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      uniforms: { scale: { value: 600 }, fogFar: { value: 1400 } },
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.geo = g;

    // additive glow points for flashes/fire
    this.glowMat = this.mat.clone();
    this.glowMat.blending = THREE.AdditiveBlending;
    this.glow = new THREE.Points(g.clone(), this.glowMat);
    this.glow.frustumCulled = false;
    this.glowP = []; for (let i = 0; i < 400; i++) this.glowP.push({ life: 0 });
    this.gPos = new Float32Array(400 * 3); this.gSize = new Float32Array(400); this.gCol = new Float32Array(400 * 4);
    this.glow.geometry.setAttribute('position', new THREE.BufferAttribute(this.gPos, 3));
    this.glow.geometry.setAttribute('size', new THREE.BufferAttribute(this.gSize, 1));
    this.glow.geometry.setAttribute('rgba', new THREE.BufferAttribute(this.gCol, 4));
    scene.add(this.glow);
    this.gCursor = 0;

    // crumbs / debris (small boxes)
    this.debris = [];
    this.debrisGeo = new THREE.BoxGeometry(1, 1, 1);
    this.tracers = [];
    this.tracerGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 5).rotateX(Math.PI / 2);
  }

  setViewport(h, fovDeg) { this.mat.uniforms.scale.value = this.glowMat.uniforms.scale.value = h / (2 * Math.tan(fovDeg * Math.PI / 360)); }

  spawn(o) {
    const p = this.p[this.cursor]; this.cursor = (this.cursor + 1) % MAX;
    p.x = o.pos.x; p.y = o.pos.y; p.z = o.pos.z;
    p.vx = o.vel?.x || 0; p.vy = o.vel?.y || 0; p.vz = o.vel?.z || 0;
    p.life = p.max = o.life || 2;
    p.s0 = o.s0 ?? 0.5; p.s1 = o.s1 ?? 2;
    p.r = o.color.r; p.g = o.color.g; p.b = o.color.b;
    p.a0 = o.alpha ?? 0.6;
    p.rise = o.rise ?? 0.8; p.drag = o.drag ?? 1.2;
  }
  spawnGlow(o) {
    const p = this.glowP[this.gCursor]; this.gCursor = (this.gCursor + 1) % this.glowP.length;
    p.x = o.pos.x; p.y = o.pos.y; p.z = o.pos.z;
    p.vx = o.vel?.x || 0; p.vy = o.vel?.y || 0; p.vz = o.vel?.z || 0;
    p.life = p.max = o.life || 0.15; p.s0 = o.s0 ?? 2; p.s1 = o.s1 ?? 3;
    p.r = o.color.r; p.g = o.color.g; p.b = o.color.b; p.a0 = o.alpha ?? 1; p.rise = o.rise ?? 0; p.drag = o.drag ?? 2;
  }

  exhaust(pos, power, dark) {
    const c = dark ? new THREE.Color(0.2, 0.2, 0.2) : new THREE.Color(0.42, 0.42, 0.43);
    this.spawn({ pos, vel: { x: (Math.random() - 0.5) * 0.5, y: 0.8 + power, z: (Math.random() - 0.5) * 0.5 },
      life: 1.8 + power, s0: 0.35, s1: 2.0 + power * 1.8, color: c, alpha: 0.5 + 0.25 * power, rise: 0.6 });
  }
  muzzle(pos, dir, big) {
    const s = big ? 1.3 : 1;
    for (let i = 0; i < 6; i++) this.spawnGlow({ pos: pos.clone().addScaledVector(dir, i * 0.35 * s), vel: dir.clone().multiplyScalar(8 + i * 3),
      life: 0.09, s0: (2.6 - i * 0.3) * s, s1: 1.2 * s, color: new THREE.Color(1, 0.75, 0.35) });
    for (let i = 0; i < 14; i++) {
      const v = dir.clone().multiplyScalar(4 + Math.random() * 10).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 1.5, (Math.random() - 0.5) * 3));
      this.spawn({ pos, vel: v, life: 2.5 + Math.random(), s0: 0.8, s1: 4 * s, color: new THREE.Color(0.8, 0.79, 0.76), alpha: 0.45, drag: 2.2, rise: 0.3 });
    }
    // ground dust kicked by the blast
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * 6.28;
      this.spawn({ pos: pos.clone().add(new THREE.Vector3(0, -1.2, 0)), vel: { x: Math.cos(a) * 5, y: 0.5, z: Math.sin(a) * 5 },
        life: 2, s0: 1, s1: 3.5, color: new THREE.Color(0.72, 0.66, 0.5), alpha: 0.3, drag: 1.8, rise: 0.2 });
    }
  }
  ground(pos, he) {
    const n = he ? 26 : 14;
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3((Math.random() - 0.5) * 6, 4 + Math.random() * (he ? 12 : 7), (Math.random() - 0.5) * 6);
      this.spawn({ pos, vel: v, life: 1.8 + Math.random() * 1.5, s0: 0.6, s1: he ? 5 : 3, color: new THREE.Color(0.45, 0.37, 0.25), alpha: 0.6, drag: 1.6, rise: -1.5 });
    }
    if (he) this.explosion(pos, 0.7);
  }
  explosion(pos, scale = 1) {
    for (let i = 0; i < 10; i++) this.spawnGlow({ pos: pos.clone().add(new THREE.Vector3((Math.random() - 0.5), Math.random(), (Math.random() - 0.5)).multiplyScalar(scale)),
      vel: { x: (Math.random() - 0.5) * 6, y: Math.random() * 5, z: (Math.random() - 0.5) * 6 },
      life: 0.25 + Math.random() * 0.2, s0: 3 * scale, s1: 5 * scale, color: new THREE.Color(1, 0.55, 0.2) });
    for (let i = 0; i < 16; i++) this.spawn({ pos, vel: { x: (Math.random() - 0.5) * 8, y: 2 + Math.random() * 6, z: (Math.random() - 0.5) * 8 },
      life: 3 + Math.random() * 2, s0: 1.5 * scale, s1: 6 * scale, color: new THREE.Color(0.18, 0.17, 0.16), alpha: 0.6, drag: 1.8, rise: 1.2 });
  }
  sparks(pos, n = 10) {
    for (let i = 0; i < n; i++) this.spawnGlow({ pos, vel: { x: (Math.random() - 0.5) * 20, y: Math.random() * 12, z: (Math.random() - 0.5) * 20 },
      life: 0.25 + Math.random() * 0.3, s0: 0.5, s1: 0.2, color: new THREE.Color(1, 0.85, 0.5), drag: 1 });
  }
  burning(pos) {
    this.spawn({ pos, vel: { x: (Math.random() - 0.5) * 0.6, y: 2.5, z: (Math.random() - 0.5) * 0.6 }, life: 5, s0: 1.5, s1: 8,
      color: new THREE.Color(0.12, 0.11, 0.11), alpha: 0.55, rise: 0.8, drag: 0.6 });
    if (Math.random() < 0.6) this.spawnGlow({ pos, vel: { x: 0, y: 2, z: 0 }, life: 0.35, s0: 1.8, s1: 0.8, color: new THREE.Color(1, 0.45, 0.15) });
  }
  crumbs(pos, n = 18) {
    const mats = [0xa0612c, 0x8a4f22, 0xb87437, 0xffffff].map(c => new THREE.MeshLambertMaterial({ color: c }));
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.debrisGeo, mats[i % 7 === 0 ? 3 : i % 3]);
      const s = 0.06 + Math.random() * 0.16;
      m.scale.set(s, s * 0.6, s);
      m.position.copy(pos);
      this.scene.add(m);
      this.debris.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 6, 3 + Math.random() * 5, (Math.random() - 0.5) * 6),
        w: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10), life: 4 });
    }
  }
  tracer(color) {
    const m = new THREE.Mesh(this.tracerGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    m.scale.set(1.6, 1.6, 6);
    this.scene.add(m);
    return m;
  }
  removeTracer(m) { this.scene.remove(m); m.material.dispose(); }

  update(dt, groundAt) {
    const P = this.p, pos = this.aPos, sz = this.aSize, col = this.aCol;
    for (let i = 0; i < MAX; i++) {
      const p = P[i];
      if (p.life <= 0) { sz[i] = 0; continue; }
      p.life -= dt;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k + p.rise * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const f = 1 - p.life / p.max;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      sz[i] = p.s0 + (p.s1 - p.s0) * f;
      col[i * 4] = p.r; col[i * 4 + 1] = p.g; col[i * 4 + 2] = p.b;
      col[i * 4 + 3] = p.a0 * Math.min(1, (1 - f) * 1.6) * Math.min(1, f * 12 + 0.2);
    }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.size.needsUpdate = this.geo.attributes.rgba.needsUpdate = true;

    const G = this.glowP;
    for (let i = 0; i < G.length; i++) {
      const p = G[i];
      if (p.life <= 0) { this.gSize[i] = 0; continue; }
      p.life -= dt;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k; p.vy = p.vy * k + p.rise * dt; p.vz *= k;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const f = 1 - p.life / p.max;
      this.gPos[i * 3] = p.x; this.gPos[i * 3 + 1] = p.y; this.gPos[i * 3 + 2] = p.z;
      this.gSize[i] = p.s0 + (p.s1 - p.s0) * f;
      this.gCol[i * 4] = p.r; this.gCol[i * 4 + 1] = p.g; this.gCol[i * 4 + 2] = p.b; this.gCol[i * 4 + 3] = p.a0 * (1 - f);
    }
    const ga = this.glow.geometry.attributes;
    ga.position.needsUpdate = ga.size.needsUpdate = ga.rgba.needsUpdate = true;

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      d.v.y -= 9.81 * dt;
      d.m.position.addScaledVector(d.v, dt);
      const gy = groundAt(d.m.position.x, d.m.position.z);
      if (d.m.position.y < gy + 0.03) { d.m.position.y = gy + 0.03; d.v.multiplyScalar(0.4); d.v.y = Math.abs(d.v.y) * 0.3; d.w.multiplyScalar(0.5); }
      d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
      if (d.life <= 0) { this.scene.remove(d.m); this.debris.splice(i, 1); }
    }
  }
}
