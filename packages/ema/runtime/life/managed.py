"""Penguin owns this child. Only the private pipes carry observations/decisions."""
import json, os, queue, sys, threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import identity
import keeper

# Never bootstrap from the current working directory or a packaged fixture.
home = Path(os.environ["LIFE_HOME"])
role = Path(os.environ["EMA_LIFE_PERSONA"])
actor = os.environ["EMA_LIFE_ACTOR"]
if (identity.INSTALLED or not home.is_absolute() or home.resolve() != home or
        not role.is_absolute() or role.resolve() != role or role.name != actor or
        home.name != 'state' or home.parent.name != actor):
    raise SystemExit(65)
identity.MANAGED = True
identity.ACTOR, identity.STATE, identity.PERSONA = actor, home, role
identity.SPACES = home.parent / 'spaces'
identity.BINDING = dict(root='personas/'+actor, label=actor)
from service import Life
import continuity

inbox = queue.Queue()
closed = threading.Event()


def receive():
    try:
        for line in sys.stdin:
            inbox.put(json.loads(line))
    finally:
        closed.set()
        inbox.put(None)


def send(**data):
    print('LIFE '+json.dumps(data, separators=(',', ':')), flush=True)


def request(op, **data):
    if not closed.is_set():
        send(op=op, **data)
        try:
            result = inbox.get(timeout=55)
        except queue.Empty:
            raise SystemExit(1)
        if result is not None:
            return result
    # Parent closed during a decision: keep the pending marker and reservation.
    raise SystemExit(0)


class Allowance:
    """The plugin's normal leisure ledger is the only account for managed Life."""
    budget = dict(currency='USD')
    limited = False

    def hold(self, now):
        offer = request('hold')
        self.budget = offer['budget']
        self.renew = offer['renew']
        self.limited = not offer['ok']
        return True if offer['ok'] else None

    def meter(self, now):
        return self.budget

    def settle(self, key, counts):
        # The parent has settled the reservation before returning the decision.
        if not counts.get('settled'):
            raise ValueError('missing budget receipt')

    def close(self):
        pass


class Parent:
    def __init__(self, home, life):
        self.life = life

    def wait(self, timeout):
        life = self.life
        if not closed.is_set():
            job = life.dwelling.get('current') or {}
            send(op='status', actor=actor, nextAt=int(life.next), activity=job.get('id', life.activity),
                 planner='deferred' if life.energy.limited else life.health()['mode'],
                 reason='budget_limit' if life.energy.limited else life.health()['fault'])
        if closed.wait(timeout):
            raise SystemExit(0)

    def close(self):
        pass


def create(home, now):
    if not continuity.projection(home, Path.home()):
        raise SystemExit(65)
    life = Life(home, now, brain=lambda q: request('decide', state=q), energy=Allowance(), stocked=False)
    life.persist()
    return life


if __name__ == '__main__':
    if sys.version_info < (3, 10):
        raise SystemExit(64)
    threading.Thread(target=receive, daemon=True).start()
    try:
        keeper.run_owner(home, create, Parent, lambda _: None)
    except (BlockingIOError, PermissionError):
        raise SystemExit(73)
