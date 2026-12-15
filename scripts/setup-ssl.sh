#!/usr/bin/env bash
# Create a private certificate authority and a server certificate so the imgbae
# frontend can be served over HTTPS on a trusted LAN. Requires openssl.
#
# Usage: scripts/setup-ssl.sh [--force] [host-or-ip ...]
#
# Hosts default to localhost, 127.0.0.1, ::1, this machine's hostname and
# IMGBAE_WEB_HOST (if set). Files go in $IMGBAE_SSL_DIR, by default
# ${XDG_DATA_HOME:-~/.local/share}/imgbae/ssl:
#   ca.pem     import this into the browsers/devices that should trust imgbae
#   cert.pem   server certificate (used by `npm run dev` when present)
#   key.pem    server private key
# An existing CA is reused (so devices keep trusting it) unless --force is given.
set -euo pipefail

force=0
hosts=()
for arg in "$@"; do
  case "$arg" in
    --force) force=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) echo "Unknown option: $arg" >&2; exit 2 ;;
    *) hosts+=("$arg") ;;
  esac
done

command -v openssl >/dev/null || { echo "openssl is required but not installed." >&2; exit 1; }

dir="${IMGBAE_SSL_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/imgbae/ssl}"
mkdir -p "$dir"
chmod 700 "$dir"

hosts+=(localhost 127.0.0.1 ::1)
hostname -s >/dev/null 2>&1 && hosts+=("$(hostname -s)")
[ -n "${IMGBAE_WEB_HOST:-}" ] && hosts+=("$IMGBAE_WEB_HOST")

san=""
seen=" "
for h in "${hosts[@]}"; do
  case "$seen" in *" $h "*) continue ;; esac
  seen="$seen$h "
  if [[ "$h" =~ ^[0-9.]+$ || "$h" == *:* ]]; then kind=IP; else kind=DNS; fi
  san="${san:+$san,}$kind:$h"
done

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ "$force" = 1 ] || [ ! -f "$dir/ca.pem" ] || [ ! -f "$dir/ca-key.pem" ]; then
  echo "Creating certificate authority..."
  (umask 077; openssl genrsa -out "$dir/ca-key.pem" 4096 2>/dev/null)
  openssl req -x509 -new -key "$dir/ca-key.pem" -sha256 -days 3650 \
    -subj "/CN=imgbae local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$dir/ca.pem"
else
  echo "Reusing existing certificate authority."
fi

echo "Creating server certificate for: $san"
(umask 077; openssl genrsa -out "$dir/key.pem" 2048 2>/dev/null)
openssl req -new -key "$dir/key.pem" -subj "/CN=imgbae" -out "$tmp/server.csr"
cat > "$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$san
EXT
openssl x509 -req -in "$tmp/server.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca-key.pem" \
  -CAcreateserial -CAserial "$tmp/ca.srl" -days 825 -sha256 \
  -extfile "$tmp/ext.cnf" -out "$dir/cert.pem" 2>/dev/null
chmod 600 "$dir"/*-key.pem "$dir/key.pem"

cat <<MSG

Done. Files in $dir

  1. Trust $dir/ca.pem on each device that will open imgbae
     (import it as a trusted CA / "Authorities" certificate in the browser or OS).
  2. Restart imgbae (npm run dev); it serves https:// when cert.pem and key.pem exist.

Keep ca-key.pem private; anyone holding it can mint certificates your devices trust.
Rerun this script to add hosts or renew the server certificate (valid 825 days).
MSG
