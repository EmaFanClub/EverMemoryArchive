"""Deterministic *choices*, not a policy. Uses the real Life/Room and a private budget fixture."""
from pathlib import Path
import tempfile, json, datetime as dt, sys, math
from service import Life, read, CST, raw
from habitat import CATALOG, printed, validate, PLACES, SEATS

def forbidden(*args,**kwargs):
    raise AssertionError('external call in an offline test')

class Example:
    def __init__(self,path):
        self.path=path
        self.now=int(dt.datetime(2026,12,18,13,19,tzinfo=CST).timestamp())
        self.life=Life(self.path,self.now,forbidden,forbidden)
        self.frames=[]
        self.arrive_at_end()

    def arrive_at_end(self):
        r=self.life.r
        while r.can_next:r.turn(1)
        r.line=len(r.lines)-1;r.end=True;r.mark()
        self.life.persist();self.life.emit(self.now)

    def view(self):
        return self.life.question(self.now)

    def step(self,action,**kw):
        l=self.life
        before=self.view()
        def simulate(q):
            assert q['habitat']==before['habitat'] and action in q['allowed'],(action,q['allowed'])
            plan=dict(action=action,seconds=180,revision=q['habitat']['revision'],**kw)
            return dict(plan=plan,usage=dict(cache_write=500,cache_read=20,output=18))
        l.brain=simulate
        self.now+=1
        l.decide(self.now,lambda:self.now)
        assert l.health()=={'mode':'ready','fault':None} and l.outcome==action,(action,l.health())
        validate(l.habitat)
        snap=read(l.out)
        assert snap['habitat']['revision']==before['habitat']['revision']+1
        assert snap['next_at']==self.now+180
        self.frames.append(dict(seq=snap['seq'],status='ready',age=0,auth=False,
                                activity=snap['activity'],habitat=snap['habitat']))
        return self.view()['habitat']

    def deny(self,action,**kw):
        l=self.life
        before=raw(self.view()),raw(l.habitat),l.activity,l.next
        try:l.run_plan(dict(action=action,seconds=180,**kw),self.now)
        except ValueError:pass
        else:raise AssertionError('accepted unavailable capability: '+action)
        assert before==(raw(self.view()),raw(l.habitat),l.activity,l.next)

    def reboot(self):
        l=self.life
        mark=(l.r.book.edition,l.r.cursor['a'],l.r.end,l.r.clock,l.habitat,l.next,l.activity)
        l.close()
        self.life=l=Life(self.path,self.now,forbidden,forbidden)
        assert mark==(l.r.book.edition,l.r.cursor['a'],l.r.end,l.r.clock,l.habitat,l.next,l.activity)

def test(d):
    with tempfile.TemporaryDirectory(dir=d) as temp:
        ex=Example(Path(temp))
        q=ex.view()
        assert q['habitat']['lastPageRead'] and 'next' not in q['allowed'] and not q['habitat']['near']
        ex.deny('take',index=0);ex.deny('move',to='wall');ex.deny('read',to='shelf')
        ex.deny('move',to='shelf',revision=9);ex.deny('post')
        stayed=ex.step('rest')
        ex.reboot()
        assert stayed['at']=='sofaWindow' and stayed['lastPageRead'] and ex.life.activity=='resting'
        assert ex.life.energy.meter(ex.now)['calls']==1
        print('same end: rest only; no automatic book change, autonomous timer preserved')
        ex.life.close()

    with tempfile.TemporaryDirectory(dir=d) as temp:
        ex=Example(Path(temp))
        h=ex.step('move',to='shelf')
        assert [b['id'] for b in h['near'] if b['canTake']]==[0,1,2]
        ex.deny('take',index=3);ex.deny('take',index=True);ex.deny('take',index=-1)
        ex.deny('take',index=6);ex.deny('take',index=8)
        ex.deny('take',index=0,revision=0)
        ex.step('take',index=2);ex.deny('take',index=1)
        assert ex.life.activity!='reading' and not ex.view()['lines'] and 'next' not in ex.view()['allowed']
        ex.deny('read');ex.deny('move',to='shelf');ex.deny('open',index=0)
        ex.step('read',to='bed',line=0,note='这不是已读的感想')
        assert ex.life.memo is None and ex.view()['lines']
        for _ in range(8):
            ex.now+=1
            ex.life.tick(ex.now,1,lambda:ex.now)
        r=ex.life.r
        pos=(r.cursor['a'],r.clock)
        assert r.cursor['a']>0 and not r.end
        ex.step('move',to='desk')
        assert ex.life.activity=='reading' and pos==(r.cursor['a'],r.clock)
        ex.step('move',to='night');ex.step('put')
        assert not ex.view()['lines'] and ex.view()['book'] is None
        ex.deny('read',to='desk');ex.step('move',to='shelf')
        assert 2 not in [v['id'] for v in ex.view()['habitat']['near']]
        ex.step('take',index=0);ex.step('read',to='sofaInner')
        ex.step('move',to='night');ex.deny('put')
        ex.step('move',to='table');ex.step('put')
        ex.reboot();ex.step('move',to='night');ex.step('take',index=2)
        assert (ex.life.r.cursor['a'],ex.life.r.clock)==pos
        ex.step('read',to='sofaWindow');ex.step('next')
        assert ex.life.r.cursor['number']==3
        ex.arrive_at_end()
        ex.reboot()
        assert ex.view()['habitat']['lastPageRead'] and 'next' not in ex.view()['allowed']
        ex.step('move',to='shelf');ex.step('put')
        assert next(i for i in ex.view()['habitat']['near'] if i['id']==2)['lastPageRead']
        print('shelf B -> bed -> desk -> nightstand -> shelf A -> sofa -> table -> restart -> B exact bookmark, last page retained')
        ex.life.close()
        frames=ex.frames

    with tempfile.TemporaryDirectory(dir=d) as temp:
        ex=Example(Path(temp))
        ex.step('move',to='shelf');ex.step('lower',index=7)
        ex.step('lower',index=6);ex.deny('take',index=7)
        ex.step('moveVase');ex.deny('take',index=4)
        ex.step('take',index=3);ex.step('put');ex.step('take',index=4)
        ex.deny('put')
        assert len(ex.life.habitat['bins']['tray'])==3
        ex.reboot()
        print('shelf height, vase, pile order, tray limits, one hand, no distant/stale/unknown target')
        ex.life.close()
    for i,b in enumerate(CATALOG):
        pages=printed(i).sheets
        assert all([x['s'] for x in p['lines']]==original for p,original in zip(pages,b['paper']))
        assert len(pages)==len(b['paper']) and pages[-1]['b']==len(printed(i).text)
    print('11 built-in editions: exact pages, rows and end offsets verified. No live model, QQ or browser.')
    return frames

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        output=test(Path(tmp))
        if len(sys.argv)==2:
            with Path(sys.argv[1]).open('w',encoding='utf8') as dst:json.dump(output,dst)
