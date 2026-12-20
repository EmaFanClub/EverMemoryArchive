"""Offline probes only. No service writer, account, model or world connection."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import json
from service import read, raw
from check_habitat import Example, forbidden
from room import item, node
from lingering import WISH_SPAN, TRACE_SPAN, live


@contextmanager
def case():
    with TemporaryDirectory() as tmp:
        ex=Example(Path(tmp))
        try:
            yield ex
        finally:
            ex.life.close()


def mind(e):
    return e.view()['onMind']


def focus(e, b=0, **kw):
    e.step('move',to='shelf')
    e.step('take',index=b)
    e.step('read',to='bed',**kw)
    for _ in range(9):
        e.now+=1
        e.life.tick(e.now,1)
    assert e.life.r.cursor['a']>0


def cue():
    with case() as e:
        assert not mind(e)   # an old completed book implies no desire
        e.step('move',to='shelf')
        e.step('rest',wish=dict(text='有点惦记那班船',book=1))
        original=mind(e)
        assert len(original)==1 and next(iter(original.values()))['book']==1
        assert '有点惦记' not in raw(read(e.life.out)) and 'onMind' not in read(e.life.out)
        assert '有点惦记' in raw(read(e.life.store))
        saved=raw(e.life.lingering)
        for _ in range(15):
            assert mind(e)==original and raw(e.life.lingering)==saved
        e.step('take',index=0)
        assert not mind(e)   # did not pick the book of interest
        e.step('read',to='bed')
        assert not mind(e)
        e.step('move',to='desk')
        e.step('move',to='night')
        e.step('put')
        e.step('move',to='sofaWindow')
        assert not mind(e)
        e.reboot()
        assert not mind(e)
        e.step('move',to='shelf')
        assert mind(e)==original
        e.step('rest',wish=dict(ref=next(iter(original)),text='反而更好奇那片海',book=2))
        assert len(mind(e))==1
        ref,v=next(iter(mind(e).items()))
        assert v['book']==2 and '惦记那班船' not in raw(read(e.life.store))
        e.step('rest',wish=dict(ref=ref,drop=True))
        e.reboot()
        e.step('move',to='table')
        e.step('move',to='shelf')
        assert not mind(e)
        print('specific cue -> ignore -> different book & seat -> reboot -> return -> rethink -> release')


def pauses():
    with case() as e:
        focus(e)
        e.step('move',to='desk')
        assert not mind(e)
        l=e.life
        pos=(l.r.cursor['a'],l.r.clock)
        e.step('move',to='night')
        e.step('put')
        e.step('move',to='shelf')
        e.step('take',index=1)
        e.step('read',to='sofaInner')
        e.step('move',to='table')
        e.step('put')
        e.reboot()
        assert not mind(e)
        e.step('move',to='night')
        hint=next(iter(mind(e).values()))
        assert hint['paused']=='reading' and 'wish' not in hint and hint['book']==0
        assert hint['place']=='night' and 'lines' not in hint
        e.step('take',index=0)
        e.step('read',to='sofaWindow')
        assert (e.life.r.cursor['a'],e.life.r.clock)==pos and not e.life.lingering
        e.arrive_at_end()
        e.step('rest')
        assert not mind(e) and not e.life.lingering
    for suppress in ('current','explicit','changed','later'):
        with case() as e:
            focus(e,**({'wish':dict(book=0,text='还想读一会儿')} if suppress in ('explicit','changed') else {}))
            key=next(iter(mind(e)),None)
            if suppress=='later':
                e.step('rest')
                e.step('rest',wish=dict(drop=True,ref=next(iter(mind(e)))))
            elif suppress=='changed':
                e.step('rest',wish=dict(ref=key,place='desk',text='想去整理一下桌面'))
            else:
                e.step('rest',wish=dict(drop=True,**({'ref':key} if key else {})))
            assert not any(x.get('book')==0 for x in e.life.lingering.values())
            e.step('move',to='night')
            e.step('put')
            e.reboot()
            assert e.life.habitat['marks']['0']['at']>0
            e.step('move',to='shelf')
            e.step('move',to='night')
            assert not any(x.get('book')==0 for x in mind(e).values())
    print('interruptions are facts, not wishes; real progress only; dropping never deletes a bookmark or recreates a reminder')


def desk():
    with case() as e:
        e.life.r.bili=lambda _:node('私有页面','ema://test',[item('模拟卡片','作者','inspect',bvid='BV0000000000')])
        e.step('bili')
        e.step('move',to='bed')
        assert not mind(e) and '私有页面' not in raw(e.life.lingering)
        e.reboot()
        e.step('move',to='desk')
        assert list(mind(e).values())==[dict(paused='desk',place='desk')]
        e.step('rest')
        assert not mind(e)
        e.now+=TRACE_SPAN
        assert not live(e.life.lingering,e.now)
    print('desk cue contains no account data, card or inference about watching')


def boundaries():
    with case() as e:
        for bad in [[], 'wish', {'book':False,'text':'看看书'}, {'book':1,'text':'远处的书'},
                    {'text':'书架','place':'attic'}, {'text':'一'*43}, {'text':'https://test.invalid'},
                    {'text':'想试试','action':'move'}, {'text':'开门','ref':[]},
                    {'text':'落雪','ref':'w1'}, {'text':'有点事','seconds':100}, {'text':'书\n桌'}]:
            e.step('rest',wish=bad)
            assert not mind(e) and not e.life.lingering and e.life.habitat['at']=='sofaWindow'
        e.step('move',to='shelf')
        e.step('rest',wish=dict(text='也许会喜欢北窗来信',book=6))
        saved=raw(e.life.lingering)
        assert e.life.habitat['hand'] is None
        ref=next(iter(mind(e)))
        e.deny('take',index=6,wish=dict(ref=ref,drop=True))  # actually blocked
        e.deny('move',to='desk',revision=0,wish=dict(ref=ref,drop=True))
        assert raw(e.life.lingering)==saved
        assert e.view()['allowed']==e.life.actions(e.now)
        e.step('rest',wish=dict(ref=ref,text='不可见的新目标',book=10))
        assert next(iter(e.life.lingering.values()))['book']==6
        assert not mind(e)    # can't edit an unoffered ref
        e.step('rest',wish=dict(ref=ref,drop=True))
        assert e.life.lingering
        memory=json.loads(raw(e.life.lingering))
        memory[ref]['version']+=1
        assert not live(memory,e.now)
        assert not live({ref:[]},e.now) and not live([],e.now)
    with case() as e:
        e.step('rest',wish=dict(text='晚一点想看看窗外的灯'))
        saved=raw(e.life.lingering)
        l=e.life
        ref=next(iter(mind(e)))
        def failed(q):
            return dict(plan=dict(action='bili',seconds=90,wish=dict(ref=ref,drop=True)),
                        usage=dict(cache_write=9,cache_read=1,output=4))
        l.r.bili=lambda _:(_ for _ in ()).throw(ConnectionError())
        l.brain=failed
        l.decide(e.now,lambda:e.now)
        assert l.errors and raw(l.lingering)==saved and ref in mind(e)
        l.brain=lambda _:dict(error='timeout')
        l.decide(e.now,lambda:e.now)
        assert raw(l.lingering)==saved and ref in mind(e)
    print('unseen/blocked/invalid/stale targets, speculative edits and network/model failures cannot commit a change')


def no_queue():
    with case() as e:
        l=e.life
        before=e.view()['allowed']
        for s in ['看看来信','听听雨声','坐在沙发','再翻翻书']:
            e.step('rest',wish=dict(text=s))
        assert len(l.lingering)==3 and len(mind(e))==1
        at=l.next;calls=l.energy.meter(e.now)['calls']
        assert calls==4 and e.view()['allowed']==before
        l.brain=forbidden
        for _ in range(100):
            l.tick(e.now+1,.01)
        assert l.next==at and l.energy.meter(e.now)['calls']==calls and l.activity=='resting'
        e.step('rest')
        assert not mind(e)    # no next item promoted
        e.step('move',to='shelf')
        e.step('take',index=0)
        e.step('read',to='desk')
        assert not mind(e)
        e.step('rest')
        assert len(mind(e))==3  # one associative moment, not a dequeue
        e.step('rest')
        assert not mind(e)
        later=e.now+WISH_SPAN
        assert not l.question(later)['onMind']
        e.now=later
        e.life.close()
        from service import Life
        e.life=Life(e.path,e.now,forbidden,forbidden)
        assert not e.life.lingering and not mind(e)
        assert e.life.next==e.now+2 and e.life.habitat['hand']==0
    with case() as e:
        e.step('rest',wish=dict(text='还想去书桌那里坐坐',place='desk'))
        e.step('rest')
        assert not mind(e)
        e.step('move',to='desk')
        assert next(iter(mind(e).values()))['place']=='desk'
        # The old memory has a hard upper bound, even after resurfacing.
        assert not e.life.question(e.now+WISH_SPAN)['onMind']
    print('bounded recall, no automatic action, priority, deadline, new wake or extra decision; no replay after absence')


if __name__=='__main__':
    cue()
    pauses()
    desk()
    boundaries()
    no_queue()
