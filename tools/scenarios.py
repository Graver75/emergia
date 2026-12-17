"""Fixed cases for the browser port. Does not read or write personal weights."""
from export import root,write,torch,open_environment,material_environment,np
from sim.environment import arena_environment,empty_environment
from sim.policy_obs import observe_policy
from brain.spec import parse_spec
from app.train import _teach_step
from export import weights,model

torch.manual_seed(19)
torch.set_num_threads(1)

def pack(w):
    return dict(tanks=[[float(t.pos[0]),float(t.pos[1]),float(t.vel[0]),float(t.vel[1]),float(t.angle),float(t.hp),float(t.material),float(t.episode_return)] for t in w.alive_tanks()],
                ores=[[len(o.chunks),*o.pos.tolist()] for o in w.ores if o.alive],
                loot=[[*m.pos.tolist(),*m.vel.tolist()] for m in w.loot if m.alive],
                bullets=[[*b.pos.tolist(),*b.vel.tolist()] for b in w.bullets if b.alive])
w,_=open_environment(7,'random',arena_environment())
arena=[pack(w)]
for i in range(1800):
    w.step()
    if i+1 in [1,120,720,1440,1800]:
        arena.append(pack(w))
spec=parse_spec(dict(name='fixture',population=3,inputs=['dome','memory','touch','body','ring'],hidden=[6,4],activations=['silu','tanh'],outputs=['fx','fy','turn','fire','divide','bolt']),0)
w,g=open_environment(19,'train',empty_environment(),[spec])
t,u,v=w.tanks
t.pos[:]=[100,100]
t.angle=0.
u.pos[:]=[131,100]
v.pos[:]=[115,170]
w.paint_ore([142,119])
w.paint_ore([145,120])
w.place_material([98,98])
t.material=2
t.hp=63
full=[]
for i in range(13):
    if i in (0,1,6,12):
        full.append(dict(state=pack(w),obs=observe_policy(w,t).tolist()))
    if i==0:
        w.execute_action(t,np.array([1.,-.7,-.2,1.,0.,1.]))
    if i==6:
        w.apply_manual(t,np.array([0.,1.]),0.,False,False,False)
    w.step()
lesson=model(spec,g[0].brain.state_dict())
after=[]
for score in [1.,-.4,0.,.8]:
    _teach_step(g[0],np.array(full[0]['obs'],dtype=np.float32),[.7,-.3],score)
    after.append(weights(g[0].brain.state_dict()))
w,_=open_environment(12,'random',material_environment())
w.set_maximum(0,5)
t=w.tanks[0]
t.material=12
w.execute_action(t,np.array([0,0,0,0,1,0]))
split=pack(w)
w.kill(w.tanks[4],'hp')
for i in range(182):w.step()
write(root/'tests/fixtures/scenarios.json',dict(arena=arena,full=full,lesson=lesson,after=after,split=split,respawn=pack(w)))
