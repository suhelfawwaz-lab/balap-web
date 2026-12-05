// Dependency injection exists only for local tests; index.ts keeps Deno.serve.
// Room access is guarded by an unguessable per-player token, never by client-supplied identity.
export function application({ db, BackendError }) {
  const fail = (code, status) => { throw new BackendError(code, status); };
  const rows = result => {
    if (result?.error) fail(result.error.code || 'database_unavailable', result.error.status || 503);
    return result?.data ?? [];
  };
  const nowMs = () => Date.now();
  const iso = () => new Date(nowMs()).toISOString();
  const uid = () => crypto.randomUUID();

  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const MAX_PLAYERS = 8;
  const COUNTDOWN_MS = 4200;
  const RACE_CAP_MS = 420000;
  const STALE_MS = 20000;

  function normName(raw) {
    if (typeof raw !== 'string') fail('invalid_name', 400);
    const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 12);
    if (!name) fail('invalid_name', 400);
    return name;
  }

  function normCode(raw) {
    const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!/^[A-Z2-9]{5}$/.test(code)) fail('invalid_code', 400);
    return code;
  }

  function intOr(value, min, max, fallback = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.trunc(n)));
  }

  function newCode() {
    let code = '';
    for (let i = 0; i < 5; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    return code;
  }

  async function readBody(request, max = 4096) {
    if (!request.headers.get('content-type')?.startsWith('application/json')) fail('invalid_input', 400);
    const reader = request.body?.getReader();
    if (!reader) fail('invalid_input', 400);
    let size = 0;
    const chunks = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > max) { await reader.cancel(); fail('payload_too_large', 413); }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { fail('invalid_input', 400); }
  }

  function playerOut(p) {
    return {
      id: p.id,
      name: p.name,
      color: p.color | 0,
      ready: Boolean(p.ready),
      z: p.z | 0,
      x: (p.x | 0) / 1000,
      speed: p.speed | 0,
      nitro: (p.nitro | 0) / 1000,
      lap: p.lap | 0,
      position: p.place ?? null,
      elapsed_ms: p.elapsed_ms ?? null,
      finished_at: p.finished_at ?? null,
      joined_at: p.joined_at,
    };
  }

  function roomOut(room) {
    return {
      code: room.code,
      seed: room.seed | 0,
      laps: room.laps | 0,
      status: room.status,
      host_id: room.host_id,
      start_at: room.start_at ?? null,
      created_at: room.created_at,
    };
  }

  const ok = (payload = {}) => Response.json({ ok: true, now: nowMs(), ...payload });

  async function activePlayers(roomId) {
    return rows(await db.from('race_players').select('*').eq('room_id', roomId).eq('is_gone', false));
  }

  async function authedPlayer(body) {
    const id = typeof body?.id === 'string' ? body.id : '';
    const token = typeof body?.token === 'string' ? body.token : '';
    if (!/^[0-9a-f-]{36}$/.test(id) || !/^[0-9a-f-]{36}$/.test(token)) fail('not_in_room', 403);
    const found = rows(await db.from('race_players').select('*').eq('id', id).eq('token', token).eq('is_gone', false).limit(1));
    if (!found.length) fail('not_in_room', 403);
    return found[0];
  }

  async function loadRoom(roomId) {
    const found = rows(await db.from('race_rooms').select('*').eq('id', roomId).limit(1));
    if (!found.length) fail('not_in_room', 403);
    return found[0];
  }

  function nextPosition(players) {
    let max = 0;
    for (const p of players) if (p.place && p.place > max) max = p.place;
    return max + 1;
  }

  async function updatePlayer(id, patch) {
    rows(await db.from('race_players').update(patch).eq('id', id));
  }

  async function updateRoom(id, patch) {
    rows(await db.from('race_rooms').update(patch).eq('id', id));
  }

  async function resetPlayers(players) {
    for (const p of players) {
      const patch = {
        ready: false, z: 0, x: 0, speed: 0, nitro: 1000, lap: 0,
        place: null, elapsed_ms: null, finished_at: null, last_seen: iso(),
      };
      Object.assign(p, patch);
      await updatePlayer(p.id, patch);
    }
  }

  function snapshot(room, players, self) {
    return {
      room: roomOut(room),
      you: playerOut(self),
      players: players.map(playerOut),
    };
  }

  async function createHandler(request) {
    const body = await readBody(request);
    const name = normName(body?.name);
    const roomId = uid();
    const token = uid();
    const playerId = uid();
    let room = null;
    for (let attempt = 0; attempt < 6 && !room; attempt++) {
      const candidate = {
        id: roomId,
        code: newCode(),
        seed: 1 + Math.floor(Math.random() * 2147483646),
        laps: 3,
        status: 'lobby',
        host_id: playerId,
        start_at: null,
        created_at: iso(),
      };
      const result = await db.from('race_rooms').insert(candidate);
      if (!result?.error) room = candidate;
    }
    if (!room) fail('database_unavailable', 503);

    const player = {
      id: playerId,
      room_id: room.id,
      name,
      color: 0,
      token,
      ready: true,
      z: 0,
      x: 0,
      speed: 0,
      nitro: 1000,
      lap: 0,
      place: null,
      elapsed_ms: null,
      finished_at: null,
      last_seen: iso(),
      joined_at: iso(),
      is_gone: false,
    };
    try {
      rows(await db.from('race_players').insert(player));
    } catch (error) {
      await updateRoom(room.id, { status: 'closed' });
      throw error;
    }
    return ok({ ...snapshot(room, [player], player), token });
  }

  async function joinHandler(request) {
    const body = await readBody(request);
    const code = normCode(body?.code);
    const name = normName(body?.name);
    const found = rows(await db.from('race_rooms').select('*').eq('code', code).limit(1));
    if (!found.length) fail('room_not_found', 404);
    const room = found[0];
    if (room.status === 'closed') fail('room_not_found', 404);
    if (room.status !== 'lobby') fail('race_started', 409);
    const players = await activePlayers(room.id);
    if (players.length >= MAX_PLAYERS) fail('room_full', 409);

    const used = new Set(players.map(p => p.color | 0));
    let color = 0;
    while (used.has(color) && color < MAX_PLAYERS) color++;

    const token = uid();
    const player = {
      id: uid(),
      room_id: room.id,
      name,
      color,
      token,
      ready: false,
      z: 0,
      x: 0,
      speed: 0,
      nitro: 1000,
      lap: 0,
      place: null,
      elapsed_ms: null,
      finished_at: null,
      last_seen: iso(),
      joined_at: iso(),
      is_gone: false,
    };
    rows(await db.from('race_players').insert(player));

    // The room may have started between the read and the insert.
    const fresh = await loadRoom(room.id);
    if (fresh.status !== 'lobby') {
      await updatePlayer(player.id, { is_gone: true });
      fail('race_started', 409);
    }
    return ok({ ...snapshot(fresh, [...players, player], player), token });
  }

  async function syncHandler(request) {
    const body = await readBody(request, 16384);
    const self = await authedPlayer(body);
    const room = await loadRoom(self.room_id);
    if (room.status === 'closed') fail('not_in_room', 403);
    let players = await activePlayers(room.id);
    const byId = new Map(players.map(p => [p.id, p]));
    const me = byId.get(self.id) || self;

    const patch = { last_seen: iso() };
    const startedMs = room.start_at ? Date.parse(room.start_at) : nowMs();
    if (room.status === 'racing' && body?.state && typeof body.state === 'object' && !me.finished_at) {
      patch.z = intOr(body.state.z, 0, 1000000, me.z | 0);
      patch.x = intOr(body.state.x, -2400, 2400, me.x | 0);
      patch.speed = intOr(body.state.speed, 0, 12000, me.speed | 0);
      patch.nitro = intOr(body.state.nitro, 0, 1000, me.nitro | 0);
      patch.lap = intOr(body.state.lap, 0, 99, me.lap | 0);
    }

    if (room.status === 'racing' && body?.finish === true && !me.finished_at && nowMs() >= startedMs) {
      patch.finished_at = iso();
      patch.place = nextPosition(players);
      patch.elapsed_ms = Math.max(0, Math.min(RACE_CAP_MS, nowMs() - startedMs));
      patch.speed = 0;
    }
    Object.assign(me, patch);
    await updatePlayer(me.id, patch);

    const statusPatch = await housekeeping(room, players, startedMs);
    if (statusPatch) { Object.assign(room, statusPatch); await updateRoom(room.id, statusPatch); }

    players = players.filter(p => !p.is_gone);
    return ok(snapshot(room, players, me));
  }

  async function housekeeping(room, players, startedMs) {
    if (room.status !== 'racing') {
      if (room.status === 'lobby' && players.every(p => p.is_gone)) return { status: 'closed' };
      return null;
    }
    const now = nowMs();
    if (now < startedMs) return null;
    const raceElapsed = now - startedMs;
    let pos = nextPosition(players);
    for (const p of players) {
      if (p.finished_at || p.is_gone) continue;
      const seen = p.last_seen ? Date.parse(p.last_seen) : 0;
      const stale = raceElapsed > 15000 && now - seen > STALE_MS;
      const expired = raceElapsed > RACE_CAP_MS;
      if (stale || expired) {
        const patch = {
          finished_at: new Date(now).toISOString(),
          elapsed_ms: Math.max(0, Math.min(RACE_CAP_MS, now - startedMs)),
          place: pos++,
          speed: 0,
        };
        Object.assign(p, patch);
        await updatePlayer(p.id, patch);
      }
    }
    const active = players.filter(p => !p.is_gone);
    if (active.length && active.every(p => p.finished_at)) return { status: 'finished' };
    if (!active.length) return { status: 'closed' };
    return null;
  }

  async function readyHandler(request) {
    const body = await readBody(request);
    const self = await authedPlayer(body);
    const room = await loadRoom(self.room_id);
    if (room.status !== 'lobby') fail('race_started', 409);
    const patch = { ready: body?.ready === true, last_seen: iso() };
    Object.assign(self, patch);
    await updatePlayer(self.id, patch);
    const players = await activePlayers(room.id);
    return ok(snapshot(room, players, players.find(p => p.id === self.id) || self));
  }

  async function startHandler(request) {
    const body = await readBody(request);
    const self = await authedPlayer(body);
    const room = await loadRoom(self.room_id);
    if (room.host_id !== self.id) fail('not_host', 403);
    if (room.status !== 'lobby') fail('race_started', 409);
    const players = await activePlayers(room.id);
    if (!players.length) fail('not_in_room', 403);
    await resetPlayers(players);
    room.status = 'racing';
    room.start_at = new Date(nowMs() + COUNTDOWN_MS).toISOString();
    await updateRoom(room.id, { status: room.status, start_at: room.start_at });
    Object.assign(self, players.find(p => p.id === self.id) || self);
    return ok(snapshot(room, players, self));
  }

  async function rematchHandler(request) {
    const body = await readBody(request);
    const self = await authedPlayer(body);
    const room = await loadRoom(self.room_id);
    if (room.host_id !== self.id) fail('not_host', 403);
    if (room.status !== 'finished') fail('invalid_state', 409);
    const players = await activePlayers(room.id);
    await resetPlayers(players);
    room.status = 'lobby';
    room.start_at = null;
    await updateRoom(room.id, { status: 'lobby', start_at: null });
    Object.assign(self, players.find(p => p.id === self.id) || self);
    return ok(snapshot(room, players, self));
  }

  async function leaveHandler(request) {
    const body = await readBody(request);
    let self;
    try { self = await authedPlayer(body); }
    catch { return ok({ left: true }); }
    const room = await loadRoom(self.room_id);
    await updatePlayer(self.id, { is_gone: true, speed: 0 });
    self.is_gone = true;
    const players = await activePlayers(room.id);
    if (!players.length) {
      await updateRoom(room.id, { status: 'closed' });
      return ok({ left: true });
    }
    if (room.host_id === self.id) {
      const ordered = [...players].sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at)));
      const nextHost = ordered[0].id;
      await updateRoom(room.id, { host_id: nextHost });
    }
    return ok({ left: true });
  }

  const roomOps = { sync: syncHandler, ready: readyHandler, start: startHandler, rematch: rematchHandler, leave: leaveHandler };

  return async ctx => {
    const request = ctx.request;
    const pathname = new URL(request.url).pathname;
    const match = pathname.match(/^\/(?:functions\/v1\/)?(?:app|app-d[0-9a-f]{32})(\/.*)?$/);
    if (!match) fail('not_found', 404);
    const path = match[1] || '/';

    if (path === '/api/health' && request.method === 'GET') return ok({ health: 'gas-pol' });

    if ((path === '/api/create' || path === '/api/join' || path === '/api/room') && request.method !== 'POST') {
      fail('method_not_allowed', 405);
    }
    if (path === '/api/create') return createHandler(request);
    if (path === '/api/join') return joinHandler(request);
    if (path === '/api/room') {
      const body = await readBody(request, 16384);
      const op = typeof body?.op === 'string' ? body.op : '';
      const handler = roomOps[op];
      if (!handler) fail('unknown_op', 404);
      // Reuse the already-read body by re-wrapping the request.
      const replay = new Request(request.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return handler(replay);
    }
    fail('not_found', 404);
  };
}
