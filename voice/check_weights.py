import torch
from rvc_python.lib.infer_pack.models import SynthesizerTrnMs768NSFsid
c = torch.load('amiya_255e_9690s.pth', map_location='cpu', weights_only=True)
n = SynthesizerTrnMs768NSFsid(*c['config'], is_half=False)
del n.enc_q
result = n.load_state_dict(c['weight'], strict=False)
print(result)
