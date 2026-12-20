"""Disposable home, synthetic decisions, virtual wall clock; no observer or network."""
from pathlib import Path
from uuid import uuid4
import json,sys,tempfile
from check_habitat import Example,Life,forbidden
from trajectory import page
from dwelling import IDS,project,finish
from service import read

def check(path):
    e=Example(path)
    def rows():return page(path,e.now)['rows']
    def resume():
        e.life.close()
        e.life=Life(path,e.now,forbidden,forbidden)
        return e.life
    def choose(id,restart=False):
        q=e.view()
        assert not set(q)&{'contact','visitor','nearbySkills'}
        assert id in q['allowed'],id
        e.step(id)
        l=e.life;w=l.dwelling
        j=w['current'];next_at=l.next
        before=l.energy.meter(e.now)['calls']
        assert j['id']==id and not project(l,e.now)['available']
        assert rows()[0]['execution']['stage']=='started'
        e.now+=2
        if restart:
            l=resume()
            assert l.dwelling['current']==j
        if j['end']==next_at:
            # The planned wake coincides with the end of sleep. Verify the
            # effect before the owner loop starts its next scheduled decision.
            e.now=j['end']
            assert finish(l,e.now) and not finish(l,e.now)
            assert next_at==l.next and l.dwelling[{'sleep':'rested','music':'record','game':'played'}[id]]==180
            assert rows()[0]['execution']['stage']=='completed'
            return project(l,e.now)
        e.now=j['end']+1
        if restart:l=resume()
        l.tick(e.now,1)
        snap=project(l,e.now)
        assert snap['rev']==w['rev']+1 and not snap['active']
        assert rows()[0]['execution']['stage']=='completed'
        l.tick(e.now,1)
        assert snap==project(l,e.now)
        assert next_at==l.next and before==l.energy.meter(e.now)['calls']
        return snap
    assert set(IDS).isdisjoint({'tv','web','meal_with','contact','visit','message','qq','real_world'})
    # The sequence below is supplied by this test, not a production routine.
    assert 'meal' not in e.view()['allowed']
    assert choose('cook',True)['state'][0]==1
    assert 'cook' not in e.view()['allowed']
    after=choose('meal')
    assert after['plates']==[1,2] and 'meal' not in after['available'] and 'meal' in after['visitor']
    assert choose('clear')['plates']==[1,0]
    l=e.life
    assert l.signal(dict(op='serve',skill='meal',revision=l.habitat['revision'],
                         serial=l.dwelling['rev'],client=str(uuid4())),e.now)['ok']
    assert project(l,e.now)['state'][0]==2
    assert choose('clear')['state'][0]==0
    assert choose('brew')['state'][1]==1
    assert choose('drink')['state'][1]==0
    assert choose('laundry')['state'][2]==1
    assert 'collect' not in e.view()['allowed']
    e.now+=5405
    assert choose('collect')['state'][2]==0
    choose('wash');choose('shower')
    choose('water_break')
    assert 'water_break' not in e.view()['allowed']
    assert choose('night_on')['night']
    assert not choose('night_off')['night']
    choose('sleep',True);choose('game');choose('music')
    assert choose('climate')['state'][3]==1
    assert choose('climate_off')['state'][3]==0
    for id in ('lamp_dim','lamp_off','lamp_bright','curtain_open','curtain_close','curtain_auto'):
        choose(id)
    for name in ('living','balcony','shelf','desk'):
        if name=='desk':e.now+=48*3600
        for verb in ('check','wipe','water'):
            choose(verb+'_'+name,verb=='water')
        assert 'water_'+name not in e.view()['allowed']
    l=e.life
    assert l.dwelling['pots']['living']['dose']==180
    before=l.energy.meter(e.now)['calls'];wake=l.next;client=str(uuid4())
    def req(skill):
        return dict(op='house',client=client,skill=skill,revision=l.habitat['revision'],serial=l.dwelling['rev'])
    def signal(p):return l.signal(p,e.now)
    assert not signal(req('tv'))['ok'] and not signal(req('cook')|{'text':'x'})['ok']
    start=req('cook')
    assert signal(start)['ok']
    assert not signal(start)['ok'] and not signal(req('cook'))['ok']
    e.now+=4
    assert signal(req('break_activity'))['ok']
    assert rows()[0]['execution']['stage']=='cancelled'
    assert l.dwelling['kitchen']=='clean'
    assert signal(req('cook'))['ok']
    assert rows()[0]['trigger']=='studio'
    e.now+=65
    l.tick(e.now,1)
    assert rows()[0]['execution']['stage']=='completed'
    assert l.next==wake and l.energy.meter(e.now)['calls']==before
    x=read(l.out)
    assert x['home']['state'][0]==1
    l.close()
    return dict(now=x,trajectory=page(path,e.now),ids=list(IDS))

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as temp:
        result=check(Path(temp))
        if '--fixture' in sys.argv: print(json.dumps(result,ensure_ascii=True))
        else:print('OK',len(IDS),'headless choices, reopen before and after deadline, no replay, no added wake; Studio stop and stale denial')
