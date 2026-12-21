"""Synthetic persona, adapter, inventory, clock, sleep and transport. Never goes online."""
from check_adapter import check
from check_habitat import Life, forbidden
from trajectory import page
from service import read
import course, dwelling, json, sys


def scenario(home, ex, send, choose):
    root=home/'state'
    l=ex.life
    t=ex.now
    posts=[]
    events=[]
    calls=[]
    def fake(q):
        calls.append(q['time'])
        return send(q)
    l.brain=fake
    def sink(text, stamp, invitation, proof):
        posts.append(proof)
        events.append('post')
        # Durable, not just an optimistic result in a serializer.
        last=read(l.store)['course']['last']
        assert last['phase']=='submitting' and last['opened'] is True
        assert proof['choice']['attention']=='alongside'
        assert l.dwelling['current']['id']=='meal'
        return True
    def opened():
        events.append('open')
        return True
    sink.open=opened
    l.channel=sink

    def decide(now,**changes):
        choose(dict(action='rest',seconds=600)|changes)
        l.decide(now,lambda:now)
        assert not l.errors and not l.prevent
    def wish(now):
        decide(now,reach=dict(kind='share',theme='钢琴课'))
        assert course.idea(l,now)
    def attempt(now,**kw):
        l.departed=now-601
        decide(now,reach=dict(id=course.idea(l,now),choose='try'),outsideLine='最近顺利吗？',**kw)

    try:
        wish(t)
        attempt(t+600)
        attempt(t+1200,via='unknown')
        assert l.lineAttempt==0 and not l.pendingLine and course.idea(l,t+1201)
        attempt(t+1800,action='shower',via='phone')
        assert l.dwelling['current']['id']=='shower' and not l.pendingLine
        l.advance_world(t+1900,0)
        assert course.idea(l,t+1900) and l.lineAttempt==0 and not events
        l.habitat['at']='sofaWindow'
        dwelling.food(l.dwelling,'cook',1,t+2000)
        start=t+2400
        attempt(start,action='meal',via='phone')
        due=l.next
        job=l.dwelling['current'].copy()
        assert l.pendingLine and not events
        for dt in (1,2,3,7):l.tick(start+dt,1)
        assert events==['open'] and l.habitat['at']=='sofaWindow' and job==l.dwelling['current']
        l.tick(start+8,1)
        l.tick(start+9,1)
        assert events==['open','post'] and len(posts)==1 and l.course['last']['result']=='sent'
        assert job==l.dwelling['current'] and due==l.next and len(calls)==5
        assert '最近顺利' not in l.store.read_text(encoding='utf8')
        l.advance_world(job['end'],0)
        assert dwelling.plates(l.dwelling)==[1,2] and l.next==due
        # Each attempt in a different authorized synthetic day.
        for day,mode in enumerate(('stale','failed_open','return','restart','delayed','lost','revoked'),1):
            now=start+day*86400
            wish(now-600)
            l.habitat['at']='sofaWindow'
            sink.open=opened if mode!='failed_open' else lambda:False
            attempt(now,via='computer')
            assert l.pendingLine and l.lineAttempt==now
            if mode=='stale':l.habitat['revision']+=1
            if mode=='delayed':
                course.dispatch(l,now+28)
                assert not l.pendingLine.opened
            else:
                course.dispatch(l,now+3)
                if mode=='lost':l.habitat['hand']=0
                course.dispatch(l,now+4)
                if mode=='lost':l.habitat['hand']=None
            if mode=='restart':
                assert l.pendingLine.opened and l.habitat['at']=='desk'
                l.close()
                l=Life(root,now+5,fake,forbidden)
                l.channel=sink
            if mode=='return':l.departed=0
            if mode=='revoked':l.channel=None
            course.dispatch(l,now+(31 if mode=='delayed' else 9))
            assert not l.pendingLine and len(posts)==1 and l.course['last']['result']=='cancelled', mode
            if mode=='stale':assert l.habitat['at']=='sofaWindow'
            l.channel=sink
        # This simulates reloading during an existing sleep, not a new decision.
        now+=1800
        decide(now,action='sleep',seconds=29900)
        sleep=l.dwelling['current'].copy()
        expected=(l.next,len(calls),l.lineAttempt,l.habitat.copy())
        l.close()
        l=Life(root,now+4,fake,forbidden)
        l.tick(now+5,1)
        assert sleep==l.dwelling['current'] and expected==(l.next,len(calls),l.lineAttempt,l.habitat)
        rows=[]
        while True:
            packet=page(root,now+5,rows[-1]['id'] if rows else 0)
            rows.extend(packet['rows'])
            if not packet['more']:break
        assert len(rows)==len(calls)
        assert not any(s in json.dumps(rows,ensure_ascii=False) for s in ['最近顺利','钢琴课','outsideLine'])
        # Single operator-authorized opportunity, no past thought and no
        # artificial visit. Same planner, actual owner, fake transport.
        from owner import with_departure
        one=t+10*86400
        l.advance_world(one,0)
        l.departed=0
        assert not course.idea(l,one)
        l.channel=lambda text,stamp,inv,proof: posts.append(proof) or True
        l.channel.open=opened
        choose(dict(action='rest',seconds=600,reach={'choose':'try'},via='phone',outsideLine='最近顺利吗？'))
        from unittest.mock import patch
        with patch.object(l,'offer_once',side_effect=lambda now: Life.offer_once(l,now,lambda:one)):
            assert with_departure(l,one,one-400)==dict(ok=True,stage='chosen')
        for dt in (2,4,9,11):course.dispatch(l,one+dt)
        assert len(posts)==2 and l.course['last']['result']=='sent' and posts[1]['choice']['via']=='phone'
        assert not l.departed and not l.onceAway and not l.pendingLine
        # A user request is not another autonomous opening. It has an
        # independent one-use grant but shares the existing delivery budget.
        from trajectory import page as current_page
        when=one+2*86400
        l.lastOpportunity=when-600
        saved=l.lastOpportunity
        def invited(at,reply):
            choose(dict(action='rest',seconds=600,**reply))
            with patch.object(l,'answer_invitation',side_effect=lambda n: Life.answer_invitation(l,n,lambda:at)):
                return with_departure(l,at,at-500,invited=True)
        def verify_prompt(q):
            assert q['contactRequest']['source']=='owner_invitation'
            return fake(q)
        l.brain=verify_prompt
        assert not with_departure(l,when,when-500)['ok']
        assert not with_departure(l,when,when-100,invited=True)['ok']
        assert invited(when,{})==dict(ok=True,stage='quiet')
        assert not invited(when+120,{})['ok'] and not l.onceAway and len(posts)==2
        assert 'contactRequest' not in l.question(when+120)
        later=when+86410
        assert invited(later,dict(reach={'choose':'try'},via='phone',outsideLine='最近顺利吗？'))['stage']=='chosen'
        for dt in (2,4,9,11):course.dispatch(l,later+dt)
        assert len(posts)==3 and read(l.store)['lastOpportunity']==saved
        assert read(l.store)['lastInvited']==later and not with_departure(l,later+500,later+100)['ok']
        receipt=current_page(root,later+15)['rows'][0]
        assert receipt['trigger']=='studio' and receipt['origin']=='invitation'
        assert receipt['course']['delivery']=='sent' and '最近顺利' not in str(receipt)
        return dict(proof=posts[0],start=start,rows=rows)
    finally:
        l.close()


if __name__=='__main__':
    result=check(scenario)
    if '--fixture' in sys.argv:print(json.dumps(result))
    else:print('PASS Access: 1 mobile handoff alongside real meal; no default; absent/stale/busy/late/lost/return/revoke/open failure/restart denied; sleep and budget clock unchanged')
