$ErrorActionPreference='Stop'
$PSNativeCommandUseErrorActionPreference=$true
$key=Join-Path $HOME '.ssh/emergia_admin'
$target='emergia-admin@170.168.119.18'
$tag=Get-Date -Format yyyyMMddHHmmss
$dir="/srv/emergia/releases/$tag"
tar.exe -cf .tools/emergia.tar -C .tools publicdist emergia.mjs
scp -o ConnectTimeout=8 -i $key .tools/emergia.tar deploy/online.conf "${target}:"
ssh -o ConnectTimeout=8 -i $key $target "set -e; sudo mkdir $dir; sudo tar -xf emergia.tar -C $dir; sudo mv $dir/publicdist $dir/dist; sudo mv $dir/emergia.mjs $dir/public.mjs; sudo chmod -R a+rX $dir; sudo ln -sfn $dir /srv/emergia/current; sudo systemctl enable emergia; sudo systemctl restart emergia; sleep 2; curl -fsS http://127.0.0.1:4182/api/status; sudo install -m 644 online.conf /etc/nginx/conf.d/emergia.conf; sudo nginx -t; sudo systemctl reload nginx; sleep 1; curl --resolve emergia.ru:443:127.0.0.1 -fsS https://emergia.ru/api/status"