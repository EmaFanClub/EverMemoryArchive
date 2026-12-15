"""Explicit Windows transport for an EMA vrc home ticket. No browser, login or account API."""
from pathlib import Path
import os,subprocess as sp,time,sys
import psutil

GAME=Path(os.environ.get('ProgramFiles(x86)','C:/Program Files (x86)'))/'Steam/steamapps/common/VRChat/VRChat.exe'
FLAGS=('--profile=1','--no-vr','--fps=30','-screen-fullscreen','0','-screen-width','1280','-screen-height','720','--osc=19020:127.0.0.1:19021')

def home_plan(busy,ports):
    if busy or ports:return None
    return [GAME.with_name('launch.exe'),*FLAGS]

def check(exe):
    # Steam's "Running" is app-wide, not evidence of any particular profile.
    # Only a single identifiable primary and/or our own OSC-isolated client
    # may coexist. Never adopt a different client or start a third one.
    primary=bound=0
    try:
        for p in psutil.process_iter(['name']):
            if (p.info['name'] or '').lower()!='vrchat.exe':continue
            if Path(p.exe()).resolve()!=exe.resolve():return 'unknown'
            flags=[a for a in p.cmdline()[1:] if a.startswith(('--profile','--osc')) or a=='--no-vr']
            profiles=[a for a in flags if a.startswith('--profile')]
            osc=[a for a in flags if a=='--osc' or a.startswith('--osc=')]
            if profiles==['--profile=1'] and '--no-vr' in flags and osc==[FLAGS[-1]]:
                bound+=1
            elif profiles in ([],['--profile=0']):
                if len(osc)>1:return 'unknown'
                if osc:
                    parts=osc[0].removeprefix('--osc=').split(':')
                    if len(parts)!=3 or not (parts[0].isdigit() and parts[2].isdigit()):return 'unknown'
                    if {int(parts[0]),int(parts[2])} & {19020,19021}:return 'conflict'
                primary+=1
            else:return 'unknown'
        if primary>1 or bound>1:return 'ambiguous'
        if bound:return 'profile-1'
        return 'primary' if primary else 'absent'
    except (psutil.Error,PermissionError,OSError,ValueError):return 'unknown'

def launch_home(plan):
    if sys.platform!='win32':return 64
    initial=plan(False,False);exe=initial[0].with_name('VRChat.exe')
    if not all(f.is_file() for f in (initial[0],exe)):return 66
    ready=check(exe)
    if ready=='profile-1':
        print('vrc home: profile 1 already running; no second launch');return 0
    if ready not in ('absent','primary'):
        print('vrc home: another or unverified client; no launch');return 73
    if any((p.info['name'] or '').lower() in ('launch.exe','start_protected_game.exe') for p in psutil.process_iter(['name'])):
        print('vrc home: launcher busy');return 73
    ports=any(c.laddr.port in (19020,19021) for c in psutil.net_connections('udp4'))
    command=plan(False,ports)
    if not command:print('vrc home: reserved ports unavailable');return 73
    if check(exe)!=ready:
        print('vrc home: client list changed, no launch');return 73
    print('vrc home: requesting Windows official launcher; profile 1 desktop; default destination only',flush=True)
    proc=sp.Popen(command,cwd=command[0].parent,stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL,close_fds=True)
    print('vrc home: official launcher started',flush=True)
    until=time.monotonic()+110
    previous=None;consecutive=0
    while True:
        state=check(exe)
        if state!=previous:print('observed client:',state,flush=True);previous=state
        consecutive=consecutive+1 if state=='profile-1' else 0
        if consecutive>=4:
            print('vrc home: profile 1 desktop client running; account and room not inferred')
            return 0
        if time.monotonic()>until:
            print('vrc home: no verified profile 1 process before deadline; wrapper exit',proc.poll());return 75
        time.sleep(1)

def desktop_status(exe):
    """Read-only fallback: emit only a state, never command lines, credentials or IDs."""
    state=check(exe)
    if state=='profile-1':return 'running'
    if state not in ('primary','absent'):return 'conflict'
    if any((p.info['name'] or '').lower() in ('launch.exe','start_protected_game.exe') for p in psutil.process_iter(['name'])):
        return 'starting'
    if any(c.laddr.port in (19020,19021) for c in psutil.net_connections('udp4')):return 'conflict'
    return 'primary' if state=='primary' else 'ready'

if __name__=='__main__':
    if len(sys.argv)==3 and sys.argv[1]=='--desktop-status':
        print(desktop_status(Path(sys.argv[2])))
        raise SystemExit(0)
    if sys.argv[1:]==['--home']:raise SystemExit(launch_home(home_plan))
    if sys.argv[1:]==['--attach-only']:
        state=check(GAME)
        print('existing client:',state)
        raise SystemExit(0 if state=='profile-1' else 75)
    raise SystemExit(64)
