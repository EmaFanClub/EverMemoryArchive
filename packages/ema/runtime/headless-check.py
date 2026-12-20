"""Read through a restart with a fake decision source and a synthetic local book."""
from pathlib import Path
import json, sys, time
from unittest.mock import patch

def forbid(event,args):
    if event in ('socket.connect','socket.bind','socket.getaddrinfo'):
        raise AssertionError('unexpected network operation')

sys.addaudithook(forbid)
from service import Life, main
from keeper import exclusive, run_owner
from library_world import Book
import room
room.classic=lambda: Book('Sample','Example','A','offline','fixture','line one. '*750)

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
print(json.dumps(dict(otherWorld=True,sleepReceipt=True,viewers=0,singleOwner=single,resumed=restored,noCredentials=denied,
                      budgetRetained=cost==budget,unchangedAlarm=alarm_unchanged,noBrowser=not a.can_browse,
                      noReplay=len(calls)==1,decisions=len(calls),row=pos)))
