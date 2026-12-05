const MUTE_KEY = 'gasPol.mute';

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.oscA = null;
    this.oscB = null;
    this.noiseGain = null;
    this.muted = localStorage.getItem(MUTE_KEY) === '1';
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(this.ctx.destination);

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 500;
    this.engineFilter.Q.value = 3;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);

    this.oscA = this.ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 60;
    this.oscB = this.ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 45;
    this.oscB.detune.value = 9;
    const bGain = this.ctx.createGain();
    bGain.gain.value = 0.5;
    this.oscA.connect(this.engineFilter);
    this.oscB.connect(bGain).connect(this.engineFilter);
    this.oscA.start();
    this.oscB.start();

    const noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.6;
    this.noise = noise;
  }

  ensure() {
    this.init();
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.makeLoopNoise();
  }

  get ready() { return Boolean(this.ctx); }

  setMuted(muted) {
    this.muted = muted;
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.9, this.ctx.currentTime, 0.03);
  }

  toggle() {
    this.setMuted(!this.muted);
    this.ensure();
    return this.muted;
  }

  engine(speedPct, { nitro = false, offroad = false, running = true } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const target = running ? 0.032 + speedPct * 0.05 : 0;
    this.engineGain.gain.setTargetAtTime(target, t, 0.08);
    const base = 52 + speedPct * 150 + (nitro ? 30 : 0);
    this.oscA.frequency.setTargetAtTime(base, t, 0.05);
    this.oscB.frequency.setTargetAtTime(base * 0.72, t, 0.05);
    const cutoff = 320 + speedPct * 2300 + (offroad ? 200 : 0);
    this.engineFilter.frequency.setTargetAtTime(cutoff, t, 0.06);
    if (this.noiseGain) {
      this.noiseGain.gain.setTargetAtTime(offroad ? 0.035 + speedPct * 0.04 : 0, t, 0.05);
    }
  }

  beep(freq = 660, dur = 0.12, type = 'square', vol = 0.05) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  countdown(n) {
    if (!this.ctx) return;
    if (n > 0) this.beep(440, 0.16, 'square', 0.06);
    else this.beep(880, 0.4, 'sawtooth', 0.07);
  }

  crash() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random() * 0.4, 0.3);
  }

  skid() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 2200;
    filter.Q.value = 1.2;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.05, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t);
    src.stop(t + 0.42);
  }

  finish() {
    if (!this.ctx) return;
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => this.beep(f, 0.24, 'triangle', 0.06), i * 130);
    });
  }

  lap() {
    this.beep(980, 0.1, 'triangle', 0.05);
  }

  nitroBurst() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1200;
    filter.frequency.exponentialRampToValueAtTime(3200, t + 0.3);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.08, t + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, 0, 0.5);
  }

  makeLoopNoise() {
    if (!this.ctx || !this.noise || this.noiseGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 780;
    filter.Q.value = 0.8;
    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.value = 0;
    src.connect(filter).connect(this.noiseGain).connect(this.master);
    src.start();
  }
}
