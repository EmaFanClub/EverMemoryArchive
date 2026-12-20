"""Disposable timelines only. Never read a live home or call a model."""
import contextlib, json, sqlite3, tempfile
from pathlib import Path
from service import Life, read
from check_perception import Visit
from trajectory import page, NAME, TTL, Journal
from energy import midnight

USAGE=dict(cache_write=70,cache_read=21,output=4)
SECRET='惦记那班船和这片海'

def attempt(v,a,**opts):
    v.now=max(v.now+61,v.l.next)
    calls=[]
    def brain(q):
        calls.append(q)
        return dict(plan=dict(action=a,seconds=130,**opts),usage=USAGE)
    v.l.brain=brain
    v.l.decide(v.now,lambda:v.now+2)
    assert len(calls)==1
    x=page(v.root,v.now+2)['rows'][0]
    assert x['sense']['actions']==calls[0]['allowed']
    assert x['sense']['near']==[dict(book=i['id'],take=i['canTake'],zone=i['zone']) for i in calls[0]['habitat']['near']]
    return x

def check():
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td));v.begin()
        assert page(v.root,v.now)['rows']==[]
        v.move('sofa')
        a=attempt(v,'move',to='night')
        assert not a['sense']['changes'] and a['after']['at']=='night'
        b=attempt(v,'rest')
        assert b['sense']['changes']==[dict(kind='missing',book=2,zone='night')]
        assert b['plan']['action']=='rest' and b['after']['at']=='night'
        c=attempt(v,'move',to='sofaWindow')
        assert not c['sense']['changes']
        d=attempt(v,'take',index=2)
        assert d['sense']['changes']==[dict(kind='familiar',book=2,zone='sofa')]
        assert d['after']['hand']==2 and d['plan']['book']==2
        e=attempt(v,'read',to='bed')
        assert any(r['kind']=='reading' and r['follow']=='not_resumed' and r['book']==2 for r in d['recall'])
        assert not e['recall'] and e['after']['activity']=='reading' and e['status']=='ok'
        v.reboot()
        assert page(v.root,v.now+4)['rows']==[e,d,c,b,a]
        assert 'journal' not in read(v.l.store) and 'trajectory' not in read(v.l.out)
        assert v.l.energy.meter(v.now)['calls']==5
        v.l.close()
    print('offline return: 5 attempts, exact offered changes, recall only at discovery; read later, no read side effects')
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        v.act('move',to='shelf')
        v.act('rest',wish=dict(text=SECRET,book=1))
        assert v.f()['onMind']
        v.l.memo={'text':SECRET}
        key=next(iter(v.f()['onMind']))
        x=attempt(v,'rest',wish=dict(ref=key,drop=True),note=SECRET)
        assert x['recall'][0]['kind']=='wish' and x['recall'][0]['book']==1 and x['recall'][0]['follow']=='released'
        y=attempt(v,'take',index=10)
        assert y['status']=='deferred' and y['step']=='execute' and y['reason']=='action' and y['plan']['book']==10
        v.l.brain=lambda _:dict(error=SECRET,cause='timeout')
        v.now=v.l.next;v.l.decide(v.now,lambda:v.now+44)
        z=page(v.root,v.now+45)['rows'][0]
        assert z['trigger']=='retry' and z['reason']=='timeout' and z['plan'] is None and z['step']=='model'
        assert z['after']['revision']==x['after']['revision']
        v.now=midnight(v.now)-20
        v.l.decide(v.now)
        assert page(v.root,v.now)['rows'][0]['status']=='budget'
        assert v.l.energy.meter(v.now)['calls']==3
        assert SECRET.encode() not in (v.root/NAME).read_bytes()
        assert SECRET not in json.dumps(page(v.root,v.now))
        v.l.close()
    print('wish without prose; failure before model vs rejected execution; projected data only')
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        j=v.l.journal
        for i in range(23):
            v.now+=1
            j.begin(v.l,v.now);j.offered(v.l,v.f())
            if i<22:j.finish(v.l,v.now,'ok')
        v.reboot()
        out=[];before=0
        while True:
            batch=page(v.root,v.now,before)
            out.extend(batch['rows'])
            if not batch['more']:break
            before=out[-1]['id']
        assert len(out)==23 and len({r['id'] for r in out})==23
        assert out[0]['status']=='interrupted' and out[0]['plan'] is None
        assert len(page(v.root,v.now+TTL-1)['rows'])==1
        assert not page(v.root,v.now+TTL)['rows']
        v.l.journal.prune(v.now+TTL)
        with contextlib.closing(sqlite3.connect(v.root/NAME)) as db:
            assert db.execute('select count(*) from rounds').fetchone()[0]==0
        v.l.close()
    print('restart interrupts unfinished attempt; 23 rows across pages; strict 30-day cutoff and deletion')

if __name__=='__main__':check()