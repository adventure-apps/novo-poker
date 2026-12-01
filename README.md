# Novo Poker (online)

Kasaya karşı Novo Poker, arkadaşlarla online. Masayı açan bir kod alır, öteki oyuncular kodla katılır.

- Site: GitHub Pages (`index.html`, `js/`, `css/`)
- Sunucu: kendi makinemizde Node.js (`online/sunucu.mjs`, kurulum `online/kur.sh`); Minik Araba ile aynı droplet ve aynı adres, Caddy `/masa/*` yolunu buraya yönlendirir. Masalar diske yazılır, yeniden başlatmada korunur.
- Eski sunucu: Cloudflare Worker + Durable Object (`online/worker.js`, `online/wrangler.toml`); yedek olarak duruyor.
- Sunucuyu kurmak / güncellemek (droplet konsolunda, root): `curl -fsSL https://raw.githubusercontent.com/adventure-apps/novo-poker/main/online/kur.sh | bash`
- Oyun mantığı: `js/novo.js` (kurallar), `online/oda.js` (masa odası: sıra, geri sayım, gizleme)
- Yerel deneme: `node online/yerel.mjs` (ws://localhost:8787) ve sayfayı localhost'tan aç
- Testler: `node --test test/`

İnternetsiz (uçak) sürüm ayrı adreste: https://erman-tech.github.io/poker-masasi/
