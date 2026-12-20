"""Single writer and lifecycle. No browser, renderer, platform or model imports."""
import os, signal, time
from contextlib import contextmanager

@contextmanager
def exclusive(home):
    home.mkdir(mode=0o700,parents=True,exist_ok=True)
    with (home/'writer.lock').open('a+b') as lock:
        if os.name=='nt':  # Offline checkouts may be on Windows.
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield

def run_owner(home,create,open_gate,channel):
    os.umask(0o077)
    with exclusive(home):
        life=create(home,time.time())
        try:
            life.channel=channel(home)
            gate=open_gate(home,life)
            try:
                serve(life,gate)
            finally:
                gate.close()
        finally:
            life.close()

def serve(life,gate):
    stop=[]
    for sig in (signal.SIGINT,signal.SIGTERM):signal.signal(sig,lambda *_:stop.append(1))
    last=time.monotonic()
    while not stop:
        life.tick(time.time(),time.monotonic()-last)
        last=time.monotonic()
        life.wait_for_events(gate,stop)
