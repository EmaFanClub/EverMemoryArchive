"""Single writer and lifecycle. No browser, renderer, platform or model imports."""
import os, signal, sqlite3, time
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
        # Keep writer.lock for an in-place upgrade from the former reader.
        # All current entry points must also own Penguin's exact same lease.
        lease=home/'writer.sqlite'
        if lease.is_symlink():raise ValueError('invalid lease')
        db=sqlite3.connect(lease,isolation_level=None,timeout=0)
        try:
            try:db.execute('BEGIN IMMEDIATE')
            except sqlite3.OperationalError as err:raise BlockingIOError('writer unavailable') from err
            yield
        finally:
            db.close()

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
    if hasattr(life,'serve'):
        return life.serve(gate,stop)
    # A plug-in that supplies only a passive tick is also driven by the same loop.
    from kernel import call
    last=time.monotonic()
    def observe(name,_):
        nonlocal last
        if name=='frame':
            if stop:return None
            now=time.time()
            life.tick(now,time.monotonic()-last)
            return dict(now=now,next=0,prevent=True,errors=0)
        if name=='wait':
            last=time.monotonic()
            if not stop:life.wait_for_events(gate,stop)
            return not stop
        if name!='idle':raise ValueError(name)
    call('serve',{},observe)
