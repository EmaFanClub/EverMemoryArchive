"""Offline only. The writer, ledger, durable cups and Inspector are real.
The clock, private archive, visitors and decision function are test doubles.
"""
from pathlib import Path
from contextlib import contextmanager
from threading import Event
import tempfile,json,sys
import dwelling as d
from check_habitat import Example,Life,forbidden
from trajectory import page
from world_attention import Delta,Window,permitted
from service import read

class Room:
    def __init__(self,home):
        e=Example(home)
        self.home,self.l,self.t=home,e.life,e.now
        self.l.next=self.t+1800
        self.l.persist()
        self.calls=[]
        self.l.brain=self.brain
        self.action='attention'
        self.client='a'*36
    def brain(self,q):
        self.calls.append(q)
        return dict(plan=dict(action=self.action,focus='stay',revision=q['habitat']['revision']),
                    usage=dict(cache_read=0,cache_write=90,output=18))
    def send(self,n,op='near',idle=True,**args):
        l=self.l
        if op=='near':
            args.update(cue='near',visitor=dict(seat='away',activity='free'))
            if idle is not None:args.update(ambient=idle)
        return l.signal(dict(op=op,client=self.client,revision=l.habitat['revision'],**args),self.t+n,lambda:self.t+n)
    def do(self,n,key):
        assert self.send(n,'serve',serial=self.l.dwelling['rev'],skill=key)['ok']
    def tea(self,n=0,idle=True):
        assert self.send(n,idle=idle)['ok']
        self.do(n+1,'brew')
        self.do(n+2,'drink')
        self.do(n+3,'drink')
    def wait(self):
        self.l.pulse.job['future'].result(timeout=3)
    def turn(self,n):
        assert self.send(n)['ok']
        self.wait()
        assert self.send(n+1)['ok']
        assert self.l.pulse.job is None
    def reopen(self,n):
        self.l.close()
        self.l=Life(self.home,self.t+n,self.brain,forbidden)
    def rows(self):
        return page(self.home,self.t+4000)['rows']

@contextmanager
def room():
    with tempfile.TemporaryDirectory() as tmp:
        r=Room(Path(tmp))
        try:yield r
        finally:r.l.close()

def sample():
    with room() as r:
        l=r.l
        r.tea()
        assert not r.send(3,'serve',serial=1,skill='drink')['ok']
        assert not r.send(3,idle=1)['ok']
        assert l.question(r.t+3)['nearbyChanges']==[dict(object='tea',field='otherCupMl',before=0,after=50,peak=150,count=3)]
        assert d.project(l,r.t+3)['pulse']==dict(phase='batch',objects=['tea'],count=3)
        r.send(4)
        l.tick(r.t+5,1,lambda:r.t+5)
        assert not r.calls and not r.rows()
        r.turn(6)
        assert len(r.calls)==1
        q=r.calls[0]
        assert q['event']=='presence' and q['window'] and q['allowed']==['attention','refill']
        assert not {'touches','nearbySkills','review'}&q.keys()
        assert not l.dwelling['current'] and l.next==r.t+1800 and l.energy.meter(r.t)['calls']==1
        assert 'nearbyChanges' not in l.question(r.t+8)
        row=r.rows()[0]
        assert row['trigger']=='ambient' and row['plan']['focus']=='stay' and row['status']=='ok'
        assert row['sense']['ambient']==[dict(object='tea',count=3)]
        assert 'otherCupMl' not in json.dumps(row) and 'nearbyChanges' not in read(l.store)
        r.send(12);r.send(20)
        assert len(r.calls)==1
        return page(r.home,r.t+20)

def test():
    sample()
    with room() as r:
        r.do(0,'brew')
        r.send(1);r.do(2,'drink')
        r.send(6)
        assert r.l.question(r.t+7)['nearbyChanges'][0]['count']==1 and not r.calls
        r.send(10);r.send(25);r.send(39);r.send(48)
        assert not r.calls and not r.l.question(r.t+49).get('nearbyChanges')
    with room() as r:
        r.tea()
        r.do(4,'drink')
        assert r.l.question(r.t+4)['nearbyChanges'][0]['peak']==150
        r.action='refill'
        r.turn(7)
        j=r.l.dwelling['current']
        assert j['id']=='refill' and j['origin']=='ambient' and d.cups(r.l.dwelling)==[0,0]
        assert d.finish(r.l,j['end']) and d.cups(r.l.dwelling)==[150,0]
        assert r.rows()[0]['execution']['stage']=='completed'
        assert r.l.next==r.t+1800 and r.l.energy.meter(r.t)['held']==0
    with room() as r:
        l=r.l
        l.dwelling.update(cups=[0,50],tea=1)
        d.begin(l,'drink',r.t,20)
        r.send(0);r.do(1,'refill');r.send(5)
        assert len(l.question(r.t+5)['nearbyChanges'])==2
        assert not r.calls and not l.pulse.job
    with room() as r:
        # A scheduled decision can use a lone sip without paying twice.
        l=r.l
        r.do(0,'brew');r.send(1);r.do(2,'drink')
        l.next=r.t+7
        def ordinary(q):
            answer=r.brain(q)
            answer['plan'].update(action='rest',seconds=180)
            return answer
        l.brain=ordinary
        r.send(6);l.tick(r.t+7,1,lambda:r.t+7)
        assert len(r.calls)==1 and not r.calls[0].get('window') and not l.pulseSlots
        assert r.calls[0]['nearbyChanges'][0]['after']==100 and r.rows()[0]['status']=='ok'
        assert r.rows()[0]['trigger']=='timer' and l.energy.meter(r.t)['calls']==1
    for case in ('sleep','gone','chat','off','mismatch','budget','imminent','visit','undo','old'):
        with room() as r:
            l=r.l
            if case=='sleep':d.begin(l,'sleep',r.t,300)
            if case=='imminent':l.next=r.t+30
            if case=='visit':l.last_visit=r.t-1
            if case=='budget':l.energy.hold=lambda t:None
            if case=='undo':
                r.send(0);r.do(1,'lamp_dim');r.do(2,'lamp_bright')
            elif case in ('old','mismatch'):
                r.send(0)
                if case=='mismatch':r.client='b'*36
                n=12 if case=='old' else 1
                r.do(n,'brew');r.do(n+1,'drink')
                r.client='a'*36
            else:r.tea(idle=None if case=='off' else True)
            if case=='gone':r.send(4,'gone')
            if case=='chat':r.send(4,idle=False)
            r.send(9 if case=='visit' else 15)
            assert not r.calls and not l.pulse.job and not l.pulseSlots,case
            if case=='imminent':assert l.question(r.t+16)['nearbyChanges']
            if case=='budget':assert r.rows()[0]['status']=='budget'
    for case in ('gone','chat','changed','slow','invalid','restart','sleep','no_longer_free'):
        with room() as r:
            l=r.l
            r.tea()
            r.action='hug' if case=='invalid' else 'refill'
            gate=Event()
            def wait(q):
                assert gate.wait(3)
                return r.brain(q)
            l.brain=wait
            try:
                r.send(6)
                assert l.pulse.job and l.energy.meter(r.t)['held']>0
                if case=='gone':r.send(7,'gone')
                if case=='chat':r.send(7,idle=False)
                if case=='changed':r.do(7,'drink')
                if case=='sleep':d.begin(l,'sleep',r.t+7,240)
                if case=='no_longer_free':l.habitat['hand']=1
            finally:gate.set()
            r.wait()
            if case=='restart':r.reopen(8)
            else:
                l.pulse.poll(l,r.t+8)
                r.send(28 if case=='slow' else 9)
            if case=='no_longer_free':l.habitat['hand']=None
            assert r.l.energy.meter(r.t)['held']==0 and not r.l.pulse.job,case
            assert r.rows()[0]['status'] in ('expired','failed'),case
            assert (r.l.dwelling['current'] or {}).get('id')!='refill' and not r.l.contact.effect,case
    with room() as r:
        r.tea();r.turn(6);r.reopen(8)
        assert r.l.pulseSlots==[r.t+6]
        for n in (12,181,361,541,721,3588,3602):
            r.send(n);r.do(n+1,'lamp_dim');r.do(n+2,'curtain_open')
            r.send(n+5)
            if r.l.pulse.job:
                r.wait();r.send(n+6)
            r.l.dwelling.update(lamp=2,curtain=0)
            r.l.next=r.t+7200
            if n==541:r.reopen(n+10)
            if n in (721,3588):assert len(r.calls)==4
        assert len(r.calls)==5 and r.l.energy.meter(r.t)['calls']==5
    assert not permitted([201],199) and not permitted([5],184) and permitted([5],185)
    assert not permitted([0,180,360,540],3599) and permitted([0,180,360,540],3600)
    w=Window()
    w.add(Delta('lamp','level',0,1),0);w.add(Delta('lamp','level',2,0),1)
    assert w.view(2)[0]['count']==1 and not w.ready(4)
    print('PASS: one sip=0; grouped=1; optional refill committed; no stale response; sleep, chat, away, guard, budget, cooldown, rolling hour and restart')

if __name__=='__main__':
    if '--fixture' in sys.argv:print(json.dumps(sample()))
    else:test()
