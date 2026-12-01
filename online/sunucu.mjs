// Yayın sunucusu (kendi makinemizde): Cloudflare Worker ile aynı oda mantığı (oda.js), tek Node sürecinde.
// Caddy arkasında 127.0.0.1'de dinler; SSL'i Caddy verir.  wss://<alan>/masa/<KOD>?id=<istemci>
// Masalar diske yazılır; sunucu yeniden başlarsa oyuncular kaldıkları yerden döner.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { yeniOda, isle, sureDoldu, gorunum, baglandi } from './oda.js';

const PORT = Number(process.env.PORT || 8788);
const VERI = process.env.VERI || '';                       // masaların yazılacağı klasör (boşsa yazılmaz)
// Yalnızca oyunun yayınlandığı adreslerden bağlantı kabul edilir (virgülle ayrılmış liste)
const IZINLI = (process.env.IZINLI || 'https://adventure-apps.github.io').split(',').map(s => s.trim()).filter(Boolean);
const AZAMI_MASA = 500, AZAMI_BAG = 24, BOS_OMUR = 12 * 3600e3, SANIYEDE = 30;

const masalar = new Map(); // kod -> { oda, baglar: Set<ws>, zaman, bosT }

// ---- kalıcılık ----
const dosya = VERI ? path.join(VERI, 'masalar.json') : null;
let yazT = null;
function kaydet() {
  if (!dosya || yazT) return;
  yazT = setTimeout(() => {
    yazT = null;
    const veri = JSON.stringify([...masalar.values()].map(m => ({ oda: m.oda, bosT: m.bosT })));
    fs.writeFile(dosya + '.yeni', veri, e => { if (!e) fs.rename(dosya + '.yeni', dosya, () => {}); });
  }, 1500);
}
function yukle() {
  if (!dosya) return;
  let liste; try { liste = JSON.parse(fs.readFileSync(dosya, 'utf8')); } catch (e) { return; }
  for (const k of Array.isArray(liste) ? liste : []) {
    const oda = k && k.oda; if (!oda || typeof oda.kod !== 'string') continue;
    // Yeniden başlarken kimse bağlı değil: masadakiler "bağlı değil" görünür, izleyen ve sıradakiler düşer.
    oda.kopuk = [...new Set([...(oda.kopuk || []), ...(oda.koltuklar || []).filter(x => x && x.id).map(x => x.id)])];
    oda.izleyenler = []; oda.bekleyen = [];
    const masa = { oda, baglar: new Set(), zaman: null, bosT: k.bosT || Date.now() };
    masalar.set(oda.kod, masa); zamanla(masa);
  }
}

// ---- yayın ve geri sayım ----
function yolla(ws, o) { try { if (ws.readyState === 1 && ws.bufferedAmount < 1 << 20) ws.send(JSON.stringify(o)); } catch (e) { /* kopmuş */ } }
function yayinla(masa, olay) {
  for (const ws of masa.baglar) yolla(ws, gorunum(masa.oda, ws.kimlik, olay));
  zamanla(masa); kaydet();
}
function zamanla(masa) {
  clearTimeout(masa.zaman);
  if (!masa.oda.sayac) return;
  masa.zaman = setTimeout(() => {
    const s = sureDoldu(masa.oda);
    if (s.olay) yayinla(masa, s.olay); else zamanla(masa);
  }, Math.max(0, masa.oda.sayac.bitis - Date.now()) + 30);
}

// ---- bağlantılar ----
const sunucu = http.createServer((req, res) => {
  if (req.url === '/novo/saglik' || req.url === '/saglik') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ tamam: true, masa: masalar.size, baglanti: [...masalar.values()].reduce((t, m) => t + m.baglar.size, 0) }));
  } else { res.writeHead(404); res.end('Novo Poker online sunucusu'); }
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
sunucu.on('upgrade', (req, soket, bas) => {
  const red = kod => { soket.write(`HTTP/1.1 ${kod}\r\nConnection: close\r\n\r\n`); soket.destroy(); };
  const url = new URL(req.url, 'http://x');
  const m = url.pathname.match(/^\/masa\/([A-Za-z0-9]{4,8})$/);
  const id = (url.searchParams.get('id') || '').slice(0, 40);
  if (!IZINLI.includes(req.headers.origin || '')) return red('403 Forbidden');
  if (!m || id.length < 8) return red('400 Bad Request');
  const kod = m[1].toUpperCase();
  let masa = masalar.get(kod);
  if (!masa && masalar.size >= AZAMI_MASA) return red('503 Service Unavailable');
  if (masa && masa.baglar.size >= AZAMI_BAG) return red('503 Service Unavailable');
  wss.handleUpgrade(req, soket, bas, ws => {
    if (!masa) { masa = { oda: yeniOda(kod), baglar: new Set(), zaman: null, bosT: 0 }; masalar.set(kod, masa); }
    ws.kimlik = id; ws.canli = true; ws.kova = SANIYEDE; ws.kovaT = Date.now();
    masa.baglar.add(ws); masa.bosT = 0;
    if (baglandi(masa.oda, id)) yayinla(masa, { tip: 'baglanti' });
    else yolla(ws, gorunum(masa.oda, id));
    ws.on('pong', () => { ws.canli = true; });
    ws.on('message', (veri, ikili) => {
      if (ikili) return;
      const simdi = Date.now(); ws.kova = Math.min(SANIYEDE, ws.kova + (simdi - ws.kovaT) / 1000 * SANIYEDE); ws.kovaT = simdi;
      if (ws.kova < 1) return; ws.kova -= 1;
      let msj; try { msj = JSON.parse(veri.toString()); } catch (e) { return; }
      if (!msj || typeof msj !== 'object') return;
      if (msj.tip === 'merhaba') { yolla(ws, gorunum(masa.oda, id)); return; }
      if (msj.tip === 'koptu') return;                      // yalnızca sunucu üretir
      const s = isle(masa.oda, id, msj);
      if (s.hata) yolla(ws, { tip: 'hata', hata: s.hata });
      if (s.olay) yayinla(masa, s.olay);
    });
    const kapat = () => {
      if (!masa.baglar.delete(ws)) return;
      if (!masa.baglar.size) masa.bosT = Date.now();
      if ([...masa.baglar].some(b => b.kimlik === id)) return;
      const once = (masa.oda.kopuk || []).length;
      const s = isle(masa.oda, id, { tip: 'koptu' });
      if (s.olay) yayinla(masa, s.olay);
      else if ((masa.oda.kopuk || []).length !== once) yayinla(masa, { tip: 'baglanti' });
      else kaydet();
    };
    ws.on('close', kapat); ws.on('error', kapat);
  });
});

// kopmuş bağlantıları ve uzun süredir boş masaları temizle
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.canli) { ws.terminate(); continue; } ws.canli = false; try { ws.ping(); } catch (e) { /* kopmuş */ } }
  const simdi = Date.now(); let silindi = false;
  for (const [kod, m] of masalar) if (!m.baglar.size && m.bosT && simdi - m.bosT > BOS_OMUR) { clearTimeout(m.zaman); masalar.delete(kod); silindi = true; }
  if (silindi) kaydet();
}, 25000);

yukle();
sunucu.listen(PORT, '127.0.0.1', () => console.log('Novo Poker sunucusu hazır, kapı', PORT, 'masa:', masalar.size, 'izinli:', IZINLI.join(' ')));
