"""One resident-owned world, many views. No renderer, platform or clock loop.

Parts live in the owner's existing atomic save. A view is neither a second
store nor an instruction. Only the owner may resolve a displayed choice.
"""
from copy import deepcopy
from hashlib import sha256
import json
import re
from secrets import token_hex


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False,
                             separators=(',', ':')).encode()).hexdigest()


def code(s):
    return isinstance(s, str) and re.fullmatch(r'[A-Za-z][A-Za-z0-9_.:-]{0,63}', s)


def key(s):
    return isinstance(s, str) and re.fullmatch('[a-f0-9]{64}', s)


def reject(reason):
    return dict(ok=False, reason=reason)


class WorldState:
    """The adapter names the parts and projects observable facts and offers.

    No durable outbox: a turn is either committed in the same save as the
    mutation, or has no receipt. Restart invalidates outstanding offers.
    """
    def __init__(self, world, **parts):
        if not code(world) or not parts or not all(code(k) and k != 'worldState' for k in parts):
            raise ValueError('world schema')
        self.world = world
        self.parts = parts
        self.epoch = token_hex(16)
        self.receipts = []

    def restore(self, raw):
        meta = raw.get('worldState')
        if meta is not None:
            if (not isinstance(meta, dict) or meta.get('v') != 1 or meta.get('world') != self.world
                    or not isinstance(meta.get('receipts'), list) or len(meta['receipts']) > 16
                    or not self.parts.keys() <= raw.keys()):
                raise ValueError('foreign world save')
            for row in meta['receipts']:
                if (not isinstance(row, dict) or not key(row.get('turn')) or not code(row.get('id'))
                        or row.get('stage') not in ('started','completed','cancelled')
                        or set(row) != {'turn','id','stage'}):
                    raise ValueError('world receipt')
            self.receipts = list(meta['receipts'])
        # Preserve legacy keys, with no nested duplicate of the same facts.
        for k in self.parts:
            if k in raw:
                if type(raw[k]) is not type(self.parts[k]):
                    raise ValueError('world part')
                self.parts[k] = raw[k]

    def fields(self):
        return dict(**self.parts, worldState=dict(v=1, world=self.world, receipts=self.receipts))

    def frame(self, at, version, subject, objects, offers, last=None):
        """version tracks semantic changes, never heartbeats or camera frames."""
        if not all(code(k) for k in offers):
            raise ValueError('invalid offer')
        return dict(v=1, world=self.world, at=at, self=subject,
                    revision=digest([self.epoch, self.world, version, at]),
                    objects=objects, offers=[dict(id=k,label=v) for k,v in offers.items()],
                    **({'last':last} if last else {}))

    def select(self, request, now, observe, prepare, persist):
        """Re-observe under the writer lock. No automatic replay or follow-up.

        prepare mutates in memory and returns a stage and a rollback for
        transient adapter fields. Persist commits parts + receipt together.
        """
        if (type(request) is not dict or set(request) != {'world','id','at','revision','turn'}
                or request['world'] != self.world or not key(request['revision'])
                or not key(request['turn']) or not code(request['id']) or type(request['at']) is not int):
            return reject('invalid')
        choice, turn, at = request['id'], request['turn'], request['at']
        for row in self.receipts:
            if row['turn'] == turn:
                if row['id'] != choice:
                    return reject('conflict')
                return dict(ok=True,id=choice,stage=row['stage'],duplicate=True)
        if not 0 <= now-at <= 90000:
            return reject('expired')
        view = observe(at)
        if request['revision'] != view['revision']:
            return reject('stale')
        if choice not in {o['id'] for o in view['offers']}:
            return reject('unavailable')
        before = deepcopy(self.parts)
        previous = self.receipts
        undo = None
        try:
            stage, undo = prepare(choice)
            if stage not in ('started','completed','cancelled'):
                raise ValueError('invalid stage')
            self.receipts = (previous + [dict(turn=turn,id=choice,stage=stage)])[-16:]
            persist()
        except Exception:
            self.parts = before
            self.receipts = previous
            if undo:
                undo()
            raise
        self.epoch = token_hex(16)
        return dict(ok=True,id=choice,stage=stage,duplicate=False)
