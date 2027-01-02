# Erweiterungen (z.B. Kamera- oder Videosystem)

Oche hat eine kleine JavaScript-Schnittstelle `window.Oche`. Ein Plugin ist eine normale
JS-Datei, die in `web/config.js` eingetragen wird:

```js
window.OCHE_PLUGINS = ['plugins/video.js'];   // oder eine vollständige https-URL
```

Plugins werden nach der App geladen. Fehler in einem Plugin bringen die App nicht zum Absturz.

## Ereignisse

```js
const aus = Oche.on('dart', e => console.log(e));   // aus() meldet wieder ab
Oche.on('*', e => ...);                              // alle Ereignisse
```

Jedes Ereignis hat `event` (Name), `t` (Zeitstempel in ms) und `game` (ID des Spiels).
Die Spiel-ID ist dieselbe wie die des gespeicherten Matches, ein Video lässt sich also später
genau einem Spiel in der Statistik zuordnen.

| Ereignis      | Zusätzliche Felder |
|---------------|--------------------|
| `game:start`  | `gameType`, `options`, `players` |
| `dart`        | `player`, `dart` (`{n, m, r, src}`), `index` (0–2), `msg` · bei X01-Summeneingabe stattdessen `total`, `darts` |
| `turn`        | `player`, `darts` (die Aufnahme), `next` (wer jetzt dran ist), `round` |
| `game:resume` | `gameType` (ein anderes laufendes Spiel wurde geöffnet) |
| `undo`        | `state` |
| `game:end`    | `gameType`, `winners`, `state` |
| `match:saved` | `match` (so wie es in der DB landet) |

`n` = Zahl 1–20, 25 = Bull, 0 = daneben · `m` = 0 daneben, 1 Single, 2 Double, 3 Triple.

## Steuern

```js
Oche.throwDart({ n: 20, m: 3, src: 'kamera' });  // Wurf eintragen, true wenn angenommen
Oche.throwDart({ n: 20, m: 3, x: 2, y: -103 });  // x/y in mm ab Mitte (optional): Punkt auf der Scheibe, u: 1 = unsicher («?»)
Oche.next();                                      // Aufnahme abschliessen
Oche.undo();
Oche.state;     // Kopie des laufenden Spiels (oder null)
Oche.players;   // Spieler ohne Fotos
Oche.games();   // verfügbare Spiele
```

Würfe von Plugins laufen durch genau dieselbe Logik wie Würfe vom Touchscreen.

## Eigenes Feld im Spielbildschirm

```js
Oche.addPanel(G => `<div class="box">Kamera: aufnahme läuft</div>`);
Oche.rerender();  // nach Statusänderungen neu zeichnen
```

## Beispiel: Highlights markieren

```js
// plugins/video.js
let start = 0;
Oche.on('game:start', e => { start = e.t; /* Aufnahme starten */ });
Oche.on('turn', e => {
  const pts = e.darts.reduce((s, d) => s + (d.n || 0) * (d.m || 0), 0);
  if (pts >= 100) console.log('Highlight bei', (e.t - start) / 1000, 's', e.player, pts);
});
Oche.on('game:end', e => { /* Aufnahme stoppen, Clip mit e.game verknüpfen */ });
```

## Später auf dem Server

Soll ein externes System (z.B. eine Kamera am Board) Würfe direkt an den Server schicken
oder Live-Bilder an mehrere Geräte verteilen, passt dazu auf Cloudflare ein Durable Object
mit WebSocket. Die Ereignisse oben bleiben dafür dieselben, sie würden nur zusätzlich
über den Server verteilt.
