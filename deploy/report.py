import json
import sys

rows = [json.loads(line) for line in sys.stdin if line.startswith('{')]
if len(rows)<2:
    raise SystemExit('Ожидаем второй замер')
samples = rows[1:]  # first CPU interval is too short
live = [a for r in samples for a in r.get('arenas',[]) if a['players']]
rated = [a for a in live if all(a[k] is not None for k in ('speed','p95','p99'))]
print('Интервалов',len(samples),'из 1440, пропусков >90 с',sum(b['ts']-a['ts']>90 for a,b in zip(rows,samples)))
print('Ошибки API',sum(not r['ok'] for r in samples),'минут с экспедициями',sum(bool(r.get('arenas')) for r in samples))
print('CPU среднее %',round(sum(r['cpu'] for r in samples)/len(samples),2),'RAM максимум %',max(r['ram'] for r in samples))
print('Пик подключений по колониям',max(r.get('online',0) for r in samples),'максимум очереди',max(r.get('queue',0) for r in samples))
if rated:
    print('Выборки арен',len(rated),'без метрик',len(live)-len(rated))
    print('Пиковые p95 и p99, мс',round(max(a['p95'] for a in rated),3),round(max(a['p99'] for a in rated),3))
    print('Минимальная скорость',round(min(a['speed'] for a in rated),4),'за пределами',sum(a['p95']>=12 or a['p99']>=16.67 or a['speed']<.98 for a in rated))
