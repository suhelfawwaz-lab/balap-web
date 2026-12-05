const TAU = Math.PI * 2;

const SEG_LEN = 200;
const RUMBLE_LEN = 3;
const LANES = 3;
const ROAD_W = 2000;
const DRAW_DIST = 230;
const CAM_HEIGHT = 1050;
const FOV = 100;
const CAM_DEPTH = 1 / Math.tan((FOV / 2) * Math.PI / 180);
const PLAYER_Z = CAM_HEIGHT * CAM_DEPTH;
const MAX_SPEED = SEG_LEN * 60;
const ACCEL = MAX_SPEED / 3.4;
const BRAKE_DECEL = -MAX_SPEED / 1.5;
const COAST_DECEL = -MAX_SPEED / 5.2;
const OFF_LIMIT = MAX_SPEED * 0.34;
const OFF_DECEL = -MAX_SPEED / 2.1;
const CENTRIFUGAL = 0.44;
const NITRO_MULT = 1.32;
const KMH_PER_UNIT = 330 / MAX_SPEED;
const CAR_WORLD = 620;
export const PLAYER_COLORS = ['#ff2e88', '#35e6ff', '#ffd36b', '#8dffc4', '#b18bff', '#ff8a3d', '#ff5c5c', '#6ea8ff'];
const BILLBOARDS = ['GAS POL', 'AWAS TIKUNG', 'N2O', 'SUNSET', 'MAJU TERUS', 'JANGAN REM'];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeIn = t => t * t;
const easeOut = t => 1 - (1 - t) * (1 - t);

function shortestDelta(a, len) {
  let d = a % len;
  if (d > len / 2) d -= len;
  if (d < -len / 2) d += len;
  return d;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(input) {
  const s = String(input);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a, b, t) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const r = Math.round(lerp(ca[0], cb[0], t));
  const g = Math.round(lerp(ca[1], cb[1], t));
  const bl = Math.round(lerp(ca[2], cb[2], t));
  return `rgb(${r},${g},${bl})`;
}

function shade(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  return `rgb(${clamp(r + amount, 0, 255)},${clamp(g + amount, 0, 255)},${clamp(b + amount, 0, 255)})`;
}

export class RaceGame {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.w = 960;
    this.h = 540;
    this.dpr = 1;
    this.keys = { left: false, right: false, up: false, down: false, nitro: false };
    this.touch = { left: false, right: false, up: false, down: false, nitro: false };
    this.phase = 'attract';
    this.laps = 3;
    this.startAt = 0;
    this.me = null;
    this.remotes = new Map();
    this.last = 0;
    this.acc = 0;
    this.hudTimer = 0;
    this.bumpCd = 0;
    this.shake = 0;
    this.dust = [];
    this.bgX = 0;
    this.attractT = 0;
    this.traffic = [];
    this.onEvent = null;
    this.onFinish = null;
    this.onHud = null;
    this.clockOffset = 0;
    this.finished = false;
    this.finishTime = 0;
    this.finishPlace = null;
    this.countdownShown = null;
    this.startedShown = false;
    this.autoDrive = false;
    this.paused = false;

    this.resize();
    this.buildAttract();
    this.bindInput();
    this.last = performance.now();
    requestAnimationFrame(t => this.loop(t));
  }

  /* ---------- setup ---------- */

  wallNow() {
    return Date.now() + this.clockOffset;
  }

  setClockOffset(offset) {
    this.clockOffset = offset;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(320, Math.round(rect.width || window.innerWidth));
    this.h = Math.max(240, Math.round(rect.height || window.innerHeight));
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.buildBackground();
  }

  buildAttract() {
    this.setTrack(hashSeed('gas-pol-attract'), 3);
    this.startAttract();
  }

  startAttract() {
    this.phase = 'attract';
    this.paused = false;
    this.autoDrive = true;
    this.finished = false;
    this.player = { x: 0, speed: 0, steer: 0, lap: 0, nitro: 1 };
    this.position = 0;
    this.attractT = 0;
    this.remotes.clear();
    this.me = null;
    this.shake = 0;
    this.dust.length = 0;
  }

  startRace({ seed, laps = 3, startAt = 0, me = null }) {
    this.setTrack(seed, laps);
    this.laps = laps;
    this.startAt = startAt || (this.wallNow() + 3800);
    this.phase = 'countdown';
    this.paused = false;
    this.player = { x: 0, speed: 0, steer: 0, lap: 0, nitro: 1 };
    this.position = 0;
    this.finished = false;
    this.finishTime = 0;
    this.finishPlace = null;
    this.startedShown = false;
    this.countdownShown = null;
    this.shake = 0;
    this.dust.length = 0;
    this.me = me;
    this.remotes.clear();
    this.autoDrive = false;
  }

  setTrack(seed, laps) {
    const rand = mulberry32(seed >>> 0);
    const segments = [];
    let lastY = 0;

    const addSegment = (curve, y) => {
      const n = segments.length;
      segments.push({
        index: n,
        curve,
        p1: { world: { x: 0, y: lastY, z: n * SEG_LEN }, camera: {}, screen: {} },
        p2: { world: { x: 0, y, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} },
        sprites: [],
        clip: 0,
        fog: 0,
        looped: false,
      });
      lastY = y;
    };

    const addRoad = (enter, hold, leave, curve, dy) => {
      const startY = lastY;
      const endY = startY + dy * SEG_LEN;
      const total = Math.max(1, enter + hold + leave);
      for (let n = 0; n < enter; n++) addSegment(lerp(0, curve, easeIn(n / Math.max(1, enter))), lerp(startY, endY, easeIn(n / total)));
      for (let n = 0; n < hold; n++) addSegment(curve, lerp(startY, endY, (enter + n) / total));
      for (let n = 0; n < leave; n++) addSegment(lerp(curve, 0, easeOut(n / Math.max(1, leave))), lerp(startY, endY, (enter + hold + n) / total));
    };

    addRoad(30, 70, 30, 0, 0);
    const target = 1250;
    while (segments.length < target) {
      const roll = rand();
      const len = 26 + Math.floor(rand() * 44);
      if (roll < 0.26) {
        addRoad(len, len * 1.6, len, 0, 0);
      } else if (roll < 0.54) {
        const dir = rand() < 0.5 ? -1 : 1;
        addRoad(len, len * 1.4, len, dir * (2 + rand() * 4), 0);
      } else if (roll < 0.74) {
        const dir = rand() < 0.5 ? -1 : 1;
        addRoad(len, len, len, dir * 3.4, 0);
        addRoad(len, len, len, -dir * 3.4, 0);
      } else {
        const dir = rand() < 0.6 ? -1 : 1;
        addRoad(len, len * 1.5, len, dir * (1 + rand() * 2.4), dir * (16 + rand() * 46));
      }
    }
    if (Math.abs(lastY) > 1) addRoad(80, 140, 80, 0, -lastY / SEG_LEN);
    addRoad(30, 60, 30, 0, 0);
    addRoad(24, 48, 24, 0, 0);

    const trackLength = segments.length * SEG_LEN;

    const treeRoll = mulberry32((seed >>> 0) + 991);
    for (let i = 12; i < segments.length; i++) {
      const seg = segments[i];
      if (i % 7 === 0 && treeRoll() < 0.82) {
        const side = treeRoll() < 0.5 ? -1 : 1;
        const type = treeRoll() < 0.62 ? 'palm' : 'pine';
        seg.sprites.push({ type, offset: side * (1.35 + treeRoll() * 2.4), percent: 0.5 });
      }
      if (i % 11 === 0 && treeRoll() < 0.55) {
        const side = treeRoll() < 0.5 ? -1 : 1;
        seg.sprites.push({ type: treeRoll() < 0.6 ? 'bush' : 'rock', offset: side * (1.12 + treeRoll() * 1.2), percent: 0.5 });
      }
      if (i % 23 === 0) {
        seg.sprites.push({ type: 'lamp', offset: (i % 46 === 0 ? 1 : -1) * 1.16, percent: 0.5 });
      }
      if (i % 150 === 75) {
        const side = treeRoll() < 0.5 ? -1 : 1;
        seg.sprites.push({
          type: 'billboard',
          offset: side * (1.9 + treeRoll() * 0.5),
          percent: 0.5,
          text: BILLBOARDS[Math.floor(treeRoll() * BILLBOARDS.length) % BILLBOARDS.length],
          variant: Math.floor(treeRoll() * 3),
        });
      }
    }

    const traffic = [];
    const trafficRoll = mulberry32((seed >>> 0) + 4242);
    for (let i = 0; i < 22; i++) {
      const truck = trafficRoll() < 0.22;
      traffic.push({
        z: trafficRoll() * trackLength,
        offset: [-0.66, 0, 0.66][Math.floor(trafficRoll() * 3)] + (trafficRoll() - 0.5) * 0.12,
        speed: truck ? 2600 + trafficRoll() * 1100 : 3600 + trafficRoll() * 2900,
        color: Math.floor(trafficRoll() * PLAYER_COLORS.length),
        truck,
      });
    }
    traffic.sort((a, b) => a.z - b.z);

    this.segments = segments;
    this.trackLength = trackLength;
    this.traffic = traffic;
    this.fogPalettes = this.buildFogPalettes();
  }

  buildFogPalettes() {
    const fogColor = '#ff7e5a';
    const base = {
      grassA: '#150f26', grassB: '#191231',
      roadA: '#241c33', roadB: '#282038',
      rumbleA: '#ff2e88', rumbleB: '#f6ecd6',
      lane: '#f6ecd6',
    };
    const out = [];
    for (let n = 0; n < DRAW_DIST; n++) {
      const f = Math.min(0.94, Math.pow(n / DRAW_DIST, 1.55) * 0.98);
      const make = alt => ({
        grass: mixHex(alt ? base.grassB : base.grassA, fogColor, f),
        road: mixHex(alt ? base.roadB : base.roadA, fogColor, f),
        rumble: mixHex(alt ? base.rumbleB : base.rumbleA, fogColor, f),
        lane: mixHex(base.lane, fogColor, f),
      });
      out.push({ even: make(false), odd: make(true) });
    }
    return out;
  }

  buildBackground() {
    const rand = mulberry32(777);
    this.stars = Array.from({ length: 46 }, () => ({
      x: rand(),
      y: rand() * 0.42,
      r: 0.6 + rand() * 1.3,
      a: 0.25 + rand() * 0.6,
      tw: rand() * TAU,
    }));
    this.mountains = [
      Array.from({ length: 72 }, (_, i) => 0.25 + rand() * 0.75),
      Array.from({ length: 72 }, (_, i) => 0.15 + rand() * 0.55),
    ];
  }

  findSegment(z) {
    return this.segments[Math.floor(z / SEG_LEN) % this.segments.length];
  }

  /* ---------- input ---------- */

  bindInput() {
    const isTyping = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
    window.addEventListener('keydown', e => {
      if (isTyping(document.activeElement)) return;
      const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'nitro' };
      const key = map[e.code];
      if (key) {
        this.keys[key] = true;
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', e => {
      const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ShiftLeft: 'nitro', ShiftRight: 'nitro', Space: 'nitro' };
      const key = map[e.code];
      if (key) this.keys[key] = false;
    });
    window.addEventListener('blur', () => {
      for (const k of Object.keys(this.keys)) this.keys[k] = false;
    });
  }

  setTouch(name, on) {
    if (name in this.touch) this.touch[name] = on;
  }

  get input() {
    return {
      left: this.keys.left || this.touch.left,
      right: this.keys.right || this.touch.right,
      up: this.keys.up || this.touch.up,
      down: this.keys.down || this.touch.down,
      nitro: this.keys.nitro || this.touch.nitro,
    };
  }

  /* ---------- remote players ---------- */

  setRemotes(list) {
    const now = performance.now();
    const seen = new Set();
    for (const p of list || []) {
      seen.add(p.id);
      let r = this.remotes.get(p.id);
      if (!r) {
        r = {
          data: p,
          display: { z: p.z, x: p.x },
          target: { z: p.z, x: p.x },
          speed: p.speed,
          last: now,
        };
        this.remotes.set(p.id, r);
      }
      r.data = p;
      r.target.z = p.z;
      r.target.x = p.x;
      r.speed = p.speed;
      r.last = now;
    }
    for (const id of [...this.remotes.keys()]) if (!seen.has(id)) this.remotes.delete(id);
  }

  /* ---------- loop ---------- */

  loop(now) {
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;

    if (!this.paused) {
      this.update(dt, now);
      this.render(dt);
    }

    this.hudTimer += dt;
    if (this.hudTimer > 0.12) {
      this.hudTimer = 0;
      if (this.onHud) this.onHud(this.getHud());
    }
    requestAnimationFrame(t => this.loop(t));
  }

  update(dt, now) {
    const wallNow = this.wallNow();
    const segment = this.findSegment(this.position + PLAYER_Z);

    if (this.phase === 'attract') {
      this.attractT += dt;
      const target = 2500 + Math.sin(this.attractT * 0.22) * 700;
      this.player.speed += (target - this.player.speed) * (1 - Math.exp(-dt * 1.5));
      this.player.x = Math.sin(this.attractT * 0.33) * 0.55;
      this.position += this.player.speed * dt;
      if (this.position >= this.trackLength) this.position -= this.trackLength;
      this.updateTraffic(dt);
      this.updateDust(dt, false);
      this.bgX = clamp(this.bgX + (this.player.x * -40 + segment.curve * 4) * dt, -this.w * 0.18, this.w * 0.18);
      this.shake = Math.max(0, this.shake - dt * 8);
      return;
    }

    if (this.phase === 'countdown' && wallNow >= this.startAt) {
      this.phase = 'racing';
      this.raceStart = this.startAt;
    }

    let locked = this.phase === 'countdown';
    if (this.phase === 'finished') locked = true;

    const input = this.input;
    const nitroHeld = input.nitro && this.player.nitro > 0.02 && !locked && this.player.speed > MAX_SPEED * 0.22;
    const speedPct = clamp(this.player.speed / MAX_SPEED, 0, 1);
    const offroad = Math.abs(this.player.x) > 1.02;

    if (!locked) {
      const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      this.player.steer += (steerInput - this.player.steer) * (1 - Math.exp(-dt * 9));
      const grip = offroad ? 0.55 : 1;
      const dx = dt * 2.7 * (0.34 + 0.66 * speedPct) * this.player.steer * grip;
      this.player.x += dx;
      this.player.x -= dt * speedPct * speedPct * segment.curve * CENTRIFUGAL * (nitroHeld ? 0.72 : 1);
      this.player.x = clamp(this.player.x, -2.4, 2.4);

      const topSpeed = MAX_SPEED * (nitroHeld ? NITRO_MULT : 1);
      if (input.up) this.player.speed += ACCEL * (nitroHeld ? 1.75 : 1) * dt;
      else if (input.down) this.player.speed += BRAKE_DECEL * dt;
      else this.player.speed += COAST_DECEL * dt;

      if (offroad) {
        if (this.player.speed > OFF_LIMIT) this.player.speed += OFF_DECEL * dt;
        else this.player.speed += (OFF_LIMIT - this.player.speed) * dt * 1.4;
      }
      this.player.speed = clamp(this.player.speed, 0, topSpeed);

      if (nitroHeld) {
        if (this.player.nitro === 1) {
          this.player.nitro = 0.985;
          this.onEvent?.('nitro');
        }
        this.player.nitro = clamp(this.player.nitro - dt * 0.16, 0, 1);
      } else {
        this.player.nitro = clamp(this.player.nitro + dt * 0.045, 0, 1);
      }
    } else if (this.phase === 'finished') {
      this.player.speed += COAST_DECEL * 0.9 * dt;
      this.player.x += (0.72 - this.player.x) * (1 - Math.exp(-dt * 0.7));
      this.player.speed = Math.max(0, this.player.speed);
    } else {
      this.player.speed = 0;
    }

    this.position += this.player.speed * dt;
    if (this.position >= this.trackLength) {
      this.position -= this.trackLength;
      this.player.lap += 1;
      if (this.phase === 'racing') {
        if (this.player.lap >= this.laps) {
          this.finishRace();
        } else {
          this.onEvent?.('lap');
        }
      }
    }

    this.updateTraffic(dt);
    this.updateRemotes(dt);
    this.checkCollisions(dt);
    this.updateDust(dt, offroad && this.player.speed > 1200);
    this.bgX = clamp(this.bgX + (this.player.x * -40 + segment.curve * 4) * dt, -this.w * 0.18, this.w * 0.18);
    this.shake = Math.max(0, this.shake - dt * 10);
    this.bumpCd = Math.max(0, this.bumpCd - dt);

    if (this.phase === 'racing' || this.phase === 'countdown') {
      const remain = this.startAt - wallNow;
      const count = remain > 3000 ? null : Math.ceil(remain / 1000);
      if (count !== this.countdownShown) {
        this.countdownShown = count;
        if (count !== null && count > 0) this.onEvent?.('countdown', count);
      }
    }
  }

  finishRace() {
    if (this.finished) return;
    this.finished = true;
    this.phase = 'finished';
    this.finishTime = Math.max(0, this.wallNow() - this.startAt);
    this.onEvent?.('finish');
    this.onFinish?.({ timeMs: this.finishTime });
  }

  updateTraffic(dt) {
    for (const t of this.traffic) {
      t.z += t.speed * dt;
      if (t.z >= this.trackLength) t.z -= this.trackLength;
    }
  }

  updateRemotes(dt) {
    const k = 1 - Math.exp(-dt / 0.11);
    const now = performance.now();
    for (const r of this.remotes.values()) {
      const dz = shortestDelta(r.target.z - r.display.z, this.trackLength);
      r.display.z = (r.display.z + dz * k + this.trackLength) % this.trackLength;
      r.display.x += (r.target.x - r.display.x) * k;
      r.stale = now - r.last > 5000;
    }
  }

  checkCollisions(dt) {
    const myZ = (this.position + PLAYER_Z) % this.trackLength;
    const speedPct = this.player.speed / MAX_SPEED;
    const hit = (offset, bump) => {
      if (this.bumpCd > 0) return;
      this.bumpCd = 0.55;
      const side = Math.sign(this.player.x - offset) || 1;
      this.player.x = clamp(this.player.x + side * 0.16, -2.4, 2.4);
      this.player.speed *= bump;
      this.shake = Math.max(this.shake, 7);
      this.onEvent?.('crash');
    };

    for (const t of this.traffic) {
      const dz = shortestDelta(t.z - myZ, this.trackLength);
      if (dz > -700 && dz < 320 && Math.abs(t.offset - this.player.x) < 0.42) {
        hit(t.offset, 0.58);
        break;
      }
    }

    for (const r of this.remotes.values()) {
      if (r.data.finished_at) continue;
      const dz = shortestDelta(r.display.z - myZ, this.trackLength);
      if (dz > -700 && dz < 320 && Math.abs(r.display.x - this.player.x) < 0.42) {
        hit(r.display.x, 0.78);
        break;
      }
    }

    if (Math.abs(this.player.x) > 1.02 && this.player.speed > 1000 && Math.random() < dt * 4) {
      this.shake = Math.max(this.shake, 2.4);
    }
  }

  updateDust(dt, spawn) {
    if (spawn && Math.random() < dt * 40) {
      this.dust.push({
        x: this.w * 0.5 + (Math.random() - 0.5) * this.w * 0.3,
        y: this.h * 0.94,
        vx: (Math.random() - 0.5) * 80,
        vy: -30 - Math.random() * 70,
        life: 0.5 + Math.random() * 0.4,
        max: 0.9,
        r: 6 + Math.random() * 16,
      });
    }
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const d = this.dust[i];
      d.life -= dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.r += dt * 26;
      if (d.life <= 0) this.dust.splice(i, 1);
    }
  }

  /* ---------- data ---------- */

  getPlayerZ() {
    return (this.position + PLAYER_Z) % this.trackLength;
  }

  getSnapshot() {
    return {
      z: Math.round(this.getPlayerZ()),
      x: Math.round(this.player.x * 1000) / 1000,
      speed: Math.round(this.player.speed),
      lap: this.player.lap,
      nitro: Math.round(this.player.nitro * 100) / 100,
    };
  }

  timeMs() {
    if (this.phase === 'racing') return Math.max(0, this.wallNow() - this.startAt);
    if (this.phase === 'finished') return this.finishTime;
    return 0;
  }

  getHud() {
    const zWorld = this.getPlayerZ();
    const myProgress = clamp((this.player.lap * this.trackLength + zWorld) / (this.laps * this.trackLength), 0, 1);
    const racers = [{
      id: '__me__',
      name: this.me?.name || 'KAMU',
      color: this.me?.color ?? 0,
      isMe: true,
      progress: myProgress,
      finished: this.finished,
      finishAt: this.finished ? this.finishTime : null,
      position: this.finished ? this.finishPlace : null,
    }];
    for (const r of this.remotes.values()) {
      const p = r.data;
      const prog = clamp(((p.lap || 0) * this.trackLength + r.display.z) / (this.laps * this.trackLength), 0, 1);
      racers.push({
        id: p.id,
        name: p.name,
        color: p.color,
        isMe: false,
        progress: prog,
        finished: Boolean(p.finished_at),
        finishAt: p.finished_at ? new Date(p.finished_at).getTime() : null,
        position: p.position ?? null,
      });
    }
    racers.sort((a, b) => {
      if (a.finished && b.finished) return (a.position ?? 99) - (b.position ?? 99);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    const meIndex = racers.findIndex(r => r.isMe);
    return {
      phase: this.phase,
      speed: Math.round(this.player.speed * KMH_PER_UNIT),
      lap: Math.min(this.player.lap + 1, this.laps),
      laps: this.laps,
      timeMs: this.timeMs(),
      nitro: this.player.nitro,
      position: meIndex + 1,
      total: racers.length,
      progress: myProgress,
      standings: racers,
      finished: this.finished,
      startAt: this.startAt,
    };
  }

  /* ---------- projection helpers ---------- */

  project(p, cameraX, cameraY, cameraZ) {
    p.camera.x = (p.world.x || 0) - cameraX;
    p.camera.y = (p.world.y || 0) - cameraY;
    p.camera.z = (p.world.z || 0) - cameraZ;
    p.screen.scale = CAM_DEPTH / p.camera.z;
    p.screen.x = Math.round(this.w / 2 + p.screen.scale * p.camera.x * this.w / 2);
    p.screen.y = Math.round(this.h / 2 - p.screen.scale * p.camera.y * this.h / 2);
    p.screen.w = Math.round(p.screen.scale * ROAD_W * this.w / 2);
  }

  poly(x1, y1, x2, y2, x3, y3, x4, y4, color) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.lineTo(x4, y4);
    ctx.closePath();
    ctx.fill();
  }

  /* ---------- render ---------- */

  render(dt) {
    const ctx = this.ctx;
    this.drawSky();

    let base = this.findSegment(this.position);
    const basePercent = (this.position % SEG_LEN) / SEG_LEN;
    const playerSeg = this.findSegment(this.position + PLAYER_Z);
    const playerPercent = ((this.position + PLAYER_Z) % SEG_LEN) / SEG_LEN;
    const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPercent);

    const speedPct = clamp(this.player.speed / MAX_SPEED, 0, 1);
    const offroad = Math.abs(this.player.x) > 1.02;
    const shake = this.shake;

    ctx.save();
    if (shake > 0.4) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake * 0.7);

    this.renderRoad(base, basePercent, playerY);

    const cars = this.collectCars();
    this.renderWorldSprites(base, cars);
    this.drawPlayer(speedPct, offroad, dt);
    this.drawDust();
    this.drawSpeedLines(speedPct);
    ctx.restore();

    this.drawCountdown();
    this.drawFinishBanner();
    this.drawFlashes(speedPct);
  }

  renderRoad(base, basePercent, playerY) {
    const ctx = this.ctx;
    let maxy = this.h;
    let x = 0;
    let dx = -(base.curve * basePercent);
    const cameraX = this.player.x * ROAD_W;
    const cameraY = playerY + CAM_HEIGHT;

    for (let n = 0; n < DRAW_DIST; n++) {
      const seg = this.segments[(base.index + n) % this.segments.length];
      seg.looped = seg.index < base.index;
      seg.fog = n / DRAW_DIST;
      seg.clip = maxy;
      const cameraZ = this.position - (seg.looped ? this.trackLength : 0);
      this.project(seg.p1, cameraX - x, cameraY, cameraZ);
      this.project(seg.p2, cameraX - x - dx, cameraY, cameraZ);
      x += dx;
      dx += seg.curve;

      if (seg.p1.camera.z <= CAM_DEPTH || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxy) continue;

      const palette = this.fogPalettes[n];
      const alt = Math.floor(seg.index / RUMBLE_LEN) % 2 === 0;
      const colors = alt ? palette.odd : palette.even;
      const p1 = seg.p1.screen;
      const p2 = seg.p2.screen;
      const r1 = p1.w / Math.max(6, 2 * LANES);
      const r2 = p2.w / Math.max(6, 2 * LANES);
      const l1 = p1.w / Math.max(32, 8 * LANES);
      const l2 = p2.w / Math.max(32, 8 * LANES);

      if (seg.index < 6) {
        this.poly(0, p1.y, this.w, p1.y, this.w, p2.y, 0, p2.y, '#f6ecd6');
        this.poly(p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, '#1b1023');
        continue;
      }

      this.poly(0, p1.y, this.w, p1.y, this.w, p2.y, 0, p2.y, colors.grass);
      this.poly(p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, colors.rumble);
      this.poly(p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y, colors.rumble);
      this.poly(p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, colors.road);

      if (seg.index % 6 < 3) {
        const lw1 = p1.w * 2 / LANES;
        const lw2 = p2.w * 2 / LANES;
        let lx1 = p1.x - p1.w + lw1;
        let lx2 = p2.x - p2.w + lw2;
        for (let lane = 1; lane < LANES; lane++) {
          this.poly(lx1 - l1 / 2, p1.y, lx1 + l1 / 2, p1.y, lx2 + l2 / 2, p2.y, lx2 - l2 / 2, p2.y, colors.lane);
          lx1 += lw1;
          lx2 += lw2;
        }
      }
      maxy = seg.p2.screen.y;
    }
  }

  collectCars() {
    const myZ = this.getPlayerZ();
    const map = new Map();
    const push = (z, offset, color, opts) => {
      let rel = z - myZ;
      if (rel < 0) rel += this.trackLength;
      if (rel > this.trackLength / 2) return;
      if (rel > DRAW_DIST * SEG_LEN) return;
      const segIdx = Math.floor(z / SEG_LEN) % this.segments.length;
      const percent = (z % SEG_LEN) / SEG_LEN;
      if (!map.has(segIdx)) map.set(segIdx, []);
      map.get(segIdx).push({ z, offset, percent, color, ...opts });
    };

    for (const t of this.traffic) {
      push(t.z, t.offset, PLAYER_COLORS[t.color], { truck: t.truck, name: null });
    }
    for (const r of this.remotes.values()) {
      if (r.stale) continue;
      const p = r.data;
      push(r.display.z, r.display.x, PLAYER_COLORS[p.color % PLAYER_COLORS.length], {
        truck: false,
        name: p.name,
        colorIndex: p.color,
        finished: Boolean(p.finished_at),
      });
    }
    return map;
  }

  renderWorldSprites(base, carMap) {
    const ctx = this.ctx;
    for (let n = DRAW_DIST - 1; n > 0; n--) {
      const seg = this.segments[(base.index + n) % this.segments.length];
      if (seg.clip <= 0) continue;
      const fog = seg.fog;

      for (const sp of seg.sprites) {
        const scale = lerp(seg.p1.screen.scale, seg.p2.screen.scale, sp.percent);
        const sx = lerp(seg.p1.screen.x, seg.p2.screen.x, sp.percent) + scale * sp.offset * ROAD_W * this.w / 2;
        const sy = lerp(seg.p1.screen.y, seg.p2.screen.y, sp.percent);
        const sw = scale * SPRITE_WORLD[sp.type] * this.w / 2;
        if (sw < 2.5 || sx < -sw * 2 || sx > this.w + sw * 2) continue;
        const alpha = clamp(1 - Math.pow(fog, 2.4) * 1.35, 0, 1);
        if (alpha < 0.03) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, this.w, Math.max(0, seg.clip));
        ctx.clip();
        ctx.globalAlpha = alpha;
        drawWorldSprite(this.ctx, sp, sx, sy, sw);
        ctx.restore();
      }

      const cars = carMap.get(seg.index);
      if (cars) {
        for (const car of cars) {
          const scale = lerp(seg.p1.screen.scale, seg.p2.screen.scale, car.percent);
          const sx = lerp(seg.p1.screen.x, seg.p2.screen.x, car.percent) + scale * car.offset * ROAD_W * this.w / 2;
          const sy = lerp(seg.p1.screen.y, seg.p2.screen.y, car.percent);
          const sw = scale * CAR_WORLD * this.w / 2 * (car.truck ? 1.22 : 1);
          if (sw < 3 || sx < -sw * 2 || sx > this.w + sw * 2) continue;
          const alpha = clamp(1 - Math.pow(fog, 2.2) * 1.3, 0, 1);
          if (alpha < 0.04) continue;
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, this.w, Math.max(0, seg.clip));
          ctx.clip();
          ctx.globalAlpha = alpha;
          drawCar(this.ctx, sx, sy, sw, car.color, { truck: car.truck });
          if (car.name && sw > 26) {
            drawTag(this.ctx, sx, sy - sw * (car.truck ? 0.92 : 0.66), car.name, car.color, sw);
          }
          ctx.restore();
        }
      }
    }
  }

  drawSky() {
    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    const horizon = h * 0.5;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#0b0620');
    sky.addColorStop(0.42, '#331050');
    sky.addColorStop(0.72, '#8f2a68');
    sky.addColorStop(1, '#ff7e5a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon + 2);

    for (const s of this.stars) {
      const tw = 0.55 + 0.45 * Math.sin(performance.now() * 0.001 + s.tw);
      ctx.globalAlpha = s.a * tw * 0.9;
      ctx.fillStyle = '#ffe9d2';
      ctx.fillRect(s.x * w, s.y * h, s.r, s.r);
    }
    ctx.globalAlpha = 1;

    const sunX = w * 0.5 + this.bgX * 0.4;
    const sunY = horizon - h * 0.075;
    const sunR = Math.min(w, h) * 0.19;
    const glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.15, sunX, sunY, sunR * 3.2);
    glow.addColorStop(0, 'rgba(255,190,120,.55)');
    glow.addColorStop(0.35, 'rgba(255,110,90,.22)');
    glow.addColorStop(1, 'rgba(255,90,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sunX - sunR * 3.2, sunY - sunR * 3.2, sunR * 6.4, sunR * 6.4);

    const sunGrad = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
    sunGrad.addColorStop(0, '#ffe9a6');
    sunGrad.addColorStop(0.55, '#ff9a5a');
    sunGrad.addColorStop(1, '#ff3d6e');
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR, 0, TAU);
    ctx.fillStyle = sunGrad;
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR, 0, TAU);
    ctx.clip();
    ctx.fillStyle = 'rgba(40,10,50,.72)';
    for (let i = 0; i < 6; i++) {
      const sy = sunY + sunR * 0.1 + i * sunR * 0.18;
      const sh = sunR * (0.035 + i * 0.012);
      ctx.fillRect(sunX - sunR, sy, sunR * 2, sh);
    }
    ctx.restore();

    this.drawMountains(0, horizon + 2, '#2a1045', 0.55, 0.62);
    this.drawMountains(1, horizon + 3, '#1b0a30', 0.32, 0.92);

    const haze = ctx.createLinearGradient(0, horizon - h * 0.1, 0, horizon + h * 0.05);
    haze.addColorStop(0, 'rgba(255,126,90,0)');
    haze.addColorStop(0.7, 'rgba(255,126,90,.32)');
    haze.addColorStop(1, 'rgba(255,126,90,.1)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - h * 0.1, w, h * 0.15);

    ctx.fillStyle = '#170e2a';
    ctx.fillRect(0, horizon + 2, w, h - horizon);
  }

  drawMountains(layer, baseY, color, heightFactor, speedFactor) {
    const ctx = this.ctx;
    const w = this.w;
    const pts = this.mountains[layer];
    const offset = ((this.bgX * speedFactor) % w + w) % w;
    const peak = this.h * 0.13 * heightFactor;
    for (let copy = -1; copy <= 1; copy++) {
      ctx.beginPath();
      ctx.moveTo(offset + copy * w - w, baseY);
      for (let i = 0; i < pts.length; i++) {
        const px = offset + copy * w - w + (i / (pts.length - 1)) * w;
        const py = baseY - pts[i] * peak;
        ctx.lineTo(px, py);
      }
      ctx.lineTo(offset + copy * w, baseY);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  drawPlayer(speedPct, offroad, dt) {
    const ctx = this.ctx;
    const w = clamp(this.w * 0.3, 120, 300);
    const bob = Math.sin(performance.now() * 0.017) * (1 + speedPct * 2.4) + (offroad ? (Math.random() - 0.5) * 4 : 0);
    const cx = this.w / 2 + this.player.steer * 7 + (offroad ? Math.sin(performance.now() * 0.05) * 2 : 0);
    const baseY = this.h - this.h * 0.035 + bob;
    const tilt = this.player.steer * 0.055;
    const nitroOn = (this.keys.nitro || this.touch.nitro) && this.player.nitro > 0.02 && this.player.speed > MAX_SPEED * 0.22 && this.phase === 'racing';

    ctx.save();
    ctx.translate(cx, baseY);
    ctx.rotate(tilt);
    drawCar(ctx, 0, 0, w, PLAYER_COLORS[(this.me?.color ?? 0) % PLAYER_COLORS.length], {
      player: true,
      brake: this.input.down && this.player.speed > 200,
      nitro: nitroOn && Math.random() > 0.25,
      speedPct,
    });
    ctx.restore();
  }

  drawDust() {
    const ctx = this.ctx;
    for (const d of this.dust) {
      ctx.globalAlpha = clamp(d.life / d.max, 0, 1) * 0.28;
      ctx.fillStyle = '#c9b6d8';
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawSpeedLines(speedPct) {
    if (speedPct < 0.86) return;
    const ctx = this.ctx;
    const cx = this.w / 2;
    const cy = this.h * 0.52;
    const count = 22;
    const intensity = clamp((speedPct - 0.86) / 0.14, 0, 1);
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${0.05 + intensity * 0.09})`;
    ctx.lineWidth = 1.4;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU + performance.now() * 0.0002;
      const r0 = this.w * 0.24 + Math.random() * this.w * 0.1;
      const len = this.w * (0.06 + Math.random() * 0.08);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0 * 0.62);
      ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len) * 0.62);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawFlashes(speedPct) {
    const nitroOn = (this.keys.nitro || this.touch.nitro) && this.player.nitro > 0.02 && this.phase === 'racing';
    if (!nitroOn) return;
    const ctx = this.ctx;
    const g = ctx.createRadialGradient(this.w / 2, this.h * 0.55, this.h * 0.2, this.w / 2, this.h * 0.55, this.w * 0.62);
    g.addColorStop(0, 'rgba(53,230,255,0)');
    g.addColorStop(1, `rgba(53,230,255,${0.1 + speedPct * 0.06})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  }

  drawCountdown() {
    if (this.phase !== 'countdown') return;
    const remain = this.startAt - this.wallNow();
    const ctx = this.ctx;
    const cx = this.w / 2;
    const cy = this.h * 0.4;
    let text = '';
    let scale = 1;
    if (remain > 3000) {
      text = 'SIAP';
      scale = 0.62;
    } else if (remain > 0) {
      text = String(Math.ceil(remain / 1000));
      scale = 1;
    } else {
      text = 'GO!';
      scale = 1.15;
    }
    const pulse = 1 + Math.sin(performance.now() * 0.02) * 0.04;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${Math.round(this.w * 0.055 * scale * pulse)}px "Arial Black", Impact, sans-serif`;
    ctx.fillStyle = text === 'GO!' ? '#8dffc4' : '#fff4dd';
    ctx.shadowColor = text === 'GO!' ? 'rgba(141,255,196,.9)' : 'rgba(255,46,136,.9)';
    ctx.shadowBlur = 34;
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }

  drawFinishBanner() {
    if (this.phase !== 'finished') return;
    const elapsed = this.wallNow() - (this.startAt + this.finishTime);
    if (elapsed > 3200) return;
    const ctx = this.ctx;
    const alpha = elapsed > 2600 ? 1 - (elapsed - 2600) / 600 : 1;
    const pop = clamp(elapsed / 260, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.translate(this.w / 2, this.h * 0.36);
    ctx.scale(0.7 + pop * 0.3, 0.7 + pop * 0.3);
    ctx.font = `italic 900 ${Math.round(this.w * 0.085)}px "Arial Black", Impact, sans-serif`;
    ctx.fillStyle = '#ffd36b';
    ctx.shadowColor = 'rgba(255,46,136,.85)';
    ctx.shadowBlur = 40;
    ctx.fillText('FINISH', 0, 0);
    ctx.restore();
  }
}

/* ---------- world sprites ---------- */

const SPRITE_WORLD = {
  palm: 760,
  pine: 620,
  bush: 320,
  rock: 300,
  lamp: 260,
  billboard: 1600,
};

function drawWorldSprite(ctx, sp, cx, baseY, w) {
  switch (sp.type) {
    case 'palm': return drawPalm(ctx, cx, baseY, w);
    case 'pine': return drawPine(ctx, cx, baseY, w);
    case 'bush': return drawBush(ctx, cx, baseY, w);
    case 'rock': return drawRock(ctx, cx, baseY, w);
    case 'lamp': return drawLamp(ctx, cx, baseY, w);
    case 'billboard': return drawBillboard(ctx, cx, baseY, w, sp.text, sp.variant);
    default: return undefined;
  }
}

function drawPalm(ctx, cx, baseY, w) {
  const h = w * 2.5;
  ctx.strokeStyle = '#120a20';
  ctx.lineWidth = Math.max(1.2, w * 0.065);
  ctx.beginPath();
  ctx.moveTo(cx, baseY);
  ctx.quadraticCurveTo(cx + w * 0.2, baseY - h * 0.5, cx + w * 0.1, baseY - h * 0.86);
  ctx.stroke();

  ctx.fillStyle = '#120a20';
  const topX = cx + w * 0.1;
  const topY = baseY - h * 0.86;
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI + (i / 6) * Math.PI;
    const len = w * (0.85 + (i % 3) * 0.12);
    const ex = topX + Math.cos(a) * len;
    const ey = topY + Math.sin(a) * len * 0.5 + len * 0.16;
    ctx.beginPath();
    ctx.moveTo(topX, topY);
    ctx.quadraticCurveTo((topX + ex) / 2, topY - len * 0.18, ex, ey);
    ctx.quadraticCurveTo((topX + ex) / 2, topY + len * 0.08, topX, topY + w * 0.1);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,150,100,.5)';
  ctx.fillRect(topX - w * 0.03, topY - w * 0.02, Math.max(1, w * 0.06), w * 0.34);
}

function drawPine(ctx, cx, baseY, w) {
  const h = w * 2.3;
  ctx.fillStyle = '#0f0a1d';
  ctx.fillRect(cx - w * 0.06, baseY - h * 0.22, w * 0.12, h * 0.22);
  for (let i = 0; i < 3; i++) {
    const top = baseY - h * (0.3 + (2 - i) * 0.22);
    const half = w * (0.28 + i * 0.14);
    const bottom = baseY - h * (0.16 + (2 - i) * 0.24);
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx - half, bottom);
    ctx.lineTo(cx + half, bottom);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,150,100,.32)';
  ctx.beginPath();
  ctx.moveTo(cx, baseY - h * 0.74);
  ctx.lineTo(cx + w * 0.42, baseY - h * 0.16);
  ctx.lineTo(cx + w * 0.34, baseY - h * 0.16);
  ctx.closePath();
  ctx.fill();
}

function drawBush(ctx, cx, baseY, w) {
  ctx.fillStyle = '#150d24';
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(cx + (i - 1) * w * 0.32, baseY - w * (0.18 + (i === 1 ? 0.12 : 0)), w * (0.3 - i * 0.03), 0, TAU);
    ctx.fill();
  }
}

function drawRock(ctx, cx, baseY, w) {
  ctx.fillStyle = '#1c1330';
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.5, baseY);
  ctx.lineTo(cx - w * 0.34, baseY - w * 0.42);
  ctx.lineTo(cx + w * 0.05, baseY - w * 0.58);
  ctx.lineTo(cx + w * 0.44, baseY - w * 0.3);
  ctx.lineTo(cx + w * 0.52, baseY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,160,110,.22)';
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.34, baseY - w * 0.42);
  ctx.lineTo(cx + w * 0.05, baseY - w * 0.58);
  ctx.lineTo(cx + w * 0.44, baseY - w * 0.3);
  ctx.lineTo(cx + w * 0.3, baseY - w * 0.26);
  ctx.closePath();
  ctx.fill();
}

function drawLamp(ctx, cx, baseY, w) {
  const h = w * 5.4;
  ctx.strokeStyle = '#0e0819';
  ctx.lineWidth = Math.max(1, w * 0.07);
  ctx.beginPath();
  ctx.moveTo(cx, baseY);
  ctx.lineTo(cx, baseY - h);
  ctx.stroke();
  const gx = cx;
  const gy = baseY - h;
  const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, w * 1.7);
  glow.addColorStop(0, 'rgba(255,196,120,.75)');
  glow.addColorStop(0.4, 'rgba(255,140,90,.24)');
  glow.addColorStop(1, 'rgba(255,120,90,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(gx, gy, w * 1.7, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffd9a0';
  ctx.fillRect(gx - w * 0.09, gy - w * 0.06, w * 0.18, w * 0.12);
}

function drawBillboard(ctx, cx, baseY, w, text, variant) {
  const h = w * 0.62;
  const legs = h * 0.42;
  ctx.fillStyle = '#0c0716';
  ctx.fillRect(cx - w * 0.32, baseY - legs, w * 0.05, legs);
  ctx.fillRect(cx + w * 0.27, baseY - legs, w * 0.05, legs);

  const top = baseY - legs - h;
  ctx.fillStyle = '#100822';
  ctx.fillRect(cx - w * 0.46, top, w * 0.92, h);
  const accent = ['#ff2e88', '#35e6ff', '#ffd36b'][variant % 3];
  ctx.strokeStyle = accent;
  ctx.lineWidth = Math.max(1, w * 0.018);
  ctx.strokeRect(cx - w * 0.46 + w * 0.02, top + w * 0.02, w * 0.88, h - w * 0.04);

  if (text && w > 18) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx - w * 0.44, top, w * 0.88, h);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `italic 900 ${Math.max(5, w * 0.15)}px "Arial Black", Impact, sans-serif`;
    ctx.shadowColor = accent;
    ctx.shadowBlur = w * 0.06;
    ctx.fillText(text, cx, top + h * 0.52);
    ctx.restore();
  }
}

/* ---------- cars ---------- */

function drawCar(ctx, cx, baseY, w, color, opts = {}) {
  const truck = Boolean(opts.truck);
  const h = w * (truck ? 0.95 : 0.62);
  const top = baseY - h;

  ctx.save();

  ctx.fillStyle = 'rgba(0,0,0,.4)';
  ctx.beginPath();
  ctx.ellipse(cx, baseY + h * 0.005, w * 0.54, h * 0.1, 0, 0, TAU);
  ctx.fill();

  if (truck) {
    ctx.fillStyle = '#2a2440';
    ctx.fillRect(cx - w * 0.42, top, w * 0.84, h * 0.72);
    ctx.fillStyle = '#1b162c';
    ctx.fillRect(cx - w * 0.34, top + h * 0.06, w * 0.68, h * 0.5);
    ctx.fillStyle = shade(color, -70);
    ctx.fillRect(cx - w * 0.42, top + h * 0.72, w * 0.84, h * 0.16);
    ctx.fillStyle = '#0d0a17';
    ctx.fillRect(cx - w * 0.46, baseY - h * 0.12, w * 0.12, h * 0.12);
    ctx.fillRect(cx + w * 0.34, baseY - h * 0.12, w * 0.12, h * 0.12);
    ctx.fillStyle = '#ff3b53';
    ctx.fillRect(cx - w * 0.4, top + h * 0.74, w * 0.1, h * 0.06);
    ctx.fillRect(cx + w * 0.3, top + h * 0.74, w * 0.1, h * 0.06);
    ctx.restore();
    return;
  }

  const body = ctx.createLinearGradient(0, top, 0, baseY);
  body.addColorStop(0, shade(color, 34));
  body.addColorStop(0.55, color);
  body.addColorStop(1, shade(color, -78));

  ctx.beginPath();
  ctx.moveTo(cx - w * 0.5, baseY - h * 0.06);
  ctx.lineTo(cx - w * 0.46, baseY - h * 0.44);
  ctx.lineTo(cx - w * 0.33, baseY - h * 0.6);
  ctx.lineTo(cx + w * 0.33, baseY - h * 0.6);
  ctx.lineTo(cx + w * 0.46, baseY - h * 0.44);
  ctx.lineTo(cx + w * 0.5, baseY - h * 0.06);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - w * 0.3, baseY - h * 0.62);
  ctx.lineTo(cx - w * 0.22, top + h * 0.02);
  ctx.lineTo(cx + w * 0.22, top + h * 0.02);
  ctx.lineTo(cx + w * 0.3, baseY - h * 0.62);
  ctx.closePath();
  ctx.fillStyle = shade(color, -46);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx - w * 0.25, baseY - h * 0.64);
  ctx.lineTo(cx - w * 0.18, top + h * 0.1);
  ctx.lineTo(cx + w * 0.18, top + h * 0.1);
  ctx.lineTo(cx + w * 0.25, baseY - h * 0.64);
  ctx.closePath();
  ctx.fillStyle = '#141227';
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,.1)';
  ctx.fillRect(cx - w * 0.33, baseY - h * 0.9, w * 0.66, h * 0.035);

  const brake = Boolean(opts.brake);
  const lampColor = brake ? '#ff3347' : '#d9233c';
  ctx.fillStyle = lampColor;
  roundRect(ctx, cx - w * 0.42, baseY - h * 0.36, w * 0.24, h * 0.09, w * 0.03);
  roundRect(ctx, cx + w * 0.18, baseY - h * 0.36, w * 0.24, h * 0.09, w * 0.03);
  if (brake) {
    ctx.shadowColor = '#ff3347';
    ctx.shadowBlur = w * 0.12;
    roundRect(ctx, cx - w * 0.42, baseY - h * 0.36, w * 0.24, h * 0.09, w * 0.03);
    roundRect(ctx, cx + w * 0.18, baseY - h * 0.36, w * 0.24, h * 0.09, w * 0.03);
    ctx.shadowBlur = 0;
  }

  ctx.fillStyle = shade(color, -96);
  ctx.fillRect(cx - w * 0.5, baseY - h * 0.18, w, h * 0.1);

  ctx.fillStyle = shade(color, -60);
  roundRect(ctx, cx - w * 0.52, baseY - h * 0.2, w * 0.13, h * 0.2, w * 0.03);
  roundRect(ctx, cx + w * 0.39, baseY - h * 0.2, w * 0.13, h * 0.2, w * 0.03);

  if (opts.player) {
    ctx.fillStyle = shade(color, 24);
    ctx.fillRect(cx - w * 0.36, top + h * 0.18, w * 0.72, h * 0.045);
    ctx.fillRect(cx - w * 0.4, top + h * 0.16, w * 0.05, h * 0.1);
    ctx.fillRect(cx + w * 0.35, top + h * 0.16, w * 0.05, h * 0.1);
  }

  if (opts.nitro) {
    const flick = 0.7 + Math.random() * 0.5;
    const flame = (x) => {
      const g = ctx.createLinearGradient(0, baseY, 0, baseY + h * 0.45 * flick);
      g.addColorStop(0, 'rgba(255,255,220,.95)');
      g.addColorStop(0.35, 'rgba(53,230,255,.9)');
      g.addColorStop(1, 'rgba(53,120,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(cx + x - w * 0.045, baseY - h * 0.02);
      ctx.quadraticCurveTo(cx + x, baseY + h * 0.5 * flick, cx + x + w * 0.045, baseY - h * 0.02);
      ctx.closePath();
      ctx.fill();
    };
    flame(-w * 0.2);
    flame(w * 0.2);
  }

  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
  ctx.fill();
}

function drawTag(ctx, cx, topY, name, color, w) {
  const text = String(name).slice(0, 12).toUpperCase();
  const size = clamp(w * 0.15, 8, 12);
  ctx.save();
  ctx.font = `800 ${size}px "Segoe UI", system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const pad = size * 0.55;
  const boxW = tw + pad * 2;
  const boxH = size * 1.7;
  const bx = cx - boxW / 2;
  const by = topY - boxH;
  ctx.globalAlpha *= 0.92;
  ctx.fillStyle = 'rgba(8,3,18,.78)';
  roundRect(ctx, bx, by, boxW, boxH, size * 0.5);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 3.5, by + boxH + 1);
  ctx.lineTo(cx + 3.5, by + boxH + 1);
  ctx.stroke();
  ctx.fillStyle = '#fff4dd';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, by + boxH / 2 + 0.5);
  ctx.restore();
}
