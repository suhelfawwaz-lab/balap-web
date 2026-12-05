const base = 'http://127.0.0.1:8123/functions/v1/app';
const call = async (path, body) => {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const assert = (cond, msg) => { if (!cond) { console.error('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };

const a = await call('/api/create', { name: 'host satu' });
assert(a.status === 200 && a.data.ok, 'create host');
const room = a.data.room.code;
const host = { id: a.data.you.id, token: a.data.token };

const b = await call('/api/join', { code: room.toLowerCase(), name: 'tamu dua' });
assert(b.status === 200 && b.data.you.color === 1, 'join guest with lowercase code');
const guest = { id: b.data.you.id, token: b.data.token };

const ready = await call('/api/room', { op: 'ready', room, id: guest.id, token: guest.token, ready: true });
assert(ready.status === 200 && ready.data.players.find(p => p.id === guest.id).ready, 'guest ready');

const early = await call('/api/room', { op: 'start', room, id: guest.id, token: guest.token });
assert(early.status === 403 && early.data.error === 'not_host', 'guest cannot start');

const started = await call('/api/room', { op: 'start', room, id: host.id, token: host.token });
assert(started.status === 200 && started.data.room.status === 'racing' && started.data.room.start_at, 'host starts race');
await new Promise(r => setTimeout(r, 4300));

const dup = await call('/api/join', { code: room, name: 'telat' });
assert(dup.status === 409 && dup.data.error === 'race_started', 'join after start rejected');

const s1 = await call('/api/room', { op: 'sync', room, id: host.id, token: host.token, state: { z: 12345, x: -640, speed: 9000, nitro: 400, lap: 1 } });
assert(s1.status === 200 && s1.data.you.z === 12345 && Math.abs(s1.data.you.x + 0.64) < 1e-9, 'host state sync');
const s2 = await call('/api/room', { op: 'sync', room, id: guest.id, token: guest.token, state: { z: 12000, x: 800, speed: 8000, nitro: 900, lap: 1 } });
if (s2.status !== 200 || Math.abs(s2.data.you.x - 0.8) > 1e-9) console.log('s2 =', s2.status, JSON.stringify(s2.data));
assert(s2.status === 200 && Math.abs(s2.data.you.x - 0.8) < 1e-9, 'guest state sync');

const f1 = await call('/api/room', { op: 'sync', room, id: host.id, token: host.token, finish: true });
assert(f1.status === 200 && f1.data.you.finished_at && f1.data.you.position === 1, 'host finishes first');
const stillRacing = await call('/api/room', { op: 'sync', room, id: guest.id, token: guest.token });
assert(stillRacing.data.room.status === 'racing', 'room still racing with one unfinished');

const f2 = await call('/api/room', { op: 'sync', room, id: guest.id, token: guest.token, finish: true });
assert(f2.status === 200 && f2.data.room.status === 'finished' && f2.data.you.position === 2, 'room finished when all done');

const rem = await call('/api/room', { op: 'rematch', room, id: host.id, token: host.token });
assert(rem.status === 200 && rem.data.room.status === 'lobby' && rem.data.players.every(p => !p.finished_at && !p.ready), 'rematch resets');

const byeHost = await call('/api/room', { op: 'leave', room, id: host.id, token: host.token });
assert(byeHost.status === 200, 'host leaves');
const afterHost = await call('/api/room', { op: 'sync', room, id: guest.id, token: guest.token });
assert(afterHost.data.room.host_id === guest.id, 'host reassigned to guest');

const byeGuest = await call('/api/room', { op: 'leave', room, id: guest.id, token: guest.token });
assert(byeGuest.status === 200, 'guest leaves');
const dead = await call('/api/join', { code: room, name: 'x' });
assert(dead.status === 404 && dead.data.error === 'room_not_found', 'closed room not joinable');

const badToken = await call('/api/room', { op: 'sync', room, id: guest.id, token: '00000000-0000-0000-0000-000000000000' });
assert(badToken.status === 403 && badToken.data.error === 'not_in_room', 'bad token rejected');

const noName = await call('/api/join', { code: 'ABCDE', name: '' });
assert(noName.status === 400 && noName.data.error === 'invalid_name', 'empty name rejected');

const getRoom = await fetch(`${base}/api/room`);
assert(getRoom.status === 405, 'GET on room rejected');
