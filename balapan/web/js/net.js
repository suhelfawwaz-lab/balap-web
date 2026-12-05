export class Net {
  constructor() {
    this.offset = 0;
    this.samples = 0;
  }

  async call(action, body = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`/functions/v1/app/api/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: 'no-store',
        credentials: 'same-origin',
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (!res.ok || !data || data.ok !== true) {
        const err = new Error(describe(data, res.status));
        err.code = data && data.error ? data.error : `http_${res.status}`;
        err.status = res.status;
        throw err;
      }
      if (Number.isFinite(data.now)) this.syncClock(data.now);
      return data;
    } catch (error) {
      if (error.name === 'AbortError') {
        const err = new Error('Waktu permintaan habis.');
        err.code = 'timeout';
        throw err;
      }
      if (!error.code) error.code = 'network';
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  syncClock(serverNow) {
    const sample = serverNow - Date.now();
    if (this.samples === 0) {
      this.offset = sample;
    } else {
      const k = this.samples < 6 ? 0.5 : 0.12;
      this.offset += (sample - this.offset) * k;
    }
    this.samples = Math.min(60, this.samples + 1);
  }

  now() {
    return Date.now() + this.offset;
  }
}

function describe(data, status) {
  if (data && typeof data.error === 'string') return data.error;
  return `Permintaan gagal (${status}).`;
}
