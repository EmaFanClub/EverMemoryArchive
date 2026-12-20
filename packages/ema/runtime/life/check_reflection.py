"""A synthetic resident; no live actor, browser, model, speech or user records."""
from pathlib import Path
import json, tempfile, sys
from check_habitat import Example
from continuity import snapshot
from trajectory import page
from contact import public_line
from dwelling import finish
from reflection import clean, DAY

FEELING='这点遗憾倒让我舍不得走'
WISH='哪天想在屋顶放一只风筝'


def run(folder):
    x=Example(folder)
    turns=[]
    def step(make,shown=True,expected='rest'):
        l=x.life
        x.now=max(x.now+1,l.next)
        def answer(q):
            turns.append(q)
            return dict(plan=dict(seconds=180,revision=q['habitat']['revision'],**make(q)),
                        reviewShown=bool(shown and q.get('review')),
                        usage=dict(cache_write=72,cache_read=12,output=25))
        l.brain=answer
        l.decide(x.now,lambda:x.now)
        assert l.outcome==expected
        assert l.energy.meter(x.now)['calls']==len(turns)
        return page(folder,x.now)['rows'][0]

    l=x.life
    before=(l.next,l.habitat.copy(),l.energy.meter(x.now))
    pkt=dict(op='outcome',action='hug',status='cancelled',at=x.now)
    for bad in [dict(action='cook'),dict(status='started'),dict(action='HUG'),dict(at=True),
                dict(at=x.now-121),dict(words='test'),dict(client='fake'),dict(action=['hug'])]:
        assert not l.signal({**pkt,**bad},x.now)['ok']
    assert not l.retrospect['events']
    assert l.signal(pkt,x.now)['ok']
    assert not l.signal(pkt,x.now)['ok']
    assert before==(l.next,l.habitat,l.energy.meter(x.now))
    assert not x.view().get('review') and not l.retrospect['memories']
    x.reboot()
    def look(q):
        assert len(q['review']['events'])==1
        e=q['review']['events'][0]
        assert e['status']=='cancelled' and e['action']=='hug'
        assert 'fly_kite' not in q['allowed']
        return dict(action='rest',review=dict(refs=[e['id']],feeling=FEELING),wish=dict(text=WISH))
    # Adapter trimming must not consume a source or record an unoffered reflection.
    r=step(look,False)
    assert not r.get('review') and not x.life.retrospect['memories']
    def reflect(q):
        e=next(i for i in q['review']['events'] if i['action']=='hug')
        return dict(action='rest',review=dict(refs=[e['id']],feeling=FEELING),wish=dict(text='还想给风筝画上两片云'))
    r=step(reflect)
    assert r['review']['feeling'] and r['review']['wish'] and r['review']['events'][0]['used']
    assert r['review']['events'][0]['status']=='cancelled'
    x.reboot()
    assert FEELING in str(snapshot(x.life,x.now*1000,[]))
    assert x.life.next==x.now+180 and x.life.retrospect['memories'][0]['at']==x.now
    def later(q):
        m=q['review']['previous']
        assert m['feeling']==FEELING
        assert not public_line({**q,'contact':'near'},dict(focus='stay',publicLine=FEELING))
        ref=next(k for k,y in q['onMind'].items() if y.get('wish')=='还想给风筝画上两片云')
        return dict(action='rest',review=dict(previous=dict(id=m['id'],effect='release')),
                    wish=dict(ref=ref,drop=True))
    last=step(later)
    info=last['review']
    assert info['prior']==r['id'] and info['effect']=='release' and r['id'] in info['wishes']
    assert FEELING not in str(snapshot(x.life,x.now*1000,[]))
    x.reboot()
    assert not x.life.retrospect['memories']
    assert all(s not in str(page(folder,x.now))+x.life.out.read_text('utf8')
               for s in (FEELING,WISH,'还想给风筝画上两片云'))
    assert not x.life.habitat['hand'] and x.life.activity=='resting'
    assert not (set(x.view()) & {'review','retrospect'})
    batch=page(folder,x.now)
    for invalid in [dict(refs=[True],feeling=FEELING),dict(refs=[99999],feeling=FEELING),
                    dict(refs=['a'],feeling=FEELING),None,dict(refs=[],feeling='<prompt>'),
                    dict(refs=[{}],feeling='http://test')]:
        assert x.life.signal({**pkt,'at':x.now,'action':'nod','status':'completed'},x.now)['ok']
        row=step(lambda q:dict(action='rest',review=invalid))
        assert not row['review']['feeling'] and not x.life.retrospect['memories']
    x.life.close()
    return batch


def jobs(path):
    x=Example(path)
    x.step('cook')
    assert not x.life.retrospect['events']
    x.now+=3
    x.reboot()
    assert finish(x.life,x.now,True)
    assert x.life.retrospect['events'][-1]['status']=='cancelled'
    x.now=x.life.next
    x.step('cook')
    j=x.life.dwelling['current']
    x.now=j['end']
    assert finish(x.life,x.now) and not finish(x.life,x.now)
    x.reboot()
    e=x.life.retrospect['events']
    assert [r['status'] for r in e]==['cancelled','completed']
    assert [r['turn'] for r in e]==[1,2]
    assert not clean(x.life.retrospect,x.now+DAY)['events']
    x.life.close()


def association(path):
    x=Example(path)
    l=x.life
    def decide(q):
        review=q['review']
        if len(turns)==0:
            source=review['events'][0]
            assert source['action']=='hug' and source['status']=='completed'
            note=dict(refs=[source['id']],feeling='心里安定了一点')
        elif len(turns)==1:
            note={}
        elif len(turns)==2:
            assert 'previous' not in review  # Different action is not the earlier cue.
            note={}
        else:
            assert review['previous']['feeling']=='心里安定了一点'
            note=dict(previous=dict(id=review['previous']['id'],effect='echo'))
        turns.append(q)
        return dict(plan=dict(action='rest',review=note,seconds=180),
                    reviewShown=True,usage=dict(cache_write=82,cache_read=17,output=22))
    turns=[]
    for action in ['hug',None,'nod','hug']:
        l=x.life
        x.now+=1900
        if action:
            assert l.signal(dict(op='outcome',action=action,status='completed',at=x.now),x.now)['ok']
        l.brain=decide
        l.decide(x.now,lambda:x.now)
        assert l.health()['mode']=='ready'
        x.reboot()
    rows=page(path,x.now)['rows']
    assert rows[0]['review']['prior']==rows[-1]['id'] and rows[0]['review']['effect']=='echo'
    assert rows[2]['review']['effect']=='offered'
    assert len(turns)==4
    x.life.close()


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as td:
        home=Path(td)
        result=run(home/'rehearsal')
        jobs(home/'jobs')
        association(home/'associations')
        if len(sys.argv)==2:Path(sys.argv[1]).write_text(json.dumps(result))
    print('offline: receipt -> trimmed -> reflection + new wish -> reboot -> recall -> release; privacy, 1 call/turn, cancellation vs completion OK')
