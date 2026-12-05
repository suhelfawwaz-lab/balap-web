import { RaceGame, PLAYER_COLORS } from './engine.js';
import { Net } from './net.js';
import { Sfx } from './audio.js';

const $ = id => document.getElementById(id);
const game = new RaceGame($('view'));
const net = new Net();
const sfx = new Sfx();

let session = null;
let roomInfo = null;
let lastPlayers = [];
let me = null;
let mode = 'home';
let pollTimer = null;
let polling = false;
let pollErrors = 0;
let busy = false;
let pendingFinish = false;
let finishUiTimer = null;
let toastTimer = null;
let soloInfo = null;

/* ---------- helpers ---------- */

function colorOf(i) {
  return PLAYER_COLORS[(Number(i) || 0) % PLAYER_COLORS.length];
}

function formatTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) ms = 0;
  const total = ms / 1000;
  const m = Math.floor(total / 60);
  const s = Math.floor(total % 60);
  const d = Math.floor((total * 10) % 10);
  return `${m}:${String(s).padStart(2, '0')}.${d}`;
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
}

function msgFor(error) {
  const code = error && error.code;
  const map = {
    room_not_found: 'Room tidak ditemukan. Cek lagi kodenya.',
    race_started: 'Balapan di room itu sudah mulai.',
    room_full: 'Room penuh (maksimal 8 pembalap).',
    not_in_room: 'Kamu tidak ada di room ini.',
    invalid_name: 'Nama pembalap tidak valid.',
    invalid_code: 'Kode room tidak valid.',
    not_host: 'Hanya host yang bisa memulai balapan.',
    network: 'Gagal terhubung. Periksa internet, lalu coba lagi.',
    timeout: 'Server lambat merespons. Coba lagi.',
    database_unavailable: 'Server sedang sibuk. Coba lagi sebentar.',
  };
  return map[code] || 'Terjadi kesalahan. Coba lagi.';
}

function savedName() {
  return localStorage.getItem('gasPol.name') || '';
}

function getName() {
  let name = $('player-name').value.trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 12);
  if (!name) {
    name = 'PEMAIN';
    $('player-name').value = name;
  }
  localStorage.setItem('gasPol.name', name);
  return name;
}

function show(name) {
  for (const id of ['screen-home', 'screen-lobby', 'screen-results']) {
    $(id).hidden = id !== `screen-${name}`;
  }
  $('hud').hidden = name !== 'race';
}

function stopPoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  polling = false;
}

function pollSoon() {
  if (!session || mode === 'home') return;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, 40);
}

function clearFinishTimer() {
  clearTimeout(finishUiTimer);
  finishUiTimer = null;
}

function ensureAudio() {
  sfx.ensure();
  sfx.makeLoopNoise();
}

function hush() {
  sfx.engine(0, { running: false });
}

/* ---------- home ---------- */

function initHome() {
  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);
  if (room) {
    $('room-code').value = room;
    toast(`Room ${room} terisi. Isi nama lalu tekan Gabung.`);
  }
  const name = savedName();
  if (name) $('player-name').value = name;
  refreshMute();
}

async function createRoom() {
  if (busy) return;
  ensureAudio();
  const name = getName();
  busy = true;
  $('btn-create').disabled = true;
  try {
    const data = await net.call('create', { name });
    session = { room: data.room.code, id: data.you.id, token: data.token };
    roomInfo = data.room;
    me = data.you;
    lastPlayers = data.players;
    mode = 'lobby';
    game.startAttract();
    show('lobby');
    renderLobby(data.players, data.room);
    startPolling();
  } catch (error) {
    toast(msgFor(error));
  } finally {
    busy = false;
    $('btn-create').disabled = false;
  }
}

async function joinRoom() {
  if (busy) return;
  ensureAudio();
  const code = $('room-code').value.trim().toUpperCase();
  if (code.length !== 5) {
    toast('Kode room 5 karakter, contoh: K7QM2.');
    return;
  }
  const name = getName();
  busy = true;
  $('btn-join').disabled = true;
  try {
    const data = await net.call('join', { code, name });
    session = { room: data.room.code, id: data.you.id, token: data.token };
    roomInfo = data.room;
    me = data.you;
    lastPlayers = data.players;
    mode = 'lobby';
    game.startAttract();
    show('lobby');
    renderLobby(data.players, data.room);
    startPolling();
  } catch (error) {
    toast(msgFor(error));
  } finally {
    busy = false;
    $('btn-join').disabled = false;
  }
}

function startSolo() {
  ensureAudio();
  const name = getName();
  mode = 'solo';
  session = null;
  soloInfo = { name };
  clearFinishTimer();
  game.setClockOffset(0);
  game.startRace({ seed: (Math.random() * 2147483647) | 0, laps: 3, startAt: Date.now() + 4000, me: { name, color: 0 } });
  show('race');
  $('hud-room').textContent = 'SOLO';
  lastPlayers = [];
}

/* ---------- lobby ---------- */

function renderLobby(players, room) {
  if (!room || !session) return;
  $('lobby-code').textContent = room.code;
  const ul = $('lobby-players');
  ul.innerHTML = '';
  const ordered = [...players].sort((a, b) => String(a.joined_at).localeCompare(String(b.joined_at)));
  for (const p of ordered) {
    const li = document.createElement('li');
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.background = colorOf(p.color);
    chip.style.color = colorOf(p.color);
    const nm = document.createElement('span');
    nm.className = 'pname';
    nm.textContent = p.name;
    const tags = document.createElement('span');
    tags.className = 'tags';
    if (p.id === room.host_id) tags.appendChild(makeTag('host', 'HOST'));
    if (p.id === session.id) tags.appendChild(makeTag('you', 'KAMU'));
    if (p.ready) tags.appendChild(makeTag('ready', 'SIAP'));
    li.append(chip, nm, tags);
    ul.appendChild(li);
  }
  const isHost = room.host_id === session.id;
  const self = players.find(p => p.id === session.id) || null;
  $('btn-start').hidden = !isHost;
  $('btn-ready').hidden = isHost;
  $('btn-ready').textContent = self && self.ready ? 'Batal siap' : 'Siap';
  $('btn-start').disabled = busy;
  $('lobby-status').textContent = isHost
    ? `${players.length} pembalap di room. Tekan mulai kalau sudah siap.`
    : 'Menunggu host memulai balapan...';
}

function makeTag(cls, text) {
  const el = document.createElement('span');
  el.className = `tag ${cls}`;
  el.textContent = text;
  return el;
}

async function toggleReady() {
  if (busy || !session) return;
  const self = lastPlayers.find(p => p.id === session.id);
  busy = true;
  try {
    const data = await net.call('room', {
      op: 'ready',
      room: session.room,
      id: session.id,
      token: session.token,
      ready: !(self && self.ready),
    });
    handleSnapshot(data);
  } catch (error) {
    toast(msgFor(error));
  } finally {
    busy = false;
  }
}

async function startRaceOnline() {
  if (busy || !session) return;
  ensureAudio();
  busy = true;
  $('btn-start').disabled = true;
  try {
    const data = await net.call('room', { op: 'start', room: session.room, id: session.id, token: session.token });
    handleSnapshot(data);
  } catch (error) {
    toast(msgFor(error));
  } finally {
    busy = false;
  }
}

async function rematch() {
  if (busy || !session) return;
  busy = true;
  $('btn-again').disabled = true;
  try {
    const data = await net.call('room', { op: 'rematch', room: session.room, id: session.id, token: session.token });
    handleSnapshot(data);
  } catch (error) {
    toast(msgFor(error));
  } finally {
    busy = false;
    $('btn-again').disabled = false;
  }
}

/* ---------- networking loop ---------- */

function startPolling() {
  stopPoll();
  pollTimer = setTimeout(poll, 40);
}

async function poll() {
  pollTimer = null;
  if (!session || mode === 'home') return;
  if (polling) {
    pollTimer = setTimeout(poll, 120);
    return;
  }
  polling = true;
  try {
    const body = { op: 'sync', room: session.room, id: session.id, token: session.token };
    if (mode === 'race' && game.phase === 'racing' && !game.finished) {
      body.state = game.getSnapshot();
    }
    if (pendingFinish && !(me && me.finished_at)) body.finish = true;
    const data = await net.call('room', body);
    pollErrors = 0;
    handleSnapshot(data);
  } catch (error) {
    if (error.code === 'room_not_found' || error.code === 'not_in_room') {
      toHome('Room sudah berakhir.', { leave: false });
      return;
    }
    pollErrors += 1;
    if (pollErrors === 3) toast('Koneksi lambat, masih mencoba...');
    if (pollErrors >= 60) {
      toHome('Koneksi terputus dari room.', { leave: false });
      return;
    }
  } finally {
    polling = false;
    if (session && mode !== 'home') {
      const delay = mode === 'lobby' || mode === 'results' ? 450 : 165;
      pollTimer = setTimeout(poll, delay);
    }
  }
}

function handleSnapshot(data) {
  if (!session) return;
  game.setClockOffset(net.offset);
  roomInfo = data.room;
  me = data.you;
  lastPlayers = data.players || [];
  if (me && me.finished_at) pendingFinish = false;
  const status = data.room.status;

  if (status === 'lobby') {
    if (mode === 'race' || mode === 'results') {
      clearFinishTimer();
      game.paused = false;
      game.startAttract();
    }
    hush();
    mode = 'lobby';
    pendingFinish = false;
    renderLobby(lastPlayers, data.room);
    show('lobby');
    return;
  }

  if (status === 'racing') {
    if (mode === 'home') return;
    if (mode === 'lobby') {
      beginOnlineRace(data.room, lastPlayers);
    } else if (mode === 'race') {
      game.setRemotes(lastPlayers.filter(p => p.id !== session.id));
    } else if (mode === 'results') {
      renderResults(lastPlayers, data.room, true);
    }
    return;
  }

  if (status === 'finished') {
    if (mode === 'race') {
      mode = 'results';
      clearFinishTimer();
      hush();
      game.paused = true;
      renderResults(lastPlayers, data.room, false);
      show('results');
    } else if (mode === 'results') {
      renderResults(lastPlayers, data.room, false);
    }
  }
}

function beginOnlineRace(room, players) {
  mode = 'race';
  game.paused = false;
  const self = players.find(p => p.id === session.id);
  game.setClockOffset(net.offset);
  game.startRace({
    seed: Number(room.seed) || 1,
    laps: room.laps || 3,
    startAt: room.start_at ? new Date(room.start_at).getTime() : Date.now() + 3800,
    me: { name: self ? self.name : 'KAMU', color: self ? self.color : 0 },
  });
  game.setRemotes(players.filter(p => p.id !== session.id));
  $('hud-room').textContent = room.code;
  game.paused = false;
  show('race');
  ensureAudio();
}

/* ---------- results ---------- */

function renderResults(players, room, racing) {
  const isHost = Boolean(session && room && room.host_id === session.id);
  $('btn-again').hidden = false;
  $('btn-again').textContent = session ? 'Main lagi' : 'Main lagi';
  $('btn-again').disabled = busy;
  const list = $('result-list');
  list.innerHTML = '';

  const sorted = [...players].sort((a, b) => {
    if (a.finished_at && b.finished_at) return (a.position || 99) - (b.position || 99);
    if (a.finished_at) return -1;
    if (b.finished_at) return 1;
    return (b.lap * 1e6 + b.z) - (a.lap * 1e6 + a.z);
  });

  const startAt = room && room.start_at ? new Date(room.start_at).getTime() : null;
  sorted.forEach((p, index) => {
    const li = document.createElement('li');
    if (session && p.id === session.id) li.classList.add('me');
    const pos = document.createElement('span');
    pos.className = 'pos';
    pos.textContent = p.finished_at && p.position ? String(p.position) : String(index + 1);
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.style.background = colorOf(p.color);
    chip.style.color = colorOf(p.color);
    const nm = document.createElement('span');
    nm.className = 'pname';
    nm.textContent = p.name;
    const time = document.createElement('span');
    if (p.finished_at && startAt) {
      time.className = 'time';
      const elapsed = session && p.id === session.id && game.finished
        ? game.finishTime
        : new Date(p.finished_at).getTime() - startAt;
      time.textContent = formatTime(elapsed);
    } else {
      time.className = 'time dnf';
      time.textContent = racing ? 'BALAPAN' : 'BELUM FINIS';
    }
    li.append(pos, chip, nm, time);
    list.appendChild(li);
  });

  const unfinished = players.filter(p => !p.finished_at).length;
  let note = '';
  if (!session) {
    note = 'Mode latihan. Tekan main lagi buat balapan baru.';
    $('btn-again').hidden = false;
  } else {
    $('btn-again').hidden = !isHost;
    if (racing && unfinished > 0) note = `Menunggu ${unfinished} pembalap lain menyelesaikan balapan...`;
    else if (unfinished > 0) note = 'Balapan selesai. Sebagian pembalap tidak finis.';
    else note = 'Balapan selesai.';
    if (!isHost) note += ' Host bisa memulai ulang.';
  }
  $('result-note').textContent = note;
}

function showSoloResults(info) {
  if (mode !== 'solo') return;
  mode = 'results';
  hush();
  const players = [{
    id: '__me__',
    name: soloInfo ? soloInfo.name : 'KAMU',
    color: 0,
    finished_at: new Date().toISOString(),
    position: 1,
  }];
  const fakeRoom = {
    code: 'SOLO',
    host_id: '__me__',
    status: 'finished',
    start_at: new Date(Date.now() - info.timeMs).toISOString(),
  };
  session = null;
  lastPlayers = players;
  renderResults(players, fakeRoom, false);
  const list = $('result-list');
  if (list.firstElementChild) {
    const t = list.firstElementChild.querySelector('.time');
    if (t) t.textContent = formatTime(info.timeMs);
  }
  $('result-note').textContent = 'Mode latihan. Balapan online bisa sampai 8 pembalap.';
  $('btn-again').hidden = false;
  show('results');
  game.paused = true;
}

/* ---------- leaving ---------- */

function toHome(message, { leave = true } = {}) {
  clearFinishTimer();
  if (leave && session) {
    const s = session;
    net.call('room', { op: 'leave', room: s.room, id: s.id, token: s.token }).catch(() => {});
  }
  stopPoll();
  session = null;
  roomInfo = null;
  lastPlayers = [];
  me = null;
  pendingFinish = false;
  mode = 'home';
  game.paused = false;
  hush();
  game.startAttract();
  game.setClockOffset(0);
  $('hud-room').textContent = 'SOLO';
  show('home');
  if (message) toast(message);
}

function leaveRoom() {
  if (!session && mode !== 'solo') {
    toHome('', { leave: false });
    return;
  }
  if (mode === 'solo') {
    toHome('Balapan latihan selesai.', { leave: false });
    return;
  }
  if (mode === 'lobby') {
    toHome('Kamu keluar dari room.', { leave: true });
    return;
  }
  toHome('Kamu keluar dari room.', { leave: true });
}

/* ---------- HUD ---------- */

function updateHud(hud) {
  if (mode !== 'race' && mode !== 'solo') return;
  $('hud-speed').textContent = String(hud.speed);
  $('hud-lap').textContent = `${hud.lap}/${hud.laps}`;
  $('hud-time').textContent = formatTime(hud.timeMs);
  $('hud-pos').textContent = `${hud.position}/${hud.total}`;
  $('nitro-fill').style.width = `${Math.round(hud.nitro * 100)}%`;
  $('nitro-fill').parentElement.classList.toggle('low', hud.nitro < 0.22);
  $('race-progress-fill').style.width = `${(hud.progress * 100).toFixed(1)}%`;
  $('race-progress-dots').innerHTML = hud.standings
    .map(s => `<i style="left:${(s.progress * 100).toFixed(1)}%;background:${colorOf(s.color)}"></i>`)
    .join('');
  $('standings').innerHTML = hud.standings
    .map((s, i) => `<li class="${s.isMe ? 'me' : ''}"><span class="rank">${i + 1}</span><span class="dot" style="background:${colorOf(s.color)}"></span><span class="nm">${escapeHtml(s.name)}</span></li>`)
    .join('');
  const speedPct = Math.min(1.35, hud.speed / 330);
  sfx.engine(speedPct, {
    nitro: (game.keys.nitro || game.touch.nitro) && hud.phase === 'racing',
    offroad: Math.abs(game.player.x) > 1.02,
    running: (mode === 'race' || mode === 'solo') && hud.phase !== 'attract',
  });
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- game callbacks ---------- */

game.onHud = updateHud;

game.onEvent = (type, value) => {
  if (type === 'countdown') sfx.countdown(value);
  else if (type === 'lap') sfx.lap();
  else if (type === 'finish') sfx.finish();
  else if (type === 'crash') sfx.crash();
  else if (type === 'nitro') { sfx.nitroBurst(); sfx.skid(); }
};

game.onFinish = info => {
  hush();
  if (mode === 'solo') {
    clearFinishTimer();
    finishUiTimer = setTimeout(() => showSoloResults(info), 1700);
    return;
  }
  if (mode !== 'race' || !session) return;
  pendingFinish = true;
  clearFinishTimer();
  finishUiTimer = setTimeout(() => {
    if (mode !== 'race') return;
    mode = 'results';
    renderResults(lastPlayers, roomInfo, true);
    show('results');
  }, 2400);
  pollSoon();
};

/* ---------- wiring ---------- */

function refreshMute() {
  const b = $('btn-mute');
  b.textContent = 'SFX';
  b.style.opacity = sfx.muted ? '.4' : '1';
  b.setAttribute('aria-pressed', String(!sfx.muted));
  b.title = sfx.muted ? 'Suara mati' : 'Suara nyala';
}

function bindTouch() {
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  $('touch-controls').hidden = !coarse;
  if (!coarse) return;
  for (const btn of document.querySelectorAll('[data-touch]')) {
    const key = btn.dataset.touch;
    const on = e => {
      e.preventDefault();
      btn.classList.add('active');
      game.setTouch(key, true);
      ensureAudio();
    };
    const off = e => {
      e.preventDefault();
      btn.classList.remove('active');
      game.setTouch(key, false);
    };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }
}

$('btn-create').addEventListener('click', createRoom);
$('btn-join').addEventListener('click', joinRoom);
$('btn-solo').addEventListener('click', startSolo);
$('btn-copy').addEventListener('click', async () => {
  if (!session) return;
  const url = new URL(location.href);
  url.search = `?room=${session.room}`;
  try {
    await navigator.clipboard.writeText(url.toString());
    toast('Link room disalin. Kirim ke teman!');
  } catch {
    window.prompt('Salin link room ini:', url.toString());
  }
});
$('btn-leave-lobby').addEventListener('click', leaveRoom);
$('btn-start').addEventListener('click', startRaceOnline);
$('btn-ready').addEventListener('click', toggleReady);
$('btn-again').addEventListener('click', () => {
  if (session) rematch();
  else startSolo();
});
$('btn-home').addEventListener('click', leaveRoom);
$('btn-quit').addEventListener('click', leaveRoom);
$('btn-mute').addEventListener('click', () => {
  ensureAudio();
  sfx.toggle();
  refreshMute();
});
$('room-code').addEventListener('input', e => {
  e.target.value = e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 5);
});
$('room-code').addEventListener('keydown', e => {
  if (e.key === 'Enter') joinRoom();
});
$('player-name').addEventListener('keydown', e => {
  if (e.key === 'Enter') createRoom();
});

window.addEventListener('pointerdown', ensureAudio, { once: true });
window.addEventListener('resize', () => game.resize());

initHome();
bindTouch();
show('home');
