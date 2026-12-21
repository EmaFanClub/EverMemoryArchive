"""One private view per live lease. No files, queues, timers or wakeups."""
import base64, secrets, re
from identity import ACTOR, BASE

TARGETS=('desk','sofa','bed','shelf','table','window','visitor')
DETAILS=TARGETS+('cup0','cup1','phone0','phone1','book0','book1')
GRANT=BASE/'eye-actor'
# Installed separately by the owner; a checkout has no camera grant.
ENABLED=GRANT.is_file() and GRANT.read_text().strip()==ACTOR
PREFIX='data:image/jpeg;base64,'

def allowed(l,t):
    c=l.contact
    return (ENABLED and c.lens and c.client and c.until>t and c.place==l.habitat['at']
        and c.cue in ('arrival','near','beside','room')
        and (l.dwelling.get('current') or {}).get('id') not in ('sleep','shower'))

def sweep(l,t):
    c=l.contact
    e=getattr(c,'eye',None)
    if not e:return
    if not allowed(l,t) or c.session is not e['session'] or t<e['at'] or t-e['at']>150:
        c.eye=None
        return
    if (e['phase']=='chosen' and t-e['at']>20) or ('image' in e and t-e['stamp']>=120):
        e.pop('image',None)
        e.pop('marks',None)
        e['phase']='expired'
    return e

def offer(l,q,t):
    c=l.contact
    e=sweep(l,t)
    c.view_session=None
    if not q.get('contact') or not allowed(l,t) or (e and e['phase']=='chosen'):return q
    frame=dict(targets=list(TARGETS))
    if e and 'image' in e:
        frame.update(id=e['id'],image=e.pop('image'),marks=e.pop('marks'),focus=e['focus'],age=int(t-e['stamp']))
        e['phase']='spent'
    c.view_session=c.session
    return dict(q,eyeFrame=frame)

def resolve(l,q,answer,t):
    c=l.contact
    session=getattr(c,'view_session',None)
    c.view_session=None
    e=sweep(l,t)
    if not allowed(l,t) or session is not c.session or not q.get('contact'):return
    if e and e['phase']=='spent':
        proof=answer.get('imageProof')
        if (answer.get('imageAccepted') is True and answer.get('imageId')==e['id']
            and type(proof) is str and re.fullmatch('[a-f0-9]{64}',proof)):
            e.update(phase='used',proof=proof)
            if answer.get('keepPhoto') is True:e['keepPhoto']=True
        elif answer.get('imageSkipped')==e['id']:e['phase']='skipped'
    choice=answer.get('eyeChoice')
    if type(choice) is not dict or e and e['phase'] in ('chosen','queued'):return
    action=choice.get('action')
    target=choice.get('target')
    if not (action=='observe' and target is None or action=='lookAround' and target in ('left','right')
            or action in ('lookAt','inspect') and target in TARGETS):return
    focus=choice.get('focus')
    c.eye=dict(id=secrets.token_hex(12),at=t,session=c.session,action=action,target=target,
               focus=focus if focus in DETAILS else None,phase='chosen')
    if e and e['phase'] in ('used','spent','skipped'):
        c.eye['previous']={k:e[k] for k in ('id','phase','proof','keepPhoto') if k in e}

def public(l,client,t):
    e=sweep(l,t)
    if not e or client!=l.contact.client:return
    return {k:e[k] for k in ('id','phase','action','target','previous','proof','focus','keepPhoto') if k in e}

def jpeg(url):
    if type(url) is not str or len(url)>180000 or not url.startswith(PREFIX):return False
    try:
        b=base64.b64decode(url[len(PREFIX):],validate=True)
        if b[:2]!=b'\xff\xd8' or b[-2:]!=b'\xff\xd9':return False
        i=2
        while i<len(b)-9 and b[i]==255:
            n=int.from_bytes(b[i+2:i+4],'big')
            if n<2 or i+n+2>=len(b):return False
            if b[i+1] in (192,194):
                return n==17 and b[i+4:i+10]==bytes([8,2,64,3,128,3]) and len(b)>512
            if b[i+1] in (218,217):return False
            i+=2+n
    except ValueError:pass
    return False

def valid_marks(marks,focus):
    # B/C may add the observer but not another person behind a wall.
    if type(marks) is not list or len(marks)>56:return False
    seen=set()
    holders=set()
    for m in marks:
        if type(m) is not dict or set(m)-{'id','view','box','heldBy','hand'}:return False
        k,v,box=m.get('id'),m.get('view'),m.get('box')
        if k not in DETAILS+('self',) or v not in ('A','B','C','D') or (v,k) in seen:return False
        if k=='self' and v not in ('B','C'):return False
        if (type(box) is not list or len(box)!=4 or not all(type(n) is int and 0<=n<=1000 for n in box)
            or box[0]>=box[2] or box[1]>=box[3]):return False
        if 'heldBy' in m or 'hand' in m:
            if (k in TARGETS+('self',) or m.get('heldBy') not in ('visitor','self') or
                ('hand' in m and m['hand'] not in ('left','right'))):return False
            holders.add(m['heldBy'])
        seen.add((v,k))
    return (all(k=='self' or ('A',k) in seen for v,k in seen) and
            (not any(v=='D' for v,_ in seen) or ('D',focus) in seen) and
            holders.issubset({k for _,k in seen}))

def deliver(l,x,t):
    e=sweep(l,t)
    if (not e or e['phase']!='chosen' or e['id']!=x.get('id') or l.contact.client!=x.get('client')
        or set(x)!={'op','client','id','image','marks'} or not valid_marks(x['marks'],e['focus']) or not jpeg(x['image'])):return dict(ok=False,reason='stale')
    e.update(phase='queued',image=x['image'],marks=x['marks'],stamp=t)
    return dict(ok=True)
