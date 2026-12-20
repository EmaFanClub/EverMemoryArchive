"""HD0's device inventory and handoff to the existing World channel.
Only structural state persists. A ticket (including the line) dies with this process.
The foreground policy and choice are produced by EMA, never a device preference here.
"""
from dataclasses import dataclass
from typing import Optional

# The phone travels with the resident. A station is fixed. Only activities whose
# owner can keep running while a hand is briefly occupied opt into sharing.
DEVICES = (
    dict(id='phone', kind='portable', provides=['message'], needs=['touch'], alongside=True),
    dict(id='computer', kind='station', at='desk', provides=['message'], needs=['screen']),
)
FOCUS = dict(rest='free', meal='shared', drink='shared', music='shared')


def inventory(l, actions):
    h = l.habitat
    free = ['touch', 'screen'] if h['hand'] is None and not l.pendingLine else []
    return dict(operation='message', at=h['at'], revision=h['revision'], free=free,
                media=list(DEVICES), activities=[dict(id=k, attention=v) for k, v in FOCUS.items() if k in actions])


@dataclass
class Ticket:
    key: int
    departure: int
    started: int
    snapshot: dict
    choice: dict
    revision: int
    via: str
    line: str
    invitation: Optional[dict]
    channel: object
    taken: Optional[int] = None
    opened: Optional[int] = None
    opened_revision: Optional[int] = None

    def trace(self):
        d=dict(via=self.via, started=self.started, attention=self.choice['attention'],
               travel=self.choice['from']!=self.choice['at'])
        if self.taken is not None:d['taken']=self.taken
        if self.opened is not None:d['opened']=self.opened
        return d

    def valid(self, l):
        job = l.dwelling['current']
        running = job['id'] if job and job.get('key') == self.key else ('rest' if not job and l.activity == 'resting' else None)
        p, h = self.choice, l.habitat
        device = next((m for m in DEVICES if m['id'] == self.via), None)
        return (self.channel is l.channel and device and device in self.snapshot['media']
                and running == p['action'] and h['revision'] == self.revision and h['hand'] is None
                and h['at'] == (p['at'] if self.taken is not None else self.snapshot['after']))

    def take(self, l, now):
        # This is a real, durable location change, not a render request.
        if l.habitat['at'] != self.choice['at']:
            l.habitat['at'] = self.choice['at']
            l.habitat['revision'] += 1
            self.revision += 1
        self.taken = int(now)

    def proof(self, l):
        return dict(choice=self.choice, snapshot=self.snapshot, taken=self.taken, opened=self.opened,
                    at=l.habitat['at'], revision=l.habitat['revision'], openedRevision=self.opened_revision)


def reserve(l, frame, plan, update, key, now):
    scene, p = frame.get('access'), update.get('access')
    if type(scene) is not dict or type(p) is not dict or p.get('operation') != 'message':return
    if not hasattr(l.channel,'open') or not callable(l.channel.open):return
    via, action = p.get('via'), plan.get('action')
    device = next((m for m in DEVICES if m['id'] == via), None)
    if not device or device not in scene['media'] or not set(device['needs']).issubset(scene['free']):return
    if action not in FOCUS or p.get('action') != action or p.get('from') != scene['at']:return
    attention='alongside' if FOCUS[action]=='shared' else 'foreground'
    if p.get('attention') != attention or (attention=='alongside' and not device.get('alongside')):return
    target = device.get('at', scene['at'])
    if p.get('at') != target or plan.get('to') not in (None,'',target):return
    if p.get('revision') != scene['revision'] or l.habitat['revision'] != scene['revision']+1:return
    if update['course'].get('last',{}).get('via') != via:return
    ticket = Ticket(key,l.departed,int(now),dict(scene,after=plan.get('to') or scene['at']),p,
                    l.habitat['revision'],via,update['outsideLine'],update.get('invitation'),l.channel)
    if ticket.valid(l):return ticket
