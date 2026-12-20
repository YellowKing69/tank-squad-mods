// Plain Web Audio with the supplied sound files in game/sounds/.
// Names: engine_slow (engine loop), inside_gunenr_sight_shot (own gun, heard from the sight),
// outsideexplosion (a gun heard from outside), hit (the player is hit).
// Optional extras are loaded if present (hit_pen, hit_ricochet, hit_nonpen, explosion, ground_hit, crew_break, reload_done).
const NAMES = [
  'engine_slow', 'inside_gunenr_sight_shot', 'outsideexplosion', 'hit',
  'hit_pen', 'hit_ricochet', 'hit_nonpen', 'explosion', 'ground_hit', 'crew_break', 'reload_done',
];

// how loud a sound is at a distance: full up to ~50 m, barely there at 1 km
export function distanceGain(d) { return Math.min(1, Math.pow(50 / Math.max(d, 1), 1.2)); }

export class Audio {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.engine = null;
  }
  async init() {
    if (this.ctx) return;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.8; this.master.connect(this.ctx.destination);
    await Promise.all(NAMES.map(n => this.load(n)));
  }
  async load(name) {
    for (const ext of ['wav', 'ogg', 'mp3']) {
      try {
        const r = await fetch(`sounds/${name}.${ext}`);
        if (!r.ok) continue;
        this.buffers[name] = await this.ctx.decodeAudioData(await r.arrayBuffer());
        return;
      } catch (e) { /* try next */ }
    }
  }
  has(name) { return !!this.buffers[name]; }
  pick(...names) { for (const n of names) if (this.buffers[n]) return this.buffers[n]; return null; }

  // distance (m) lowers volume and pitch, muffles the top end, and delays by the speed of sound
  play(names, { volume = 1, rate = 1, distance = 0, delay = false } = {}) {
    if (!this.ctx) return;
    const buf = this.pick(...[].concat(names));
    if (!buf) return;
    const d = Math.max(0, distance);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate * (1 - 0.3 * Math.min(1, d / 1000));
    const g = this.ctx.createGain();
    g.gain.value = volume * (d > 0 ? distanceGain(d) : 1);
    let node = src;
    if (d > 60) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 18000 * Math.pow(0.08, Math.min(1, d / 1000));   // ~1.4 kHz at 1 km
      node.connect(f); node = f;
    }
    node.connect(g).connect(this.master);
    src.start(this.ctx.currentTime + (delay ? d / 343 : 0));
  }

  startEngine(type) {
    if (!this.ctx || this.engine) return;
    const buf = this.pick('engine_slow');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = this.ctx.createGain(); g.gain.value = 0.3;
    src.connect(g).connect(this.master);
    src.start();
    // the toaster's engine sits a little lower than the teacup's
    this.engine = { src, g, base: type === 'toaster' ? 0.92 : 1.04 };
  }
  stopEngine() { if (this.engine) { this.engine.src.stop(); this.engine = null; } }
  setEngine(load) {                  // load 0..1: rpm stretched -20% .. +20%
    if (!this.engine) return;
    const t = this.ctx.currentTime;
    this.engine.src.playbackRate.setTargetAtTime(this.engine.base * (0.8 + 0.4 * load), t, 0.15);
    this.engine.g.gain.setTargetAtTime(0.22 + 0.25 * load, t, 0.15);
  }
}
