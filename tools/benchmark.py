"""Compare independent hunter populations. No roster or log side effects."""
from export import root,model,write,torch,load_spec,material_environment
from app.server import EnvRun,_tick_run
from app.train import apply_pending_update
from app.reference import apply_world
from types import SimpleNamespace
import numpy as np
import math,sys

class SharedRandom:
    """Same test stream as TS. Never replaces the production Python default."""
    def __init__(self,seed):
        self.seed=seed
    def draw(self):
        mask=(1<<32)-1
        self.seed=t=(self.seed+0x6D2B79F5)&mask
        t=((t^(t>>15))*(t|1))&mask
        t^=(t+((t^(t>>7))*(t|61)))&mask
        return (t^(t>>14))/4294967296
    def normal(self,size):
        return np.array([math.sqrt(-2*math.log(1-self.draw()))*math.cos(2*math.pi*self.draw()) for _ in range(math.prod(size))]).reshape(size)
    def random(self,size):
        return np.array([self.draw() for _ in range(math.prod(size))]).reshape(size)
    def shuffle(self,ids):
        for i in range(len(ids)-1,0,-1):
            j=int(self.draw()*(i+1))
            ids[i],ids[j]=ids[j],ids[i]

shared='--shared' in sys.argv

torch.set_num_threads(1)
session=SimpleNamespace(mode='train',sector_shift=0,teacher=None,drive=(0,0))
rows=[]
for seed in range(1,9):
    torch.manual_seed(seed)
    spec=load_spec('material-hunter')
    run=EnvRun(material_environment(),seed,'random',[spec])
    w=run.world
    if shared:
        for ident,trainer in run.trainers.items():
            trainer.rng=SharedRandom(seed+ident)
    w.mode='train'
    apply_world(w,'material-hunter')
    row=dict(seed=seed,model=model(spec,run.groups[0].brain.state_dict()),
             tanks=[[float(t.pos[0]),float(t.pos[1]),float(t.angle)] for t in w.tanks],
             loot=[[float(m.pos[0]),float(m.pos[1]),float(m.vel[0]),float(m.vel[1])] for m in w.loot])
    for _ in range(60*120):
        _tick_run(session,run)
        apply_pending_update(w,run.trainers,run.pending_updates)
    stats=w.stats[0]
    row.update(collected=stats['picked_material_own']+stats['picked_material_enemy'],deaths=stats['deaths'],alive=len(w.alive_tanks()),updates=sum(t.ppo_updates for t in w.alive_tanks()))
    rows.append(row)
    print(seed,row['collected'],row['deaths'],row['updates'],flush=True)
    write(root/'tests/fixtures'/('shared.json' if shared else 'hunters.json'),rows)
