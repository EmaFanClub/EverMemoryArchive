from identity import STATE, PERSONA, ACTOR
"""User-local read-only snapshot stream over their existing SSH. No listening socket."""
import sys,os,time,json,subprocess
from pathlib import Path
home=Path.home()/STATE
def flow():
    previous=None
    deadline=time.monotonic()+86400
    while time.monotonic()<deadline:
        try:
            s=json.loads((home/'now.json').read_bytes())
            live=time.time()-s['at']<85
            if not live:s['status']='stale'
            if previous!=s['seq'] or not live:
                print(json.dumps(s,ensure_ascii=False,separators=(',',':')),flush=True)
                previous=s['seq']
        except (FileNotFoundError,ValueError):pass
        if '--once' in sys.argv:return
        time.sleep(.2)
if __name__=='__main__':
    try:flow()
    except (BrokenPipeError,KeyboardInterrupt):os._exit(0)
