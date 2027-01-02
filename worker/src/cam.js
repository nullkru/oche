// Smartphone als Kamera: ein Raum pro Tablet. Das Smartphone (web/cam.html) erkennt die Treffer selber und schickt
// nur die Resultate, der Raum reicht sie ans Tablet weiter und umgekehrt (Profile, Spielstand).
// Den Raum öffnet das eingeloggte Tablet (POST /api/cam/<code>, siehe route()). Der Code im Link ist der Schlüssel fürs Smartphone.
import { DurableObject } from 'cloudflare:workers';

export const CAM_CODE = /^[0-9a-f]{20}$/;
const KEY = /^[0-9a-z]{16,40}$/, KEEP = 60 * 24 * 3600e3, MAX = 250000;

export class CamRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // Tablet öffnet (oder verlängert) den Raum mit seinem eigenen Schlüssel. off: Link ungültig machen
  async open(key, off) {
    const S = this.ctx.storage, own = await S.get('key');
    if (!KEY.test(key) || (own && own !== key)) return false;
    if (off) { await this.alarm(); return true; }
    await S.put('key', key);
    await S.setAlarm(Date.now() + KEEP);
    return true;
  }

  async fetch(req) {
    const q = new URL(req.url).searchParams, role = q.get('r') === 'tab' ? 'tab' : 'cam';
    const { 0: client, 1: server } = new WebSocketPair();
    const own = await this.ctx.storage.get('key');
    if (!own || (role === 'tab' && q.get('k') !== own)) {
      server.accept();
      server.close(4404, 'Link ungültig');
      return new Response(null, { status: 101, webSocket: client });
    }
    // Pro Seite nur eine Verbindung: die neue ersetzt die alte
    for (const ws of this.ctx.getWebSockets(role)) try { ws.close(4001, 'ersetzt'); } catch (e) { /* schon zu */ }
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role });
    const other = role === 'tab' ? 'cam' : 'tab';
    server.send(JSON.stringify({ t: 'peer', on: this.live(other).length > 0 }));
    this.send(other, JSON.stringify({ t: 'peer', on: true }));
    return new Response(null, { status: 101, webSocket: client });
  }

  live(role) { return this.ctx.getWebSockets(role).filter(ws => ws.readyState === 1); }
  send(role, s) { for (const ws of this.live(role)) try { ws.send(s); } catch (e) { /* weg */ } }

  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string' || msg.length > MAX || msg === 'ping') return;
    this.send(ws.deserializeAttachment()?.role === 'tab' ? 'cam' : 'tab', msg);
  }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const role = ws.deserializeAttachment()?.role;
    try { ws.close(); } catch (e) { /* schon zu */ }
    if (role && !this.live(role).some(x => x !== ws)) this.send(role === 'tab' ? 'cam' : 'tab', JSON.stringify({ t: 'peer', on: false }));
  }

  // 60 Tage nicht gebraucht oder getrennt: Link verfällt
  async alarm() {
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4404, 'Link ungültig'); } catch (e) { /* egal */ }
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.deleteAlarm();
  }
}
