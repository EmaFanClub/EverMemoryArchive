from identity import STATE, PERSONA, ACTOR
"""Real lifecycle, scripted decisions, disposable shelf. Never contact a live actor."""
import tempfile, json, contextlib, os, sys, socket
from pathlib import Path
from check_perception import Visit
from service import read
from trajectory import page, TTL
from energy import midnight
from contact import COOLDOWN, LEASE

CLIENT='12345678-1234-1234-1234-123456789012'
USAGE=dict(cache_write=40,cache_read=3,output=4)

@contextlib.contextmanager
def fixture():
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        try:
            v.act('move',to='shelf');v.act('take',index=0);v.act('read',to='sofaWindow')
            yield v
        finally:v.l.close()

def send(v,op,cue=None,elapsed=0,**rest):
    data=dict(op=op,client=CLIENT,revision=v.l.habitat['revision'])
    if cue:data['cue']=cue
    return v.l.signal({**data,**rest},v.now,lambda:v.now+elapsed)

def rows(v):return page(v.root,v.now)['rows']

def check():
    from contact import public_line,VISIT_GAP
    import continuity
    with fixture() as v:
        l=v.l
        base=l.question(v.now)
        assert base['event']=='clock'
        assert send(v,'near','near')['ok'] and l.question(v.now)['event']=='presence'
        def attend(q):
            assert q['event']=='call'
            # The raw event list is not a perception input on either path.
            assert 'events' not in base and 'events' not in q
            for field in ('previous','onMind','desk','items','lines','position'):
                assert base[field]==q[field]
            return dict(usage=USAGE,plan=dict(action='attention',focus='stay'),
                        included=['dialogue','reflection','activity','private-sentinel'])
        l.brain=attend
        assert send(v,'call','near')['ok']
        assert rows(v)[0]['included']==['dialogue','activity','reflection']
        assert 'private-sentinel' not in str(rows(v))
        assert l.energy.meter(v.now)['calls']==1
        if hasattr(os,'getuid'):
            import copy
            temp=v.root/'mock-home'
            shadow=copy.copy(l)
            shadow.home=temp/STATE
            shadow.home.mkdir(parents=True)
            actor=temp/PERSONA
            actor.mkdir(parents=True)
            key=continuity.digest(actor)
            grant=temp/'.local/share/ema/actor-spaces'/key
            grant.mkdir(mode=0o700,parents=True)
            assert not continuity.publish(shadow,v.now,root=temp)
            g=grant/'grant.json'
            g.write_text(json.dumps(dict(v=1,actor=actor.name,key=key,space='studio:chat',
                           project='default_project',source=continuity.digest(shadow.home))))
            g.chmod(0o600)
            shadow.memo={'text':'reflection sample','at':v.now}
            shadow.lingering={'x':'private-sentinel'}
            assert continuity.publish(shadow,v.now,root=temp)
            projection=grant/'experience.json'
            assert 'displayed' not in projection.read_text() and projection.stat().st_mode&0o077==0
            assert continuity.publish(shadow,v.now+1,'caption',root=temp)
            assert continuity.publish(shadow,v.now+2,root=temp)
            content=projection.read_text()
            assert content.count('caption')==1 and 'reflection sample' in content
            assert 'private-sentinel' not in content and 'lines' not in content
            assert continuity.publish(shadow,v.now+86402,root=temp)
            assert not read(projection)['events']
            g.chmod(0o644)
            assert not continuity.publish(shadow,v.now+86403,root=temp)
    print('one private projection, original event evidence and typed recall; no drafts, no cross-space grant')
    for outcome in ('stay','glance','listen'):
        with fixture() as v:
            l=v.l
            snap=l.next,l.last_attention,l.last_call,l.habitat.copy(),l.r.cursor['a']
            assert send(v,'visit','voice')['reason']=='invalid'
            assert send(v,'visit','arrival',visitor={'seat':'away','activity':'free'})['reason']=='invalid'
            assert send(v,'visit','arrival',touch='all')['reason']=='invalid'
            assert send(v,'call','arrival')['reason']=='invalid'
            assert send(v,'near','arrival')['reason']=='invalid'
            speech='那一页我还留着。刚刚看到一处有趣的地方。' * 3
            assert 48<len(speech)<108
            def visitor(q):
                assert q['contact']=='arrival' and q['allowed']==['attention']
                assert not {'touches','visitor'}&set(q) and q['event']=='arrival' and q['lines']
                assert rows(v)[0]['trigger']=='visit'
                return dict(usage=USAGE,plan=dict(action='attention',focus=outcome,hold=6,touch='hug',
                    **({'publicLine':speech} if outcome!='stay' else {})))
            l.brain=visitor
            out=send(v,'visit','arrival',elapsed=1)
            assert out['ok'] and out['focus']==outcome and 'touch' not in out
            assert out.get('remark')==(None if outcome=='stay' else speech)
            assert snap==(l.next,l.last_attention,l.last_call,l.habitat,l.r.cursor['a'])
            assert send(v,'visit','arrival')['reason']=='cooldown'
            row=rows(v)[0]
            assert row['trigger']=='visit' and row['sense']['contact']=='arrival'
            assert speech not in json.dumps(row,ensure_ascii=False) and CLIENT not in str(row)
            assert bool(row['plan'].get('wantsSpeech'))==(outcome!='stay')
            if outcome!='stay':
                key=out['id']
                assert not send(v,'spoken',id=key,text='forged')['ok']
                assert not send(v,'spoken',id=key,client='d'*36)['ok']
                assert send(v,'spoken',id=key)['ok']
                assert rows(v)[0].get('displayed') and not send(v,'spoken',id=key)['ok']
                assert speech not in json.dumps(rows(v),ensure_ascii=False)
            assert 'contact' not in v.f()
            v.reboot()
            assert send(v,'visit','arrival',client='d'*36)['reason']=='cooldown'
            assert v.l.energy.meter(v.now)['calls']==1
    with fixture() as v:
        v.l.brain=lambda q:dict(usage=USAGE,plan=dict(action='attention',focus='listen',publicLine='expired'))
        assert send(v,'visit','arrival',elapsed=LEASE+2)['reason']=='expired'
        assert not send(v,'visit','arrival')['ok'] and v.l.energy.meter(v.now)['calls']==1
    with fixture() as v:
        v.l.energy.hold=lambda now:None
        assert send(v,'visit','arrival')['reason']=='budget'
        assert v.l.energy.meter(v.now)['calls']==0
    print('visit: one judgment, silent or spoken; no physical grant, no duplicate after reload/restart; late and budget guards')

    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        try:
            l=v.l
            h=dict(visitor=dict(seat='sofa',activity='sit'),touch='all')
            assert not send(v,'near','near',**dict(h,touch='unsafe'))['ok']
            assert not send(v,'near','near',touch='all')['ok']
            assert not send(v,'call','voice',**h)['ok']
            v.now=l.next
            assert send(v,'near','near',**h)['ok']
            assert v.f()['touches']==['hug','pat','kiss']
            l.brain=lambda q:dict(usage=USAGE,plan=dict(action='rest',seconds=360,focus='glance',touch='hug'))
            l.decide(v.now,lambda:v.now+1)
            v.now+=7
            assert send(v,'near','near',**h)['touch']=='hug'
            assert 'touch' not in send(v,'near','near',**h)
            assert rows(v)[0]['plan']['touch']=='hug'
            wake=l.next
            l.brain=lambda q:dict(usage=USAGE,plan=dict(action='attention',focus='listen',touch='kiss'))
            assert send(v,'call','near',**dict(h,touch='gentle'))['touch']=='kiss'
            assert l.next==wake
            v.now+=COOLDOWN+1
            l.brain=lambda q:dict(usage=USAGE,plan=dict(action='attention',focus='listen',touch='hug'))
            assert 'touch' not in send(v,'call','near',**dict(h,touch='gentle'))
            assert 'touches' not in l.question(v.now+LEASE+1)
            assert l.energy.meter(v.now)['calls']==3
        finally:v.l.close()
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        try:
            l=v.l
            packet=dict(visitor=dict(seat='sofa',activity='sit'),localV2=1<<11)
            assert not send(v,'near','near',localV2=1)['ok']
            assert not send(v,'near','near',**dict(packet,localV2=1<<22))['ok']
            assert send(v,'near','near',**packet)['ok']
            assert v.f()['nearbySkills']==['water_living']
            l.brain=lambda q:dict(usage=USAGE,plan=dict(action='attention',focus='listen',skill='water_living'))
            assert send(v,'call','near',**packet)['skill']=='water_living'
            assert 'skill' not in send(v,'near','near',**packet)
            assert rows(v)[0]['plan']['skill']=='water_living'
            assert rows(v)[0]['sense']['skills']==['water_living']
            assert 'nearbySkills' not in l.question(v.now+LEASE+1)
        finally:v.l.close()
    print('no passive extra calls; no voice-only or stale contact; budgeted choice, permission narrowing, one receipt')
    with tempfile.TemporaryDirectory() as td:
        v=Visit(Path(td))
        try:
            l=v.l
            baseline=(l.next,l.last_call,l.energy.meter(v.now)['calls'])
            visitor=dict(seat='sofa',activity='read')
            assert send(v,'near','near',visitor=dict(visitor,page=2))['reason']=='invalid'
            assert send(v,'call','voice',visitor=visitor)['reason']=='invalid'
            assert send(v,'near','near',visitor=visitor)['ok']
            assert v.f()['visitor']==visitor
            assert 'visitor' not in l.question(v.now+LEASE)
            rev=l.habitat['revision']
            args=dict(kind='read',seat='sofaInner')
            assert send(v,'seated',**args,note='no')['reason']=='invalid'
            assert send(v,'seated',**args)['ok']
            assert send(v,'seated',**args,revision=rev)['reason']=='stale'
            assert l.habitat['at']=='sofaInner' and l.habitat['hand'] is None
            assert 'visitor' not in v.f()
            assert baseline==(l.next,l.last_call,l.energy.meter(v.now)['calls'])
        finally:v.l.close()
    with fixture() as v:
        assert send(v,'seated',kind='read',seat='sofaInner')['reason']=='busy'
    print('visitor allowlist, TTL and arrival guards; no inference or schedule changes')
    private='不想让别人知道的事情'
    for bad in [private,private[:8]+'呀','www.invalid','（独白）','测试'*55,'<break>',None,123]:
        assert not public_line(dict(contact='near',onMind={'x':dict(wish=private)}),dict(publicLine=bad,focus='listen'))
    assert not public_line({},dict(publicLine='早',focus='stay'))
    with fixture() as v:
        l=v.l;v.now=l.next
        send(v,'near','beside')
        l.brain=lambda q:dict(usage=USAGE,plan=dict(action='read',focus='glance',hold=2,seconds=300,publicLine='测试现场短句。'))
        l.decide(v.now,lambda:v.now+1)
        v.now+=8
        out=send(v,'near','beside')
        assert out['remark']=='测试现场短句。' and out['remaining']==0
        assert 'remark' not in send(v,'near','beside') and l.energy.meter(v.now)['calls']==1
        assert rows(v)[0]['plan']['wantsSpeech'] and '测试现场' not in str(rows(v))
        assert '测试现场' not in (v.root/'resume.json').read_text() and '测试现场' not in (v.root/'now.json').read_text()
    print('no proximity, invalid, copied or private line: silent. Stale glance: caption once, no repeated motion or call')
    for choice in ['stay','glance','listen']:
        with fixture() as v:
            l=v.l
            assert 'contact' not in v.f()
            assert send(v,'near','beside')['ok'] and v.f()['contact']=='beside'
            assert not rows(v) and l.energy.meter(v.now)['calls']==0
            assert not send(v,'near','beside',x=123)['ok']
            assert not send(v,'near','beside',client='a'*36)['ok']
            assert not send(v,'near','beside',revision=0)['ok']
            assert send(v,'gone')['ok'] and 'contact' not in v.f()
            send(v,'near','near');v.now+=LEASE
            assert 'contact' not in v.f()
            send(v,'near','beside')
            stamp=lambda:(l.activity,l.next,l.since,l.last_call,l.outcome,json.dumps(l.habitat),l.r.cursor['a'],l.until)
            snap=stamp()
            def brain(q):
                assert q['allowed']==['attention'] and q['contact']=='beside' and q['lines'] and q['event']=='call'
                assert rows(v)[0]['status']=='running' and rows(v)[0]['trigger']=='call'
                return dict(usage=USAGE,plan=dict(action='attention',focus=choice,hold=6,to='bed',wish={'text':'private'}))
            l.brain=brain
            out=send(v,'call','beside',elapsed=2)
            assert out['ok'] and out['focus']==choice and stamp()==snap
            assert not send(v,'call','beside')['ok']
            assert len(rows(v))==1 and not rows(v)[0].get('shown')
            assert CLIENT not in json.dumps(rows(v)) and 'private' not in json.dumps(rows(v))
            t=l.r.clock
            v.now+=3;l.tick(v.now,.25)
            assert l.r.clock>t and not l.contact.freeze
            assert not send(v,'shown',id=42)['ok']
            assert send(v,'shown',id=out['id'])['ok']==(choice!='stay')
            assert not send(v,'shown',id=out['id'])['ok']
            assert bool(rows(v)[0].get('shown'))==(choice!='stay')
            v.now+=10;t=l.r.clock;l.tick(v.now,.25)
            assert l.r.clock!=t
            v.reboot()
            assert 'contact' not in v.f() and send(v,'call','voice')['reason']=='cooldown'
            assert v.l.energy.meter(v.now)['calls']==1
            assert not page(v.root,v.now+TTL)['rows']
    print('same stimulus -> stay / glance / listen; reading clock stays live even while listening, no forged receipt; restart, cooldown and TTL')
    with fixture() as v:
        l=v.l;v.now=l.next
        send(v,'near','beside')
        l.brain=lambda q:dict(usage=USAGE,plan=dict(action='read',focus='glance',seconds=300))
        l.decide(v.now,lambda:v.now+1)
        v.now+=2
        out=send(v,'near','beside')
        assert out['focus']=='glance' and l.activity=='reading'
        assert rows(v)[0]['trigger']=='timer' and rows(v)[0]['sense']['contact']=='beside'
        assert send(v,'shown',id=out['id'])['ok']
        assert send(v,'gone')['ok'] and not v.f().get('contact')
        assert l.energy.meter(v.now)['calls']==1
    with fixture() as v:
        l=v.l
        l.brain=lambda q:dict(usage=USAGE,plan=dict(action='move',to='bed',seconds=30,focus='listen'))
        assert send(v,'call','voice')['reason']=='unconfirmed'
        assert rows(v)[0]['status']=='failed' and l.habitat['at']=='sofaWindow' and l.health()['mode']=='ready'
        v.now+=COOLDOWN+1
        l.brain=lambda q:dict(usage=USAGE,plan=dict(action='attention',focus='listen'))
        assert send(v,'call','voice',elapsed=LEASE+1)['reason']=='expired'
        assert not l.contact.freeze
        v.now=midnight(v.now)-10
        assert send(v,'call','voice')['reason']=='budget' and rows(v)[0]['status']=='budget'
        assert l.energy.meter(v.now)['calls']==2
    print('scheduled attention included in normal turn, no extra inference; malformed, late and budget cases isolated')
    if hasattr(socket,'AF_UNIX') and os.name!='nt':
        from owner import Gate,line
        with fixture() as v:
            gate=Gate(v.root,v.l)
            try:
                with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as c:
                    c.connect(str(gate.path))
                    packet=dict(op='near',client=CLIENT,revision=v.l.habitat['revision'],cue='beside')
                    c.sendall(json.dumps(packet).encode()+b'\n')
                    gate.wait(.3)
                    assert c.recv(1024).splitlines()==[b'book-v1',b'{"ok": true}']
            finally:gate.close()
        print('single writer: local socket handshake, no call')
if __name__=='__main__':check()
