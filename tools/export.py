"""Offline export. Only public defaults go into src."""
import json, sys, argparse
from pathlib import Path
from dataclasses import asdict
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root))
import numpy as np
import torch
from app.train import open_environment
from app.snapshot import build_snapshot
from app.reference import load_spec
from sim.environment import material_environment
from sim.policy_obs import observe_policy
from brain.net import Brain, ActionRecord
from brain.ppo import PPOTrainer, RolloutBuffer
from brain.spec import parse_spec, arena_specs

def write(path,data):
    Path(path).write_text(json.dumps(data,ensure_ascii=False,allow_nan=False),encoding='utf8')
def weights(state):
    return {k:v.detach().flatten().tolist() for k,v in state.items()}
def model(spec,state):
    return dict(version=1,kind="model",spec={**asdict(spec),"wires":spec.input_index()},weights=weights(state))
def convert(args):
    payload=torch.load(args.source,map_location="cpu",weights_only=True)
    if "state" in payload:
        rows=[json.loads(Path(args.spec or Path(args.source).with_name("spec.json")).read_text(encoding="utf8"))]
        states=[payload["state"]]
    else:
        rows,states=payload["species"],payload["states"]
    for i,(row,state) in enumerate(zip(rows,states,strict=True)):
        if state is None: continue
        spec=parse_spec(row,i)
        Brain(spec=spec).load_state_dict(state)
        write(f"{args.output}-{i}.local.json",model(spec,state))

def add_lab_defaults(snapshot):
    """Append browser-only inputs and rewards to the Python reference schema."""
    extra = json.loads((root / "tools/lab-defaults.json").read_text(encoding="utf8"))
    for section, fields in extra.items():
        for field, rows in fields.items():
            dest = snapshot[section][field]
            for row in rows:
                if field == "wires":
                    if row["index"] != len(dest):
                        raise ValueError("Check marker indices against the new Python sensor layout")
                elif any(x["key"] == row["key"] for x in dest):
                    raise ValueError(f"Duplicate browser setting {row['key']}")
                dest.append(row)

def fixtures():
    torch.manual_seed(7)
    torch.set_num_threads(1)
    w,g=open_environment(1,'train',material_environment())
    snap=build_snapshot(w,speed=1,paused=True,groups=g)
    for k in ['species','tanks','loot','ores','colors']:snap.pop(k)
    for ref in snap['references']:ref['hasWeights']=False
    add_lab_defaults(snap)
    write(root/'src/protocol/defaults.json',dict(snapshot=snap,starter=[asdict(s) for s in arena_specs()],hunter=asdict(load_spec('material-hunter'))))
    out=root/'tests/fixtures'
    t=w.tanks[0]
    t.pos[:]=[1599,100]
    t.angle=0.
    w.place_material([50,100])
    def state():
        return dict(x=t.pos[0],y=t.pos[1],vx=t.vel[0],vy=t.vel[1],angle=t.angle,hp=t.hp,reward=t.episode_return,obs=observe_policy(w,t).tolist())
    path=[state()]
    for a in [[.8,.2,.1,0,0,0],[-.5,.4,-.2,0,0,0]]:
        w.execute_action(t,np.array(a))
        for _ in range(6):w.step()
        path.append(state())
    write(out/'trajectory.json',dict(path=path,others=[[float(z.pos[0]),float(z.pos[1])] for z in w.tanks[1:]],loot=[item.pos.tolist() for item in w.loot]))
    spec=parse_spec(dict(name='test',inputs=['ring'],wires=[63,66,67,68],hidden=[4],outputs=['fx','fy','fire']),0)
    b=Brain(spec=spec)
    data=model(spec,b.state_dict())
    buf=RolloutBuffer()
    rng=np.random.default_rng(42)
    rows=[]
    for i in range(128):
        obs=rng.normal(size=4).astype('f')
        a,p,v,x,y=b.act(obs,rng=rng)
        reward=float(rng.normal())
        buf.append(ActionRecord(obs,x,y,p,v,reward,i==60,i*.1))
        rows.append(dict(obs=obs.tolist(),pre=x.tolist(),binary=y.tolist(),logp=p,value=v,reward=reward,done=i==60,time=i*.1,action=a.tolist()))
    orders=[]
    class Shuffle:
        def shuffle(self,x):
            rng.shuffle(x)
            orders.append(x.tolist())
    trainer=PPOTrainer(b,rng=Shuffle())
    steps=[]
    def record(*args):
        steps.append(dict(weights=weights(b.state_dict()),grad=weights({k:p.grad for k,p in b.named_parameters()})))
    trainer.value_optimizer.register_step_post_hook(record)
    stats=trainer.update(buf,terminal=False,next_value=.3)
    write(out/'ppo.json',dict(model=data,rows=rows,orders=orders,steps=steps,stats=stats))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument('source',nargs='?')
    p.add_argument('--spec')
    p.add_argument('--output',default='model')
    args=p.parse_args()
    if args.source:convert(args)
    else:fixtures()
