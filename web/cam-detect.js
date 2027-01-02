// Treffererkennung fürs Smartphone (web/cam.html). Reine Bildrechnung ohne Anzeige und ohne Netz, damit sie sich testen lässt.
// Prinzip: Bild vor dem Wurf mit dem Bild nach dem Wurf vergleichen, im Unterschied den Pfeil und seine Spitze suchen,
// die Spitze mit der Kalibrierung (Homographie Scheibe ↔ Bild) in Millimeter auf der Scheibe umrechnen.
// Koordinaten auf der Scheibe: mm, Mitte 0/0, x nach rechts, y nach unten, die 20 liegt bei y = -170.
(function (root) {
'use strict';
const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const RING = { db: 6.35, sb: 15.9, ti: 99, to: 107, di: 162, da: 170 }, SEG = Math.PI / 10;

/* ---------- Scheibe ---------- */
function score(x, y) {
  const r = Math.hypot(x, y);
  if (r <= RING.db) return { n: 25, m: 2, r: 'D' };
  if (r <= RING.sb) return { n: 25, m: 1, r: 'out' };
  if (r > RING.da) return { n: 0, m: 0, r: 'miss' };
  const n = ORDER[((Math.round(Math.atan2(x, -y) / SEG) % 20) + 20) % 20];
  return r < RING.ti ? { n, m: 1, r: 'in' } : r <= RING.to ? { n, m: 3, r: 'T' } : r < RING.di ? { n, m: 1, r: 'out' } : { n, m: 2, r: 'D' };
}
// Abstand zum nächsten Draht, der den Wert ändert (mm)
function wireDist(x, y) {
  const r = Math.hypot(x, y);
  let d = Math.min(...Object.values(RING).map(q => Math.abs(r - q)));
  if (r > RING.sb && r < RING.da + 4) { const a = Math.atan2(x, -y) / SEG; d = Math.min(d, r * Math.sin((0.5 - Math.abs(a - Math.round(a))) * SEG)); }
  return d;
}

/* ---------- Mathematik ---------- */
function solve(A, b) { // Gauss mit Pivot
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = 0; i < n; i++) if (i !== c) { const f = M[i][c] / M[c][c]; if (f) for (let j = c; j <= n; j++) M[i][j] -= f * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const mul = (A, B) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return o; };
const T3 = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
function inv(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / D);
}
const norm = H => H.map(v => v / H[8]);
const ap = (H, x, y) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
// Homographie aus Punktpaaren [[x,y],[u,v]] (Scheibe → Bild)
function fromPoints(P) {
  const s = Math.max(...P.map(([, q]) => Math.max(Math.abs(q[0]), Math.abs(q[1])))) || 1, N = Array.from({ length: 8 }, () => new Array(8).fill(0)), b = new Array(8).fill(0);
  for (const [[x0, y0], [u0, v0]] of P) {
    const x = x0 / 170, y = y0 / 170, u = u0 / s, v = v0 / s;
    for (const [r, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]])
      for (let i = 0; i < 8; i++) { b[i] += r[i] * t; for (let j = 0; j < 8; j++) N[i][j] += r[i] * r[j]; }
  }
  const h = solve(N, b); if (!h) return null;
  return norm(mul(mul([s, 0, 0, 0, s, 0, 0, 0, 1], [...h, 1]), [1 / 170, 0, 0, 0, 1 / 170, 0, 0, 0, 1]));
}
// Die vier Punkte zum Antippen: Aussenkante des Double-Rings in der Mitte von 20, 6, 3 und 11
const CAL = [[0, -170], [170, 0], [0, 170], [-170, 0]];

/* ---------- Kalibrieren ---------- */
const classify = (r, g, b) => { const mx = Math.max(r, g, b); return mx < 38 ? 0 : r > 1.55 * g && r > 1.45 * b ? 1 : g > 1.22 * r && g > 1.04 * b ? 2 : 0; };
function balance(img) { // Farbstich des Lichts grob ausgleichen
  const d = img.data, s = [0, 0, 0]; let n = 0;
  for (let i = 0; i < d.length; i += 28) { const m = Math.max(d[i], d[i + 1], d[i + 2]); if (m > 60 && m < 250 && m - Math.min(d[i], d[i + 1], d[i + 2]) < .45 * m) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; n++; } }
  if (n < 50) return [1, 1, 1];
  const a = (s[0] + s[1] + s[2]) / 3; return s.map(v => Math.min(1.5, Math.max(.67, a / v)));
}
function shrink(img, max) {
  const k = Math.max(1, Math.ceil(Math.max(img.width, img.height) / max)); if (k === 1) return { img, k };
  const w = Math.floor(img.width / k), h = Math.floor(img.height / k), o = new Uint8ClampedArray(w * h * 4), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const p = ((y * k + j) * img.width + x * k + i) * 4; r += d[p]; g += d[p + 1]; b += d[p + 2]; }
    const q = (y * w + x) * 4, n = k * k; o[q] = r / n; o[q + 1] = g / n; o[q + 2] = b / n; o[q + 3] = 255;
  }
  return { img: { data: o, width: w, height: h }, k };
}
function components(mask, w, h) { // 8er-Nachbarschaft
  const lab = new Int32Array(w * h), st = new Int32Array(w * h), out = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || lab[s]) continue;
    const id = out.length + 1, c = { id, n: 0, x0: w, x1: 0, y0: h, y1: 0 }; let sp = 0; st[sp++] = s; lab[s] = id;
    while (sp) {
      const p = st[--sp], x = p % w, y = (p / w) | 0; c.n++;
      if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = Y * w + X; if (mask[q] && !lab[q]) { lab[q] = id; st[sp++] = q; } }
    }
    out.push(c);
  }
  return { lab, list: out };
}
function dilate(m, w, h) {
  const o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1) && !v; j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) if (m[j * w + i]) { v = 1; break; } o[y * w + x] = v; }
  return o;
}
// Scheibe ohne Hilfe finden: rot-grüner Double-Ring → Ellipse, Bull → Mitte, Farbmuster → Drehung
function findBoard(full) {
  const { img, k } = shrink(full, 520), w = img.width, h = img.height, d = img.data, wb = balance(img), cl = new Uint8Array(w * h);
  for (let i = 0; i < cl.length; i++) cl[i] = classify(d[i * 4] * wb[0], d[i * 4 + 1] * wb[1], d[i * 4 + 2] * wb[2]);
  const { lab, list } = components(dilate(cl, w, h), w, h);
  const big = list.filter(c => c.x1 - c.x0 > w * .15 && c.y1 - c.y0 > h * .15).sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
  for (const c of big.slice(0, 3)) {
    const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2, far = {};
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) { const p = y * w + x; if (lab[p] !== c.id || !cl[p]) continue; const a = Math.floor((Math.atan2(y - cy, x - cx) / Math.PI + 1) * 60), r = Math.hypot(x - cx, y - cy); if (!far[a] || r > far[a][0]) far[a] = [r, x, y]; }
    let pts = Object.values(far); if (pts.length < 70) continue;
    const S = Math.max(w, h) / 2; let q = null;
    for (let it = 0; it < 5; it++) { // Kegelschnitt ax²+bxy+cy²+dx+ey=1, Ausreisser weg
      const N = Array.from({ length: 5 }, () => new Array(5).fill(0)), b = new Array(5).fill(0);
      for (const [, x, y] of pts) { const X = (x - cx) / S, Y = (y - cy) / S, r = [X * X, X * Y, Y * Y, X, Y]; for (let i = 0; i < 5; i++) { b[i] += r[i]; for (let j = 0; j < 5; j++) N[i][j] += r[i] * r[j]; } }
      q = solve(N, b); if (!q) break;
      const e = pts.map(([, x, y]) => { const X = (x - cx) / S, Y = (y - cy) / S; return Math.abs(Math.sqrt(Math.max(0, q[0] * X * X + q[1] * X * Y + q[2] * Y * Y + q[3] * X + q[4] * Y)) - 1); });
      const med = [...e].sort((a, b) => a - b)[e.length >> 1], keep = pts.filter((_, i) => e[i] < Math.max(.012, med * 2.5)); if (keep.length < 50 || keep.length === pts.length) break; pts = keep;
    }
    if (!q || 4 * q[0] * q[2] - q[1] * q[1] <= 0) continue;
    const To = [1 / S, 0, -cx / S, 0, 1 / S, -cy / S, 0, 0, 1], C = mul(mul(T3(To), [q[0], q[1] / 2, q[3] / 2, q[1] / 2, q[2], q[4] / 2, q[3] / 2, q[4] / 2, -1]), To);
    // Bull: kleiner rot-grüner Fleck nahe der Ellipsenmitte
    const D = 4 * q[0] * q[2] - q[1] * q[1], ex = cx + S * (q[1] * q[4] - 2 * q[2] * q[3]) / D, ey = cy + S * (q[1] * q[3] - 2 * q[0] * q[4]) / D, rad = Math.min(c.x1 - c.x0, c.y1 - c.y0) / 2;
    let bx = ex, by = ey;
    for (let it = 0; it < 4; it++) { let n = 0, sx = 0, sy = 0; const R = rad * (it ? .15 : .24); for (let y = Math.max(0, Math.floor(by - R)); y < Math.min(h, by + R); y++) for (let x = Math.max(0, Math.floor(bx - R)); x < Math.min(w, bx + R); x++) if (cl[y * w + x] && Math.hypot(x - bx, y - by) < R) { n++; sx += x; sy += y; } if (n > 4) { bx = sx / n; by = sy / n; } }
    for (const ctr of [[bx, by], [ex, ey]]) {
      const l = [0, 3, 6].map(i => C[i] * ctr[0] + C[i + 1] * ctr[1] + C[i + 2]), P = [1, 0, 0, 0, 1, 0, l[0] / l[2], l[1] / l[2], 1], Pi = inv(P), C2 = mul(mul(T3(Pi), C), Pi), o = ap(P, ctr[0], ctr[1]);
      // C2: Ellipse mit Mitte o. Quadratische Form auf den Kreis r=170 bringen
      const F = C2[0] * o[0] * o[0] + 2 * C2[1] * o[0] * o[1] + C2[4] * o[1] * o[1] + 2 * C2[2] * o[0] + 2 * C2[5] * o[1] + C2[8], a = -C2[0] / F, b = -C2[1] / F, e = -C2[4] / F;
      if (!(a > 0 && a * e - b * b > 0)) continue;
      const L11 = Math.sqrt(a), L21 = b / L11, L22 = Math.sqrt(e - L21 * L21), M = [170 * L11, 170 * L21, 0, 0, 170 * L22, 0, 0, 0, 1], Hi = mul(mul(M, [1, 0, -o[0], 0, 1, -o[1], 0, 0, 1]), P);
      const up = ap(Hi, ctr[0], ctr[1] - rad * .3), a0 = Math.atan2(up[0], -up[1]); let best = null;
      for (let t = -18; t <= 18; t++) {
        const A = a0 + t * Math.PI / 180, H0 = inv(mul([Math.cos(A), Math.sin(A), 0, -Math.sin(A), Math.cos(A), 0, 0, 0, 1], Hi)), s = pattern(img, H0, wb);
        if (!best || s > best.s) best = { s, H: H0 };
      }
      if (best.s < .35) continue;
      const H1 = norm(mul([k, 0, (k - 1) / 2, 0, k, (k - 1) / 2, 0, 0, 1], best.H)), f = refine(full, H1);
      if (f.ok) return f;
    }
  }
  return null;
}
// Wie gut passt das rot-grüne Muster (1 = perfekt)
function pattern(img, H, wb) {
  let s = 0, n = 0;
  for (let i = 0; i < 20; i++) for (const r of [103, 166]) for (const o of [-.3, 0, .3]) {
    const a = (i + o) * SEG, [x, y] = ap(H, r * Math.sin(a), -r * Math.cos(a)), X = Math.round(x), Y = Math.round(y); n++;
    if (X < 0 || Y < 0 || X >= img.width || Y >= img.height) continue;
    const p = (Y * img.width + X) * 4, k = classify(img.data[p] * wb[0], img.data[p + 1] * wb[1], img.data[p + 2] * wb[2]); if (k) s += k === (i % 2 ? 2 : 1) ? 1 : -1;
  }
  return s / n;
}
function bil(img, x, y, o) {
  const w = img.width; if (x < 0 || y < 0 || x >= w - 1 || y >= img.height - 1) return false;
  const X = x | 0, Y = y | 0, a = x - X, b = y - Y, p = (Y * w + X) * 4, q = p + w * 4, d = img.data;
  for (let c = 0; c < 3; c++) o[c] = (d[p + c] * (1 - a) + d[p + 4 + c] * a) * (1 - b) + (d[q + c] * (1 - a) + d[q + 4 + c] * a) * b;
  return true;
}
// Linien auf die Drähte einrasten: an vielen Stellen quer zum Rand die stärkste Kante suchen und die Kalibrierung danach richten
function refine(img, H) {
  const S = [];
  for (const r of [RING.ti, RING.to, RING.di, RING.da]) for (let i = 0; i < 20; i++) for (const o of [-.34, -.17, 0, .17, .34]) { const a = (i + o) * SEG; S.push([r * Math.sin(a), -r * Math.cos(a), Math.sin(a), -Math.cos(a)]); }
  for (let i = 0; i < 20; i++) for (const r of [30, 42, 54, 66, 78, 90, 114, 124, 134, 144, 154]) { const a = (i + .5) * SEG; S.push([r * Math.sin(a), -r * Math.cos(a), Math.cos(a), Math.sin(a)]); }
  let res = null; const o = [0, 0, 0];
  for (const R of [9, 9, 6, 6, 4, 3, 3]) {
    const st = .5, n = Math.round((R + 3) / st), obs = [];
    for (const [x, y, nx, ny] of S) {
      const pr = []; let ok = true;
      for (let i = -n; i <= n && ok; i++) { const [u, v] = ap(H, x + nx * i * st, y + ny * i * st); ok = bil(img, u, v, o); pr.push(o[0], o[1], o[2]); }
      if (!ok) continue;
      const cum = [[0], [0], [0]]; for (let i = 0; i <= 2 * n; i++) for (let c = 0; c < 3; c++) cum[c].push(cum[c][i] + pr[i * 3 + c]);
      const m = (c, a, b) => (cum[c][b] - cum[c][a]) / (b - a), E = []; let bi = -1;
      for (let i = 6; i <= 2 * n - 6; i++) { let e = 0; for (let c = 0; c < 3; c++) e += Math.abs(m(c, i - 5, i) - m(c, i + 1, i + 6)); E[i] = e; if (bi < 0 || e > E[bi]) bi = i; }
      if (E[bi] < 30) continue;
      let t = bi; const a = E[bi - 1], b = E[bi + 1]; if (a != null && b != null) { const q = a - 2 * E[bi] + b; if (q < 0) t += Math.max(-.5, Math.min(.5, (a - b) / (2 * q))); }
      if (bi <= 6 || bi >= 2 * n - 6) continue;
      obs.push([x / 170, y / 170, nx, ny, (t - n) * st]);
    }
    if (obs.length < 150) return { H, rms: 99, q: 0, ok: false };
    let D = new Array(8).fill(0), sg = R;
    for (let it = 0; it < 6; it++) {
      const N = Array.from({ length: 8 }, (_, i) => { const r = new Array(8).fill(0); r[i] = 1e-6; return r; }), b = new Array(8).fill(0), E = [];
      for (const [x, y, nx, ny, t] of obs) {
        const r = [nx * x, nx * y, nx, ny * x, ny * y, ny, -(nx * x + ny * y) * x, -(nx * x + ny * y) * y]; let p = 0; for (let i = 0; i < 8; i++) p += r[i] * D[i];
        const e = t - p; E.push(Math.abs(e)); if (Math.abs(e) > 2.5 * sg) continue; const wt = (1 - (e / (2.5 * sg)) ** 2) ** 2;
        for (let i = 0; i < 8; i++) { b[i] += wt * r[i] * t; for (let j = 0; j < 8; j++) N[i][j] += wt * r[i] * r[j]; }
      }
      const s = solve(N, b); if (!s) break; D = s; E.sort((a, b) => a - b); sg = Math.max(.35, E[E.length >> 1] * 1.48);
      res = { rms: +(E[E.length >> 1] * 1.48).toFixed(2), q: E.filter(e => e < 1.5).length / S.length };
    }
    const k = 1 / 170; H = norm(mul(H, [1 + D[0] * k, D[1] * k, D[2], D[3] * k, 1 + D[4] * k, D[5], D[6] * k * k, D[7] * k * k, 1]));
  }
  return { H, ...res, ok: res.rms < 1.6 && res.q > .45 };
}
// Ganze Kalibrierung um so viele Felder drehen (das Farbmuster wiederholt sich alle zwei Felder)
function turn(H, k) { const a = k * SEG, c = Math.cos(a), s = Math.sin(a); return norm(mul(H, [c, -s, 0, s, c, 0, 0, 0, 1])); }

// Lage der Kamera aus der Kalibrierung: wohin zeigt im Bild, was aus der Scheibe herausragt
function pose(H, w, h) {
  const K = [1, 0, -w / 2, 0, 1, -h / 2, 0, 0, 1], G = mul(K, H), L = Math.max(w, h), den = G[6] * G[7];
  let f = Math.abs(den) > 1e-9 ? Math.sqrt(Math.max(0, -(G[0] * G[1] + G[3] * G[4]) / den)) : 0;
  const d2 = G[6] ** 2 - G[7] ** 2, f2 = Math.abs(d2) > 1e-9 ? Math.sqrt(Math.max(0, -(G[0] ** 2 + G[3] ** 2 - G[1] ** 2 - G[4] ** 2) / d2)) : 0, ok = v => v > .5 * L && v < 3 * L;
  f = Math.abs(d2) > Math.abs(den) ? (ok(f2) ? f2 : ok(f) ? f : .85 * L) : (ok(f) ? f : ok(f2) ? f2 : .85 * L);
  const a = [G[0] / f, G[3] / f, G[6]], b = [G[1] / f, G[4] / f, G[7]], t = [G[2] / f, G[5] / f, G[8]], s = 2 / (Math.hypot(...a) + Math.hypot(...b)), A = a.map(v => v * s), B = b.map(v => v * s), t3 = t.map(v => v * s);
  const n = [A[2] * B[1] - A[1] * B[2], A[0] * B[2] - A[2] * B[0], A[1] * B[0] - A[0] * B[1]]; // zeigt aus der Scheibe heraus zum Spieler
  const proj = (x, y, z) => { const q = [0, 1, 2].map(i => A[i] * x + B[i] * y + n[i] * z + t3[i]); return [f * q[0] / q[2] + w / 2, f * q[1] / q[2] + h / 2]; };
  return { f, proj, tilt: Math.acos(Math.min(1, Math.abs((n[0] * t3[0] + n[1] * t3[1] + n[2] * t3[2]) / Math.hypot(...t3)))) * 180 / Math.PI };
}

/* ---------- Erkennung ---------- */
const B = 8; // Blockgrösse für die schnelle Bewegungsprüfung
class Detector {
  // w,h: Grösse des Bildausschnitts, H: Scheibe → Ausschnitt, sens: 0.6 (träge) bis 1.6 (empfindlich)
  constructor({ w, h, H, sens = 1, fw, fh, ox = 0, oy = 0, sc = 1 }) {
    Object.assign(this, { w, h, H, Hi: inv(H), sens, tl: [] });
    // Kameralage im ganzen Bild rechnen (Bildmitte = optische Achse), dann auf den Ausschnitt umlegen
    const ps = pose(mul([1 / sc, 0, ox, 0, 1 / sc, oy, 0, 0, 1], H), fw || w, fh || h);
    this.tilt = ps.tilt; this.proj = (x, y, z) => { const p = ps.proj(x, y, z); return [(p[0] - ox) * sc, (p[1] - oy) * sc]; };
    const a = ap(H, -60, 0), b = ap(H, 60, 0), c = ap(H, 0, -60), d = ap(H, 0, 60);
    this.ppm = Math.sqrt(Math.abs((b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]))) / 120; // Pixel pro mm
    this.bw = Math.ceil(w / B); this.bh = Math.ceil(h / B); this.on = new Uint8Array(this.bw * this.bh); let n = 0;
    for (let y = 0; y < this.bh; y++) for (let x = 0; x < this.bw; x++) { const p = ap(this.Hi, x * B + B / 2, y * B + B / 2); if (Math.hypot(...p) < 185) { this.on[y * this.bw + x] = 1; n++; } }
    this.nOn = n; this.reset();
  }
  reset() { this.ref = null; this.env = null; this.darts = []; this.prev = null; this.still = 0; this.acc = null; this.hand = false; this.moveT = 0; this.bigN = 0; this.badT = 0; this.state = 'lernen'; this.look = null; }
  blocks(d) {
    const { w, h, bw, bh } = this, o = new Float32Array(bw * bh * 3), c = new Uint16Array(bw * bh), lo = new Uint8Array(bw * bh).fill(255), hi = new Uint8Array(bw * bh);
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const b = (y >> 3) * bw + (x >> 3), p = (y * w + x) * 4, g = d[p + 1]; o[b * 3] += d[p]; o[b * 3 + 1] += g; o[b * 3 + 2] += d[p + 2]; c[b]++; if (g < lo[b]) lo[b] = g; if (g > hi[b]) hi[b] = g; }
    for (let i = 0; i < c.length; i++) { o[i * 3] /= c[i]; o[i * 3 + 1] /= c[i]; o[i * 3 + 2] /= c[i]; }
    o.edge = new Uint8Array(c.length); for (let i = 0; i < c.length; i++) o.edge[i] = hi[i] - lo[i]; // Kanten im Block: dort macht kleinstes Wackeln viel aus
    return o;
  }
  // Helligkeit von a gegenüber b: je Farbe fürs ganze Bild (Belichtungsautomatik), dazu je Zeile und Spalte (flackerndes LED-Licht gibt Streifen)
  gain(a, b) {
    const { bw, bh } = this, med = r => { r.sort((x, y) => x - y); return r[r.length >> 1]; }, lim = (v, k) => Math.min(k, Math.max(1 / k, v));
    const g = [0, 1, 2].map(c => { const r = []; for (let i = c; i < a.length; i += 3) if (b[i] > 20 && a[i] > 12 && a[i] < 245 && b[i] < 245) r.push(a[i] / b[i]); return r.length < 30 ? 1 : lim(med(r), 2); });
    const q = new Float32Array(bw * bh); for (let i = 0; i < q.length; i++) { const u = a[i * 3] + a[i * 3 + 1] + a[i * 3 + 2], v = b[i * 3] * g[0] + b[i * 3 + 1] * g[1] + b[i * 3 + 2] * g[2]; q[i] = v > 90 && u > 50 && u < 735 && v < 735 ? u / v : 0; }
    g.row = new Float32Array(bh).fill(1); g.col = new Float32Array(bw).fill(1);
    for (let y = 0; y < bh; y++) { const r = []; for (let x = 0; x < bw; x++) if (q[y * bw + x]) r.push(q[y * bw + x]); if (r.length > 12) g.row[y] = lim(med(r), 1.3); }
    for (let x = 0; x < bw; x++) { const r = []; for (let y = 0; y < bh; y++) if (q[y * bw + x]) r.push(q[y * bw + x] / g.row[y]); if (r.length > 12) g.col[x] = lim(med(r), 1.3); }
    return g;
  }
  // Wie viele Blöcke sind anders? Die Schwelle steigt mit dem Rauschen des Bildes und an Kanten
  changed(a, b, g, th, soft = .16) {
    const { bw } = this, N = a.length / 3, d = new Float32Array(N), s = [];
    for (let i = 0; i < N; i++) { const k = g.row[(i / bw) | 0] * g.col[i % bw], j = i * 3; d[i] = Math.max(Math.abs(a[j] - b[j] * g[0] * k), Math.abs(a[j + 1] - b[j + 1] * g[1] * k), Math.abs(a[j + 2] - b[j + 2] * g[2] * k)); if (i % 3 === 0) s.push(d[i]); }
    s.sort((x, y) => x - y); const T = Math.max(th, Math.min(th + 16, 4.5 * s[s.length >> 1])); let n = 0, on = 0;
    for (let i = 0; i < N; i++) if (d[i] > T + soft * Math.max(a.edge[i], b.edge[i])) { n++; if (this.on[i]) on++; }
    return [n, on / this.nOn];
  }
  // Ganzes Bild leicht verschoben (Stativ gibt nach, Fokus atmet)? Verschiebung in Pixeln gegenüber dem Vergleichsbild
  shift(cur) {
    const { w, h } = this, r = this.ref.d; let sx = 0, sy = 0;
    for (let it = 0; it < 4; it++) {
      let a = 0, b = 0, c = 0, e = 0, f = 0;
      for (let y = 8; y < h - 8; y += 3) for (let x = 8; x < w - 8; x += 3) {
        const p = (y * w + x) * 4 + 1, gx = (r[p + 4] - r[p - 4]) / 2, gy = (r[p + w * 4] - r[p - w * 4]) / 2; if (gx * gx + gy * gy < 200) continue;
        const X = x + sx, Y = y + sy, xi = Math.floor(X), yi = Math.floor(Y), u = X - xi, v = Y - yi, q = (yi * w + xi) * 4 + 1, val = (cur[q] * (1 - u) + cur[q + 4] * u) * (1 - v) + (cur[q + w * 4] * (1 - u) + cur[q + w * 4 + 4] * u) * v, t = val - r[p];
        if (Math.abs(t) > 70) continue; a += gx * gx; b += gx * gy; c += gy * gy; e += gx * t; f += gy * t;
      }
      const D = a * c - b * b; if (D < 1) break; const dx = (c * e - b * f) / D, dy = (a * f - b * e) / D; sx -= dx; sy -= dy; if (Math.hypot(sx, sy) > 5) return [0, 0]; if (Math.hypot(dx, dy) < .03) break;
    }
    return [sx, sy];
  }
  move(cur, [sx, sy]) {
    const { w, h } = this, o = new Uint8ClampedArray(cur.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const X = Math.min(w - 1.01, Math.max(0, x + sx)), Y = Math.min(h - 1.01, Math.max(0, y + sy)), xi = X | 0, yi = Y | 0, u = X - xi, v = Y - yi, q = (yi * w + xi) * 4, p = (y * w + x) * 4; for (let c = 0; c < 3; c++) o[p + c] = (cur[q + c] * (1 - u) + cur[q + c + 4] * u) * (1 - v) + (cur[q + c + w * 4] * (1 - u) + cur[q + c + w * 4 + 4] * u) * v; o[p + 3] = 255; }
    return o;
  }
  setRef(img, bl) {
    const { w, h } = this, d = img; this.ref = { d: Uint8ClampedArray.from(d), bl };
    // Hüllkurve 3×3: kleine Verschiebungen (Vibration beim Einschlag) zählen nicht als Unterschied
    const lo = new Uint8Array(w * h * 3), hi = new Uint8Array(w * h * 3), tl = new Uint8Array(w * 3 * h), th = new Uint8Array(w * 3 * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = (y * w + x) * 3, p = (y * w + x) * 4, l = x ? p - 4 : p, r = x < w - 1 ? p + 4 : p; for (let c = 0; c < 3; c++) { const a = d[p + c], b = d[l + c], e = d[r + c]; tl[q + c] = Math.min(a, b, e); th[q + c] = Math.max(a, b, e); } }
    const s = w * 3; for (let i = 0; i < lo.length; i++) { const u = i >= s ? i - s : i, v = i < lo.length - s ? i + s : i; lo[i] = Math.min(tl[i], tl[u], tl[v]); hi[i] = Math.max(th[i], th[u], th[v]); }
    this.env = { lo, hi };
  }
  // Ein Bild der Kamera (RGBA des Ausschnitts), t in ms. Liefert Ereignisse: {type:'dart',…}, {type:'takeout'}
  frame(d, t) {
    const bl = this.blocks(d), ev = [];
    if (this.prev) {
      const [n] = this.changed(bl, this.prev, this.gain(bl, this.prev), 7, .28);
      if (n > Math.max(4, bl.length / 3 * .005)) { this.still = 0; this.acc = null; if (!this.moveT) this.moveT = t; } else this.still++;
    }
    this.prev = bl;
    if (this.ref) { // Hand vor der Scheibe?
      const [, f] = this.changed(bl, this.ref.bl, this.gain(bl, this.ref.bl), 14); this.cover = f;
      this.bigN = f > .2 ? this.bigN + 1 : 0;
      if (this.bigN >= 3 || this.still === 0 && this.moveT && t - this.moveT > 1100 && f > .03) this.hand = true;
    }
    if (this.still < 2) { this.state = this.ref ? 'bewegung' : 'lernen'; return ev; }
    this.moveT = 0;
    if (!this.acc) this.acc = { s: new Uint16Array(d.length), n: 0 }; // ruhige Bilder mitteln: weniger Rauschen
    if (this.acc.n < 4) { const s = this.acc.s; for (let i = 0; i < d.length; i++) s[i] += d[i]; this.acc.n++; if (this.acc.n < 4) return ev; } else if (this.state === 'bereit') { if (t - (this.refT || 0) < 2000) return ev; this.acc = null; return ev; } else if (t - (this.lookT || 0) < 500) return ev;
    let cur = new Uint8ClampedArray(d.length); const k = this.acc.n; for (let i = 0; i < d.length; i++) cur[i] = this.acc.s[i] / k;
    if (this.ref) { const m = this.shift(cur); if (Math.hypot(...m) > .15) cur = this.move(cur, m); }
    const cb = this.blocks(cur); this.lookT = t;
    if (!this.ref) { this.setRef(cur, cb); this.empty = cb; this.refT = t; this.state = 'bereit'; return ev; }
    const g = this.gain(cb, this.ref.bl);
    const [n, f] = this.changed(cb, this.ref.bl, g, 5);
    const learn = () => { this.setRef(cur, cb); if (!this.darts.length) this.empty = cb; this.refT = t; this.badT = 0; this.state = 'bereit'; };
    if (n < 8) { this.hand = false; learn(); return ev; }
    if (f > .33) { this.state = 'verdeckt'; if (!this.badT) this.badT = t; if (t - this.badT > 6000) this.state = 'pruefen'; return ev; }
    const D = this.diff(cur, g);
    // Pfeile gezogen? Jeder gezählte Pfeil muss an seinem Platz verschwunden sein
    if (this.darts.length) {
      const gone = this.darts.map(q => { let s = 0; for (const p of q.px) if (D.raw[p] > 14) s++; return s / q.px.length > .55; });
      if (gone.every(Boolean)) {
        // Erst wenn auch die Hand weg ist, sonst würde sie als leere Scheibe gemerkt (nach 4 s ohne Bewegung trotzdem)
        if (this.empty && this.changed(cb, this.empty, this.gain(cb, this.empty), 9)[1] > .04) { if (!this.badT) this.badT = t; if (t - this.badT < 4000) { this.hand = true; this.state = 'ziehen'; return ev; } }
        this.darts = []; this.hand = false; learn(); ev.push({ type: 'takeout' }); return ev; }
      if (gone.some(Boolean)) { // einzelner Pfeil herausgefallen oder gerade beim Ziehen: der Rest bleibt gezählt
        if (this.hand) { this.state = 'ziehen'; return ev; }
        this.darts = this.darts.filter((_, i) => !gone[i]); learn(); ev.push({ type: 'fell' }); return ev;
      }
    }
    if (this.hand) {
      // Nach einer Hand im Bild keine neuen Pfeile zählen. Ohne gezählte Pfeile gilt die Scheibe jetzt als leer
      if (!this.badT) this.badT = t;
      if (!this.darts.length && f < .25 && t - this.badT > 400 || this.darts.length && t - this.badT > 2500 && f < .05) { this.hand = false; learn(); } else this.state = 'ziehen';
      return ev;
    }
    const found = this.find(D); this.look = { ref: this.ref.d, cur, D: D.D, raw: D.raw, why: this.why };
    for (const q of found) { this.darts.push(q); ev.push({ type: 'dart', x: +q.x.toFixed(1), y: +q.y.toFixed(1), ...score(q.x, q.y), conf: q.conf, u: q.tip[0], v: q.tip[1] }); }
    if (found.length) { learn(); return ev; }
    // Nichts Pfeilartiges: einmal melden (mit Grund), kleine Reste (Licht, Loch in der Scheibe) ins Vergleichsbild übernehmen
    if (!this.badT) { this.badT = t; if (this.why && this.why.area > 120) ev.push({ type: 'unknown', ...this.why }); }
    if (t - this.badT > 1500) { if (f < .04) learn(); else this.state = 'pruefen'; }
    return ev;
  }
  diff(cur, g0) {
    const N = this.w * this.h, { lo, hi } = this.env, rf = this.ref.d, raw = new Uint8Array(N), D = new Uint8Array(N);
    const { w } = this, rows = smooth(g0.row, this.h), cols = smooth(g0.col, w), g = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      const p = i * 4, q = i * 3, k = rows[(i / w) | 0] * cols[i % w]; let m = 0; g[0] = g0[0] * k; g[1] = g0[1] * k; g[2] = g0[2] * k;
      for (let c = 0; c < 3; c++) { const v = cur[p + c], a = v - hi[q + c] * g[c], b = lo[q + c] * g[c] - v; if (a > m) m = a; if (b > m) m = b; }
      raw[i] = m; if (m < 6) { D[i] = 0; continue; }
      // Schatten: alle Farben gleichmässig dunkler. Zählt nicht als Pfeil
      const a = (cur[p] + 6) / (rf[p] * g[0] + 6), b = (cur[p + 1] + 6) / (rf[p + 1] * g[1] + 6), c = (cur[p + 2] + 6) / (rf[p + 2] * g[2] + 6), mx = Math.max(a, b, c), mn = Math.min(a, b, c);
      D[i] = mx < .96 && mn > .22 && mx - mn < .13 ? m * .2 : m;
    }
    return { raw, D };
  }
  // Vermutung «Pfeil steckt bei x/y, geneigt um yaw/pitch» am Unterschiedsbild prüfen: der Achse entlang muss etwas sein,
  // daneben und vor der Spitze nichts. 1 = perfekt
  rate(Q, [x, y, yaw, pitch]) {
    const { w, h, ppm } = this, tx = Math.tan(yaw), ty = -Math.tan(pitch), a = this.proj(x, y, 0), e = this.proj(x + tx * 108, y + ty * 108, 108), dx = e[0] - a[0], dy = e[1] - a[1], L = Math.hypot(dx, dy);
    if (L < 8) return { J: -1 };
    const ux = dx / L, uy = dy / L, at = (px, py) => { const X = Math.round(px), Y = Math.round(py); return X < 0 || Y < 0 || X >= w || Y >= h ? 0 : Math.min(1, Math.max(Q.D[Y * w + X], .5 * Q.raw[Y * w + X]) / 34); };
    let m1 = 0, m2 = 0, m3 = 0, n2 = 0; const N = 48, o = 7.5 * ppm;
    for (let i = 0; i < N; i++) { const z = 2 + i / N * 106, f = this.proj(x + tx * z, y + ty * z, z), v = at(f[0], f[1]); m1 += v; if (z < 74) { m2 += (at(f[0] - uy * o, f[1] + ux * o) + at(f[0] + uy * o, f[1] - ux * o)) / 2; n2++; } }
    for (let i = 3; i <= 12; i++) m3 += at(a[0] - ux * i * ppm, a[1] - uy * i * ppm);
    // Wie viel vom Unterschied erklärt dieser Pfeil? (verhindert, dass ein einzelner Flügel als ganzer Pfeil gilt)
    let cov = 0; const K = this.cloud, fl = L * 1.5; for (let i = 0; i < K.length; i += 2) { const qx = K[i] - a[0], qy = K[i + 1] - a[1], al = qx * ux + qy * uy, ac = Math.abs(-qx * uy + qy * ux); if (al > -3 * ppm && al < fl && ac < (al < .8 * L ? 6 : 25) * ppm) cov++; }
    cov = K.length ? cov / (K.length / 2) : 1;
    m1 /= N; m2 /= n2; m3 /= 10; return { J: .6 * (cov - 1) + m1 - .7 * m2 - .6 * m3 - .25 * (yaw / .3) ** 2 * .3 - .25 * ((pitch - .15) / .4) ** 2 * .3, m1 };
  }
  climb(Q, p) { let b = this.rate(Q, p).J; for (const s of [1, .5, .25, .12]) for (let go = 0; go < 12; go++) { let up = false; for (const [i, d] of [[0, 8], [1, 8], [2, .08], [3, .1]]) for (const g of [-1, 1]) { const q = p.slice(); q[i] += g * d * s; if (Math.abs(q[2]) > .4 || q[3] < -.25 || q[3] > .65) continue; const v = this.rate(Q, q).J; if (v > b + 1e-4) { b = v; p = q; up = true; } } if (!up) break; } return { p, J: b }; }
  find(Q) {
    const { w, h, ppm, Hi } = this, T = Math.max(13, 24 / this.sens), m = new Uint8Array(w * h);
    for (let i = 0; i < m.length; i++) m[i] = Q.D[i] > T ? 1 : 0;
    const { lab, list } = components(dilate(m, w, h), w, h), P = {}; for (let i = 0; i < m.length; i++) if (m[i]) (P[lab[i]] || (P[lab[i]] = [])).push(i);
    const C = Object.values(P).filter(c => c.length > 50 * ppm * ppm).sort((a, b) => b.length - a.length).slice(0, 5); this.why = { area: C.length ? Math.round(C.flat().length / ppm / ppm) : 0, J: 0 }; if (!C.length) return [];
    const all = C.flat(), st = Math.max(1, all.length / 260); this.cloud = []; for (let i = 0; i < all.length; i += st) { const q = all[i | 0]; this.cloud.push(q % w, (q / w) | 0); }
    const hyp = [], add = q => { if (Math.hypot(q[0], q[1]) < 260) hyp.push({ p: q, J: this.rate(Q, q).J }); };
    for (const c of C) {
      const L = line(c, w, Q.D);
      for (const yaw of [-.2, -.1, 0, .1, .2]) for (const pitch of [-.1, 0, .1, .2, .3, .42]) {
        // Fleck = Flight (Schwerpunkt 105 bis 140 mm vor der Scheibe), ganzer Pfeil (Schwerpunkt weiter vorne) …
        for (const z of [50, 75, 105, 122, 140]) { const q = this.lift(L.x, L.y, z); if (q) add([q[0] - Math.tan(yaw) * z, q[1] + Math.tan(pitch) * z, yaw, pitch]); }
        // … oder ein Ende des Flecks ist die Spitze
        for (const e of [L.a, L.b]) { const q = ap(Hi, L.x + e * L.ux, L.y + e * L.uy); add([q[0], q[1], yaw, pitch]); }
      }
    }
    hyp.sort((a, b) => b.J - a.J);
    let best = null; const seen = []; for (const q of hyp) { if (seen.some(o => Math.hypot(o[0] - q.p[0], o[1] - q.p[1]) < 10)) continue; seen.push(q.p); const r = this.climb(Q, q.p); if (!best || r.J > best.J) best = r; if (seen.length >= 8) break; }
    this.lastJ = best && best.J; if (best) this.why.J = +best.J.toFixed(2); if (!best || best.J < .12) return [];
    const q = this.tip(best, Q, m); return q ? [q] : [];
  }
  lift(u, v, z) { // Bildpunkt → Punkt z mm vor der Scheibe
    let [x, y] = ap(this.Hi, u, v); for (let i = 0; i < 6; i++) { const a = this.proj(x, y, z), b = ap(this.Hi, a[0], a[1]), c = ap(this.Hi, u, v); x += (c[0] - b[0]) * .8; y += (c[1] - b[1]) * .8; if (!(Math.abs(x) < 900 && Math.abs(y) < 900)) return null; } return [x, y];
  }
  tip({ p: [x0, y0, yaw, pitch], J }, Q, m) {
    const { w, h, ppm, Hi } = this, tx = Math.tan(yaw), ty = -Math.tan(pitch), at = z => this.proj(x0 + tx * z, y0 + ty * z, z), a = at(0), e = at(75), len = Math.hypot(e[0] - a[0], e[1] - a[1]), ux = (e[0] - a[0]) / len, uy = (e[1] - a[1]) / len;
    // Achse aus Barrel und Spitze genau nachmessen
    const S = []; for (let s = -2 * ppm; s < len; s++) { let n = 0, c = 0, lo = 99, hi = -99; for (let j = -Math.ceil(6 * ppm); j <= 6 * ppm; j++) { const X = Math.round(a[0] + s * ux - j * uy), Y = Math.round(a[1] + s * uy + j * ux); if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const v = Math.max(Q.D[Y * w + X], .5 * Q.raw[Y * w + X]); if (v > 8) { n += v; c += v * j; if (j < lo) lo = j; if (j > hi) hi = j; } } if (n > 40) S.push([s, c / n, hi - lo + 1]); }
    let k = 0, c0 = 0, sg = 2 * ppm;
    for (let it = 0; it < 12 && S.length > 8; it++) { let n = 0, sa = 0, sc = 0, aa = 0, ac = 0; const E = [];
      for (const [s, c, wd] of S) { const r = Math.abs(c - k * s - c0); E.push(r); const wt = 1 / (1 + (r / Math.max(.6, sg)) ** 2) / (1 + (wd / (8 * ppm)) ** 2); n += wt; sa += wt * s; sc += wt * c; aa += wt * s * s; ac += wt * s * c; }
      const dn = n * aa - sa * sa; if (dn < 1e-6) break; k = Math.max(-.25, Math.min(.25, (n * ac - sa * sc) / dn)); c0 = (sc - k * sa) / n; E.sort((p, q) => p - q); sg = E[E.length >> 1] * 1.5; }
    // Der Achse entlang nach vorne, solange noch etwas vom Pfeil zu sehen ist (auch schwach)
    const low = Math.max(7, 10 / this.sens), jm = Math.max(1, Math.round(1.1 * ppm)), see = (s, M = Q.raw) => { let b = 0; for (let j = -jm; j <= jm; j++) { const c = k * s + c0 + j, X = Math.round(a[0] + s * ux - c * uy), Y = Math.round(a[1] + s * uy + c * ux); if (X >= 0 && Y >= 0 && X < w && Y < h) b = Math.max(b, M[Y * w + X]); } return b; };
    const per = len / 75; let end = null, run = 0, last = 24 * per; // per: Pixel pro mm der Pfeilachse
    // Die Spitze kann über einem dunklen Feld kurz unsichtbar sein: Lücken bis 24 mm überbrücken, wenn danach wieder deutlich etwas kommt
    for (let s = 24 * per; s > -45 * ppm && last - s < Math.max(4, 24 * per); s -= .5) { if (see(s) > low) { if (++run >= (last - s > 4 * ppm ? 5 : 1)) { end = last = s; } } else run = 0; }
    const seen = end != null; if (!seen) end = 0;
    // Wo hört das dicke Barrel auf? Davor kommt nur noch die dünne Stahlspitze
    const wide = s => { let n = 0; for (let j = -6 * ppm; j <= 6 * ppm; j++) { const c = k * s + c0 + j, X = Math.round(a[0] + s * ux - c * uy), Y = Math.round(a[1] + s * uy + c * ux); if (X >= 0 && Y >= 0 && X < w && Y < h && Q.D[Y * w + X] > 16) n++; } return n > 4.4 * ppm + .5; };
    let sB = null; for (let s = 75 * per, r = 0; s > end - 1; s--) { if (wide(s)) { if (++r >= 4) sB = s; } else r = 0; }
    let blind = !seen; const usual = this.tl.length ? [...this.tl].sort((p, q) => p - q)[this.tl.length >> 1] : 15; // sichtbare Stahlspitze in mm, lernt mit
    if (sB != null && seen) { const t = (sB - end) / per; if (t > 6 && t < 34) { this.tl.push(t); if (this.tl.length > 15) this.tl.shift(); } else { // zu lang: dahinter liegt oft der Schatten in gleicher Richtung. Dann zählt nur, was sicher kein Schatten ist
      let eD = null; if (t > 34) for (let s = end, r = 0; s < sB && eD == null; s += .5) { r = see(s, Q.D) > 16 ? r + 1 : 0; if (r >= 5) eD = s - 2; }
      if (eD != null && (sB - eD) / per > .7 * usual) end = eD; else if (t < 6 || t > 34) { end = sB - usual * per; blind = true; } } } // Spitze unsichtbar: übliche Länge annehmen
    const c = k * end + c0, X = a[0] + end * ux - c * uy, Y = a[1] + end * uy + c * ux, [x, y] = ap(Hi, X, Y), R = Math.hypot(x, y); if (!(R < 260)) return null;
    const px = [], f = at(160), fl = Math.hypot(f[0] - a[0], f[1] - a[1]), B0 = 22 * ppm;
    for (let j = Math.max(0, Math.floor(Math.min(a[1], f[1]) - B0)); j < Math.min(h, Math.max(a[1], f[1]) + B0); j++) for (let i = Math.max(0, Math.floor(Math.min(a[0], f[0]) - B0)); i < Math.min(w, Math.max(a[0], f[0]) + B0); i++) { const q = j * w + i; if (!m[q]) continue; const dx = i - a[0], dy = j - a[1], al = dx * ux + dy * uy, ac = Math.abs(-dx * uy + dy * ux); if (al > -4 * ppm && al < fl && ac < (al < .6 * fl ? 6 : 24) * ppm) px.push(q); }
    if (px.length < 50 * ppm * ppm) return null;
    if (this.darts.some(q => { let n = 0; for (const o of px) if (q.set.has(o)) n++; return n / px.length > .6; })) return null; // nur ein steckender Pfeil, der sich bewegt hat
    const q = Math.min(J < .28 ? .55 : 1, .45 + J) * (blind ? .7 : sB == null ? .8 : 1), e2 = Math.min(1, wireDist(x, y) / 4);
    return { x, y, tip: [X, Y], dir: [ux, uy], px, set: new Set(px), conf: +(q * (.4 + .6 * (1 - (1 - e2) ** 2))).toFixed(2), J };
  }
}
// Blockwerte auf Pixel verteilen
function smooth(a, n) { const o = new Float32Array(n); for (let i = 0; i < n; i++) { const f = Math.min(a.length - 1, Math.max(0, (i - 3.5) / B)), k = Math.min(a.length - 2, f | 0); o[i] = a.length < 2 ? a[0] : a[k] + (a[k + 1] - a[k]) * (f - k); } return o; }
// Schwerpunkt, Hauptachse und Ausdehnung einer Pixelmenge
function line(px, w, D) {
  let n = 0, sx = 0, sy = 0; for (const p of px) { const v = D[p]; n += v; sx += v * (p % w); sy += v * (p / w | 0); }
  const x = sx / n, y = sy / n; let xx = 0, yy = 0, xy = 0; for (const p of px) { const v = D[p], a = p % w - x, b = (p / w | 0) - y; xx += v * a * a; yy += v * b * b; xy += v * a * b; }
  const t = .5 * Math.atan2(2 * xy, xx - yy), ux = Math.cos(t), uy = Math.sin(t), q = Math.hypot(xx - yy, 2 * xy), l1 = (xx + yy + q) / 2 / n, l2 = Math.max(.1, (xx + yy - q) / 2 / n); let a = 1e9, b = -1e9;
  for (const p of px) { const v = (p % w - x) * ux + ((p / w | 0) - y) * uy; if (v < a) a = v; if (v > b) b = v; }
  return { x, y, ux, uy, a, b, hl: (b - a) / 2, el: Math.sqrt(l1 / l2), sd: Math.sqrt(l2) };
}
// Ausschnitt rund um die Scheibe wählen (Rand für Pfeile, die über den Rand ragen), höchstens max Pixel breit
function crop(H, w, h, max = 860) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (let a = 0; a < 6.28; a += .1) { const [x, y] = ap(H, 205 * Math.cos(a), 205 * Math.sin(a)); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const mx = (x1 - x0) * .08, my = (y1 - y0) * .08; x0 = Math.max(0, Math.floor(x0 - mx)); y0 = Math.max(0, Math.floor(y0 - my)); x1 = Math.min(w, Math.ceil(x1 + mx)); y1 = Math.min(h, Math.ceil(y1 + my));
  const s = Math.min(1, max / Math.max(x1 - x0, y1 - y0)), W = Math.round((x1 - x0) * s), Hh = Math.round((y1 - y0) * s);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, W, Hh, s, H: norm(mul([s, 0, -x0 * s, 0, s, -y0 * s, 0, 0, 1], H)) };
}
const api = { ORDER, RING, CAL, score, wireDist, fromPoints, apply: ap, inv, mul, findBoard, refine, turn, pose, crop, Detector };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CamDetect = api;
})(typeof self !== 'undefined' ? self : this);
