// Simple training opponents: wander, spot the player, angle the hull, shoot back.
import * as THREE from 'three';
import { PLAY_HALF, heightAt } from './terrain.js';

export class AI {
  constructor(tank, world) {
    this.t = tank;
    this.world = world;
    this.wp = null;
    this.err = 0.004;
    this.offset = new THREE.Vector3();
    this.fireDelay = 1 + Math.random() * 2;
    this.losTimer = 0;
    this.sees = false;
    this.stuck = 0;
  }

  pickWaypoint() {
    for (let k = 0; k < 20; k++) {
      const x = (Math.random() * 2 - 1) * (PLAY_HALF - 60), z = (Math.random() * 2 - 1) * (PLAY_HALF - 60);
      if (Math.abs(heightAt(x + 3, z) - heightAt(x - 3, z)) < 2.5) { this.wp = new THREE.Vector3(x, 0, z); return; }
    }
    this.wp = new THREE.Vector3(0, 0, 0);
  }

  update(dt, player, mode) {
    const t = this.t;
    if (!t.alive) { t.drive(dt, 0, 0); return; }
    if (mode === 'static') { t.drive(dt, 0, 0); t.update(dt); return; }

    const toP = player.pos.clone().sub(t.pos);
    const dist = toP.length();
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.5;
      const was = this.sees;
      // spots you from the top of the tank and may shoot as soon as it does
      // (an "only when its own eyes see you" rule was tried and rolled back: tank.canSee() is still there)
      t.losFn = this.world.los;
      this.aware = player.alive && dist < 900 && this.world.los(t.commanderWorld(), player.centerWorld());
      this.sees = this.aware;
      if (this.sees && !was) { this.err = 0.009; this.newOffset(dist); this.fireDelay = Math.max(this.fireDelay, 2.5 + Math.random() * 2); }
    }

    let throttle = 0, steer = 0;
    const engage = this.aware && mode === 'shoot' && dist < 750;
    let desiredHeading;
    if (engage) {
      // point the strong face at the player: toaster nose-on, teacup at a slant
      const bearing = Math.atan2(toP.x, toP.z);
      desiredHeading = bearing + (t.type === 'teacup' ? 0.5 : 0);
      throttle = dist > 600 ? 0.5 : 0;
    } else {
      if (!this.wp || Math.hypot(this.wp.x - t.pos.x, this.wp.z - t.pos.z) < 15) this.pickWaypoint();
      desiredHeading = Math.atan2(this.wp.x - t.pos.x, this.wp.z - t.pos.z);
      throttle = 0.7;
    }
    let d = desiredHeading - t.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    steer = THREE.MathUtils.clamp(d * 2, -1, 1);
    if (Math.abs(d) > 0.8) throttle *= 0.2;
    // unstick
    if (throttle > 0.3 && Math.abs(t.speed) < 0.5) this.stuck += dt; else this.stuck = Math.max(0, this.stuck - dt);
    if (this.stuck > 3) { this.pickWaypoint(); this.stuck = 0; }
    t.drive(dt, throttle, steer);

    // gun
    if (this.aware && mode === 'shoot') {
      const target = player.centerWorld().add(this.offset);
      const err = t.aimAt(target, dt, true);
      this.fireDelay -= dt;
      if (this.sees && err < 0.02 && t.canFire() && this.fireDelay <= 0 && Math.abs(t.speed) < 3) {
        this.wantFire = true;
        this.fireDelay = 3 + Math.random() * 3;
        this.err = Math.max(0.0025, this.err * 0.8);   // walks shots in
        this.newOffset(dist);
      }
    } else {
      const ahead = t.root.localToWorld(new THREE.Vector3(0, 2, 30));
      t.aimAt(ahead, dt);
    }
    t.update(dt);
  }

  newOffset(dist) {
    const e = this.err * dist;
    this.offset.set((Math.random() - 0.5) * 2 * e, (Math.random() - 0.5) * 2 * e * 0.8, (Math.random() - 0.5) * 2 * e);
  }
}
