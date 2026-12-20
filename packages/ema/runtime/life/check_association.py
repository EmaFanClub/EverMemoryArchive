"""Isolated real writer + local EMA policy, synthetic decisions only."""
import json,sys
from check_attune import room
import dwelling as d
import lingering,reflection
from trajectory import page
from service import read

def offer(r):
    assert r.send(0,'seated',seat='sofaInner',kind='tea')['ok']

def gift():
    with room() as r:
        offer(r)
        r.reopen(1)
        r.send(2);r.do(3,'drink')
        r.send(4)
        assert not r.calls
        r.turn(6)
        assert r.calls[0]['nearbyChanges'][0]['via']==['delivery']
        assert r.rows()[0]['sense']['ambient']==[dict(object='tea',count=1,via=['delivery'])]
        assert r.l.next==r.t+1800 and not r.l.dwelling['current']
        r.reopen(9);r.send(220);r.do(221,'drink');r.send(225)
        assert len(r.calls)==1
        return page(r.home,r.t+226)

def test():
    gift()
    for case in ('plain','cancelled','lost','rebuilt','away','cooldown','sleep','chat','expired'):
        with room() as r:
            if case in ('plain','cancelled'):r.do(0,'brew')
            else:offer(r)
            l=r.l
            if case=='cancelled':
                r.do(1,'drink')
                d.begin(l,'refill',r.t+2,9)
                d.finish(l,r.t+3,True)
            if case=='lost':r.do(1,'drink')
            if case=='rebuilt':
                for i in (1,2,3):r.do(i,'drink')
                r.do(4,'brew')
            if case=='sleep':d.begin(l,'sleep',r.t+1,120)
            if case=='cooldown':l.pulseSlots=[r.t]
            n=7250 if case=='expired' else 6
            l.next=r.t+n+120
            r.send(n);r.do(n+1,'drink')
            if case=='chat':r.send(n+2,idle=False)
            if case=='away':r.send(n+2,'gone')
            r.send(n+5)
            assert not l.pulse.job and not r.calls,case
    for case in ('related','dropped','unrelated','text','old','unknown'):
        with room() as r:
            l=r.l
            raw=dict(text='我还惦记那盏灯')
            if case!='text':raw.update(target={'unrelated':'curtain','unknown':'hidden'}.get(case,'lamp'))
            l.run_plan(dict(action='rest',wish=raw,seconds=1800),r.t)
            if case=='unknown':assert not l.lingering
            if case=='dropped':
                k=next(iter(l.lingering))
                l.run_plan(dict(action='rest',wish=dict(ref=k,drop=True),seconds=1800),r.t+2,offered={k})
                assert not l.lingering
            if case=='old':next(iter(l.lingering.values()))['born']-=86401
            l.persist();r.reopen(3)
            r.send(5);r.do(6,'lamp_dim')
            if case=='related':
                r.turn(9)
                assert r.calls[0]['nearbyChanges'][0]['via']==['concern']
                assert next(iter(r.calls[0]['onMind'].values()))['target']=='lamp'
                assert raw['text'] not in json.dumps(r.rows(),ensure_ascii=False)
                r.reopen(15);r.send(220);r.do(222,'lamp_bright');r.send(225)
                assert len(r.calls)==1
            else:
                r.send(9);assert not r.l.pulse.job,case
    for case in ('completed','cancelled','released'):
        with room() as r:
            l=r.l
            reflection.record(l,'curtain_close','cancelled' if case=='cancelled' else 'completed',r.t,'home')
            e=l.retrospect['events'][0]
            p=dict(ids=[e['id']],used=[e['id']],effect=None,previous=None,text='这件小事我记下了',turn=12)
            reflection.commit(l,p,None,r.t+2,dict(onMind={}))
            if case=='released':
                p.update(ids=[],used=[],text=None,previous=l.retrospect['memories'][0]['id'],effect='release')
                reflection.commit(l,p,None,r.t+3,dict(onMind={}))
            l.persist();r.reopen(4)
            r.send(6);r.do(7,'curtain_open')
            if case=='completed':
                r.turn(10)
                assert r.rows()[0]['sense']['ambient'][0]['via']==['experience']
                assert '记下' not in json.dumps(r.rows(),ensure_ascii=False)
            else:r.send(10);assert not r.l.pulse.job
    for who in ('host','guest','both'):
        with room() as r:
            l=r.l
            d.begin(l,'cook',r.t,60)
            assert not r.send(2,'serve',skill='meal',serial=l.dwelling['rev'])['ok']
            assert d.finish(l,r.t+55)
            assert d.plates(l.dwelling)==[1,1]
            if who=='guest':r.do(56,'meal')
            assert 'meal' in d.choices(l,r.t+57)
            d.begin(l,'meal',r.t+57,60)
            if who=='both':r.do(58,'meal')
            assert d.finish(l,r.t+96)
            if who=='host':
                d.begin(l,'clear',r.t+97,60)
                assert d.finish(l,r.t+141)
                r.reopen(142);l=r.l
                assert d.plates(l.dwelling)==[1,0] and 'meal' not in d.choices(l,r.t+143)
                r.send(144);r.do(145,'meal');r.turn(148)
                assert r.rows()[0]['sense']['ambient'][0]['via']==['delivery']
            assert d.plates(l.dwelling)[0]==2 and 1 not in d.plates(l.dwelling)
            assert not r.send(151,'serve',skill='meal',serial=l.dwelling['rev'])['ok']
            r.do(152,'clear')
            assert d.plates(l.dwelling)==[0,0] and 'cook' in d.choices(l,r.t+153)
    assert d.plates(dict(kitchen='served'))==[1,1] and 1 not in d.plates(dict(kitchen='dirty'))
    print('PASS delivered=1 ordinary=0; repeated/replaced/away/dropped/invalid/released/stale=0; current wish & cited event; guest first, host first, concurrent eating, cleanup, replay and restore')

if __name__=='__main__':
    if '--fixture' in sys.argv:print(json.dumps(gift()))
    else:test()
