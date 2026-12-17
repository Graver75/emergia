"""Run once for a day. Emit aggregate metrics only, never raw API responses."""
import json, os, shutil, time
from urllib.request import Request, urlopen

def counters():
    with open('/proc/stat') as f:
        cpu = list(map(int, f.readline().split()[1:9]))
    with open('/proc/net/dev') as f:
        rows = [line.split(':')[1].split() for line in f if ':' in line and 'lo:' not in line]
    return sum(cpu), cpu[3]+cpu[4], sum(int(r[0])+int(r[8]) for r in rows)

def sample(prev):
    now = counters()
    with open('/proc/meminfo') as f:
        mem = {l.split(':')[0]: int(l.split()[1]) for l in f}
    start = time.monotonic()
    stats = dict(ts=int(time.time()),cpu=round(100*(1-(now[1]-prev[1])/max(1,now[0]-prev[0])),2),
                 ram=round(100*(1-mem['MemAvailable']/mem['MemTotal']),2),
                 diskFree=shutil.disk_usage('/').free,traffic=now[2]-prev[2])
    try:
        req = Request('http://127.0.0.1:4182/api/admin',headers={'Authorization':'Bearer '+os.environ['ADMIN_TOKEN']})
        with urlopen(req,timeout=4) as response:
            data=json.load(response)
        arenas=[a for a in data['arenas'] if a['players']]
        stats.update(ok=True,ms=round(1000*(time.monotonic()-start),2),online=data['online'],queue=data['queue'],
                     rss=data['memory'],arenas=[{k:a.get(k) for k in ('players','tanks','p95','p99','speed')} for a in arenas],
                     errors=sum(int(e['n']) for e in data['events'] if e['kind']=='clientError'))
    except Exception as e:
        stats.update(ok=False,error=type(e).__name__)
    print(json.dumps(stats),flush=True)
    return now

prev=counters()
time.sleep(1)
start=time.monotonic()
for minute in range(1441):
    time.sleep(max(0,start+minute*60-time.monotonic()))
    prev=sample(prev)

