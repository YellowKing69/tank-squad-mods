// TeaCups vs Toasters: game loop, cameras, input, shells, HUD.
import * as THREE from 'three';
import { buildTerrain, buildFoliage, heightAt, raycastGround, PLAY_HALF } from './terrain.js';
import { Tank, TYPES, loadTemplates } from './tank.js';
import { GUNS, resolveTankHit, flightDrop, GRAV, capabilityMM } from './ballistics.js';
import { FX } from './fx.js';
import { XRay, hitAspect } from './xray.js';
import { AI } from './ai.js';
import { Audio } from './audio.js';

const $ = id => document.getElementById(id);

// ---------------------------------------------------------------- renderer / scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.autoClear = false;
document.body.prepend(renderer.domElement);

const SKY = new THREE.Color(0xa9d1ee);
const scene = new THREE.Scene();
scene.background = SKY;
scene.fog = new THREE.Fog(SKY, 280, 1500);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);

scene.add(new THREE.HemisphereLight(0xdff1ff, 0x5d7a3a, 1.6));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 400 });
sun.shadow.bias = -0.0008;
sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(0.45, 0.8, 0.35).normalize();

buildTerrain(scene);
const foliage = buildFoliage(scene);
const fx = new FX(scene);
const xray = new XRay($('xray'));
const audio = new Audio();

const ov = $('ov'), ctx = ov.getContext('2d');
function resize() {
  renderer.setSize(innerWidth, innerHeight);
  ov.width = innerWidth; ov.height = innerHeight;
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- world helpers
const world = {
  los(a, b) {
    const n = Math.ceil(a.distanceTo(b) / 6);
    for (let i = 1; i < n; i++) {
      const f = i / n, x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f, z = a.z + (b.z - a.z) * f;
      if (y < heightAt(x, z) + 0.3) return false;
    }
    return true;
  },
};

// ---------------------------------------------------------------- game state
const G = {
  state: 'loading', side: 'teacup', player: null, enemies: [], ais: [], shells: [], wrecks: [],
  aimYaw: 0, aimPitch: -0.05, camDist: 13, mode: 'third', zoomIdx: 0,
  aimPoint: new THREE.Vector3(), aimHit: null, aimDist: 0,
  stats: { shots: 0, hits: 0, pens: 0, bounces: 0, nonpens: 0, kills: 0, deaths: 0 },
  aids: { pen: false, readout: true, xray: true }, sightRange: 0, penPreview: null, penTimer: 0,
  opts: { count: 4, mode: 'shoot' }, respawn: 0, shake: 0, feed: [], msgTimer: 0,
};

const keys = {};
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (G.state !== 'play' || e.repeat) return;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') setMode(G.mode === 'sight' ? 'third' : 'sight');
  if (e.code === 'KeyB') setMode(G.mode === 'binoc' ? 'third' : 'binoc');
  if (e.code === 'Digit1') selectShell(0);
  if (e.code === 'Digit2') selectShell(1);
  if (e.code === 'Space') tryFire();
  if (e.code === 'KeyT') { G.aids.pen = !G.aids.pen; updateAids(); }
  if (e.code === 'KeyR') { G.aids.readout = !G.aids.readout; updateAids(); }
  if (e.code === 'KeyX') { G.aids.xray = !G.aids.xray; if (!G.aids.xray) xray.clear(); updateAids(); }
});
addEventListener('keyup', e => { keys[e.code] = false; if (e.key === 'Alt') e.preventDefault(); });
addEventListener('keydown', e => { if (e.key === 'Alt') e.preventDefault(); });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });   // no browser menu on Alt
function setSightRange(r) {
  G.sightRange = THREE.MathUtils.clamp(Math.round(r / 25) * 25, 0, 1500);
  updateAids();
}
addEventListener('keydown', e => { if (e.code === 'KeyM' && G.state === 'paused') toMenu(); });

renderer.domElement.addEventListener('mousedown', e => {
  if (G.state === 'play' && document.pointerLockElement === renderer.domElement && e.button === 0) tryFire();
});
addEventListener('mousemove', e => {
  if (G.state !== 'play' || document.pointerLockElement !== renderer.domElement) return;
  if (keys.AltLeft || keys.AltRight) {   // hold Alt: mouse up/down sets the sight range
    G.rangeAcc = (G.rangeAcc || 0) - e.movementY * 2;
    const st = Math.trunc(G.rangeAcc / 25) * 25;
    if (st) { setSightRange(G.sightRange + st); G.rangeAcc -= st; }
    return;
  }
  const k = 0.0022 * (camera.fov / 60);
  G.aimYaw -= e.movementX * k;
  G.aimPitch = THREE.MathUtils.clamp(G.aimPitch - e.movementY * k, -0.55, 0.6);
});
addEventListener('wheel', e => {
  if (G.state !== 'play') return;
  if (e.altKey || keys.AltLeft || keys.AltRight) { setSightRange(G.sightRange + (e.deltaY < 0 ? 50 : -50)); return; }
  if (G.mode === 'third') G.camDist = THREE.MathUtils.clamp(G.camDist + Math.sign(e.deltaY) * 1.5, 7, 28);
  else G.zoomIdx = e.deltaY < 0 ? 1 : 0;
});
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== renderer.domElement && G.state === 'play') { G.state = 'paused'; $('pause').style.display = 'flex'; }
});
$('pause').addEventListener('click', () => { $('pause').style.display = 'none'; G.state = 'play'; lockPointer(); });
renderer.domElement.addEventListener('click', () => { if (G.state === 'play' && !document.pointerLockElement) lockPointer(); });

function setMode(m) {
  G.mode = m;
  G.zoomIdx = 0;
  if (G.player) G.player.gunPivot.visible = m !== 'sight';
}
function selectShell(i) {
  const p = G.player;
  if (!p || p.shellIndex === i) return;
  p.shellIndex = i;
  p.reload = p.gun.reload;              // unload and load the other round
  updateAmmo();
}

// ---------------------------------------------------------------- menu
for (const k of ['teacup', 'toaster']) {
  const T = TYPES[k];
  $('c-' + k).innerHTML = `<b>${T.title} &middot; ${GUNS[T.gun].name}</b>${T.blurb}<br><i>${T.armorText}</i>`;
}
document.querySelectorAll('.card').forEach(c => c.addEventListener('click', async () => {
  G.opts.count = +$('o-count').value;
  G.opts.mode = $('o-mode').value;
  startGame(c.dataset.side);
  lockPointer();
  await audio.init().catch(() => {});
  if (G.state === 'play') audio.startEngine(G.side);
}));

function toMenu() {
  G.state = 'menu';
  $('pause').style.display = 'none';
  $('menu').style.display = 'flex';
  audio.stopEngine();
  xray.clear();
  for (const id of ['hud-left', 'stats', 'feed', 'ammo', 'aids']) $(id).style.display = 'none';
}

function clearWorld() {
  for (const t of [G.player, ...G.enemies, ...G.wrecks]) t && t.dispose();
  for (const s of G.shells) fx.removeTracer(s.tracer);
  G.player = null; G.enemies = []; G.ais = []; G.shells = []; G.wrecks = [];
}

function spawnSpot(minDistFrom, minDist) {
  for (let k = 0; k < 60; k++) {
    const x = (Math.random() * 2 - 1) * (PLAY_HALF - 80), z = -120 + Math.random() * (PLAY_HALF - 40 + 120);
    if (minDistFrom && Math.hypot(x - minDistFrom.x, z - minDistFrom.z) < minDist) continue;
    if (foliage.near(x, z).some(t => Math.hypot(t.x - x, t.z - z) < 6)) continue;
    if (Math.abs(heightAt(x + 4, z) - heightAt(x - 4, z)) > 3 || Math.abs(heightAt(x, z + 4) - heightAt(x, z - 4)) > 3) continue;
    return { x, z };
  }
  return { x: 0, z: 150 };
}

function startGame(side) {
  clearWorld();
  G.side = side;
  G.stats = { shots: 0, hits: 0, pens: 0, bounces: 0, nonpens: 0, kills: 0, deaths: 0 };
  spawnPlayer();
  const foe = side === 'teacup' ? 'toaster' : 'teacup';
  for (let i = 0; i < G.opts.count; i++) spawnEnemy(foe, i);
  $('menu').style.display = 'none';
  for (const id of ['hud-left', 'stats', 'feed', 'ammo', 'aids']) $(id).style.display = '';
  $('h-name').textContent = `${TYPES[side].title} · ${GUNS[TYPES[side].gun].name}`;
  G.feed = [];
  G.state = 'play';
  setMode('third');
  updateAmmo(); updateAids(); updateStats(); renderFeed();
  audio.startEngine(side);
  message('TRAINING START', `${G.opts.count} ${foe}${G.opts.count > 1 ? 's' : ''} in the hills`);
}

function spawnPlayer() {
  if (G.player) { G.wrecks.push(G.player); }
  const p = new Tank(G.side, scene, { isPlayer: true, team: 0, name: 'You' });
  let best = null;
  for (let k = 0; k < 30; k++) {        // the spot furthest from every enemy
    const x = (Math.random() * 2 - 1) * (PLAY_HALF - 60), z = (Math.random() * 2 - 1) * (PLAY_HALF - 60);
    if (Math.abs(heightAt(x + 4, z) - heightAt(x - 4, z)) > 3) continue;
    const d = Math.min(9999, ...G.enemies.map(e => Math.hypot(e.pos.x - x, e.pos.z - z)));
    if (!best || d > best.d) best = { x, z, d };
  }
  if (!best || !G.enemies.length) best = { x: (Math.random() - 0.5) * 200, z: -380 };
  p.placeAt(best.x, best.z, Math.atan2(-best.x, -best.z));
  G.player = p;
  G.aimYaw = p.heading; G.aimPitch = -0.05;
  G.camDist = G.side === 'toaster' ? 17 : 13;
  setMode('third');
}
function spawnEnemy(type, i) {
  const t = new Tank(type, scene, { team: 1, name: `${TYPES[type].title} ${String.fromCharCode(65 + (i % 26))}` });
  const s = spawnSpot(G.player.pos, 300);
  t.placeAt(s.x, s.z, Math.random() * Math.PI * 2);
  t.label = t.name;
  G.enemies.push(t);
  G.ais.push(new AI(t, world));
  return t;
}

// ---------------------------------------------------------------- firing / shells
function tryFire() { if (G.player) fireTank(G.player); }

function fireTank(t) {
  const sh = t.fire();
  if (!sh) return;
  const dir = sh.vel.clone().normalize();
  fx.muzzle(sh.pos, dir, t.type === 'toaster');
  sh.tracer = fx.tracer(sh.spec.color);
  sh.tracer.visible = false;
  sh.age = 0;
  sh.hist = [sh.pos.clone()];
  G.shells.push(sh);
  const d = t.isPlayer ? 0 : t.pos.distanceTo(G.player.pos);
  const rate = (t.type === 'toaster' ? 0.9 : 1.05) * (0.96 + Math.random() * 0.08);   // the 8.8 booms a little deeper
  if (t.isPlayer && G.mode === 'sight') audio.play('inside_gunenr_sight_shot', { rate });
  else audio.play('outsideexplosion', { distance: d, delay: true, rate });
  if (t.isPlayer) { G.stats.shots++; G.shake = 0.35; updateStats(); }
}

const _rc = new THREE.Raycaster();
const SUB = 1 / 240;
function updateShells(dt) {
  for (let i = G.shells.length - 1; i >= 0; i--) {
    const s = G.shells[i];
    let done = false;
    let rem = dt;
    while (rem > 1e-6 && !done) {
      const h = Math.min(SUB, rem); rem -= h;
      s.age += h;
      const p0 = s.pos.clone();
      const v = s.vel.length();
      s.vel.x -= s.spec.dragK * v * s.vel.x * h;
      s.vel.y -= (GRAV + s.spec.dragK * v * s.vel.y) * h;
      s.vel.z -= s.spec.dragK * v * s.vel.z * h;
      s.pos.addScaledVector(s.vel, h);
      const seg = s.pos.clone().sub(p0), len = seg.length(), dir = seg.clone().divideScalar(len);

      // tanks
      let best = null;
      for (const t of allTanks()) {
        if (t === s.owner && s.age < 0.15) continue;
        if (s.ignore === t && s.age < s.ignoreUntil) continue;
        const c = t.centerWorld();
        if (segDist(c, p0, s.pos) > t.boundRadius) continue;
        _rc.set(p0, dir); _rc.near = 0; _rc.far = len;
        for (const hh of _rc.intersectObjects(t.colliders, false)) {
          const m = hh.object;
          if (m.userData.role === 'weak') continue;
          const n = hh.face.normal.clone().transformDirection(m.matrixWorld);
          if (m.userData.role !== 'crew' && m.userData.armor.mode === 'solid' && n.dot(dir) >= 0) continue;
          if (!best || hh.distance < best.d) best = { d: hh.distance, t, p: hh.point.clone() };
          break;
        }
      }
      if (best) {
        s.pos.copy(best.p);
        done = onTankHit(s, best.t, best.p, dir, s.vel.length());
        if (!done) { s.hist.push(s.pos.clone()); }
        continue;
      }
      // ground
      const gy = heightAt(s.pos.x, s.pos.z);
      if (s.pos.y < gy) {
        let a = 0, b = 1;
        for (let k = 0; k < 10; k++) { const m = (a + b) / 2; const q = p0.clone().lerp(s.pos, m); if (q.y < heightAt(q.x, q.z)) b = m; else a = m; }
        const hp = p0.clone().lerp(s.pos, b);
        groundHit(s, hp);
        done = true;
      }
      if (s.age > 7 || Math.abs(s.pos.x) > 1500 || Math.abs(s.pos.z) > 1500) done = true;
    }
    if (s.hist.length > 20) s.hist.shift();
    s.hist.push(s.pos.clone());
    if (done) { fx.removeTracer(s.tracer); G.shells.splice(i, 1); continue; }
    s.tracer.visible = s.age > 0.03;
    s.tracer.position.copy(s.pos).addScaledVector(s.vel, -0.004);
    s.tracer.lookAt(s.pos.clone().add(s.vel));
  }
}
function allTanks() { return G.player ? [G.player, ...G.enemies, ...G.wrecks] : [...G.enemies, ...G.wrecks]; }
function segDist(p, a, b) {
  const ab = b.clone().sub(a), ap = p.clone().sub(a);
  const t = THREE.MathUtils.clamp(ap.dot(ab) / Math.max(1e-9, ab.lengthSq()), 0, 1);
  return ap.sub(ab.multiplyScalar(t)).length();
}

function groundHit(s, p) {
  fx.ground(p, s.spec.kind === 'HE');
  const d = G.player ? p.distanceTo(G.player.pos) : 999;
  audio.play(s.spec.kind === 'HE' ? ['explosion', 'ground_hit'] : ['ground_hit'], { distance: d, volume: 0.7, delay: true });
  if (s.spec.kind === 'HE') {
    for (const t of allTanks()) {
      if (!t.alive) continue;
      const dd = t.pos.distanceTo(p);
      if (dd < 2.5 + t.T.radius * 0.6 && Math.random() < 0.5) { t.treadBroken = 6; if (t.isPlayer) message('TRACK DAMAGED', 'HE splash'); }
    }
  }
  if (s.owner.isPlayer) feed(`Miss · ${Math.round(s.owner.pos.distanceTo(p))} m`, '#ddd');
}

// returns true when the shell is spent
function onTankHit(s, tank, p, dir, v) {
  tank.root.updateMatrixWorld(true);
  const inv = tank.root.matrixWorld.clone().invert();
  const res = resolveTankHit(s, tank, p, dir, v);
  const byPlayer = s.owner.isPlayer, onPlayer = tank.isPlayer;
  const dist = G.player ? p.distanceTo(G.player.pos) : 999;

  // effects
  if (res.outcome === 'ricochet') { fx.sparks(p, 16); audio.play(['hit_ricochet', 'hit_nonpen'], { distance: dist, delay: true }); }
  else if (res.outcome === 'stopped' || res.outcome === 'held') { fx.sparks(p, 10); audio.play(['hit_nonpen'], { distance: dist, delay: true }); if (res.outcome === 'held') fx.explosion(p, 0.6); }
  else { fx.sparks(p, 22); audio.play(['hit_pen'], { distance: dist, delay: true }); }
  if (res.detonation) { fx.explosion(res.detonation, 0.8); audio.play(['explosion'], { distance: dist, volume: 0.8, delay: true }); }

  const wasAlive = tank.alive;
  if (wasAlive) {
    if (res.treadHit) tank.treadBroken = 8;
    if (res.crewHit) {
      tank.breakCrew();
      fx.crumbs(tank.crewCenter(), 22);
      audio.play(['crew_break'], { distance: dist, delay: true });
      tank.hp = 0;
    } else tank.hp -= res.damage;
    if (tank.hp <= 0) killTank(tank, s.owner);
  }

  if (byPlayer && tank !== G.player) {
    G.stats.hits++;
    if (res.outcome === 'ricochet') G.stats.bounces++;
    else if (res.outcome === 'stopped' || res.outcome === 'held') G.stats.nonpens++;
    else G.stats.pens++;
    updateStats();
    const range = Math.round(s.owner.pos.distanceTo(p));
    const first = res.firstHit;
    const aspect = hitAspect(res.dir0.clone().transformDirection(inv)).replace(/ \(.*/, '');
    const sub = first ? `${aspect} · ${first.part} · ${first.t} mm @ ${first.angle.toFixed(0)}° · ${range} m${res.weakspot ? ' · WEAK SPOT' : ''}` : `${range} m`;
    message(res.verdict, sub, res.crewHit ? '#ff6b5b' : res.outcome === 'ricochet' ? '#7fd0ff' : (res.outcome === 'stopped' || res.outcome === 'held') ? '#ffffff' : '#ffcf5c');
    feed(`${res.verdict.toLowerCase()} · ${tank.label} · ${range} m`, res.crewHit ? '#ff8a7a' : '#ffe9a8');
  }
  if (onPlayer && wasAlive) {
    message(`HIT: ${res.verdict}`, `by ${s.owner.label || 'enemy'} from your ${hitAspect(res.dir0.clone().transformDirection(inv))}${res.firstHit ? ' · ' + res.firstHit.part : ''}`, res.crewHit ? '#ff6b5b' : '#9fd8ff');
    feed(`you were hit · ${res.verdict.toLowerCase()}`, '#9fd8ff');
    audio.play('hit', { volume: 1 });
    G.shake = 0.6;
  }
  const playerDied = onPlayer && wasAlive && !tank.alive;
  if (playerDied) {
    // always replay the player's own death, big and centred, so they can learn from it
    setMode('third');
    const range = Math.round(s.owner.pos.distanceTo(p));
    xray.show(res, inv, `HOW YOU WERE KNOCKED OUT · ${s.spec.name} from ${s.owner.label || 'enemy'} at ${range} m`,
      { death: true, tip: deathTip(res, tank) });
    G.respawn = Math.max(5, xray.remaining() + 1);
    $('msg').style.opacity = 0; G.msgTimer = 0;   // the replay says it
  } else if (G.aids.xray && (byPlayer || onPlayer) && wasAlive && !xray.locked) {
    xray.show(res, inv, `${s.spec.name} → ${byPlayer ? tank.label : 'you'}`);
  }

  // does the shell fly on?
  if (res.exit && res.exit.v > 80) {
    s.pos.copy(res.exit.p);
    s.vel.copy(res.exit.dir).multiplyScalar(res.exit.v);
    s.ignore = tank; s.ignoreUntil = s.age + 0.08;
    return false;
  }
  return true;
}

function deathTip(res, tank) {
  const f = res.firstHit;
  if (res.weakspot) return 'They found the smiley mouth: keep the front angled or hull-down so the mouth is hidden.';
  if (f && /tread/.test(f.part)) return 'The shell came in low through your tracks: a fold in the ground in front of you would have caught it.';
  if (f && f.angle !== undefined && f.angle < 30 && f.type === 'pen')
    return `It struck almost square on (${f.angle.toFixed(0)}°). Turning the hull 30-45° to the threat makes the same plate much thicker and can bounce shots.`;
  if (res.crewHit && f && f.type === 'pen') return `${f.los.toFixed(0)} mm effective was not enough against ${f.cap.toFixed(0)} mm. Keep moving, use cover, and shoot first.`;
  return 'Stay hull-down behind hills and keep moving between shots.';
}

function killTank(tank, by) {
  tank.kill();
  tank.burn = 25;
  fx.explosion(tank.centerWorld(), 1.5);
  if (tank.isPlayer) {
    G.stats.deaths++;
    G.respawn = Math.max(G.respawn, 5);
  } else {
    if (by && by.isPlayer) { G.stats.kills++; feed(`${tank.label} knocked out!`, '#ff8a7a'); }
    const i = G.enemies.indexOf(tank);
    if (i >= 0) {
      G.enemies.splice(i, 1); const ai = G.ais.splice(i, 1)[0];
      G.wrecks.push(tank);
      setTimeout(() => {           // clear the wreck and send in a fresh one
        if (G.state === 'menu') return;
        const wi = G.wrecks.indexOf(tank);
        if (wi >= 0) { G.wrecks.splice(wi, 1); tank.dispose(); }
        spawnEnemy(tank.type, G.stats.kills + 3);
      }, 14000);
    }
  }
  updateStats();
}

// ---------------------------------------------------------------- aiming
const _dir = new THREE.Vector3();
function aimDir(out = _dir) {
  return out.set(Math.sin(G.aimYaw) * Math.cos(G.aimPitch), Math.sin(G.aimPitch), Math.cos(G.aimYaw) * Math.cos(G.aimPitch));
}
function raycastWorld(origin, dir, exclude) {
  let best = { d: 1800, tank: null, hit: null };
  const g = raycastGround(origin, dir, 1800, 1.5);
  if (g >= 0) best.d = g;
  _rc.set(origin, dir); _rc.near = 0; _rc.far = best.d;
  for (const t of allTanks()) {
    if (t === exclude) continue;
    const c = t.centerWorld();
    const toC = c.clone().sub(origin), along = toC.dot(dir);
    if (along < 0 || toC.lengthSq() - along * along > t.boundRadius * t.boundRadius) continue;
    const hits = _rc.intersectObjects(t.colliders, false).filter(h => h.object.userData.role !== 'weak');
    if (hits.length && hits[0].distance < best.d) best = { d: hits[0].distance, tank: t, hit: hits[0] };
  }
  return best;
}

function updateCamera(dt) {
  const p = G.player;
  const dir = aimDir();
  let fov = 60;
  if (G.mode === 'third') {
    const pivot = p.pos.clone(); pivot.y += p.box.max.y * 0.75 + 1.0;
    const cam = pivot.clone().addScaledVector(dir, -G.camDist); cam.y += 1.2;
    const gy = heightAt(cam.x, cam.z) + 1.0;
    if (cam.y < gy) cam.y = gy;
    camera.position.copy(cam);
  } else if (G.mode === 'sight') {
    p.sightWorld(camera.position);
    const z = p.T.sightZoom[G.zoomIdx];
    fov = 50 / z;
  } else {
    p.commanderWorld(camera.position);
    fov = G.zoomIdx ? 60 / 12 : 60 / 7;
  }
  if (G.shake > 0) {
    G.shake = Math.max(0, G.shake - dt);
    const a = G.shake * (G.mode === 'third' ? 0.25 : 0.05);
    camera.position.x += (Math.random() - 0.5) * a; camera.position.y += (Math.random() - 0.5) * a;
  }
  if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.lookAt(camera.position.clone().add(dir));
  fx.setViewport(innerHeight * renderer.getPixelRatio(), camera.fov);

  // what the crosshair is on
  const r = raycastWorld(camera.position, dir, p);
  G.aimDist = r.d;
  G.aimPoint.copy(camera.position).addScaledVector(dir, r.d);
  G.aimHit = r;
}

// pen indicator: run the real solver on what the crosshair touches
function updatePenPreview(dt) {
  G.penTimer -= dt;
  if (G.penTimer > 0) return;
  G.penTimer = 0.12;
  G.penPreview = null;
  const r = G.aimHit;
  if (!G.aids.pen || !r || !r.tank || !r.tank.alive || r.tank === G.player) return;
  const p = G.player, s = p.shell();
  const muzzle = p.muzzleWorld(new THREE.Vector3());
  const range = muzzle.distanceTo(r.hit.point);
  // speed on arrival (drag only)
  const vArr = s.v0 * Math.exp(-s.dragK * range);
  const dir = r.hit.point.clone().sub(muzzle).normalize();
  const res = resolveTankHit({ spec: s }, r.tank, r.hit.point, dir, vArr, () => 0.5);
  const good = res.crewHit || res.outcome === 'detonated' || res.outcome === 'breach';
  const bad = res.outcome === 'ricochet' || res.outcome === 'stopped' || res.outcome === 'held';
  G.penPreview = { color: good ? '#56e05a' : bad ? '#ff5544' : '#ffd040', res, range };
}

// Threat lines: what would happen if the two nearest enemies shot at your hull right now
// (their own gun and shell, at this range, from where they stand). Green = you would hold, red = you would not.
const _trc = new THREE.Raycaster();
function updateThreats(dt) {
  G.threatTimer = (G.threatTimer || 0) - dt;
  if (G.threatTimer > 0) return;
  G.threatTimer = 0.25;
  const p = G.player;
  G.threats = [];
  if (!p || !p.alive) return;
  const near = G.enemies.filter(e => e.alive).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos)).slice(0, 2);
  for (const e of near) {
    const from = e.muzzleWorld(new THREE.Vector3());
    const range = from.distanceTo(p.pos);
    if (range > 1200) continue;
    const to = p.visiblePoints()[0];
    const dir = to.clone().sub(from).normalize();
    _trc.set(from, dir); _trc.near = 0; _trc.far = range + 10;
    const hit = _trc.intersectObjects(p.colliders, false).find(h => {
      const m = h.object; if (m.userData.role === 'weak') return false;
      if (m.userData.role === 'crew') return true;
      return !(m.userData.armor.mode === 'solid' && h.face.normal.clone().transformDirection(m.matrixWorld).dot(dir) >= 0);
    });
    if (!hit) continue;
    const s = e.gun.shells[0];
    const v = s.v0 * Math.exp(-s.dragK * range);
    const res = resolveTankHit({ spec: s }, p, hit.point, dir, v, () => 0.5);
    const safe = res.outcome === 'ricochet' || res.outcome === 'stopped' || res.outcome === 'held';
    G.threats.push({ bearing: Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z), safe, range });
  }
}

// ---------------------------------------------------------------- HUD
function message(text, sub = '', color = '#fff') {
  const m = $('msg');
  m.innerHTML = `<span style="color:${color}">${text}</span>${sub ? `<small>${sub}</small>` : ''}`;
  m.style.opacity = 1;
  G.msgTimer = 2.6;
}
function feed(text, color) {
  G.feed.unshift({ text, color });
  G.feed.length = Math.min(G.feed.length, 6);
  renderFeed();
}
function renderFeed() { $('feed').innerHTML = G.feed.map(f => `<div style="color:${f.color}">${f.text}</div>`).join(''); }
function updateStats() {
  const s = G.stats;
  const hitPct = s.shots ? Math.round(100 * s.hits / s.shots) : 0, penPct = s.hits ? Math.round(100 * s.pens / s.hits) : 0;
  $('stats').innerHTML = `<b>Knocked out ${s.kills}</b> &middot; lost ${s.deaths}<br>Shots ${s.shots} &middot; hits ${s.hits} (${hitPct}%)<br>Pens ${s.pens} (${penPct}%) &middot; bounces ${s.bounces} &middot; stopped ${s.nonpens}`;
}
function updateAmmo() {
  const p = G.player;
  $('ammo').innerHTML = p.gun.shells.map((s, i) => `<div class="shell ${i === p.shellIndex ? 'sel' : ''}"><b>${i + 1}</b> ${s.name}<br><small>${s.kind === 'HE' ? 'blast ~' + Math.round(19 * Math.sqrt(s.filler)) + ' mm' : Math.round(capabilityMM(s, s.v0)) + ' mm at muzzle'} &middot; ${s.v0} m/s</small></div>`).join('')
    + `<div><small>Loading</small><div id="reload"><div></div></div></div>`;
}
function updateAids() {
  const on = b => b ? '<span style="color:#8f8">on</span>' : '<span style="color:#f99">off</span>';
  $('aids').innerHTML = `T pen indicator ${on(G.aids.pen)}<br>R range readout ${on(G.aids.readout)}<br>Alt + wheel sight range: <b>${G.sightRange} m</b><br>X x-ray replay ${on(G.aids.xray)}<br>Shift sight &middot; B binoculars &middot; Esc pause`;
}

const dropCache = {};
function drops(s) {
  if (!dropCache[s.name]) dropCache[s.name] = [200, 400, 600, 800, 1000, 1200].map(r => ({ r, a: flightDrop(s, r) }));
  return dropCache[s.name];
}

function project(v) {
  const p = v.clone().project(camera);
  return { x: (p.x + 1) / 2 * ov.width, y: (1 - p.y) / 2 * ov.height, behind: p.z > 1 };
}

// little glass panel on the left: top-down hull and gun rod (hull nose always up)
function drawHullIndicator() {
  const p = G.player;
  if (!p || (G.state !== 'play' && G.state !== 'paused')) return;
  const S = 130, x0 = 16, y0 = Math.round(ov.height / 2 - S / 2), cx = x0 + S / 2, cy = y0 + S / 2;
  ctx.save();
  // glass
  ctx.fillStyle = 'rgba(190, 225, 255, 0.14)';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x0, y0, S, S, 12); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.roundRect(x0, y0, S, S, 12); ctx.clip();
  const ang = a => -Math.PI / 2 - a;          // hull-relative yaw (positive = left) to canvas angle
  // threat lines from the two nearest enemies
  for (const th of G.threats || []) {
    const a = ang(th.bearing - p.heading);
    const r0 = S * 0.47, r1 = S * 0.3;
    const ex = cx + Math.cos(a) * r1, ey = cy + Math.sin(a) * r1;
    ctx.strokeStyle = th.safe ? '#3ee06a' : '#ff4a3d'; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); ctx.lineTo(ex, ey); ctx.stroke();
    const ax = Math.cos(a), ay = Math.sin(a);        // arrowhead pointing at the hull
    ctx.beginPath(); ctx.moveTo(ex - ax * 0, ey - ay * 0); ctx.lineTo(ex + ax * 8 - ay * 5, ey + ay * 8 + ax * 5); ctx.lineTo(ex + ax * 8 + ay * 5, ey + ay * 8 - ax * 5); ctx.fill();
  }
  // hull schematic, 1 m = k px
  const k = S * 0.5 / Math.max(p.T.length, p.T.width);
  const L = p.T.length * k, W = p.T.width * k, tw = W * 0.22;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'; ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - W / 2, cy - L / 2, tw, L);                 // treads
  ctx.strokeRect(cx + W / 2 - tw, cy - L / 2, tw, L);
  ctx.beginPath();
  if (p.type === 'teacup') { ctx.arc(cx, cy, W * 0.36, 0, Math.PI * 2); ctx.moveTo(cx + W * 0.36, cy + L * 0.1); ctx.arc(cx + W * 0.36, cy + L * 0.2, L * 0.1, -Math.PI / 2, Math.PI / 2); }
  else ctx.roundRect(cx - W / 2 + tw + 2, cy - L / 2 + 2, W - 2 * tw - 4, L - 4, 5);
  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - 5, cy - L / 2 - 3); ctx.lineTo(cx, cy - L / 2 - 8); ctx.lineTo(cx + 5, cy - L / 2 - 3); ctx.stroke();   // nose
  // gun rod from the turret ring
  const tz = p.turret.position.z * k;
  const gx = cx, gy = cy - tz, a = ang(p.turretYaw), len = S * 0.42;
  ctx.lineWidth = 3; ctx.strokeStyle = p.reload > 0 ? 'rgba(255, 211, 92, 0.95)' : '#fff';
  ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(a) * len, gy + Math.sin(a) * len); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(gx, gy, 4, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawOverlay() {
  drawOverlayInner();
  drawHullIndicator();
  if (xray.active) {                     // keep the replay picture above the sight shroud
    const r = $('xray').getBoundingClientRect();
    ctx.clearRect(r.left, r.top, r.width, r.height);
  }
}
function drawOverlayInner() {
  const W = ov.width, H = ov.height, cx = W / 2, cy = H / 2;
  ctx.clearRect(0, 0, W, H);
  if (G.state !== 'play' && G.state !== 'paused') return;
  const p = G.player;
  if (!p) return;
  // where the gun really points, at the crosshair's distance
  const mz = p.muzzleWorld(new THREE.Vector3());
  const bore = p.boreDir(new THREE.Vector3());
  const qb = project(mz.clone().addScaledVector(bore, Math.max(20, mz.distanceTo(G.aimPoint))));
  // with a range set the gun rides high; the reticle is moved down by that drop so it still sits on the target
  const setDrop = (G.sightRange > 0) ? p.dropFor(G.sightRange) : 0;
  const pxPerRad0 = (ov.height / 2) / Math.tan(camera.fov * Math.PI / 360);
  const q = { x: qb.x, y: qb.y + Math.tan(setDrop) * pxPerRad0, behind: qb.behind };
  const reloadF = Math.max(0, p.reload) / p.gun.reload;
  const penCol = G.penPreview ? G.penPreview.color : null;

  ctx.lineWidth = 2;
  if (G.mode === 'third') {
    // centre cross
    ctx.strokeStyle = '#ffffffcc';
    ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.lineTo(cx + 6, cy); ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 6); ctx.stroke();
    // gun circle with reload arc
    if (!q.behind) {
      ctx.strokeStyle = penCol || '#ffffffdd';
      ctx.beginPath(); ctx.arc(q.x, q.y, 14, 0, Math.PI * 2); ctx.stroke();
      if (reloadF > 0) { ctx.strokeStyle = '#ffd35c'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(q.x, q.y, 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - reloadF)); ctx.stroke(); }
    }
  } else if (G.mode === 'sight') {
    // dark round sight picture
    const R = Math.min(W, H) * 0.46;
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(cx, cy, R, 0, Math.PI * 2, true); ctx.fill();
    // reticle on the bore: chevron + drop marks
    const x0 = q.x, y0 = q.y;
    const pxPerRad = (H / 2) / Math.tan(camera.fov * Math.PI / 360);
    // thin lines; marks closer than a few pixels are thinned out so they never bunch into a smudge
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = penCol || '#111'; ctx.fillStyle = '#111';
    ctx.beginPath(); ctx.moveTo(x0 - 12, y0 + 10); ctx.lineTo(x0, y0); ctx.lineTo(x0 + 12, y0 + 10); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#111';
    ctx.beginPath(); ctx.moveTo(x0 - R, y0 + 0.5); ctx.lineTo(x0 - 30, y0 + 0.5); ctx.moveTo(x0 + 30, y0 + 0.5); ctx.lineTo(x0 + R, y0 + 0.5); ctx.stroke();
    // range marks hang below the chevron tip, labels in hundreds of metres
    ctx.font = '11px Segoe UI'; ctx.textBaseline = 'middle';
    let lastMark = -1e9, lastLabel = -1e9, side = 1;
    for (const d of drops(p.shell())) {
      const y = Math.round(y0 + (Math.tan(d.a) - Math.tan(setDrop)) * pxPerRad) + 0.5;
      if (y > cy + R - 10) break;
      if (Math.abs(y - y0) < 12) continue;          // keep the chevron tip clear
      if (y - lastMark < 7) continue;
      lastMark = y;
      ctx.beginPath(); ctx.moveTo(x0 - 4, y); ctx.lineTo(x0 + 4, y); ctx.stroke();
      if (y - lastLabel >= 12) {
        ctx.textAlign = side > 0 ? 'left' : 'right';
        ctx.fillText(String(d.r / 100), x0 + side * 8, y);
        lastLabel = y; side = -side;
      }
    }
    ctx.textBaseline = 'alphabetic';
    // mil ticks along the horizontal line, spaced so they stay at least ~12 px apart
    const pxMil = 0.001 * pxPerRad;
    const step = [1, 2, 4, 5, 10, 20].find(st => st * pxMil >= 12) || 20;
    for (let m = step; m * pxMil < R - 10; m += step) {
      if (m * pxMil < 32) continue;
      for (const sgn of [-1, 1]) {
        const x = Math.round(x0 + sgn * m * pxMil) + 0.5;
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y0 + (m % (step * 2) ? 3 : 6)); ctx.stroke();
      }
    }
    // R: measured range at the far right end of the line
    if (G.aids.readout) {
      ctx.fillStyle = '#111'; ctx.font = 'bold 14px Segoe UI'; ctx.textAlign = 'right';
      const rEnd = Math.sqrt(Math.max(0, R * R - (y0 - cy) ** 2));
      ctx.fillText(G.aimDist < 1700 ? `${Math.round(G.aimDist / 5) * 5} m` : '---', cx + rEnd - 14, y0 - 7);
    }
    ctx.fillStyle = '#ffffffcc'; ctx.font = '13px Segoe UI'; ctx.textAlign = 'center';
    ctx.fillText(`${p.T.sightZoom[G.zoomIdx]}x · ${p.shell().name} · ${G.sightRange ? 'range set ' + G.sightRange + ' m' : 'range 0 (Alt + wheel to set)'}`, cx, cy + R - 14);
    if (reloadF > 0) { ctx.fillStyle = '#ffd35c'; ctx.fillText(`loading ${p.reload.toFixed(1)} s`, cx, cy + R - 32); }
    else { ctx.fillStyle = '#9f9'; ctx.fillText('READY', cx, cy + R - 32); }
  } else {
    // binoculars: two joined circles, mil scale, range
    const R = Math.min(W, H) * 0.4;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath(); ctx.arc(cx - R * 0.62, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + R * 0.62, cy, R, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    const pxPerRad = (H / 2) / Math.tan(camera.fov * Math.PI / 360);
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.fillStyle = '#111'; ctx.font = '11px Segoe UI'; ctx.textAlign = 'center';
    ctx.beginPath(); ctx.moveTo(cx - 40 * 0.001 * pxPerRad, cy); ctx.lineTo(cx + 40 * 0.001 * pxPerRad, cy); ctx.stroke();
    for (let m = -40; m <= 40; m += 5) {
      const x = cx + m * 0.001 * pxPerRad;
      ctx.beginPath(); ctx.moveTo(x, cy); ctx.lineTo(x, cy - (m % 10 ? 5 : 10)); ctx.stroke();
      if (m % 10 === 0 && m) ctx.fillText(String(Math.abs(m)), x, cy - 13);
    }
    for (let m = 5; m <= 20; m += 5) { const y = cy + m * 0.001 * pxPerRad; ctx.beginPath(); ctx.moveTo(cx - 5, y); ctx.lineTo(cx + 5, y); ctx.stroke(); }
    ctx.fillStyle = '#ffffffdd'; ctx.font = '14px Segoe UI';
    const rng = G.aimDist < 1700 ? `${Math.round(G.aimDist / 5) * 5} m` : '---';
    ctx.fillText(`${G.zoomIdx ? 12 : 7}x  ·  range ${rng}${G.aimHit && G.aimHit.tank ? '  ·  ' + G.aimHit.tank.label : ''}`, cx, cy - R * 0.7);
    ctx.font = '11px Segoe UI'; ctx.fillText('marks in mils: a teacup is ~2.4 m wide, a toaster ~4 m · width (m) x 1000 / mils = range', cx, cy - R * 0.7 + 18);
  }
  // range readout just right of the crosshair: the sight's range setting
  if (G.mode !== 'binoc') {
    const rx = (G.mode === 'third' ? q.x + 24 : cx + 30), ry = (G.mode === 'third' ? q.y : cy - 12);
    ctx.font = 'bold 13px Segoe UI'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillStyle = G.mode === 'sight' ? '#111' : '#ffffffdd';
    if (G.mode === 'third') { ctx.shadowColor = '#000a'; ctx.shadowBlur = 3; }
    ctx.fillText(`${G.sightRange} m`, rx, ry);
    // R: measured range to whatever the crosshair is on (third person: under the set range)
    if (G.aids.readout && G.mode === 'third') {
      ctx.font = '12px Segoe UI'; ctx.fillStyle = '#9fe0ff';
      ctx.fillText(G.aimDist < 1700 ? `⌖ ${Math.round(G.aimDist / 5) * 5} m` : '⌖ ---', rx, ry + 16);
    }
    ctx.shadowBlur = 0; ctx.textBaseline = 'alphabetic';
  }
  // pen indicator text
  if (G.penPreview && G.mode !== 'binoc') {
    const r = G.penPreview.res, f = r.firstHit;
    ctx.fillStyle = G.penPreview.color; ctx.font = 'bold 13px Segoe UI'; ctx.textAlign = 'left';
    const tx = (G.mode === 'third' ? q.x : cx) + 26, ty = (G.mode === 'third' ? q.y + 22 : cy + 24);
    ctx.fillText(r.verdict, tx, ty);
    if (f && f.los !== undefined) { ctx.font = '12px Segoe UI'; ctx.fillText(`${f.part} ${f.t} mm @ ${f.angle.toFixed(0)}° → ${f.los.toFixed(0)} mm`, tx, ty + 15); }
  }
  // enemy markers (third person only)
  if (G.mode === 'third') {
    ctx.font = '11px Segoe UI'; ctx.textAlign = 'center';
    for (const t of G.enemies) {
      const d = t.pos.distanceTo(p.pos);
      if (d > 900) continue;
      const head = t.root.localToWorld(new THREE.Vector3(0, t.box.max.y + 1.5, 0));
      if (!world.los(camera.position, head)) continue;
      const s = project(head);
      if (s.behind || s.x < 0 || s.x > W || s.y < 0 || s.y > H) continue;
      ctx.fillStyle = '#ff7a6a';
      ctx.beginPath(); ctx.moveTo(s.x - 6, s.y - 8); ctx.lineTo(s.x + 6, s.y - 8); ctx.lineTo(s.x, s.y); ctx.fill();
    }
  }
}

// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, clock.getDelta());
  if (G.state === 'play') step(dt);
  else if (G.state === 'paused' || G.state === 'menu') { /* frozen */ }
  render(dt);
}

function step(dt) {
  const p = G.player;
  // player driving
  const thr = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  const steer = (keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0);
  p.drive(dt, thr, steer);
  p.update(dt);
  audio.setEngine(Math.min(1, Math.abs(p.speed) / p.T.maxSpeed * 0.7 + Math.abs(thr) * 0.3));
  if (p.alive && p.reload <= 0 && p._wasLoading) { audio.play('reload_done', { volume: 0.6 }); }
  p._wasLoading = p.reload > 0;

  // AIs
  for (const ai of G.ais) {
    ai.update(dt, p, G.opts.mode);
    if (ai.wantFire) { ai.wantFire = false; fireTank(ai.t); }
  }
  for (const w of G.wrecks) if (w !== p) w.update(dt);

  collide();
  updateCamera(dt);
  if (p.alive) p.aimAt(G.aimPoint, dt, false, G.sightRange);
  updatePenPreview(dt);
  updateThreats(dt);
  updateShells(dt);

  // smoke
  for (const t of allTanks()) {
    if (t.alive) {
      const rate = 5 + Math.abs(t.throttle) * 16;
      t.smokeAcc += dt * rate;
      while (t.smokeAcc > 1) {
        t.smokeAcc -= 1;
        const sp = t.smokePoint.getWorldPosition(new THREE.Vector3());
        fx.exhaust(sp, Math.abs(t.throttle) * 0.8, Math.abs(t.throttle) > 0.5 && Math.abs(t.speed) < t.T.maxSpeed * 0.5);
      }
    } else if (t.burn > 0) {
      t.burn -= dt;
      t.smokeAcc += dt * 9;
      while (t.smokeAcc > 1) { t.smokeAcc -= 1; fx.burning(t.centerWorld().add(new THREE.Vector3(0, 0.5, 0))); }
    }
  }
  fx.update(dt, heightAt);
  xray.update(dt);

  // respawn
  if (!p.alive) {
    G.respawn -= dt;
    if (G.respawn <= 0) {
      const old = G.player;
      spawnPlayer();
      setTimeout(() => { const i = G.wrecks.indexOf(old); if (i >= 0) { G.wrecks.splice(i, 1); old.dispose(); } }, 12000);
      updateAmmo();
    }
  }

  // HUD bits
  if (G.msgTimer > 0) { G.msgTimer -= dt; if (G.msgTimer <= 0) $('msg').style.opacity = 0; }
  $('h-speed').textContent = `${Math.round(Math.abs(p.speed) * 3.6)} km/h${p.speed < -0.3 ? ' (reverse)' : ''}`;
  $('h-mode').textContent = G.mode === 'sight' ? 'Gunner sight' : G.mode === 'binoc' ? 'Binoculars' : '';
  $('h-status').textContent = !p.alive ? 'CREW BROKEN' : p.treadBroken > 0 ? `TRACK BROKEN · repair ${p.treadBroken.toFixed(0)} s` : '';
  $('hpbar').firstElementChild.style.width = Math.max(0, p.hp) + '%';
  const rl = document.querySelector('#reload div');
  if (rl) rl.style.width = (100 * (1 - Math.max(0, p.reload) / p.gun.reload)) + '%';
}

function collide() {
  const tanks = allTanks();
  for (const t of tanks) {
    for (const tr of foliage.near(t.pos.x, t.pos.z)) {
      const dx = t.pos.x - tr.x, dz = t.pos.z - tr.z, d = Math.hypot(dx, dz), min = t.T.radius + tr.r;
      if (d < min && d > 1e-3) { t.pos.x = tr.x + dx / d * min; t.pos.z = tr.z + dz / d * min; t.speed *= 0.9; }
    }
  }
  for (let i = 0; i < tanks.length; i++) for (let j = i + 1; j < tanks.length; j++) {
    const a = tanks[i], b = tanks[j];
    const dx = a.pos.x - b.pos.x, dz = a.pos.z - b.pos.z, d = Math.hypot(dx, dz), min = a.T.radius + b.T.radius;
    if (d < min && d > 1e-3) {
      const push = (min - d) / 2, nx = dx / d, nz = dz / d;
      const wa = a.alive ? 1 : 0, wb = b.alive ? 1 : 0, sum = wa + wb || 1;
      a.pos.x += nx * push * 2 * wa / sum; a.pos.z += nz * push * 2 * wa / sum;
      b.pos.x -= nx * push * 2 * wb / sum; b.pos.z -= nz * push * 2 * wb / sum;
      a.speed *= 0.8; b.speed *= 0.8;
    }
  }
  for (const t of tanks) t.orient(0);
}

function render(dt) {
  if (G.player) {
    const c = G.player.pos;
    sun.position.copy(c).addScaledVector(SUN_DIR, 200);
    sun.target.position.copy(c);
  } else {
    // menu backdrop: slow orbit
    const a = performance.now() * 0.00005;
    camera.position.set(Math.sin(a) * 300, 90, Math.cos(a) * 300);
    camera.lookAt(0, 0, 0);
  }
  renderer.setViewport(0, 0, innerWidth, innerHeight);
  renderer.setClearColor(SKY, 1);
  renderer.clear();
  renderer.render(scene, camera);
  if (xray.active && G.state !== 'menu') {
    const r = $('xray').getBoundingClientRect();
    xray.render(renderer, r.left, innerHeight - r.bottom, r.width, r.height);
  }
  drawOverlay();
}

// ---------------------------------------------------------------- boot
(async () => {
  try {
    await loadTemplates(k => { $('load-text').textContent = `Loaded ${k}...`; });
  } catch (e) {
    $('load-text').textContent = 'Could not load the models: run the game with run.bat (it needs the little local server).';
    console.error(e);
    return;
  }
  $('loading').style.display = 'none';
  $('menu').style.display = 'flex';
  G.state = 'menu';
})();
tick();

window.__tankcup = { G, scene, camera, fx, xray, world, startGame, fireTank, renderer, step, render, onTankHit };
function lockPointer() { const r = renderer.domElement.requestPointerLock(); if (r && r.catch) r.catch(() => {}); }
