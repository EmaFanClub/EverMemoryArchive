"""Synchronous owner-side port to the TypeScript Life kernel. Never replay a call."""
import json
import os
from pathlib import Path
from queue import SimpleQueue
import shutil
import subprocess
import threading
from weakref import finalize

_here = Path(__file__).resolve().parent
_local = threading.local()


def _start():
    entry, bundle = _here / 'kernel.mjs', _here / 'life-kernel.mjs'
    package = _here.parents[1]
    checkout = (_here.parts[-4:] == ('packages', 'ema', 'runtime', 'life')
                and (package / 'package.json').is_file() and not bundle.exists()
                and not (_here / 'installed-resident').exists())
    reads = [entry, package / 'src', package / 'package.json'] if checkout else [entry, bundle]
    args = [shutil.which('node') or 'node', '--no-warnings', '--permission']
    args.extend('--allow-fs-read=' + str(path) for path in reads)
    args.append(str(entry))
    if checkout:
        args.append('--checkout')
    return subprocess.Popen(args, cwd=_here, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, close_fds=True,
                            env={'SystemRoot': os.environ['SystemRoot']} if os.name == 'nt' else {},
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))


def _read(stream, replies):
    try:
        for line in stream:
            replies.put(line)
    finally:
        replies.put(None)


def _stop(child):
    if child.poll() is None:
        child.kill()
    child.wait()
    child.stdin.close()
    child.stdout.close()


class _Port:
    def __init__(self):
        self.child = _start()
        self.close = finalize(self, _stop, self.child)
        self.replies = SimpleQueue()
        threading.Thread(target=_read, args=(self.child.stdout, self.replies), daemon=True).start()

    def exchange(self, frame):
        try:
            self.child.stdin.write(frame)
            self.child.stdin.flush()
            # Bound only kernel work, not real owner effects or the simulated clock.
            return json.loads(self.replies.get(timeout=10))
        except Exception:
            self.close()
            raise RuntimeError('life kernel transport failed') from None


def _encode(message):
    return (json.dumps(message, allow_nan=False, separators=(',', ':')) + '\n').encode()


def call(op, data, effect=None):
    """Effects run on the calling thread and may call this same port recursively."""
    try:
        frame = _encode(['call', op, data])
    except (TypeError, ValueError, OverflowError):
        raise ValueError('invalid request') from None
    if not hasattr(_local, 'port'):
        _local.port = _Port()
    port = _local.port
    while True:
        kind, *args = port.exchange(frame)
        if kind == 'ok':
            return args[0]
        if kind == 'invalid':
            raise ValueError('invalid request')
        if kind != 'effect':
            raise RuntimeError('life kernel failed')
        try:
            frame = _encode(['ok', effect(*args)])
        except Exception:
            frame = _encode(['failed'])
        except BaseException:
            port.close()
            raise
