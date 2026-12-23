"""One-time downloads only. Speech generation itself never accesses the network."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen
import shutil

root = Path(__file__).resolve().parent
catalog = json.loads((root / 'piper-catalog.json').read_text(encoding='utf-8-sig'))
languages = json.loads((root / 'languages.json').read_text(encoding='utf-8'))
target = root / 'piper-models'
target.mkdir(exist_ok=True)
for language in languages.values():
    model = language['model']
    for remote, metadata in catalog[model]['files'].items():
        name = remote.rsplit('/', 1)[-1]
        if name == 'MODEL_CARD':
            name = model + '.MODEL_CARD'
        destination = target / name
        if destination.exists() and hashlib.md5(destination.read_bytes()).hexdigest() == metadata['md5_digest']:
            continue
        print('Downloading', name, flush=True)
        temporary = destination.with_suffix(destination.suffix + '.download')
        with urlopen('https://huggingface.co/rhasspy/piper-voices/resolve/main/' + remote, timeout=120) as response, temporary.open('wb') as output:
            shutil.copyfileobj(response, output)
        if hashlib.md5(temporary.read_bytes()).hexdigest() != metadata['md5_digest']:
            raise RuntimeError('Download checksum mismatch: ' + name)
        temporary.replace(destination)
print('All offline voices ready', flush=True)
