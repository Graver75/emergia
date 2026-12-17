#!/bin/bash
set -eu
cat >/etc/systemd/system/emergia.service <<'EOF'
[Unit]
Description=Emergia
After=network.target postgresql.service
[Service]
User=emergia
WorkingDirectory=/srv/emergia/current
EnvironmentFile=/etc/emergia/production
ExecStart=/usr/local/bin/node public.mjs
Restart=on-failure
RestartSec=4
TimeoutStopSec=45
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
MemoryMax=5G
UMask=0077
[Install]
WantedBy=multi-user.target
EOF
mkdir -p /etc/systemd/journald.conf.d /var/www/acme
printf '[Journal]\nSystemMaxUse=300M\nRuntimeMaxUse=128M\n' >/etc/systemd/journald.conf.d/emergia.conf
systemctl restart systemd-journald
systemctl daemon-reload
cat >/etc/nginx/sites-available/emergia <<'EOF'
server {
 listen 80 default_server;
 server_name emergia.ru emergia.ru;
 location ^~ /.well-known/acme-challenge/ { root /var/www/acme; }
 location / {return 302 https://emergia.ru$request_uri;}
}
EOF
ln -sfn /etc/nginx/sites-available/emergia /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
cd /srv/emergia
sudo -u emergia node -e "const c=new (require('pg').Client)({connectionString:'postgresql:///emergia?host=/var/run/postgresql'});c.connect().then(()=>c.end())"
cat >/usr/local/sbin/emergia-backup <<'EOF'
#!/bin/bash
set -euo pipefail
umask 077
cd /var/backups
sudo -u postgres pg_dump -Fc emergia >emergia.tmp
pg_restore -l emergia.tmp >/dev/null
mv emergia.tmp emergia.dump
EOF
chmod 700 /usr/local/sbin/emergia-backup
cat >/etc/systemd/system/emergia-backup.service <<'EOF'
[Unit]
Description=Emergia database snapshot
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/emergia-backup
EOF
cat >/etc/systemd/system/emergia-backup.timer <<'EOF'
[Timer]
OnCalendar=*-*-* 00,06,12,18:15:00
Persistent=true
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now emergia-backup.timer
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\n/usr/sbin/nginx -t && systemctl reload nginx\n' >/etc/letsencrypt/renewal-hooks/deploy/emergia-nginx
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/emergia-nginx
systemctl is-active emergia-backup.timer