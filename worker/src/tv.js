// TV-Anzeige: ein Raum pro Kopplungs-Code. Der TV (web/tv.html) hängt per WebSocket dran,
// das Tablet schickt den Spielstand per POST /api/tv/<code> (nur eingeloggt, siehe route()).
// Zahlen-Code: zeigt der TV an, das Tablet tippt ihn ein. «c» + 24 Hex: vergibt das Tablet beim Casten.
import { DurableObject } from 'cloudflare:workers';

export const TV_CODE = /^(\d{6}|c[0-9a-f]{24})$/;
export const TV_MAX = 1500000;
const IDLE = 12 * 3600e3, ALIVE = 50e3, PHOTOS = 40;

export class TvRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Lebenszeichen des TV beantworten, ohne den Raum aufzuwecken
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // TV verbindet sich. Der erste TV belegt den Code mit seinem Schlüssel, ein anderer bekommt 4409 und nimmt einen neuen Code.
  async fetch(req) {
    const key = new URL(req.url).searchParams.get('k') || '';
    const { 0: client, 1: server } = new WebSocketPair();
    const res = () => new Response(null, { status: 101, webSocket: client });
    const own = await this.ctx.storage.get('key');
    if (!/^[0-9a-z]{8,40}$/.test(key) || (own && own !== key)) {
      server.accept();
      server.close(4409, 'Code besetzt');
      return res();
    }
    if (!own) await this.ctx.storage.put('key', key);
    await this.ctx.storage.setAlarm(Date.now() + IDLE);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ t: Date.now() });
    for (const [k, v] of await this.ctx.storage.list({ prefix: 'ph:' })) server.send(JSON.stringify({ ph: { [k.slice(3)]: v } }));
    const st = await this.ctx.storage.get('st');
    if (st) server.send(JSON.stringify({ st }));
    return res();
  }

  // Wie viele TV hängen wirklich noch dran (letztes Lebenszeichen)
  alive() {
    return this.ctx.getWebSockets().filter(ws => {
      if (ws.readyState !== 1) return false;
      const p = this.ctx.getWebSocketAutoResponseTimestamp(ws);
      return Date.now() - Math.max(p ? +p : 0, ws.deserializeAttachment()?.t || 0) < ALIVE;
    }).length;
  }
  send(o) {
    const s = JSON.stringify(o);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(s); } catch (e) { /* TV ist weg */ }
  }

  // Vom Tablet: b = {st: Spielstand, ph: {id: Foto}, ev: Jubel, off: 1}. Ohne Inhalt: nur nachfragen, ob der TV da ist.
  async push(code, b) {
    const S = this.ctx.storage;
    // Zahlen-Codes gibt es nur, solange ein TV sie anzeigt. Beim Casten kann das Tablet schneller sein als der TV.
    if (code[0] !== 'c' && !(await S.get('key'))) return { known: false, n: 0 };
    if (b.off) {
      await S.delete(['st', 'by']);
      this.send({ off: 1 });
      return { known: true, n: this.alive() };
    }
    if (b.ph && typeof b.ph === 'object') {
      if ((await S.list({ prefix: 'ph:' })).size > PHOTOS) await S.delete([...(await S.list({ prefix: 'ph:' })).keys()]);
      for (const [k, v] of Object.entries(b.ph).slice(0, PHOTOS)) {
        if (k.length > 80 || typeof v !== 'string' || v.length > 60000) continue;
        await S.put('ph:' + k, v);
        this.send({ ph: { [k]: v } });
      }
    }
    // «Kein Spiel» von einem anderen Fenster oder Gerät zählt nicht, solange das spielende Tablet aktiv ist
    const src = typeof b.src === 'string' ? b.src.slice(0, 40) : '';
    let skip = false;
    if (b.st && b.st.idle) {
      const by = await S.get('by');
      skip = !!(by && src && by.src !== src && Date.now() - by.t < 30 * 60e3);
    }
    if (b.st && typeof b.st === 'object' && !skip) {
      await S.put('st', b.st);
      if (b.st.ps && src) await S.put('by', { src, t: Date.now() });
      else await S.delete('by');
      await S.setAlarm(Date.now() + IDLE);
      this.send({ st: b.st });
    }
    if (Number.isInteger(b.sc)) this.send({ sc: b.sc });
    if (b.ev && typeof b.ev === 'object') this.send({ ev: b.ev });
    return { known: true, n: this.alive() };
  }

  webSocketMessage() { /* der TV schickt nur «ping» */ }
  webSocketClose(ws) { try { ws.close(); } catch (e) { /* schon zu */ } }

  // 12 Stunden nichts passiert: Code freigeben, Namen und Fotos löschen
  async alarm() {
    if (this.alive()) return this.ctx.storage.setAlarm(Date.now() + IDLE);
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4000, 'abgelaufen'); } catch (e) { /* egal */ }
    await this.ctx.storage.deleteAll();
  }
}
