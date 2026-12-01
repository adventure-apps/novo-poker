#!/usr/bin/env bash
# Novo Poker online sunucusu kurulumu (Ubuntu, root olarak; güncellemek için yeniden çalıştırılır).
# Kullanım:  bash kur.sh [alan-adi]
# Alan adı verilmezse makinedeki mevcut Caddy ayarından, o da yoksa IP adresinden üretilir.
# Aynı makinedeki öteki oyunların (Minik Araba) ayarı korunur: her oyun /etc/caddy/oyunlar altında kendi dosyasını tutar.
set -euo pipefail
ALAN="${1:-}"
DEPO="https://github.com/adventure-apps/novo-poker"
DIZIN=/opt/novo-poker
VERI=/var/lib/novo-poker

if [ -z "$ALAN" ] && [ -f /etc/caddy/Caddyfile ]; then
  ALAN=$(awk '/^[a-z0-9].*\{[[:space:]]*$/ {print $1; exit}' /etc/caddy/Caddyfile)
fi
if [ -z "$ALAN" ]; then
  IP=$(curl -4 -fsS https://ifconfig.me || curl -4 -fsS https://api.ipify.org)
  ALAN="$(echo "$IP" | tr . -).sslip.io"
fi
echo "==> Adres: $ALAN"

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg git debian-keyring debian-archive-keyring apt-transport-https
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

id novopoker >/dev/null 2>&1 || useradd --system --home "$DIZIN" --shell /usr/sbin/nologin novopoker
if [ -d "$DIZIN/.git" ]; then
  git -C "$DIZIN" fetch -q --depth 1 origin main
  git -C "$DIZIN" reset -q --hard origin/main
else
  rm -rf "$DIZIN"
  git clone -q --depth 1 "$DEPO" "$DIZIN"
fi
(cd "$DIZIN/online" && npm install --omit=dev --no-audit --no-fund)
mkdir -p "$VERI"
chown -R novopoker:novopoker "$DIZIN" "$VERI"

cat > /etc/systemd/system/novo-poker.service <<UNIT
[Unit]
Description=Novo Poker online sunucusu
After=network.target

[Service]
User=novopoker
WorkingDirectory=$DIZIN/online
ExecStart=/usr/bin/node sunucu.mjs
Environment=PORT=8788
Environment=VERI=$VERI
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$VERI
ProtectHome=true
PrivateTmp=true
MemoryMax=300M

[Install]
WantedBy=multi-user.target
UNIT

# Caddy: her oyunun yönlendirmesi ayrı dosyada; ana dosya hepsini içe alır.
mkdir -p /etc/caddy/oyunlar
YEDEK=$(mktemp -d)
cp -a /etc/caddy/. "$YEDEK/"
cat > /etc/caddy/oyunlar/novo-poker.caddy <<CADDY
handle /masa/* {
	reverse_proxy 127.0.0.1:8788
}
handle /novo/* {
	reverse_proxy 127.0.0.1:8788
}
CADDY
if [ -d /opt/minik-araba ] && [ ! -f /etc/caddy/oyunlar/minik-araba.caddy ]; then
  cat > /etc/caddy/oyunlar/minik-araba.caddy <<CADDY
handle {
	reverse_proxy 127.0.0.1:8787
}
CADDY
fi
cat > /etc/caddy/Caddyfile <<CADDY
$ALAN {
	import /etc/caddy/oyunlar/*.caddy
}
CADDY
if ! caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1; then
  echo "==> Caddy ayarı geçersiz çıktı; eski ayar geri yüklendi, hiçbir şey değişmedi."
  rm -rf /etc/caddy/oyunlar; cp -a "$YEDEK/." /etc/caddy/
  exit 1
fi

if command -v ufw >/dev/null; then ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null; fi

systemctl daemon-reload
systemctl enable novo-poker >/dev/null 2>&1
systemctl restart novo-poker
systemctl enable caddy >/dev/null 2>&1
systemctl reload caddy || systemctl restart caddy

echo
for i in 1 2 3 4 5 6; do
  sleep 5
  if curl -fsS "https://$ALAN/novo/saglik"; then
    echo; echo "==> HAZIR. Novo Poker sunucu adresi:  wss://$ALAN"
    [ -d /opt/minik-araba ] && { echo -n "    Minik Araba: "; curl -fsS "https://$ALAN/saglik" || echo "YANIT VERMEDI"; echo; }
    exit 0
  fi
done
echo "==> Servis kuruldu ama https://$ALAN/novo/saglik henüz yanıt vermedi."
echo "    1-2 dakika sonra tekrar dene:  curl https://$ALAN/novo/saglik"
