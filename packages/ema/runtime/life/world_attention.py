"""Small observation window shared by world adapters. No polling, model or motor code.

Feed only *committed* visible changes. A key is a public fixture plus a
finite field, never a message or an instruction to the actor.
"""
from dataclasses import dataclass

SPAN=45
SETTLE=2
GAP=180
CAP=4

@dataclass(frozen=True)
class Delta:
    fixture:str
    field:str
    before:int
    after:int
    consumable:bool=False

class Window:
    def __init__(self):
        self.clear()

    def clear(self):
        self.facts={}
        self.origins={}
        self.since=self.last=None

    def expire(self,now):
        if self.since is not None and not self.since<=now<self.since+SPAN:
            self.clear()

    def add(self,change,now,serial=None):
        self.expire(now)
        if change.before==change.after:return False
        key=(change.fixture,change.field)
        old=self.facts.pop(key,None)
        first=self.origins.pop(key,None)
        if serial is None:serial=object()
        if not self.facts:self.since=self.since if old else now
        # Do not bridge a gap in observation. A toggle undone before it
        # settled contributes no evidence and no future work.
        linked=bool(old and old['after']==change.before)
        start=old['before'] if linked else change.before
        # A cup filled and then emptied is not a reverted toggle.
        if start!=change.after or (change.consumable and linked and old['peak']>change.after):
            # Several fields from one atomic write are one occurrence.
            # Keep the first and current revision local, never in the prompt.
            self.origins[key]=(first[0] if linked else serial,serial)
            self.facts[key]=dict(object=change.fixture,field=change.field,before=start,
                                 after=change.after,count=min(15,old['count']+1) if linked else 1,
                                 peak=max(change.before,change.after,old['peak'] if linked else 0))
        if len(self.facts)>4:
            evicted=next(iter(self.facts))
            self.facts.pop(evicted)
            self.origins.pop(evicted)
        self.last=now
        if not self.facts:self.clear()
        return True

    def view(self,now):
        self.expire(now)
        return [dict(row) for row in self.facts.values()]

    def ready(self,now):
        items=self.view(now)
        return bool(items and now-self.last>=SETTLE and
                    len({rev for pair in self.origins.values() for rev in pair})>=2)

def permitted(slots,now):
    # Stored as wall-clock upper bounds, not local time buckets. A restart,
    # midnight, or a clock that goes backwards must not open another slot.
    if not isinstance(slots,list) or any(type(t)!=int or t<0 for t in slots):return False
    return not slots or (now-max(slots)>=GAP and sum(now-t<3600 for t in slots)<CAP)
