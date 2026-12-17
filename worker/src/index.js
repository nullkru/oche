// Oche API: Cloudflare Worker + D1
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
async function checkInvite(req, env, code) {
  if (!env.INVITE_CODE) throw new Err(500, 'config', 'INVITE_CODE ist nicht gesetzt.');
  if (!code) throw new Err(403, 'invite_required', 'Einladungscode fehlt.');
  if (!same(await sha(String(code)), await sha(env.INVITE_CODE)))
    await fail(req, env, 403, 'invite_wrong', 'Einladungscode ist falsch.');
}
// Aktivitätslog (für Admins sichtbar). Schreibt nie Passwörter. Fehler im Log blockieren nichts.
// Neuer Benutzer bekommt einen Spieler: unverknüpften Spieler mit gleichem Namen übernehmen, sonst neu anlegen
async function ownPlayer(env, u) {
  if (u.login === SHARED) return;
  const free = await env.DB.prepare("SELECT id FROM players WHERE lower(json_extract(data,'$.name'))=lower(?) AND id NOT IN (SELECT player_id FROM users WHERE player_id IS NOT NULL) LIMIT 1").bind(u.name).first();
  const pid = free ? free.id : 'u' + u.id;
  await env.DB.batch([
    ...(free ? [] : [env.DB.prepare('INSERT OR IGNORE INTO players (id,data) VALUES (?,?)').bind(pid, JSON.stringify({ name: u.name, color: '#4ea8ff', adj: {}, since: 0 }))]),
    env.DB.prepare('UPDATE users SET player_id=? WHERE id=?').bind(pid, u.id),
  ]);
  u.player_id = pid;
  await note(env, u, free ? `wurde mit dem bestehenden Spieler ${u.name} verknüpft` : 'Spieler automatisch erstellt', u.id);
}

async function note(env, u, txt, ref = null) {
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO log (t,uid,who,ref,txt) VALUES (?,?,?,?,?)').bind(Date.now(), u ? u.id : null, u ? u.name : null, ref, String(txt).slice(0, 300)),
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
  admin: !!u.admin, photo: u.photo || '', player: u.player_id || '', created: u.created, shared: u.login === SHARED });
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

function clean(table, d) {
  const bad = () => new Err(400, 'invalid', 'Ungültige Daten.');
  if (!d || typeof d !== 'object' || JSON.stringify(d).length > 8000 + PHOTO_MAX) throw bad();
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
  if (Array.isArray(d.teams)) m.teams = d.teams.slice(0, 20).map(t => ({ n: String(t.n || '').slice(0, 30), ps: (Array.isArray(t.ps) ? t.ps : []).map(String) }));
  return m;
}

// Benutzer und verknüpfter Spieler haben immer dasselbe Foto
const playerPhoto = (env, pid, photo) => photo
  ? env.DB.prepare("UPDATE players SET data=json_set(data,'$.photo',?) WHERE id=?").bind(photo, pid)
  : env.DB.prepare("UPDATE players SET data=json_remove(data,'$.photo') WHERE id=?").bind(pid);

// Gemeinsames Konto (z.B. Tablet am Board): darf nie Admin sein, Admins können sein Passwort anzeigen.
// Das Passwort wird dafür zusätzlich mit AES-GCM verschlüsselt (Schlüssel aus PEPPER abgeleitet).
const SHARED = 'pw:oche';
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

// Der allererste Benutzer wird automatisch Admin
const firstUser = async env => (await env.DB.prepare('SELECT COUNT(*) n FROM users').first()).n === 0 ? 1 : 0;

async function route(req, env) {
  const path = new URL(req.url).pathname, m = req.method;
  const body = async () => { try { return await req.json(); } catch { throw new Err(400, 'invalid', 'Ungültige Daten.'); } };

  if (path === '/api/config' && m === 'GET') return { googleClientId: env.GOOGLE_CLIENT_ID || '' };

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
      await checkInvite(req, env, b.invite);
      if (u) throw new Err(409, 'taken', 'Diesen Namen gibt es schon.');
      const user = { id: rand(12), name, login, admin: login === SHARED ? 0 : await firstUser(env), created: Date.now() }, salt = rand(16);
      await env.DB.prepare('INSERT INTO users (id,login,name,salt,hash,created,admin) VALUES (?,?,?,?,?,?,?)')
        .bind(user.id, login, name, salt, await hmac(env.PEPPER, salt + key), user.created, user.admin).run();
      await note(env, user, 'hat sich registriert' + (user.admin ? ' (erster Benutzer, Admin)' : ''), user.id);
      await ownPlayer(env, user);
      return session(env, user);
    }
    if (!u || !same(u.hash, await hmac(env.PEPPER, u.salt + key)))
      await fail(req, env, 401, 'wrong', 'Name oder Passwort ist falsch.');
    await note(env, u, 'hat sich eingeloggt', u.id);
    return session(env, u);
  }

  if (path === '/api/google' && m === 'POST') {
    await guard(req, env);
    const b = await body();
    const p = await verifyGoogle(env, b.credential);
    const login = 'google:' + p.sub;
    let u = await env.DB.prepare('SELECT * FROM users WHERE login=?').bind(login).first();
    if (!u) {
      await checkInvite(req, env, b.invite);
      u = { id: rand(12), login, name: String(p.given_name || p.name || 'Spieler').slice(0, 30), admin: await firstUser(env), created: Date.now() };
      await env.DB.prepare('INSERT INTO users (id,login,name,created,admin) VALUES (?,?,?,?,?)').bind(u.id, login, u.name, u.created, u.admin).run();
      await note(env, u, 'hat sich mit Google registriert', u.id);
      await ownPlayer(env, u);
    } else await note(env, u, 'hat sich mit Google eingeloggt', u.id);
    return session(env, u);
  }

  // ab hier nur eingeloggt
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, '');
  const h = await sha(token);
  const me = token && await env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').bind(h, Date.now()).first();
  if (!me) throw new Err(401, 'auth', 'Bitte neu einloggen.');
  const adminOnly = () => { if (!me.admin) throw new Err(403, 'forbidden', 'Nur für Admins.'); };

  // eigenes Profil
  if (path === '/api/me' && m === 'GET') return pub(me);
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
    if (ch.length) await note(env, me, ch.join(', '), me.id);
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
        me.login === SHARED && plainOk(b.plain) ? await sealPw(env, b.plain) : null, me.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(me.id, h),
    ]);
    await note(env, me, 'hat das eigene Passwort geändert', me.id);
    return { ok: true };
  }

  // Benutzerverwaltung (nur Admins)
  if (path === '/api/users' && m === 'GET') {
    adminOnly();
    return (await env.DB.prepare('SELECT * FROM users ORDER BY created').all()).results.map(pub);
  }
  // Admin setzt ein neues Passwort (Schlüssel wird im Browser aus Login-Name + Passwort abgeleitet)
  const upw = path.match(/^\/api\/users\/([a-f0-9]{1,40})\/password$/);
  if (upw && m === 'GET') {
    adminOnly();
    const u = await env.DB.prepare('SELECT login, pw_enc FROM users WHERE id=?').bind(upw[1]).first();
    if (!u || u.login !== SHARED) throw new Err(403, 'forbidden', 'Passwörter werden nur beim gemeinsamen Konto angezeigt.');
    if (!u.pw_enc) throw new Err(404, 'not_found', 'Noch kein Passwort hinterlegt. Bitte einmal neu setzen.');
    await note(env, me, 'hat das Passwort des gemeinsamen Kontos angezeigt', upw[1]);
    return { password: await openPw(env, u.pw_enc) };
  }
  if (upw && m === 'POST') {
    adminOnly();
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(upw[1]).first();
    if (!u) throw new Err(404, 'not_found', 'Benutzer gibt es nicht.');
    if (!String(u.login).startsWith('pw:')) throw new Err(400, 'invalid', 'Google-Konten haben kein Passwort.');
    const b = await body();
    if (!/^[0-9a-f]{64}$/.test(String(b.key))) throw new Err(400, 'invalid', 'Ungültige Daten.');
    const salt = rand(16);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt=?, hash=?, pw_enc=? WHERE id=?').bind(salt, await hmac(env.PEPPER, salt + b.key),
        u.login === SHARED && plainOk(b.plain) ? await sealPw(env, b.plain) : null, u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').bind(u.id, h),
    ]);
    await note(env, me, `hat das Passwort von ${u.name} neu gesetzt`, u.id);
    return { ok: true };
  }
  const ux = path.match(/^\/api\/users\/([a-f0-9]{1,40})$/);
  if (ux && (m === 'PUT' || m === 'DELETE')) {
    adminOnly();
    const u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(ux[1]).first();
    if (!u) throw new Err(404, 'not_found', 'Benutzer gibt es nicht.');
    if (m === 'DELETE') {
      if (u.id === me.id) throw new Err(400, 'self', 'Du kannst dich nicht selbst löschen.');
      if (u.login === OWNER) throw new Err(400, 'owner', 'Dieses Konto kann nicht gelöscht werden.');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id),
        env.DB.prepare('DELETE FROM users WHERE id=?').bind(u.id),
      ]);
      await note(env, me, `hat den Benutzer ${u.name} gelöscht`, u.id);
      return { ok: true };
    }
    const b = await body();
    const name = b.name === undefined ? u.name : nameOk(b.name);
    let photo = b.photo === undefined ? (u.photo || '') : photoOk(b.photo);
    const admin = b.admin === undefined ? u.admin : (b.admin ? 1 : 0);
    if (u.login === OWNER && !admin) throw new Err(400, 'owner', 'Dieses Konto bleibt immer Admin.');
    if (u.id === me.id && !admin) throw new Err(400, 'self', 'Du kannst dir die Admin-Rechte nicht selbst entziehen.');
    if (u.login === SHARED && admin) throw new Err(400, 'shared', 'Das gemeinsame Konto kann nicht Admin sein.');
    const player = b.player === undefined ? (u.player_id || '') : String(b.player || '');
    if (!/^[a-z0-9]{0,40}$/.test(player)) throw new Err(400, 'invalid', 'Ungültiger Spieler.');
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
    if (ch.length) await note(env, me, `Benutzer ${u.name}: ${ch.join(', ')}`, u.id);
    return pub({ ...u, name, photo, admin, player_id: player });
  }

  if (path === '/api/logout' && m === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token=?').bind(h).run();
    return { ok: true };
  }
  if (path === '/api/log' && m === 'GET') {
    adminOnly();
    return (await env.DB.prepare('SELECT t, uid, who, ref, txt FROM log ORDER BY id DESC LIMIT 500').all()).results;
  }
  if (path === '/api/data' && m === 'GET') {
    const read = async t => (await env.DB.prepare(`SELECT id, data FROM ${t}`).all()).results.map(r => ({ id: r.id, data: JSON.parse(r.data) }));
    return { players: await read('players'), matches: await read('matches') };
  }
  const x = path.match(/^\/api\/(players|matches)\/([a-z0-9]{1,40})$/);
  if (x && m === 'PUT') {
    const d = clean(x[1], await body());
    let upsert = `INSERT INTO ${x[1]} VALUES (?1,?2) ON CONFLICT(id) DO UPDATE SET data=?2`;
    const old = await env.DB.prepare(`SELECT data FROM ${x[1]} WHERE id=?`).bind(x[2]).first();
    const o = old ? JSON.parse(old.data) : null;
    if (!me.admin) {
      // Statistik anpassen (Spiele/Siege, auf 0 setzen) und gespeicherte Spiele ändern dürfen nur Admins
      if (x[1] === 'players') { d.adj = o?.adj || {}; d.since = +o?.since || 0; }
      else upsert = `INSERT INTO matches VALUES (?1,?2) ON CONFLICT(id) DO NOTHING`;
    }
    await env.DB.batch([
      env.DB.prepare(upsert).bind(x[2], JSON.stringify(d)),
      ...(x[1] === 'players' ? [env.DB.prepare('UPDATE users SET photo=? WHERE player_id=?').bind(d.photo || null, x[2])] : []),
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
      if (ch.length) await note(env, me, `Spieler ${d.name}: ${ch.join(', ')}`, x[2]);
    } else if (!o) await note(env, me, `hat ein Spiel gespeichert: «game:${d.game}»`, x[2]);
    else if (me.admin && JSON.stringify(d) !== JSON.stringify(o)) await note(env, me, `hat ein gespeichertes Spiel geändert: «game:${d.game}»`, x[2]);
    return { ok: true };
  }
  if (x && m === 'DELETE') {
    adminOnly();
    const old = await env.DB.prepare(`SELECT data FROM ${x[1]} WHERE id=?`).bind(x[2]).first();
    if (old) {
      const o = JSON.parse(old.data);
      await note(env, me, x[1] === 'players' ? `hat den Spieler ${o.name} gelöscht` : `hat ein gespeichertes Spiel gelöscht: «game:${o.game}» vom ${new Date(o.t).toLocaleDateString('de-CH')}`, x[2]);
    }
    await env.DB.prepare(`DELETE FROM ${x[1]} WHERE id=?`).bind(x[2]).run();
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
