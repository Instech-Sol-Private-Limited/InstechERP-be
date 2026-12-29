#!/usr/bin/env bash
# Gives the ERP a secure address, such as https://erp.yourcompany.com, on an Ubuntu or Debian server.
#
#   1. Where your domain is managed (Hostinger: Domains > DNS), add an A record: name "erp", value the server's IP address.
#   2. On the server, in the backend folder:  sudo bash scripts/setup-https.sh erp.yourcompany.com you@yourcompany.com
#
# nginx receives the visitors, passes /api on to the backend and everything else to the portal, and a free
# Let's Encrypt certificate is renewed by itself. The old http address keeps working, also for the attendance device.
#
# Safe next to other websites on the same server:
#   - It stops before changing anything if something other than nginx uses port 80 or 443, if nginx already has a
#     mistake in its settings, or if another site already uses the address.
#   - It writes one nginx file of its own. It never edits other sites or their certificates (certbot is only asked for
#     the certificate and does not touch nginx), and never upgrades an nginx that is already there.
#   - It compares how the other sites answer before and after. If one changes, or any step fails, the ERP's site is
#     taken out again.
# It can be run again.
set -euo pipefail

DOMAIN="${1:-}"; EMAIL="${2:-}"
API_PORT="${API_PORT:-5010}"; WEB_PORT="${WEB_PORT:-3010}"
MARK="# InstechERP site, made by scripts/setup-https.sh"
WEBROOT=/var/www/instech-erp-acme
CERT="/etc/letsencrypt/live/$DOMAIN"
SITE=""; OLD=""; CHANGED=no
WORK="$(mktemp -d)"

stop() { echo; echo "Stopped: $*" >&2; exit 1; }

running() { pgrep -x nginx >/dev/null; }
reload() {
  if ! running; then systemctl enable -q --now nginx
  elif systemctl is-active -q nginx 2>/dev/null; then systemctl reload nginx
  else nginx -s reload; fi
  sleep 2
}

# Whatever goes wrong after our file was written: put back what was there, and only reload settings nginx accepts.
finish() {
  code=$?
  if [ "$code" != 0 ] && [ "$CHANGED" = yes ]; then
    if [ -n "$OLD" ]; then cp "$OLD" "$SITE"; else rm -f "$SITE"; fi
    if nginx -t -q 2>/dev/null && running; then reload || true; fi
    echo "The ERP's new nginx site was taken out again. The other sites were not edited." >&2
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap finish EXIT

# Programs listening on a port, such as "nginx " or "apache2 ". "unknown " if the name cannot be seen.
users_of() {
  local lines; lines="$(ss -ltnpH "sport = :$1")" || stop "could not see which programs use port $1."
  [ -n "$lines" ] || return 0
  local names; names="$(grep -o '("[^"]*"' <<<"$lines" | cut -d'"' -f2 | sort -u | tr '\n' ' ' || true)"
  echo "${names:-unknown }"
}

# One line per other site: its name and how it answers on http and https.
answers() {
  local name
  while read -r name; do
    echo "$name $(curl -ks --noproxy '*' -m 15 -o /dev/null -w '%{http_code}' --resolve "$name:80:127.0.0.1" "http://$name/" || true)" \
      "$(curl -ks --noproxy '*' -m 15 -o /dev/null -w '%{http_code}' --resolve "$name:443:127.0.0.1" "https://$name/" || true)"
  done < "$WORK/names"
}

[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ && "$EMAIL" == *@*.* ]] || stop "use it like this: sudo bash scripts/setup-https.sh erp.yourcompany.com you@yourcompany.com"
[ "$(id -u)" = 0 ] || stop "start it with sudo."
command -v apt-get >/dev/null || stop "this script is for Ubuntu and Debian. Nothing was changed."

echo "1/6 Checking the address"
FOUND="$(getent ahostsv4 "$DOMAIN" | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
[ -n "$FOUND" ] || stop "$DOMAIN does not point to a server yet. Add the A record first. It can take up to an hour before it works. Nothing was changed."
MINE="$(hostname -I) $(curl -4 -fsS -m 10 https://api.ipify.org 2>/dev/null || true)"
MATCH=no; for ip in $FOUND; do [[ " $MINE " == *" $ip "* ]] && MATCH=yes; done
[ "$MATCH" = yes ] || stop "$DOMAIN points to ${FOUND}but this server is ${MINE}. Correct the A record. If you use Cloudflare, turn its proxy off for this name. Nothing was changed."

echo "2/6 Checking the ERP"
curl -fsS -m 10 "http://127.0.0.1:$API_PORT/api/health" >/dev/null || stop "the backend does not answer on port $API_PORT. Start it first. Nothing was changed."
curl -fsS -m 20 -o /dev/null "http://127.0.0.1:$WEB_PORT/login" || stop "the portal does not answer on port $WEB_PORT. Start it first. Nothing was changed."

echo "3/6 Checking the other websites on this server"
for port in 80 443; do
  USERS="$(users_of $port)"
  [[ -z "$USERS" || "$USERS" == "nginx " ]] || stop "port $port is used by ${USERS}and not by nginx alone, so the ERP cannot be added this way without disturbing it. Nothing was changed."
done
if command -v nginx >/dev/null; then
  nginx -t -q || stop "nginx already has a mistake in its settings (see above). Correct that first. Nothing was changed."
  nginx -T 2>/dev/null > "$WORK/before"
elif running; then
  stop "nginx runs here in a way this script does not know, for example in Docker. Nothing was changed."
else
  : > "$WORK/before"
fi

# Leave our own file out, so that running this again works.
awk -v mark="$MARK" '
  function flush() { if (!own) printf "%s", part; part = ""; own = 0 }
  /^# configuration file / { flush() }
  { if ($0 == mark) own = 1; part = part $0 "\n" }
  END { flush() }' "$WORK/before" > "$WORK/others"
awk '/^[ \t]*#/ { next }
  { sub(/#.*/, ""); gsub(/;/, " ; "); gsub(/[{}]/, " & ")
    for (i = 1; i <= NF; i++) { if ($i == ";") on = 0; else if (on) print $i; else if ($i == "server_name") on = 1 } }' \
  "$WORK/others" | tr -d "\"'" | tr 'A-Z' 'a-z' | sort -u > "$WORK/allnames"
if grep -qxF "$DOMAIN" "$WORK/allnames"; then stop "another nginx site already uses $DOMAIN. Choose another name. Nothing was changed."; fi
grep -E '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' "$WORK/allnames" > "$WORK/names" || true
answers > "$WORK/answers-before"
echo "    Other sites found: $(tr '\n' ' ' < "$WORK/names")"

echo "4/6 Installing what is missing"
MISSING=()
command -v nginx >/dev/null || MISSING+=(nginx)
command -v certbot >/dev/null || MISSING+=(certbot)
if [ ${#MISSING[@]} -gt 0 ]; then
  # NEEDRESTART_MODE=l: do not let Ubuntu restart other programs after installing.
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l
  apt-get update -qq
  apt-get install -y -qq --no-upgrade "${MISSING[@]}" >/dev/null
fi

echo "5/6 Adding the ERP's own site"
# The name starts with zz so that it is read last: nginx shows the first site to visitors who use only the IP address.
nginx -T 2>/dev/null > "$WORK/now"
if grep -Eq '^[^#]*include[[:space:]]+[^;]*sites-enabled/\*' "$WORK/now"; then SITE=/etc/nginx/sites-enabled/zz-instech-erp.conf
elif grep -Eq '^[^#]*include[[:space:]]+[^;]*conf\.d/\*' "$WORK/now"; then SITE=/etc/nginx/conf.d/zz-instech-erp.conf
else stop "nginx on this server does not read sites from the usual folders. No site was added."; fi
if [ -e "$SITE" ]; then
  grep -qxF "$MARK" "$SITE" || stop "$SITE exists already and was not made by this script. No site was added."
  OLD="$WORK/old"; cp "$SITE" "$OLD"
fi
mkdir -p "$WEBROOT"

http_part() {
  cat <<NGINX
$MARK
server {
    listen 80;
    server_name $DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; default_type text/plain; }
    location / { return 301 https://\$host\$request_uri; }
}
NGINX
}
https_part() {
  cat <<NGINX
server {
    listen 443 ssl;
    server_name $DOMAIN;
    ssl_certificate $CERT/fullchain.pem;
    ssl_certificate_key $CERT/privkey.pem;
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
}
# A site that did not answer before (000) has nothing to lose, so only real answers are compared.
same_answers() {
  answers > "$WORK/answers-after"
  awk 'NR == FNR { http[$1] = $2; https[$1] = $3; next }
    http[$1] != "000" && http[$1] != $2 { print "http://" $1 " answered " http[$1] ", now " $2 }
    https[$1] != "000" && https[$1] != $3 { print "https://" $1 " answered " https[$1] ", now " $3 }' \
    "$WORK/answers-before" "$WORK/answers-after" > "$WORK/diff"
  [ ! -s "$WORK/diff" ]
}
use_site() {
  CHANGED=yes
  cat > "$SITE"
  nginx -t -q || stop "nginx does not accept the ERP's site (see above)."
  reload
  if ! same_answers; then
    sleep 5
    same_answers || { cat "$WORK/diff" >&2; stop "another site answers differently than before (see above)."; }
  fi
}

if [ -s "$CERT/fullchain.pem" ]; then use_site < <(http_part; https_part); else use_site < <(http_part); fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi

echo "6/6 Getting the certificate"
certbot certonly --webroot -w "$WEBROOT" --cert-name "$DOMAIN" -d "$DOMAIN" -m "$EMAIL" --agree-tos --no-eff-email \
  --non-interactive --keep-until-expiring --deploy-hook "nginx -t -q && nginx -s reload" \
  || stop "the certificate was not given (see above). Usually ports 80 and 443 are closed in the firewall of the hosting company. Open them and run this again."
use_site < <(http_part; https_part)

curl -fsS -m 20 "https://$DOMAIN/api/health" >/dev/null || stop "the certificate is there, but https://$DOMAIN does not answer."
echo
echo "Done. Open the ERP at https://$DOMAIN and sign in again. Email and the office location check work there."
