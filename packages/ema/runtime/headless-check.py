"""Read through a restart with a fake decision source and a synthetic local book."""
from pathlib import Path
import json, os, signal, sys, time
from unittest.mock import patch

def forbid(event,args):
    if event in ('socket.connect','socket.bind','socket.getaddrinfo'):
        raise AssertionError('unexpected network operation')

sys.addaudithook(forbid)
if sys.argv[1:] == ['lease']:
    from keeper import exclusive
    try:
        with exclusive(Path.home()):print('admitted')
    except BlockingIOError:
        print('busy')
    raise SystemExit

# Install the clock before importing Life: its tick and decision defaults
# capture time.time. Only the two disposable DEMO-03 processes use this.
if sys.argv[1:]:
    assert sys.argv[1:] in (['first'], ['restart'])
    start=1797696200
    now=start+(60 if sys.argv[1]=='restart' else 0)
    time.time=time.monotonic=lambda:now

from service import Life, main
from keeper import exclusive, run_owner
from library_world import Book
import room
room.classic=lambda: Book('Sample','Example','A','offline','fixture','line one. '*750)

def standalone(restart):
    import course, dwelling, trajectory
    from identity import ACTOR, BINDING, STATE, INSTALLED
    home=Path(os.environ['LIFE_HOME'])
    assert not INSTALLED and ACTOR=='offline' and BINDING['root']=='fixtures/offline'
    assert home==Path.home()/STATE and home.exists()==restart
    calls=[]
    handlers={}
    def choose(packet):
        calls.append(packet['event'])
        assert 'brew' in packet['allowed'] and not packet.get('contact')
        return dict(plan=dict(action='brew',seconds=600),
                    lifeUpdate=dict(course=dict(v=1,scope=course.SCOPE),audit={}),
                    usage=dict(cache_write=20,cache_read=0,output=10))

    class ClockGate:
        def __init__(self,root,life):
            self.life=life
            assert not life.channel and not life.contact.client
            assert bool(life.dwelling['last'])==restart
            if restart:assert course.valid(life)==dict(v=1,scope=course.SCOPE)
            # The keeper must refuse a second owner before constructing it.
            def duplicate(*args):raise AssertionError('second owner admitted')
            try:run_owner(root,duplicate,duplicate,duplicate)
            except OSError:pass
            else:raise AssertionError('second writer not refused')
        def wait(self,seconds):
            global now
            assert 0<seconds<=8 and now<=start+60
            life=self.life
            if not life.dwelling['last']:
                assert not restart and not dwelling.cups(life.dwelling)[1]
                now+=seconds
                return
            assert life.dwelling['last']['status']=='completed'
            handlers[signal.SIGTERM](signal.SIGTERM,None)
        def close(self):pass

    with patch('signal.signal',handlers.__setitem__):
        run_owner(home,lambda root,at:Life(root,at,choose),ClockGate,lambda root:None)
    assert calls==([] if restart else ['clock'])
    state=json.loads((home/'resume.json').read_bytes())
    assert state['worldState']['world']=='hd0' and state['habitat']['at']=='table'
    assert state['dwelling']['cups']==[0,150] and state['next']==start+5+600
    rows=trajectory.page(home,now)['rows']
    row,=rows
    assert row['trigger']=='timer' and row['status']=='ok' and row['next']==state['next']
    assert row['id']==state['dwelling']['last']['key']
    assert row['execution']==dict(action='brew',start=start+5,until=start+53,stage='completed',at=start+53)
    return dict(actor=ACTOR,rows=rows,**{k:state[k] for k in ('worldState','habitat','dwelling','next','course')})

if sys.argv[1:]:
    print(json.dumps(standalone(sys.argv[1]=='restart')))
    raise SystemExit

home=Path.home()/'ledger'
now=1797696200
calls=[]
def decide(packet):
    calls.append(packet['event'])
    return dict(plan=dict(action='read',seconds=400,untilEnd=True,line=0),
                usage=dict(cache_write=1100,cache_read=600,output=120))
denied=False
try:main()
except SystemExit as exc:
    denied='installed actor' in str(exc)
assert denied and not home.exists()
single=False
with exclusive(home):
    try:
        with exclusive(home):raise AssertionError('duplicate writer')
    except OSError:
        single=True
    a=Life(home,now,decide)
    assert 'bili' not in a.actions(now)
    a.decide(now,lambda:now)
    for n in range(12):
        now+=1
        a.tick(now,1,lambda:now)
    pos=a.r.cursor['row']
    assert pos>0 and a.activity=='reading' and len(calls)==1
    alarm=a.next
    cost=a.energy.meter(now)
    assert cost['calls']==1 and cost['spent']>0
    a.close()
with exclusive(home):
    b=Life(home,now+1,decide)
    restored=b.activity=='reading' and b.r.cursor['row']==pos
    alarm_unchanged=b.next==alarm
    b.tick(now+2,1,lambda:now+2)
    budget=b.energy.meter(now+2)
    # The sleep branch polls only a local reply receipt. Receiving one
    # releases the wait, not the scheduled sleep, and spends no extra turn.
    class ReceiptGate:
        def __init__(self):self.waits=[]
        def wait(self,seconds):
            assert 0 < seconds <= .35 and not self.waits
            self.waits.append(seconds)
    gate=ReceiptGate()
    with patch.dict(b.dwelling,current=dict(id='sleep',start=now,end=int(time.time())+60)), \
            patch('continuity.response',return_value={'test':True}) as receipt:
        b.wait_for_events(gate,[])
        assert receipt.call_count==1 and receipt.call_args.args[0] is b
        assert len(gate.waits)==1 and b.next==alarm and b.energy.meter(now+2)==budget
    b.close()
# Interrupt after a successful apply, before the terminal checkpoint.
# Recovery never replays the turn or shortens a legitimate long interval.
import course
sandbox=Path.home()/'pending'
def long_rest(_):
    return dict(plan=dict(action='rest',seconds=3600),
                lifeUpdate=dict(course=dict(v=1,scope=course.SCOPE),audit={}),
                usage=dict(cache_write=10,cache_read=0,output=1))
p=Life(sandbox,now,long_rest)
saved={}
def snapshot(*_):saved.update(json.loads((sandbox/'resume.json').read_bytes()))
with patch('reflection.commit',side_effect=snapshot):p.decide(now,lambda:now)
p.close()
assert saved['pending'] and saved['next']==now+3600
saved['next']+=.25  # older readers stored fractional Unix deadlines
(sandbox/'resume.json').write_text(json.dumps(saved),encoding='utf8')
p=Life(sandbox,now+1,long_rest)
assert p.next==now+3601
p.close()

# Exercise the actual owner loop with a different world and a failed port.
# The injected instance knows neither a dwelling nor a reading cursor.
events=[]
class OtherWorld:
    def __init__(self, root, now):events.append('opened')
    def tick(self, now, elapsed):events.append('tick')
    def wait_for_events(self,gate,stop):
        events.append('yield')
        stop.append(True)
    def close(self):events.append('saved')
class Gate:
    def __init__(self,root,life):pass
    def close(self):events.append('detached')
def broken(*args):raise RuntimeError('fixture failure')
with patch("signal.signal"):
    run_owner(home,OtherWorld,Gate,lambda home:None)
    assert events==['opened','tick','yield','detached','saved']
    try:run_owner(home,OtherWorld,broken,lambda home:None)
    except RuntimeError as e:assert str(e)=='fixture failure'
    else:raise AssertionError("gate not exercised")
    assert events[-2:]==['opened','saved']
with exclusive(home):pass
"""Run inside the disposable assembled image with the headless-check fixtures."""
import home_state, dwelling
from world_state import WorldState, digest

root = Path.home()/'world-test'
stamp = now + 100
owner = Life(root,stamp,decide)
owner.next = stamp + 900
owner.persist()
legacy = json.loads(owner.store.read_bytes())
assert legacy.pop('worldState')['world'] == 'hd0'
owner.close()
owner.store.write_text(json.dumps(legacy))
owner = Life(root,stamp,decide)


def view(at):
    return home_state.observe(owner,stamp+at)


def select(frame,name,index):
    return {k:frame[k] for k in ('world','revision','at')} | dict(id=name,turn=digest(index))


def act(req,at):
    return home_state.act(owner,req,stamp+at)


def offered(frame):
    return {row['id'] for row in frame['offers']}


# Selection must be fresh, not a guess from dialogue or a rendering tick.
first = view(0)
assert {'brew','move.desk','read'} <= offered(first)
assert not {'refill','bili','hug','drink','send'} & offered(first)
assert not act(select(first,'drink',1),1)['ok']
assert not act(select(first,'brew',1) | dict(world='other'),1)['ok']
assert not act(select(first,'brew',1),91)['ok']
assert not owner.dwelling['current']
owner.emit(stamp+1)
req = select(first,'brew',2)
assert act(req,2)['stage']=='started'
assert act(req,3)['duplicate']
assert act(select(first,'move.desk',2),3)['reason']=='conflict'
assert act(select(first,'move.desk',3),3)['reason']=='stale'
assert offered(view(3))=={'break_activity'}
assert dwelling.project(owner,stamp+3)['active'][0]=='brew'
assert owner.question(stamp+3)['home']['nowDoing']=='brew'
assert not dwelling.cups(owner.dwelling)[1]
owner.close()
owner = Life(root,stamp+4,decide)
assert act(req,5)['duplicate'] and owner.dwelling['current']['start']==stamp+2
owner.advance_world(stamp+52,1)
finished = view(53)
assert finished['last']['status']=='completed'
assert 'drink' in offered(finished)
assert owner.question(stamp+53)['home']['myCupMl']==150
assert dwelling.project(owner,stamp+53)['cups']==[0,150]
assert next(o for o in finished['objects'] if o['id']=='cup')['state']=='150毫升'

# A competing scene write wins. Old offers do not overwrite it.
room = dict(op='serve',skill='lamp_off',client='0'*36,
            revision=owner.habitat['revision'],serial=owner.dwelling['rev'])
assert owner.signal(room,stamp+54)['ok']
assert act(select(finished,'drink',4),55)['reason']=='stale'
assert next(o for o in view(55)['objects'] if o['id']=='lamp')['state']=='关'
assert act(select(view(55),'drink',5),56)['stage']=='started'
assert act(select(view(57),'break_activity',6),58)['stage']=='cancelled'
assert view(59)['last']['status']=='cancelled' and owner.dwelling['current'] is None
owner.advance_world(stamp+78,1)
assert dwelling.cups(owner.dwelling)==[0,150]

# No phantom action, stale receipt or moved body on an aborted atomic write.
move = select(view(79),'move.desk',7)
saved = owner.store.read_bytes()
before = (owner.habitat['at'],owner.since,owner.history[:])
with patch.object(owner,'persist',side_effect=OSError('no space')):
    assert act(move,80)['reason']=='failed'
assert (owner.habitat['at'],owner.since,owner.history)==before and saved==owner.store.read_bytes()
assert act(move,81)['stage']=='completed' and owner.habitat['at']=='desk'
assert act(select(view(82),'read',8),83)['stage']=='started'
assert view(84)['self']['activity']=='读书'
assert owner.next == stamp+900 and not owner.contact.client
assert len(calls)==1
owner.close()
owner = Life(root,stamp+88,decide)
assert (owner.activity,owner.habitat['at'],owner.next)==('reading','desk',stamp+900)
assert dwelling.cups(owner.dwelling)==[0,150] and owner.dwelling['current'] is None
owner.close()

# A second schema can use the exact same admission, commit and restore paths.
garden = WorldState('garden', rows={'a':0})
def inspect(at):
    return garden.frame(at,garden.parts['rows'],{'place':'温室','activity':'休息'},[],{'seed':'播种'})
def prepare(choice):
    assert choice=='seed'
    garden.parts['rows']['a']+=1
    return 'completed',None
store = {}
def save():
    store.update(json.loads(json.dumps(garden.fields())))
cmd = select(inspect(1),'seed',1)
assert garden.select(cmd,2,inspect,prepare,save)['ok']
garden = WorldState('garden',rows={})
garden.restore(store)
assert garden.select(cmd,3,inspect,prepare,save)['duplicate'] and garden.parts['rows']=={'a':1}
try:WorldState('somewhere',rows={}).restore(store)
except ValueError:pass
else:raise AssertionError('cross-world data')
# The outward view is structural; no chat, routing or token in the feed.
import device_session
owner=Life(root,stamp+89,decide)
owner.habitat['at']='sofaWindow'
owner.pose(stamp+89,'resting')
def device(via,phase,at,token='a'):
    return device_session.handle(owner,dict(via=via,phase=phase,token=token*64,
                route='f'*64,since=1),stamp+at)
with patch('continuity.publish',return_value=True):
    assert device('phone','opening',90)['ok']
    assert not device('phone','active',90)['ok']
    assert device('phone','active',92)['device']['phase']=='active'
    assert device('phone','posted',93)['device']['phase']=='posted'
    assert owner.habitat['at']=='sofaWindow'
    assert device('computer','opening',95,'b')['delay']==3000
    assert not device('computer','active',96,'b')['ok']
    assert device('computer','active',99,'b')['ok'] and owner.habitat['at']=='desk'
    assert not device('computer','posted',100,'a')['ok']
    assert device('computer','posted',101,'b')['ok']
    body=json.loads(owner.out.read_bytes())['home']['device']
    assert set(body)=={'world','via','phase','begin','until'} and body['via']=='computer'
    assert device_session.project(owner,(stamp+128)*1000) is None
    assert device('phone','opening',130,'c')['ok']
    owner.habitat['revision']+=1
    assert not device('phone','active',132,'c')['ok']
    assert owner.next==stamp+900 and not owner.contact.client
owner.close()
owner=Life(root,stamp+135,decide)
assert owner.habitat['at']=='desk' and not device_session.project(owner,(stamp+135)*1000)
owner.close()
import media_access, owner as gate, course
probe_time=1797819000
h=Path.home()/'pocket'
probes=[]
def quiet(packet):
    probes.append(packet['courseFrame']['opening'])
    return dict(plan=dict(action='rest',seconds=300),usage=dict(cache_write=20,cache_read=0,output=10))
host=Life(h,probe_time,quiet)
host.channel=lambda *args: (_ for _ in ()).throw(AssertionError("no post"))
host.channel.open=lambda:True
before=host.habitat.copy()
assert media_access.pocket(host)=='pocket'
assert {'touch','screen'}==set(media_access.inventory(host,['rest'])['free'])
host.habitat['hand']=1
assert media_access.inventory(host,['rest'])['free']==['touch']
assert device_session.devices(host)==['phone']
host.habitat['hand']=None
host.dwelling['current']={'id':'shower'}
assert media_access.pocket(host)=='dry' and not device_session.devices(host)
assert not media_access.inventory(host,['rest'])['free']
host.dwelling['current']=None
assert media_access.pocket(host)=='pocket' and host.habitat==before
assert not gate.with_departure(host,probe_time,probe_time-299)['ok']
assert not gate.with_departure(host,probe_time,0)['ok']
assert not probes
with patch('service.time.time',return_value=probe_time):
    assert gate.with_departure(host,probe_time,probe_time-301)==dict(ok=True,stage='quiet')
assert not host.opening and not host.onceAway and not host.departed and not host.lineAttempt
host.close()
host=Life(h,probe_time+90,quiet)
host.channel=lambda:None
host.channel.open=lambda:True
assert not gate.with_departure(host,probe_time+90,probe_time-301)['ok']
assert probes==[True] and not host.pendingLine
host.close()
print(json.dumps(dict(phonePocket=True,showerAway=True,oneChance=True,qqPhone=True,qqComputer=True,sharedWorld=True,textAction=True,otherWorld=True,sleepReceipt=True,viewers=0,singleOwner=single,resumed=restored,noCredentials=denied,
                      budgetRetained=cost==budget,unchangedAlarm=alarm_unchanged,noBrowser=not a.can_browse,
                      noReplay=len(calls)==1,decisions=len(calls),row=pos)))
