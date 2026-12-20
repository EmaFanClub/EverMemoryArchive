"""Wait on an injected model, advance the real owner loop. Never open a live room."""
import tempfile, time, json
from pathlib import Path
from check_contact import fixture, send, rows, USAGE, CLIENT
from check_habitat import Example
from service import read

def respond(q):
    assert q['allowed']==['attention']
    time.sleep(.68)
    return dict(usage=USAGE,plan=dict(action='attention',focus='listen',hold=6))

def call(l,now):
    l.pump_calls=True
    l.brain=respond
    return l.signal(dict(op='call',client=CLIENT,revision=l.habitat['revision'],cue='near'),now,time.time)

def check():
    with fixture() as v:
        l=v.l
        v.now=time.time()
        l.next=int(v.now)+900
        wake=l.next
        l.last_call=int(v.now)
        l.emit(v.now)
        t=l.r.clock
        start=time.monotonic()
        assert call(l,v.now)['ok']
        elapsed=time.monotonic()-start
        assert l.pumped>=.38 and l.r.clock-t>=.38 and read(l.out)['clock']>t
        v.now=time.time()
        l.tick(v.now,elapsed)
        assert not l.pumped and abs(l.r.clock-t-elapsed)<.08
        assert l.energy.meter(v.now)['calls']==1 and l.next==wake
        assert not l.contact.freeze and rows(v)[0]['status']=='ok'
        print('listen during a slow call: reading progressed inside wait; exactly one debit, no double time or wake drift')
    with tempfile.TemporaryDirectory() as td:
        e=Example(Path(td))
        l=e.life
        try:
            e.now=int(time.time())-1
            e.step('cook')
            l.dwelling['current']['end']=time.time()+.27
            assert call(l,time.time())==dict(ok=False,reason='expired')
            assert l.dwelling['last']['status']=='completed' and not l.dwelling['current']
            assert not l.contact.effect and l.energy.meter(time.time())['calls']==2
            print('cooking finished before a late attention reply: completion kept, expired focus discarded')
        finally:l.close()
    with fixture() as v:
        l=v.l
        def move(cue,seat,activity):
            v.now+=1
            assert send(v,'near',cue,visitor=dict(seat=seat,activity=activity))['ok']
        move('near','away','free')
        move('beside','sofa','sit')
        move('beside','sofa','read')
        move('beside','sofa','read')
        assert v.f()['recentNearby']==['beside','sit','read']
        assert not send(v,'near','beside',visitor=dict(seat='sofa',activity='read',draft='private'))['ok']
        assert l.energy.meter(v.now)['calls']==0
        l.persist()
        assert 'recentNearby' not in json.dumps(rows(v))
        assert all(b'recentNearby' not in f.read_bytes() for f in v.root.glob('*.json'))
        v.now+=18
        assert 'recentNearby' not in v.f() and v.f()['contact']=='beside'
        move('near','away','free')
        assert send(v,'gone')['ok'] and not l.contact.changes
        assert 'recentNearby' not in v.f()
        print('nearby: coarse only, last three changes, no wake, no save, expires at 18 s or departure')
    with fixture() as v:
        for p in [dict(action='rest'),dict(action='next',untilEnd=False),dict(action='next',untilEnd=True,seconds=0),
                  dict(action='read',untilEnd=1),dict(action='read',untilEnd=True,seconds=None)]:
            try:v.l.run_plan(p,v.now)
            except ValueError:pass
            else:raise AssertionError(p)
        v.l.run_plan(dict(action='next',untilEnd=True),v.now)
        assert v.l.until and v.l.next>=v.now+60
        print('page end is a valid standalone wake condition; other invalid plans still rejected')

if __name__=='__main__':check()
