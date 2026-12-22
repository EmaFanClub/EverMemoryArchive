import json
from pathlib import Path
BASE = Path(__file__).resolve().parent
MARK = BASE / 'installed-resident'
# A checkout has no real actor. Tests get an unbound identity, never a
# default account. A mounted runtime must provision its own trusted binding.
import re
SPACES = Path(".local/share/ema/actor-spaces")
MANAGED = False
INSTALLED = MARK.is_file()
ACTOR = MARK.read_text().strip() if INSTALLED else 'offline'
IDENTITIES = json.loads((BASE/'identities.json').read_bytes()) if INSTALLED else {
    ACTOR: dict(root='fixtures/offline', label='Offline', service='ema-offline-life')
}
BINDING = IDENTITIES[ACTOR]
if (not re.fullmatch('[a-z][a-z0-9_-]{0,63}',ACTOR)
    or not re.fullmatch('ema-[a-z0-9-]+-life',BINDING['service'])
    or not re.fullmatch(r'[a-z0-9_-]+(?:/[a-z0-9_-]+)+',BINDING['root'])):
    raise RuntimeError('invalid resident binding')
STATE = Path('.local/share') / BINDING['service'] / 'state'
PERSONA = Path('.penguin/data/projects/default_project/agents/system_agent/app/data/ema') / BINDING['root']
if PERSONA.name != ACTOR or STATE.is_absolute() or PERSONA.is_absolute() or '..' in STATE.parts+PERSONA.parts:
    raise RuntimeError('invalid resident binding')
