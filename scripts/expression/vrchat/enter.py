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
    other=0;bound=0
    try:
        for p in psutil.process_iter(['name']):
            if (p.info['name'] or '').lower()!='vrchat.exe':continue
            # Do not emit, save or forward a command line or any account values.
            if Path(p.exe()).resolve()!=exe.resolve():return 'unknown'
            flags=[a for a in p.cmdline()[1:] if a.startswith(('--profile=','--osc=')) or a=='--no-vr']
            profiles=[a for a in flags if a.startswith('--profile=')]
            if profiles==['--profile=1'] and '--no-vr' in flags and '--osc=19020:127.0.0.1:19021' in flags:bound+=1
            else:other+=1
        if bound==1:return 'profile-1'
        if bound>1:return 'ambiguous'
        return 'other' if other else 'absent'
    except (psutil.Error,PermissionError,OSError):return 'unknown'

def launch_home(plan):
    if sys.platform!='win32':return 64
    initial=plan(False,False);exe=initial[0].with_name('VRChat.exe')
    if not all(f.is_file() for f in (initial[0],exe)):return 66
    ready=check(exe)
    if ready=='profile-1':
        print('vrc home: profile 1 already running; no second launch');return 0
    if ready!='absent':
        print('vrc home: another or unverified client; no launch');return 73
    if any((p.info['name'] or '').lower() in ('launch.exe','start_protected_game.exe') for p in psutil.process_iter(['name'])):
        print('vrc home: launcher busy');return 73
    ports=any(c.laddr.port in (19020,19021) for c in psutil.net_connections('udp4'))
    command=plan(False,ports)
    if not command:print('vrc home: reserved ports unavailable');return 73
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

if __name__=='__main__':
    if sys.argv[1:]==['--home']:raise SystemExit(launch_home(home_plan))
    if sys.argv[1:]==['--attach-only']:
        state=check(GAME)
        print('existing client:',state)
        raise SystemExit(0 if state=='profile-1' else 75)
    raise SystemExit(64)
