#!/usr/bin/env bash
# Sunucuya kurulum + dosya kopyalama. Kullanım: HACKHANE_HOST=root@<ip> [HACKHANE_KEY=~/.ssh/anahtar] bash dagit.sh
set -e
H=${HACKHANE_HOST:?"sunucu adresi gerekli: HACKHANE_HOST=root@<ip> bash dagit.sh"}
K="-i ${HACKHANE_KEY:-$HOME/.ssh/hackhane_do} -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10"
cd "$(dirname "$0")"
ssh $K $H 'export DEBIAN_FRONTEND=noninteractive
  command -v node >/dev/null && [ "$(node -v | cut -c2- | cut -d. -f1)" -ge 18 ] || {
    apt-get update -qq && apt-get install -y -qq ca-certificates curl >/dev/null
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null; }
  python3 -c "import scipy" 2>/dev/null || { apt-get update -qq; apt-get install -y -qq python3-scipy python3-numpy >/dev/null; }
  command -v tmux >/dev/null || apt-get install -y -qq tmux >/dev/null
  python3 -c "import highspy" 2>/dev/null || { apt-get install -y -qq python3-pip >/dev/null; pip3 install -q --break-system-packages highspy; }
  command -v python >/dev/null || ln -sf "$(command -v python3)" /usr/local/bin/python
  timedatectl set-ntp true 2>/dev/null || true
  mkdir -p ~/hackhane/lib ~/hackhane/veri
  node -v; python -c "import scipy; print(\"scipy\", scipy.__version__)"'
scp $K -q lib/hackhane.js $H:hackhane/lib/
scp $K -q madenci.mjs kopru-otomatik.mjs kopru-coz.mjs kopru-ham.mjs kopru_capraz.py aday.py duyuru-izle.mjs sinir-cpu.py dosya-kontrol.sh bnb.mjs bnb-isci.mjs kesin2.py gozlem.mjs saat.mjs bekci.mjs kesin.py hackhane.mjs package.json .hackhane.json $H:hackhane/
ssh $K $H 'chmod 600 ~/hackhane/.hackhane.json; ls ~/hackhane'
