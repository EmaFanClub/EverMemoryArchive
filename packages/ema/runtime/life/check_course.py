"""Exercise the actual adapter, owner, clock, resume, pulse and journal.
Private temp HOME and fake SDK only. No QQ, account, model, screen or TTS."""
from check_adapter import check
from check_habitat import Life,forbidden
from trajectory import page
import sys,json,course


def scenario(home,ex,send,choose):
    root=home/'state'
    l=ex.life;t=ex.now
    calls=[]
    def brain(q):
        calls.append(q.get('event'))
        try:a=send(q)
        except Exception as e:print('adapter failed',type(e).__name__,flush=True);raise
        if 'lifeUpdate' not in a:
            print("no frame",len(calls),q['courseFrame']['company'],a.get('error'),flush=True)
            raise AssertionError()
        return a
    l.brain=brain
    def signal(n,op='near',idle=True,near=False,**props):
        p=dict(client='a'*36,op=op,revision=l.habitat['revision'])
        if op=='near':
            p.update(cue='near' if near else 'room',ambient=idle)
            if near:p.update(visitor=dict(seat='sofa',activity='sit'),localV2=1)
        result=l.signal({**p,**props},t+n,lambda:t+n)
        assert result['ok'],(op,result)
        return result
    def turn(n,**fields):
        choose(dict(seconds=1800,action='rest',**{})|fields)
        l.decide(t+n,lambda:t+n)
        assert not l.errors
    def pulse(n,p,near=False,interrupt=False):
        choose(dict(action='attention',focus='stay',**{})|p)
        signal(n,near=near)
        assert l.pulse.job
        l.pulse.job['future'].result(timeout=5)
        return signal(n+1,near=near,idle=not interrupt)
    def create(k):
        return dict(kind='share',theme=['晚霞的颜色','潮汐的颜色','午后小憩','早晨的云','纸上的鸟','晒过的信','纸灯笼','枕边细雨'][k])
    def attempt(i):return dict(id=i,choose='try')
    try:
        # Visible idle time cannot invent a wish.
        signal(0);signal(7);signal(14)
        assert not calls
        signal(15,'gone')
        assert not l.departed
        turn(20,action='music',seconds=1500,reach=create(0))
        assert l.next==t+1520 and l.dwelling['current']['end']==t+260
        assert course.idea(l,t+22)==1 and not l.channel
        l.close()
        l=Life(root,t+25,brain,forbidden)
        assert l.course['social']['id']==1 and not l.contact.client and l.next==t+1520
        # A fresh opportunity during ongoing activity; user busy first.
        for n in (30,37,44):signal(n,idle=False)
        assert len(calls)==1 and l.pulse.job is None
        signal(45)
        result=pulse(52,dict(reach=attempt(1),publicLine='有空聊一会儿吗？'))
        assert result['remark']=='有空聊一会儿吗？' and result['cue']=='room'
        assert not l.course.get('social') and l.course['last']['result']=='attempt'
        assert l.next==t+1520 and l.dwelling['current']['id']=='music'
        signal(54,'spoken',id=result['id'])
        assert l.course['last']['result']=='displayed'
        signal(61);signal(68)
        assert len(calls)==2
        l.advance_world(t+260,0)
        assert not l.dwelling['current']
        # No synthetic greeting or second pulse on silence/restart.
        turn(1520,reach=create(1))
        signal(1540)
        r=pulse(1547,dict(reach=dict(id=2,choose='wait')))
        assert 'remark' not in r and l.course['social']['id']==2
        l.close()
        l=Life(root,t+1549,brain,forbidden)
        signal(1800);signal(1807)
        assert len(calls)==4 and not l.pulse.job
        turn(3320,reach=dict(id=2,choose='drop'))
        assert not course.idea(l,t+3320)
        # No stale act if conversation starts while a judgment is in flight.
        turn(5120,reach=create(2))
        signal(5140)
        obsolete=pulse(5147,dict(reach=attempt(3),publicLine='在忙吗？'),interrupt=True)
        assert not obsolete.get('remark') and l.course['social']['id']==3
        assert page(root,t+5150)['rows'][0]['status']=='expired'
        # A near, previously offered independent seat. No control of the visitor.
        turn(6920,reach=create(3))
        signal(6940,near=True)
        result=pulse(6947,dict(focus='glance',skill='sofa',reach=attempt(4)),near=True)
        assert result.get('skill')=='sofa' and not result.get('touch') and not result.get('remark')
        assert l.next==t+8720
        # With no acknowledgement this is not a successful movement.
        assert l.course['last']['result']=='attempt'
        signal(6949,'gone')
        turn(8720,action='brew',seconds=1200,after='finish',reach=create(4))
        assert l.next==t+8780 and l.dwelling['current']['end']==t+8768
        l.advance_world(t+8768,0)
        # Synthetic private route: no exit, no dispatch; tab hiding or lost proximity is not exit.
        posts=[]
        opened=[]
        def sink(body,stamp,invite,proof):
            assert l.habitat['at']=='desk' and proof['choice']['via']=='computer'
            assert proof['taken']<proof['opened'] and opened==['desk']
            assert l.course['last']['opened'] and l.course['last']['phase']=='submitting'
            posts.append(stamp);return True
        def open_app():
            opened.append(l.habitat['at'])
            return True
        sink.open=open_app
        l.channel=sink
        choose(dict(action='rest',seconds=600,reach=attempt(5),via='computer',outsideLine='姐姐，今天好吗？'))
        l.decide(t+8780,lambda:t+8780)
        assert not l.pendingLine and not posts
        signal(8790);signal(8791,'gone')
        assert not l.departed
        signal(8792,'gone',depart=True)
        assert l.departed==t+8792
        turn(9380,reach=attempt(5),via='computer',outsideLine='姐姐，今天好吗？')
        assert l.pendingLine and not posts
        assert l.habitat['at']!='desk'
        course.dispatch(l,t+9381)
        assert l.habitat['at']!='desk' and not opened and not posts
        course.dispatch(l,t+9383)
        assert l.habitat['at']=='desk' and not opened and not posts
        course.dispatch(l,t+9384)
        assert opened==['desk'] and not posts
        course.dispatch(l,t+9390);course.dispatch(l,t+9391)
        assert len(posts)==1 and l.course['last']['result']=='sent'
        turn(11180,reach=create(5))
        turn(12980,reach=attempt(6),via='phone',outsideLine='今天好吗？')
        assert not l.pendingLine and len(posts)==1
        # Later day: user returns before send. No fallback on a stale route.
        l.departed=t+86000
        turn(96020,reach=attempt(6),via='phone',outsideLine='现在方便说话吗？')
        assert l.pendingLine
        course.dispatch(l,t+96021)
        course.dispatch(l,t+96022)
        assert l.course["last"]["opened"]
        signal(96023)
        course.dispatch(l,t+96030)
        assert not l.pendingLine and len(posts)==1 and l.course['last']['result']=='cancelled'
        # A timeout is not confirmation. Even after restart there is no retry.
        turn(97820,reach=create(6))
        l.departed=t+181900
        def ambiguous(body,stamp,invitation,proof):
            assert proof['choice']['via']=='phone'
            posts.append(stamp)
            raise TimeoutError()
        ambiguous.open=open_app
        l.channel=ambiguous
        turn(182500,reach=attempt(7),via='phone',outsideLine='今天过得怎么样？')
        assert l.pendingLine
        course.dispatch(l,t+182501);course.dispatch(l,t+182502)
        course.dispatch(l,t+182509)
        assert len(posts)==2 and l.course['last']['result']=='uncertain'
        l.close()
        l=Life(root,t+182510,brain,forbidden)
        l.channel=ambiguous
        course.dispatch(l,t+182511)
        assert not l.pendingLine and len(posts)==2 and l.lineAttempt==t+182500
        # Restore and check the durable receipts; no opportunity is self-rearming.
        rows=[]
        while True:
            packet=page(root,t+182513,rows[-1]['id'] if rows else 0)
            rows+=packet['rows']
            if not packet['more']:break
        assert len(rows)==len(calls)
        assert not any(k in json.dumps(rows,ensure_ascii=False) for k in ('颜色','姐姐','聊一会','private','潮汐'))
        assert rows[-2]['displayed'] and rows[-2]['course']['change']=='attempt'
        assert {r['course']['delivery'] for r in rows if 'delivery' in r.get('course',{})}=={'sent','cancelled','uncertain'}
        return rows
    finally:
        l.close()


if __name__=='__main__':
    rows=check(scenario)
    if '--fixture' in sys.argv:print(json.dumps(rows))
    else:print('PASS Life D: no wish/no call; busy -> free -> private choice during music; wait/drop/resume; stale veto; approach; finish vs quiet; mock group once + return cancellation + unknown ack no retry; rows',len(rows))
