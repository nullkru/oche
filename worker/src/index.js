// Oche API: Cloudflare Worker + D1
import { TV_CODE, TV_MAX } from './tv.js';
export { TvRoom } from './tv.js';
import { CAM_CODE } from './cam.js';
export { CamRoom } from './cam.js';
const SESSION_DAYS = 90;
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const rand = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
class Err extends Error { constructor(status, code, msg) { super(msg); this.status = status; this.code = code; } }

const ip = req => req.headers.get('CF-Connecting-IP') || 'local';
async function guard(req, env) {
  const r = await env.DB.prepare('SELECT COUNT(*) n FROM fails WHERE ip=? AND t>?').bind(ip(req), Date.now() - 900e3).first();
  if (r.n >= 15) throw new Err(429, 'slow_down', 'Zu viele Versuche. Probier es in 15 Minuten nochmal.');
}
async function fail(req, env, status, code, msg) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM fails WHERE t<?').bind(Date.now() - 900e3),
    env.DB.prepare('INSERT INTO fails VALUES (?,?)').bind(ip(req), Date.now()),
  ]);
  throw new Err(status, code, msg);
}
// Der Einladungscode bestimmt den Verein. Verein 420 hat zusätzlich den Code aus dem Secret INVITE_CODE.
const codeHash = (env, c) => hmac(env.PEPPER, 'club:' + c);
async function clubFor(req, env, code) {
  code = String(code || '').trim();
  if (!code) throw new Err(403, 'invite_required', 'Einladungscode fehlt.');
  const shut = () => { throw new Err(403, 'invite_closed', 'Einladungen für diesen Verein sind gerade gesperrt.'); };
  const c = await env.DB.prepare('SELECT id, closed FROM clubs WHERE code_hash=?').bind(await codeHash(env, code)).first();
  if (c) return c.closed ? shut() : c.id;
  if (env.INVITE_CODE && same(await sha(code), await sha(env.INVITE_CODE))) {
    if ((await env.DB.prepare("SELECT closed FROM clubs WHERE id='420'").first())?.closed) shut();
    return '420';
  }
  await fail(req, env, 403, 'invite_wrong', 'Einladungscode ist falsch.');
}
const slugOk = v => { const s = String(v || '').trim().toLowerCase().normalize('NFC').replace(/\s+/g, '-');
  if (!/^[a-z0-9äöü-]{2,20}$/.test(s)) throw new Err(400, 'invalid', 'Vereinsname: 2 bis 20 Zeichen (Buchstaben, Zahlen, -).'); return s; };
const codeOk = v => { const c = String(v || '').trim(); if (c.length < 6 || c.length > 40) throw new Err(400, 'invalid', 'Einladungscode: 6 bis 40 Zeichen.'); return c; };
// Aktivitätslog (für Admins sichtbar). Schreibt nie Passwörter. Fehler im Log blockieren nichts.
// Neuer Benutzer bekommt einen Spieler: unverknüpften Spieler mit gleichem Namen übernehmen, sonst neu anlegen
async function ownPlayer(env, u, req = null) {
  if (u.shared) return;
  const free = await env.DB.prepare("SELECT id FROM players WHERE club=? AND lower(json_extract(data,'$.name'))=lower(?) AND id NOT IN (SELECT player_id FROM users WHERE player_id IS NOT NULL) LIMIT 1").bind(u.club, u.name).first();
  const pid = free ? free.id : 'u' + u.id;
  await env.DB.batch([
    ...(free ? [] : [env.DB.prepare('INSERT OR IGNORE INTO players (id,data,club) VALUES (?,?,?)').bind(pid, JSON.stringify({ name: u.name, color: '#4ea8ff', adj: {}, since: 0 }), u.club)]),
    env.DB.prepare('UPDATE users SET player_id=? WHERE id=?').bind(pid, u.id),
  ]);
  u.player_id = pid;
  await note(env, u, free ? `wurde mit dem bestehenden Spieler ${u.name} verknüpft` : 'Spieler automatisch erstellt', u.id, null, req);
}

async function note(env, u, txt, ref = null, club = null, req = null) {
  try {
    const cf = (req && req.cf) || {}, place = [cf.city, cf.country].filter(Boolean).join(', ') || null;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO log (t,uid,who,ref,txt,club,ip,place,ua) VALUES (?,?,?,?,?,?,?,?,?)').bind(Date.now(), u ? u.id : null, u ? u.name : null, ref, String(txt).slice(0, 300),
        club || (u && u.club) || '420', req ? ip(req) : null, place, req ? String(req.headers.get('User-Agent') || '').slice(0, 250) || null : null),
      env.DB.prepare('DELETE FROM log WHERE id <= (SELECT MAX(id) FROM log) - 3000'),
    ]);
  } catch (e) { /* Log ist nur Zusatz */ }
}

async function session(env, user) {
  const token = rand(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await sha(token), user.id, Date.now() + SESSION_DAYS * 864e5),
  ]);
  return { token, ...pub(user) };
}
// öffentliche Sicht auf einen Benutzer (ohne Hash/Salt)
// Mirko (Login «Mirk») bleibt immer Admin und kann nicht gelöscht werden
const OWNER = 'pw:mirk';
const pub = u => ({ owner: u.login === OWNER, id: u.id, name: u.name, login: String(u.login || '').replace(/^pw:/, ''), google: String(u.login || '').startsWith('google:'),
  admin: !!u.admin || u.login === OWNER, photo: u.photo || '', player: u.player_id || '', created: u.created, shared: !!u.shared, club: u.club || '420' });
const PHOTO_MAX = 60000;
function photoOk(v) {
  if (v === '' || v == null) return '';
  if (typeof v !== 'string' || v.length > PHOTO_MAX || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v))
    throw new Err(400, 'invalid', 'Foto ist ungültig oder zu gross.');
  return v;
}
function nameOk(v) {
  const n = String(v || '').trim();
  if (!/^[\p{L}\p{N} ._-]{2,30}$/u.test(n)) throw new Err(400, 'invalid', 'Name: 2 bis 30 Zeichen (Buchstaben, Zahlen, . _ -).');
  return n;
}

const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function verifyGoogle(env, jwt) {
  const bad = () => new Err(401, 'google', 'Google-Login ungültig.');
  if (!env.GOOGLE_CLIENT_ID) throw bad();
  let h, p, parts;
  try {
    parts = String(jwt).split('.');
    h = JSON.parse(new TextDecoder().decode(b64(parts[0])));
    p = JSON.parse(new TextDecoder().decode(b64(parts[1])));
  } catch { throw bad(); }
  const res = await fetch(env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs', { cf: { cacheTtl: 3600 } });
  const jwk = (await res.json()).keys.find(k => k.kid === h.kid);
  if (!jwk || h.alg !== 'RS256') throw bad();
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), enc.encode(parts[0] + '.' + parts[1]));
  if (!ok || p.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(p.iss)
      || !(p.exp * 1000 > Date.now()) || !p.sub) throw bad();
  return p;
}

const LOG_MAX = 400000;
function clean(table, d) {
  const bad = () => new Err(400, 'invalid', 'Ungültige Daten.');
  if (!d || typeof d !== 'object') throw bad();
  if (table === 'matches' && 'log' in d) { d = { ...d }; delete d.log; }
  if (JSON.stringify(d).length > 8000 + PHOTO_MAX) throw bad();
  if (table === 'players') {
    if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 30) throw bad();
    const p = { name: d.name, color: String(d.color || ''), adj: d.adj || {}, since: +d.since || 0 };
    const photo = photoOk(d.photo);
    if (photo) p.photo = photo;
    return p;
  }
  if (JSON.stringify(d).length > 8000) throw bad();
  if (typeof d.game !== 'string' || !Array.isArray(d.ps) || !Array.isArray(d.win) || !(+d.t > 0)) throw bad();
  const m = { t: +d.t, game: d.game, ps: d.ps.map(String), win: d.win.map(String), st: d.st || {} };
  // Zusatzfelder für Statistik: Dauer, Variante, Varianten-Schlüssel, Optionen, Detailwerte pro Spieler
  if (+d.dur > 0) m.dur = Math.round(+d.dur);
  if (typeof d.v === 'string') m.v = d.v.slice(0, 80);
  if (typeof d.vk === 'string') m.vk = d.vk.slice(0, 120);
  if (d.o && typeof d.o === 'object' && !Array.isArray(d.o)) m.o = d.o;
  if (d.pd && typeof d.pd === 'object' && !Array.isArray(d.pd)) m.pd = d.pd;
  if (Array.isArray(d.teams)) m.teams = d.teams.slice(0, 20).map(t => ({ n: String(t.n || '').slice(0, 30), ps: (Array.isArray(t.ps) ? t.ps : []).map(String) }));
  return m;
}

// Benutzer und verknüpfter Spieler haben immer dasselbe Foto
const playerPhoto = (env, pid, photo) => photo
  ? env.DB.prepare("UPDATE players SET data=json_set(data,'$.photo',?) WHERE id=?").bind(photo, pid)
  : env.DB.prepare("UPDATE players SET data=json_remove(data,'$.photo') WHERE id=?").bind(pid);

// Gemeinsames Konto (z.B. Tablet am Board): darf nie Admin sein, Admins können sein Passwort anzeigen.
// Das Passwort wird dafür zusätzlich mit AES-GCM verschlüsselt (Schlüssel aus PEPPER abgeleitet).
async function aesKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(env.PEPPER + ':shared-account'));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const toB64 = u8 => btoa(String.fromCharCode(...u8));
async function sealPw(env, plain) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(plain)));
  return toB64(iv) + '.' + toB64(ct);
}
async function openPw(env, sealed) {
  const [iv, ct] = String(sealed).split('.').map(b64);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(env), ct));
}
const plainOk = v => typeof v === 'string' && v.length >= 8 && v.length <= 200;

// Der erste Benutzer eines Vereins wird automatisch Admin (das gemeinsame Vereinskonto zählt nicht)
const firstUser = async (env, club) => (await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE club=? AND shared=0').bind(club).first()).n === 0 ? 1 : 0;

async function route(req, env) {
  const path = new URL(req.url).pathname, m = req.method;
  const body = async () => { try { return await req.json(); } catch { throw new Err(400, 'invalid', 'Ungültige Daten.'); } };

  if (path === '/api/config' && m === 'GET') return { googleClientId: env.GOOGLE_CLIENT_ID || '' };
  // Video-Schnittstelle: vorbereitet, noch nicht gebaut (Spezifikation: docs/video-api.md)
  if (path === '/api/video/v1' && m === 'GET') return { version: 1, status: 'geplant', docs: 'docs/video-api.md' };
  if (path.startsWith('/api/video/')) throw new Err(501, 'not_implemented', 'Die Video-Schnittstelle ist vorbereitet, aber noch nicht gebaut. Siehe docs/video-api.md.');

  if ((path === '/api/register' || path === '/api/login') && m === 'POST') {
    if (!env.PEPPER) throw new Err(500, 'config', 'PEPPER ist nicht gesetzt.');
    await guard(req, env);
    const b = await body();
    const name = String(b.name || '').trim(), key = String(b.key || '');
    if (!/^[\p{L}\p{N} ._-]{2,30}$/u.test(name) || !/^[0-9a-f]{64}$/.test(key))
      throw new Err(400, 'invalid', 'Name: 2 bis 30 Zeichen (Buchstaben, Zahlen, . _ -).');
    const login = 'pw:' + name.normalize('NFC').toLowerCase();
    const u = await env.DB.prepare('SELECT * FROM users WHERE login=?').bind(login).first();
    if (path === '/api/register') {
      const club = await clubFor(req, env, b.invite);
      if (u) throw new Err(409, 'taken', 'Diesen Namen gibt es schon.');
      if (login === 'pw:oche' || login.startsWith('pw:oche-')) throw new Err(409, 'taken', 'Namen mit «oche» sind für die Vereinskonten reserviert.');
      const user = { id: rand(12), name, login, club, shared: 0, admin: await firstUser(env, club), created: Date.now() }, salt = rand(16);
      await env.DB.prepare('INSERT INTO users (id,login,name,salt,hash,created,admin,club) VALUES (?,?,?,?,?,?,?,?)')
        .bind(user.id, login, name, salt, await hmac(env.PEPPER, salt + key), user.created, user.admin, club).run();
      await note(env, user, 'hat sich registriert' + (user.admin ? ' (erster Benutzer, Admin)' : ''), user.id, null, req);
      await ownPlayer(env, user, req);
      return session(env, user);
    }
    if (!u || !same(u.hash, await hmac(env.PEPPER, u.salt + key))) {
      if (u) await note(env, u, 'Login fehlgeschlagen (falsches Passwort)', u.id, null, req);
      await fail(req, env, 401, 'wrong', 'Name oder Passwort ist falsch.');
    }
    await note(env, u, 'hat sich eingeloggt', u.id, null, req);
    return session(env, u);
  }

  if (path === '/api/google' && m === 'POST') {
    await guard(req, env);
    const b = await body();
    const p = await verifyGoogle(env, b.credential);
    const login = 'google:' + p.sub;
    let u = await env.DB.prepare('SELECT * FROM users WHERE login=?').bind(login).first();
    if (!u) {
      const club = await clubFor(req, env, b.invite);
      u = { id: rand(12), login, club, shared: 0, name: String(p.given_name || p.name || 'Spieler').slice(0, 30), admin: await firstUser(env, club), created: Date.now() };
      await env.DB.prepare('INSERT INTO users (id,login,name,created,admin,club) VALUES (?,?,?,?,?,?)').bind(u.id, login, u.name, u.created, u.admin, club).run();
      await note(env, u, 'hat sich mit Google registriert', u.id, null, req);
      await ownPlayer(env, u, req);
    } else await note(env, u, 'hat sich mit Google eingeloggt', u.id, null, req);
    return session(env, u);
  }

  // ab hier nur eingeloggt
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const h = await sha(token);
  const me = token && await env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').bind(h, Date.now()).first();
  if (!me) throw new Err(401, 'auth', 'Bitte neu einloggen.');
  // Verein: eigener Verein; nur der Besitzer kann per Header X-Club einen anderen ansehen. Er ist überall Admin.
  const owner = me.login === OWNER;
  let club = me.club || '420';
  const want = req.headers.get('X-Club');
  if (owner && want && want !== club && await env.DB.prepare('SELECT 1 FROM clubs WHERE id=?').bind(want).first()) club = want;
  const isAdmin = owner || !!me.admin;
  const adminOnly = () => { if (!isAdmin) throw new Err(403, 'forbidden', 'Nur für Admins.'); };
  const ownerOnly = () => { if (!owner) throw new Err(403, 'forbidden', 'Nur für den Besitzer.'); };
  const N = (txt, ref = null) => note(env, me, txt, ref, club, req);
  const clubName = async id => (await env.DB.prepare('SELECT name FROM clubs WHERE id=?').bind(id).first())?.name || id;

  // eigenes Profil
  // Einladungscode des (angezeigten) Vereins, damit Mitglieder Freunde einladen können (Mirko 18.12.)
  const inviteOf = async id => { const c = await env.DB.prepare('SELECT code_enc FROM clubs WHERE id=?').bind(id).first();
    return c?.code_enc ? await openPw(env, c.code_enc).catch(() => '') : id === '420' ? (env.INVITE_CODE || '') : ''; };
  if (path === '/api/me' && m === 'GET') return { ...pub(me), clubName: await clubName(me.club || '420'), view: club, viewName: await clubName(club), invite: await inviteOf(club) };
  if (path === '/api/me' && m === 'PUT') {
    const b = await body();
    const name = b.name === undefined ? me.name : nameOk(b.name), photo = b.photo === undefined ? (me.photo || '') : photoOk(b.photo);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET name=?, photo=? WHERE id=?').bind(name, photo || null, me.id),
      ...(me.player_id ? [playerPhoto(env, me.player_id, photo)] : []),
    ]);
    const ch = [];
    if (name !== me.name) ch.push(`Namen geändert: ${me.name} → ${name}`);
    if ((photo || '') !== (me.photo || '')) ch.push(photo ? 'Profilfoto geändert' : 'Profilfoto entfernt');
    if (ch.length) await N(ch.join(', '), me.id);
    return pub({ ...me, name, photo });
  }
  if (path === '/api/me/password' && m === 'POST') {
    if (!me.hash) throw new Err(400, 'invalid', 'Google-Konten haben kein Passwort.');
    await guard(req, env);
    const b = await body();
    if (!/^[0-9a-f]{64}$/.test(String(b.old)) || !/^[0-9a-f]{64}$/.test(String(b.key))) throw new Err(400, 'invalid', 'Ungültige Daten.');
    if (!same(me.hash, await hmac(env.PEPPER, me.salt + b.old))) await fail(req, env, 401, 'wrong', 'Altes Passwort ist falsch.');
    const salt = rand(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt=?, hash=?, pw_enc=? WHERE id=?').bind(salt, await hmac(env.PEPPER, salt + b.key),
        me.shared && plainOk(b.plain) ? await sealPw(env, b.plain) : null, me.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(me.id, h),
    ]);
    await N('hat das eigene Passwort geändert', me.id);
    return { ok: true };
  }

  // Benutzerverwaltung (nur Admins)
  if (path === '/api/users' && m === 'GET') {
    adminOnly();
    return (await env.DB.prepare('SELECT * FROM users WHERE club=? ORDER BY created').bind(club).all()).results.map(pub);
  }
  // Admin setzt ein neues Passwort (Schlüssel wird im Browser aus Login-Name + Passwort abgeleitet)
  const upw = path.match(/^\/api\/users\/([a-f0-9]{1,40})\/password$/);
  if (upw && m === 'GET') {
    adminOnly();
    const u = await env.DB.prepare('SELECT shared, pw_enc FROM users WHERE id=? AND club=?').bind(upw[1], club).first();
    if (!u || !u.shared) throw new Err(403, 'forbidden', 'Passwörter werden nur beim gemeinsamen Konto angezeigt.');
    if (!u.pw_enc) throw new Err(404, 'not_found', 'Noch kein Passwort hinterlegt. Bitte einmal neu setzen.');
    await N('hat das Passwort des gemeinsamen Kontos angezeigt', upw[1]);
    return { password: await openPw(env, u.pw_enc) };
  }
  if (upw && m === 'POST') {
    adminOnly();
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=? AND club=?').bind(upw[1], club).first();
    if (!u) throw new Err(404, 'not_found', 'Benutzer gibt es nicht.');
    if (!String(u.login).startsWith('pw:')) throw new Err(400, 'invalid', 'Google-Konten haben kein Passwort.');
    const b = await body();
    if (!/^[0-9a-f]{64}$/.test(String(b.key))) throw new Err(400, 'invalid', 'Ungültige Daten.');
    const salt = rand(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt=?, hash=?, pw_enc=? WHERE id=?').bind(salt, await hmac(env.PEPPER, salt + b.key),
        u.shared && plainOk(b.plain) ? await sealPw(env, b.plain) : null, u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(u.id, h),
    ]);
    await N(`hat das Passwort von ${u.name} neu gesetzt`, u.id);
    return { ok: true };
  }
  const ux = path.match(/^\/api\/users\/([a-f0-9]{1,40})$/);
  if (ux && (m === 'PUT' || m === 'DELETE')) {
    adminOnly();
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=? AND club=?').bind(ux[1], club).first();
    if (!u) throw new Err(404, 'not_found', 'Benutzer gibt es nicht.');
    if (m === 'DELETE') {
      if (u.id === me.id) throw new Err(400, 'self', 'Du kannst dich nicht selbst löschen.');
      if (u.login === OWNER) throw new Err(400, 'owner', 'Dieses Konto kann nicht gelöscht werden.');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id),
        env.DB.prepare('DELETE FROM users WHERE id=?').bind(u.id),
      ]);
      await N(`hat den Benutzer ${u.name} gelöscht`, u.id);
      return { ok: true };
    }
    const b = await body();
    const name = b.name === undefined ? u.name : nameOk(b.name);
    let photo = b.photo === undefined ? (u.photo || '') : photoOk(b.photo);
    const admin = b.admin === undefined ? u.admin : (b.admin ? 1 : 0);
    if (u.login === OWNER && !admin) throw new Err(400, 'owner', 'Dieses Konto bleibt immer Admin.');
    if (u.id === me.id && !admin) throw new Err(400, 'self', 'Du kannst dir die Admin-Rechte nicht selbst entziehen.');
    if (u.shared && admin) throw new Err(400, 'shared', 'Das gemeinsame Konto kann nicht Admin sein.');
    const player = b.player === undefined ? (u.player_id || '') : String(b.player || '');
    if (!/^[a-z0-9]{0,40}$/.test(player)) throw new Err(400, 'invalid', 'Ungültiger Spieler.');
    if (player && player !== u.player_id && !await env.DB.prepare('SELECT 1 FROM players WHERE id=? AND club=?').bind(player, club).first())
      throw new Err(400, 'invalid', 'Diesen Spieler gibt es in diesem Verein nicht.');
    // Neu verknüpft und Benutzer hat kein Foto: Foto des Spielers übernehmen
    if (player && player !== u.player_id && !photo) {
      const r = await env.DB.prepare("SELECT json_extract(data,'$.photo') p FROM players WHERE id=?").bind(player).first();
      if (r && r.p) photo = photoOk(r.p);
    }
    await env.DB.batch([
      ...(player ? [playerPhoto(env, player, photo)] : []),
      // ein Spieler gehört höchstens zu einem Benutzer
      env.DB.prepare('UPDATE users SET player_id=NULL WHERE player_id=? AND id<>?').bind(player, u.id),
      env.DB.prepare('UPDATE users SET name=?, photo=?, admin=?, player_id=? WHERE id=?').bind(name, photo || null, admin, player || null, u.id),
    ]);
    const ch = [];
    if (name !== u.name) ch.push(`Namen ${u.name} → ${name}`);
    if ((photo || '') !== (u.photo || '')) ch.push(photo ? 'Foto geändert' : 'Foto entfernt');
    if (admin !== u.admin) ch.push(admin ? 'zum Admin gemacht' : 'Admin entfernt');
    if (player !== (u.player_id || '')) {
      const pn = player && await env.DB.prepare("SELECT json_extract(data,'$.name') n FROM players WHERE id=?").bind(player).first();
      ch.push(player ? `mit Spieler ${pn?.n || '?'} verknüpft` : 'Spieler-Verknüpfung entfernt');
    }
    if (ch.length) await N(`Benutzer ${u.name}: ${ch.join(', ')}`, u.id);
    return pub({ ...u, name, photo, admin, player_id: player });
  }

  // TV-Anzeige: Spielstand vom Tablet an den gekoppelten TV
  if (path.startsWith('/api/tv/') && m === 'POST') {
    const code = path.slice(8);
    if (!TV_CODE.test(code)) throw new Err(400, 'invalid', 'Der Code hat 6 Ziffern.');
    const raw = await req.text();
    if (raw.length > TV_MAX) throw new Err(413, 'invalid', 'Zu viele Daten.');
    let b; try { b = JSON.parse(raw); } catch { b = null; }
    if (!b || typeof b !== 'object') throw new Err(400, 'invalid', 'Ungültige Daten.');
    const r = await env.TV.get(env.TV.idFromName(code)).push(code, b);
    if (!r.known) throw new Err(404, 'tv_unknown', 'Diesen Code zeigt gerade kein TV an.');
    return { n: r.n };
  }

  // Smartphone als Kamera: Tablet öffnet den Raum, das Smartphone kommt über den Link dazu (WebSocket unten)
  if (path.startsWith('/api/cam/') && m === 'POST') {
    const code = path.slice(9), b = await body();
    if (!b.off) adminOnly(); // vorerst nur für Admins (trennen darf man immer)
    if (!CAM_CODE.test(code)) throw new Err(400, 'invalid', 'Ungültiger Link.');
    if (!await env.CAM.get(env.CAM.idFromName(code)).open(String(b.k || ''), !!b.off)) throw new Err(409, 'taken', 'Dieser Link gehört zu einem anderen Gerät.');
    return { ok: true };
  }
  // Kamera-Profile des Vereins: Aufstellung und Kalibrierung, damit sie beim nächsten Mal bereit sind
  if (path === '/api/cams' || path.startsWith('/api/cams/')) adminOnly(); // vorerst nur für Admins
  if (path === '/api/cams' && m === 'GET')
    return (await env.DB.prepare('SELECT id,data FROM cam_profiles WHERE club=? ORDER BY updated DESC LIMIT 50').bind(club).all()).results.map(r => ({ ...JSON.parse(r.data), id: r.id }));
  const camx = path.match(/^\/api\/cams\/([\w-]{4,40})$/);
  if (camx && m === 'PUT') {
    const b = await body(), num = (v, lo, hi, d) => Number.isFinite(+v) && v !== null ? Math.min(hi, Math.max(lo, +v)) : d;
    const name = String(b.name || '').trim().slice(0, 30);
    if (!name || !Array.isArray(b.pts) || b.pts.length !== 4 || !b.pts.every(q => Array.isArray(q) && q.length === 2 && q.every(v => Number.isFinite(v) && v > -2 && v < 3))) throw new Err(400, 'invalid', 'Ungültiges Profil.');
    const old = await env.DB.prepare('SELECT club FROM cam_profiles WHERE id=?').bind(camx[1]).first();
    if (old && old.club !== club) throw new Err(404, 'notfound', 'Profil nicht gefunden.');
    if (!old && (await env.DB.prepare('SELECT COUNT(*) n FROM cam_profiles WHERE club=?').bind(club).first()).n >= 50) throw new Err(400, 'full', 'Höchstens 50 Profile pro Verein.');
    const data = { name, pts: b.pts, ar: num(b.ar, .2, 5, 1), zoom: num(b.zoom, 0, 20, 0), sens: num(b.sens, .5, 2, 1), lens: String(b.lens || '').slice(0, 120) };
    await env.DB.prepare('INSERT INTO cam_profiles (id,club,data,updated) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET data=?3, updated=?4').bind(camx[1], club, JSON.stringify(data), Date.now()).run();
    return { ...data, id: camx[1] };
  }
  if (camx && m === 'DELETE') {
    const r = await env.DB.prepare('DELETE FROM cam_profiles WHERE id=? AND club=? RETURNING data').bind(camx[1], club).first();
    if (r) await N(`Kamera-Profil gelöscht: ${JSON.parse(r.data).name}`);
    return { ok: true };
  }

  // Lernbilder: korrigierte Darts, um die Erkennung zu verbessern (nur Admins, höchstens 200 pro Verein, die ältesten fallen weg)
  if (path === '/api/cam-samples' || path.startsWith('/api/cam-samples/')) {
    adminOnly();
    const count = async () => ({ n: (await env.DB.prepare('SELECT COUNT(*) n FROM cam_samples WHERE club=?').bind(club).first()).n });
    if (path === '/api/cam-samples' && m === 'GET') return count();
    if (path === '/api/cam-samples' && m === 'DELETE') {
      const r = await env.DB.prepare('DELETE FROM cam_samples WHERE club=?').bind(club).run();
      await N(`Lernbilder der Kamera gelöscht (${r.meta.changes})`);
      return { n: 0 };
    }
    const sx = path.match(/^\/api\/cam-samples\/([\w-]{4,40})$/);
    if (sx && m === 'PUT') {
      const b = await body(), jpg = v => typeof v === 'string' && v.length < 260000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v);
      const ok = b.ok || {}, data = JSON.stringify({ ok: { n: +ok.n, m: +ok.m, r: String(ok.r || '').slice(0, 4) }, meta: b.meta ?? null });
      if (!jpg(b.a) || !jpg(b.b) || data.length > 4000 || !(ok.m >= 0 && ok.m <= 3) || !(ok.n >= 0 && ok.n <= 25)) throw new Err(400, 'invalid', 'Ungültiges Lernbild.');
      await env.DB.prepare('INSERT INTO cam_samples (id,club,at,data,a,b) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET data=?4 WHERE club=?2').bind(sx[1], club, Date.now(), data, b.a, b.b).run();
      await env.DB.prepare('DELETE FROM cam_samples WHERE club=?1 AND id NOT IN (SELECT id FROM cam_samples WHERE club=?1 ORDER BY at DESC LIMIT 200)').bind(club).run();
      return count();
    }
    throw new Err(404, 'notfound', 'Nicht gefunden.');
  }

  if (path === '/api/logout' && m === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(h).run();
    return { ok: true };
  }
  if (path === '/api/log' && m === 'GET') {
    adminOnly();
    return (await env.DB.prepare('SELECT t, uid, who, ref, txt, ip, place, ua FROM log WHERE club=? ORDER BY id DESC LIMIT 500').bind(club).all()).results;
  }
  if (path === '/api/data' && m === 'GET') {
    const read = async t => (await env.DB.prepare(`SELECT id, data FROM ${t} WHERE club=?`).bind(club).all()).results.map(r => ({ id: r.id, data: JSON.parse(r.data) }));
    return { players: await read('players'), matches: await read('matches') };
  }
  const x = path.match(/^\/api\/(players|matches)\/([a-z0-9]{1,40})$/);
  if (x && m === 'PUT') {
    const raw = await body();
    const d = clean(x[1], raw);
    // Spielprotokoll (alle Eingaben) separat speichern, nicht im Sync
    let lg = null;
    if (x[1] === 'matches' && raw && raw.log && typeof raw.log === 'object') {
      lg = JSON.stringify(raw.log);
      if (lg.length > LOG_MAX) lg = null;
    }
    let upsert = `INSERT INTO ${x[1]} (id,data,club) VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET data=?2`;
    const old = await env.DB.prepare(`SELECT data, club FROM ${x[1]} WHERE id=?`).bind(x[2]).first();
    if (old && old.club !== club) throw new Err(403, 'forbidden', 'Gehört zu einem anderen Verein.');
    const o = old ? JSON.parse(old.data) : null;
    if (!isAdmin) {
      // Statistik anpassen (Spiele/Siege, auf 0 setzen) und gespeicherte Spiele ändern dürfen nur Admins
      if (x[1] === 'players') { d.adj = o?.adj || {}; d.since = +o?.since || 0; }
      else upsert = `INSERT INTO matches (id,data,club) VALUES (?1,?2,?3) ON CONFLICT(id) DO NOTHING`;
    }
    await env.DB.batch([
      env.DB.prepare(upsert).bind(x[2], JSON.stringify(d), club),
      ...(lg ? [env.DB.prepare('INSERT INTO match_logs (id,data,club) VALUES (?1,?2,?3) ON CONFLICT(id) DO NOTHING').bind(x[2], lg, club)] : []),
      ...(x[1] === 'players' ? [env.DB.prepare('UPDATE users SET photo=? WHERE player_id=? AND club=?').bind(d.photo || null, x[2], club)] : []),
    ]);
    if (x[1] === 'players') {
      const ch = [];
      if (!o) ch.push('erstellt');
      else {
        if (d.name !== o.name) ch.push(`umbenannt (vorher ${o.name})`);
        if ((d.photo || '') !== (o.photo || '')) ch.push(d.photo ? 'Foto geändert' : 'Foto entfernt');
        if (d.color !== o.color) ch.push('Farbe geändert');
        if ((+d.since || 0) !== (+o.since || 0)) ch.push('Statistik auf 0 gesetzt');
        else if (JSON.stringify(d.adj || {}) !== JSON.stringify(o.adj || {})) ch.push('Spiele/Siege angepasst');
      }
      if (ch.length) await N(`Spieler ${d.name}: ${ch.join(', ')}`, x[2]);
    } else if (!o) await N(`hat ein Spiel gespeichert: «game:${d.game}»`, x[2]);
    else if (isAdmin && JSON.stringify(d) !== JSON.stringify(o)) await N(`hat ein gespeichertes Spiel geändert: «game:${d.game}»`, x[2]);
    return { ok: true };
  }
  if (x && m === 'DELETE') {
    adminOnly();
    const old = await env.DB.prepare(`SELECT data FROM ${x[1]} WHERE id=? AND club=?`).bind(x[2], club).first();
    if (!old) throw new Err(404, 'not_found', 'Nicht gefunden.');
    {
      const o = JSON.parse(old.data);
      await N(x[1] === 'players' ? `hat den Spieler ${o.name} gelöscht` : `hat ein gespeichertes Spiel gelöscht: «game:${o.game}» vom ${new Date(o.t).toLocaleDateString('de-CH')}`, x[2]);
    }
    await env.DB.prepare(`DELETE FROM ${x[1]} WHERE id=? AND club=?`).bind(x[2], club).run();
    if (x[1] === 'matches') await env.DB.prepare('DELETE FROM match_logs WHERE id=? AND club=?').bind(x[2], club).run();
    return { ok: true };
  }
  // Spielprotokoll eines Spiels lesen (für spätere, feinere Statistiken)
  const lx = path.match(/^\/api\/matches\/([a-z0-9]{1,40})\/log$/);
  if (lx && m === 'GET') {
    const r = await env.DB.prepare('SELECT data FROM match_logs WHERE id=? AND club=?').bind(lx[1], club).first();
    if (!r) throw new Err(404, 'not_found', 'Kein Protokoll.');
    return JSON.parse(r.data);
  }
  // Vereine verwalten: nur der Besitzer
  if (path === '/api/clubs' && m === 'GET') {
    ownerOnly();
    const r = (await env.DB.prepare(`SELECT c.*, (SELECT COUNT(*) FROM users WHERE club=c.id AND shared=0) nu, (SELECT COUNT(*) FROM players WHERE club=c.id) np,
      (SELECT COUNT(*) FROM matches WHERE club=c.id) nm, (SELECT name FROM users WHERE club=c.id AND shared=1 ORDER BY created LIMIT 1) sn FROM clubs c ORDER BY c.created`).all()).results;
    const us = (await env.DB.prepare('SELECT id, name, club, login, player_id FROM users WHERE shared=0 ORDER BY lower(name)').all()).results;
    const linked = new Set(us.map(u => u.player_id).filter(Boolean));
    const ps = (await env.DB.prepare("SELECT id, club, json_extract(data,'$.name') name FROM players ORDER BY lower(json_extract(data,'$.name'))").all()).results.filter(p => !linked.has(p.id));
    return Promise.all(r.map(async c => ({ id: c.id, name: c.name, users: c.nu, players: c.np, matches: c.nm, shared: c.sn || '', closed: !!c.closed,
      members: us.filter(u => u.club === c.id).map(u => ({ id: u.id, name: u.name, owner: u.login === OWNER })),
      free: ps.filter(p => p.club === c.id).map(p => ({ id: p.id, name: p.name })),
      code: c.code_enc ? await openPw(env, c.code_enc).catch(() => '') : c.id === '420' ? (env.INVITE_CODE || '') : '' })));
  }
  if (path === '/api/clubs' && m === 'POST') {
    ownerOnly();
    const b = await body();
    const id = slugOk(b.name), code = codeOk(b.code), sname = 'oche-' + id, slogin = 'pw:' + sname;
    if (!/^[0-9a-f]{64}$/.test(String(b.key)) || !plainOk(b.plain)) throw new Err(400, 'invalid', 'Passwort fürs Vereinskonto: mindestens 8 Zeichen.');
    if (await env.DB.prepare('SELECT 1 FROM clubs WHERE id=?').bind(id).first()) throw new Err(409, 'taken', 'Diesen Verein gibt es schon.');
    if (await env.DB.prepare('SELECT 1 FROM users WHERE login=?').bind(slogin).first()) throw new Err(409, 'taken', `Den Benutzer ${sname} gibt es schon.`);
    const ch = await codeHash(env, code);
    if (await env.DB.prepare('SELECT 1 FROM clubs WHERE code_hash=?').bind(ch).first() || (env.INVITE_CODE && code === env.INVITE_CODE))
      throw new Err(409, 'taken', 'Diesen Einladungscode hat schon ein anderer Verein.');
    const salt = rand(16), uid = rand(12);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO clubs (id,name,code_hash,code_enc,created) VALUES (?,?,?,?,?)').bind(id, String(b.name).trim().slice(0, 20), ch, await sealPw(env, code), Date.now()),
      env.DB.prepare('INSERT INTO users (id,login,name,salt,hash,created,admin,club,shared,pw_enc) VALUES (?,?,?,?,?,?,0,?,1,?)')
        .bind(uid, slogin, sname, salt, await hmac(env.PEPPER, salt + b.key), Date.now(), id, await sealPw(env, b.plain)),
    ]);
    await note(env, me, `hat den Verein ${String(b.name).trim()} erstellt (Vereinskonto ${sname})`, id, id, req);
    await N(`hat den Verein ${String(b.name).trim()} erstellt`, id);
    return { ok: true, id, shared: sname };
  }
  const cx = path.match(/^\/api\/clubs\/([a-z0-9äöü-]{1,20})$/);
  if (cx && m === 'PUT') {
    ownerOnly();
    const c = await env.DB.prepare('SELECT * FROM clubs WHERE id=?').bind(cx[1]).first();
    if (!c) throw new Err(404, 'not_found', 'Diesen Verein gibt es nicht.');
    // Nur das Angegebene ändert sich. Die Kennung (id), das Vereinskonto und alle Benutzer/Spieler bleiben.
    const b = await body();
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (name.length < 2 || name.length > 30) throw new Err(400, 'invalid', 'Name: 2 bis 30 Zeichen.');
      await env.DB.prepare('UPDATE clubs SET name=? WHERE id=?').bind(name, c.id).run();
      await note(env, me, `hat den Verein ${c.name} umbenannt in ${name}`, c.id, c.id, req);
    }
    if (b.closed !== undefined) {
      await env.DB.prepare('UPDATE clubs SET closed=? WHERE id=?').bind(b.closed ? 1 : 0, c.id).run();
      await note(env, me, `hat die Einladungen für ${c.name} ${b.closed ? 'gesperrt' : 'geöffnet'}`, c.id, c.id, req);
    }
    if (b.code !== undefined) {
      const code = codeOk(b.code), ch = await codeHash(env, code);
      const other = await env.DB.prepare('SELECT id FROM clubs WHERE code_hash=?').bind(ch).first();
      if ((other && other.id !== c.id) || (env.INVITE_CODE && code === env.INVITE_CODE && c.id !== '420'))
        throw new Err(409, 'taken', 'Diesen Einladungscode hat schon ein anderer Verein.');
      await env.DB.prepare('UPDATE clubs SET code_hash=?, code_enc=? WHERE id=?').bind(ch, await sealPw(env, code), c.id).run();
      await note(env, me, `hat den Einladungscode des Vereins ${c.name} geändert`, c.id, c.id, req);
    }
    return { ok: true };
  }
  // Benutzer (mit seinem Spieler) oder freien Spieler in einen anderen Verein verschieben. Spiele bleiben, wo sie gespielt wurden.
  const mv = path.match(/^\/api\/clubs\/([a-z0-9äöü-]{1,20})\/move$/);
  if (mv && m === 'POST') {
    ownerOnly();
    const to = await env.DB.prepare('SELECT * FROM clubs WHERE id=?').bind(mv[1]).first();
    if (!to) throw new Err(404, 'not_found', 'Diesen Verein gibt es nicht.');
    const b = await body();
    if (b.user) {
      const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(String(b.user)).first();
      if (!u) throw new Err(404, 'not_found', 'Diesen Benutzer gibt es nicht.');
      if (u.login === OWNER || u.shared) throw new Err(400, 'invalid', 'Dieser Benutzer kann nicht verschoben werden.');
      if (u.club === to.id) return { ok: true };
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET club=?, admin=0 WHERE id=?').bind(to.id, u.id),
        ...(u.player_id ? [env.DB.prepare('UPDATE players SET club=? WHERE id=?').bind(to.id, u.player_id)] : []),
      ]);
      await note(env, me, `hat ${u.name} in den Verein ${to.name} verschoben`, u.id, u.club, req);
      await note(env, me, `hat ${u.name} in diesen Verein geholt`, u.id, to.id, req);
      return { ok: true };
    }
    if (b.player) {
      const p = await env.DB.prepare("SELECT id, club, json_extract(data,'$.name') name FROM players WHERE id=?").bind(String(b.player)).first();
      if (!p) throw new Err(404, 'not_found', 'Diesen Spieler gibt es nicht.');
      if (await env.DB.prepare('SELECT 1 FROM users WHERE player_id=?').bind(p.id).first()) throw new Err(400, 'invalid', 'Dieser Spieler gehört zu einem Benutzer. Bitte den Benutzer verschieben.');
      await env.DB.prepare('UPDATE players SET club=? WHERE id=?').bind(to.id, p.id).run();
      await note(env, me, `hat den Spieler ${p.name} in den Verein ${to.name} verschoben`, p.id, p.club, req);
      await note(env, me, `hat den Spieler ${p.name} in diesen Verein geholt`, p.id, to.id, req);
      return { ok: true };
    }
    throw new Err(400, 'invalid', 'Wen verschieben?');
  }
  // Leeren Verein löschen (keine Benutzer, Spieler, Spiele). 420 nie.
  if (cx && m === 'DELETE') {
    ownerOnly();
    const c = await env.DB.prepare('SELECT * FROM clubs WHERE id=?').bind(cx[1]).first();
    if (!c) throw new Err(404, 'not_found', 'Diesen Verein gibt es nicht.');
    if (c.id === '420') throw new Err(400, 'invalid', 'Der Verein 420 kann nicht gelöscht werden.');
    const n = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM users WHERE club=?1 AND shared=0) u, (SELECT COUNT(*) FROM players WHERE club=?1) p, (SELECT COUNT(*) FROM matches WHERE club=?1) g`).bind(c.id).first();
    if (n.u || n.p || n.g) throw new Err(409, 'not_empty', 'Nur leere Vereine können gelöscht werden (keine Benutzer, Spieler und Spiele).');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE club=? AND shared=1)').bind(c.id),
      env.DB.prepare('DELETE FROM users WHERE club=? AND shared=1').bind(c.id),
      env.DB.prepare('DELETE FROM clubs WHERE id=?').bind(c.id),
    ]);
    await note(env, me, `hat den leeren Verein ${c.name} gelöscht`, c.id, '420', req);
    return { ok: true };
  }
  throw new Err(404, 'not_found', 'Nicht gefunden.');
}

export default {
  async fetch(req, env) {
    // Frontend und API laufen auf derselben Domain. CORS nur, falls ALLOWED_ORIGIN gesetzt ist
    // (z.B. wenn das Frontend woanders gehostet wird).
    const cors = { 'Cache-Control': 'no-store' };
    if (env.ALLOWED_ORIGIN) Object.assign(cors, {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
      'Access-Control-Max-Age': '86400',
    });
    const url = new URL(req.url);
    // Schema, mit dem der Browser bei Cloudflare angefragt hat (fehlt lokal bei wrangler dev)
    let scheme = '';
    try { scheme = JSON.parse(req.headers.get('cf-visitor') || '{}').scheme || ''; } catch (e) { /* egal */ }
    // Nur über https: ohne sichere Verbindung fehlt im Browser die Verschlüsselung fürs Login (crypto.subtle)
    if (scheme === 'http') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (!url.pathname.startsWith('/api/')) {
      // «Oche Remote» auf dem Homescreen: der Code des Tablets steckt in der Startadresse
      if (url.pathname === '/cam.webmanifest') {
        const c = url.searchParams.get('c') || '', icon = (n, s, x) => ({ src: '/icons/' + n, sizes: s, type: 'image/png', ...x });
        return Response.json({ id: '/cam', name: 'Oche Remote', short_name: 'Oche Remote', description: 'Smartphone als Kamera für Oche', lang: 'de',
          start_url: CAM_CODE.test(c) ? '/cam?c=' + c : '/cam', scope: '/cam', display: 'standalone', orientation: 'any', background_color: '#0e1210', theme_color: '#0e1210',
          icons: [icon('icon-192.png', '192x192'), icon('icon-512.png', '512x512'), icon('icon-maskable-512.png', '512x512', { purpose: 'maskable' })] },
        { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-store' } });
      }
      if (!env.ASSETS) return new Response('Not found', { status: 404 });
      let res = await env.ASSETS.fetch(req);
      // unbekannte Pfade: App ausliefern
      if (res.status === 404 && req.method === 'GET') res = await env.ASSETS.fetch(new Request(new URL('/', req.url)));
      res = new Response(res.body, res);
      // App-Seite, Version und Service Worker nie aus einem Cache: sonst merkt die installierte App Updates zu spät
      const p = url.pathname;
      if (p === '/' || p.endsWith('.html') || p === '/version.json' || p === '/sw.js' || p === '/changelog.json' || p === '/config.js' || !p.includes('.'))
        res.headers.set('Cache-Control', 'no-cache, must-revalidate');
      if (scheme === 'https') res.headers.set('Strict-Transport-Security', 'max-age=31536000');
      return res;
    }
    // TV holt sich den Spielstand (ohne Login, der Code ist der Schlüssel)
    if (url.pathname.startsWith('/api/tv/') && req.headers.get('Upgrade') === 'websocket') {
      const code = url.pathname.slice(8);
      if (!TV_CODE.test(code)) return new Response('Code ungültig', { status: 400 });
      return env.TV.get(env.TV.idFromName(code)).fetch(req);
    }
    // Smartphone-Kamera und Tablet: Verbindung in den gemeinsamen Raum (der Code bzw. Schlüssel wird dort geprüft)
    if (url.pathname.startsWith('/api/cam/') && req.headers.get('Upgrade') === 'websocket') {
      const code = url.pathname.slice(9);
      if (!CAM_CODE.test(code)) return new Response('Link ungültig', { status: 400 });
      return env.CAM.get(env.CAM.idFromName(code)).fetch(req);
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      return Response.json(await route(req, env), { headers: cors });
    } catch (e) {
      if (e instanceof Err) return Response.json({ error: e.code, message: e.message }, { status: e.status, headers: cors });
      console.error(e);
      return Response.json({ error: 'server', message: 'Serverfehler.' }, { status: 500, headers: cors });
    }
  },
};
