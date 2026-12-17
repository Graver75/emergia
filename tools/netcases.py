"""Frozen stochastic actions and raw gradients for all editor activations."""
from export import root,torch,np,parse_spec,Brain,write,model,weights
torch.manual_seed(810)
torch.set_num_threads(1)
cases=[]
for i,activation in enumerate(['tanh','relu','leaky_relu','sigmoid','silu','linear']):
    s=parse_spec(dict(name=activation,inputs=['dome','body'],wires=[54,5,6,56],hidden=[6,4],activations=[activation,'tanh'],outputs=['turn','divide','fx','bolt','fy','fire']),i)
    b=Brain(spec=s)
    obs=torch.linspace(-.9,.8,87)
    mean,logits,v=b(obs)
    noise=torch.tensor([.13,-1.7,.65])
    samples=torch.tensor([.1,.7,.95])
    pre=(mean+noise*b.log_std.exp()).detach()
    binary=(samples<torch.sigmoid(logits)).float()
    logp,entropy,value=b.evaluate_actions(obs,pre,binary)
    (mean.sum()+logits.sum()+v).backward()
    cases.append(dict(model=model(s,b.state_dict()),obs=obs.tolist(),mean=mean.tolist(),logits=logits.tolist(),value=v.item(),
        noise=noise.tolist(),samples=samples.tolist(),pre=pre.tolist(),binary=binary.tolist(),
        logp=logp.item(),entropy=entropy.item(),grad=weights({k:p.grad for k,p in b.named_parameters() if p.grad is not None})))
write(root/'tests/fixtures/networks.json',cases)
