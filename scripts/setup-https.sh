#!/usr/bin/env bash
# Gives the ERP a secure address, such as https://erp.yourcompany.com, on an Ubuntu or Debian server.
#
#   1. Where your domain is managed (Hostinger: Domains > DNS), add an A record: name "erp", value the server's IP address.
#   2. On the server, in the backend folder:  sudo bash scripts/setup-https.sh erp.yourcompany.com you@yourcompany.com
#
# nginx receives the visitors, passes /api on to the backend and everything else to the portal, and a free
# Let's Encrypt certificate is renewed by itself. The old http address keeps working, also for the attendance device.
# It can be run again. It adds one nginx site and leaves other sites alone.
set -euo pipefail

DOMAIN="${1:-}"; EMAIL="${2:-}"
API_PORT="${API_PORT:-5010}"; WEB_PORT="${WEB_PORT:-3010}"
SITE=/etc/nginx/sites-available/instech-erp

stop() { echo; echo "Stopped: $*" >&2; exit 1; }
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ && "$EMAIL" == *@*.* ]] || stop "use it like this: sudo bash scripts/setup-https.sh erp.yourcompany.com you@yourcompany.com"
[ "$(id -u)" = 0 ] || stop "start it with sudo."
command -v apt-get >/dev/null || stop "this script is for Ubuntu and Debian. Send this message to whoever set up the server."

echo "1/5 Checking the address"
FOUND="$(getent ahostsv4 "$DOMAIN" | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
[ -n "$FOUND" ] || stop "$DOMAIN does not point to a server yet. Add the A record first. It can take up to an hour before it works."
MINE="$(hostname -I) $(curl -4 -fsS -m 10 https://api.ipify.org 2>/dev/null || true)"
MATCH=no; for ip in $FOUND; do [[ " $MINE " == *" $ip "* ]] && MATCH=yes; done
[ "$MATCH" = yes ] || stop "$DOMAIN points to ${FOUND}but this server is ${MINE}. Correct the A record. If you use Cloudflare, turn its proxy off for this name."

echo "2/5 Checking the ERP"
curl -fsS -m 10 "http://127.0.0.1:$API_PORT/api/health" >/dev/null || stop "the backend does not answer on port $API_PORT. Start it first."
curl -fsS -m 20 -o /dev/null "http://127.0.0.1:$WEB_PORT/login" || stop "the portal does not answer on port $WEB_PORT. Start it first."

USER80="$( (ss -ltnpH 'sport = :80' || true) | grep -o 'users:(("[^"]*' | cut -d'"' -f2 | sort -u | tr '\n' ' ')"
[[ -z "$USER80" || "$USER80" == "nginx " ]] || stop "port 80 is already used by ${USER80}, so nginx cannot be added next to it."

echo "3/5 Installing nginx and certbot"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx certbot python3-certbot-nginx >/dev/null

echo "4/5 Setting up the address"
if [ ! -f "$SITE" ] || ! grep -q "server_name $DOMAIN;" "$SITE"; then
  [ ! -f "$SITE" ] || cp "$SITE" "$SITE.$(date +%Y%m%d%H%M%S).bak"
  cat > "$SITE" <<NGINX
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 35m;

    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$remote_addr;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_read_timeout 120s;

    location /api/ { proxy_pass http://127.0.0.1:$API_PORT; }
    location / { proxy_pass http://127.0.0.1:$WEB_PORT; }
}
NGINX
fi
ln -sf "$SITE" /etc/nginx/sites-enabled/instech-erp
nginx -t -q || { rm -f /etc/nginx/sites-enabled/instech-erp; stop "nginx does not accept its settings (see above). The new site was turned off again."; }
systemctl enable -q --now nginx
systemctl reload nginx
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi

echo "5/5 Getting the certificate"
certbot --nginx -d "$DOMAIN" -m "$EMAIL" --agree-tos --no-eff-email --non-interactive --redirect || stop "the certificate was not given. Usually ports 80 and 443 are closed in the firewall of the hosting company. Open them and run this again."

curl -fsS -m 20 "https://$DOMAIN/api/health" >/dev/null || stop "the certificate is there, but https://$DOMAIN does not answer from here. Try it in your browser."
echo
echo "Done. Open the ERP at https://$DOMAIN and sign in again. Email and the office location check work there."
