"""Host for EMA Life frames. Inputs are short leases, not messages or consent.
Storage belongs to this one actor. No browser identity, topic or text in audit.
"""
import hashlib,json,time,datetime as dt,re
from identity import BINDING
import dwelling,media_access

SCOPE=hashlib.sha256(json.dumps([BINDING['root'],'default_project','studio:chat'],separators=(',',':')).encode()).hexdigest()
CST=dt.timezone(dt.timedelta(hours=8))


def valid(l):
    x=l.course
    return x if type(x) is dict and x.get('scope')==SCOPE and x.get('v')==1 else {}


def idea(l,now):
    a=valid(l).get('social') or {}
    if (isinstance(a,dict) and type(a.get('born')) is int and 0<=now-a['born']<86400
        and type(a.get('id')) is int and a['id']>0):return a['id']


def company(l,now):
    c=l.contact
    if (c.client and c.until>now and c.place==l.habitat['at'] and c.cue in ('room','near','beside')
            and 0<=now-c.sampled<10):
        if c.occupied or (l.dwelling['current'] or {}).get('id')=='sleep':return 'occupied'
        if not c.enabled:return 'unknown'
        if c.cue=='room':return 'present'
        if c.visitor:return 'near'
    if media_access.departure(l) and 0<=now-media_access.departure(l)<86400 and not c.client:return 'away'
    return 'unknown'


def route(l,now):
    now=int(now)
    return dict(now=now,departed=media_access.departure(l),lastAttempt=l.lineAttempt,
        localHour=dt.datetime.fromtimestamp(now,CST).hour,
        dayUsed=bool(l.lineAttempt and (now+28800)//86400==(l.lineAttempt+28800)//86400),
        unique=bool(l.channel),available=bool(l.channel),active=company(l,now)!='away',normal=True)


def attach(l,q,now,key,normal):
    if not key:return
    data=dict(now=int(now),turn=key,company=company(l,now),prior=valid(l))
    if normal:
        data['spans']={k:43200 if k=='sleep' else dwelling.DURATION[k] for k in q['allowed'] if k in dwelling.DURATION}
        offered=getattr(l,'opening',False) is True
        if data['company']=='away' and (idea(l,now) or offered) and ok_to_send(l,now):
            if offered:data['opening']=True
            data['route']=route(l,now)
            data['access']=media_access.inventory(l,q['allowed'])
    q['courseFrame']=data


def receipt(l,key,result,now):
    last=valid(l).get('last')
    if (key and l.courseTurn==key and last and last['result']=='attempt'
        and result in ('displayed','uncertain','completed','cancelled','sent')):
        last.update(result=result,at=int(now))
        l.persist()


def finish(l,q,answer,plan,j,now,normal):
    frame=q.get('courseFrame')
    update=answer.get('lifeUpdate')
    if not frame or type(update) is not dict:return
    x=update.get('course')
    a=update.get('audit')
    if (type(x) is not dict or x.get('scope')!=SCOPE or x.get('v')!=1
        or type(a) is not dict or len(json.dumps(x))>2400):return
    # Decision and physical clock are distinct. Never move an existing alarm
    # for an attention-only judgment, a failed action or an unrelated job.
    job=l.dwelling['current']
    if (normal and job and job['key']==j.key and job['id']==plan.get('action')
        and a.get('duration')==job['end']-job['start'] and type(a.get('delay')) is int
        and max(60,a['duration'])<=a['delay']<=plan.get('seconds',0)):
        l.next=job['start']+a['delay']
    if a.get('change')=='attempt':
        mode=a.get('channel')
        effect=l.contact.effect or {}
        confirmed=effect.get('id')==j.key and (
            mode=='voice' and effect.get('remark') or mode=='motion' and effect.get('skill'))
        if mode=='outside':
            confirmed=normal and update.get('external') is True and propose(l,frame,plan,update,j.key,now)
            if confirmed:a={**a,'medium':l.pendingLine.trace()}
        if confirmed:l.courseTurn=j.key
        else:
            a={**a,'change':'unavailable'}
            x={**x}
            for name in ('social','last'):
                if name in valid(l):x[name]=valid(l)[name]
                else:x.pop(name,None)
    l.course=x
    j.safe(j.course,a,frame['company'],q.get('socialWindow') is True)
    l.persist()


def propose(l,frame,plan,update,key,now):
    text=update.get('outsideLine')
    from device_session import current
    if current(l,int(now*1000)):return False
    fresh=(getattr(l,'opening',False) is True and frame.get('opening') is True
           and frame.get('turn')==key and frame.get('company')=='away')
    if not ok_to_send(l,now) or l.pendingLine or not (idea(l,now) or fresh) or plan.get('publicLine'):return False
    if not isinstance(text,str) or not re.fullmatch(r'[^\d@#<>{}\[\]/\\:：\n\r]{2,56}',text):return False
    # Reserve in durable state BEFORE handing off. The one-shot text stays in
    # memory only. A crash, timeout or ambiguous acknowledgement is terminal.
    ticket=media_access.reserve(l,frame,plan,update,key,now)
    if not ticket:return False
    l.lineAttempt=int(now)
    l.pendingLine=ticket
    return True


def ok_to_send(l,now,held=False):
    d=route(l,now)
    return (l.channel and not d['active'] and d['departed']>0 and 300<=now-d['departed']<86400
            and 9<=d['localHour']<22 and not l.prevent and not l.errors
            and (held or (not d['dayUsed'] and now-l.lineAttempt>=86400)))


def trace(l, t, phase, now):
    last = valid(l)['last']
    last.update(phase=phase, opened=t.opened is not None)
    l.persist()
    l.journal.safe(l.journal.access,t.key,t.trace(),l)


def recover(l,now):
    # After a crash there is no text or pending operation to replay. A crash
    # across the external write boundary is ambiguous, never a positive ACK.
    last=valid(l).get('last') or {}
    if last.get('via') and last.get('result')=='attempt':
        outcome='uncertain' if last.get('phase')=='submitting' else 'cancelled'
        receipt(l,l.courseTurn,outcome,now)
        l.journal.safe(l.journal.delivery,l.courseTurn,outcome,int(now))


def dispatch(l,now):
    t=l.pendingLine
    if not t:return
    age=now-t.started
    last=valid(l).get('last') or {}
    result='cancelled'
    if (0<=age<30 and media_access.departure(l)==t.departure and l.lineAttempt==t.started
        and l.courseTurn==t.key and last.get('via')==t.via and last.get('result')=='attempt'
        and ok_to_send(l,now,True) and t.valid(l)):
        # Three separate service ticks. Even a late poll cannot synthesize the
        # preceding steps of an operation or send in the tick that opened it.
        if t.taken is None:
            if age<(3 if t.choice['at']!=l.habitat['at'] else 1):return
            t.take(l,now)
            trace(l,t,'acquired',now)
            return
        if t.opened is None:
            if now<t.taken+1:return
            try:ready=t.channel.open() is True
            except Exception:ready=False
            if ready and t.valid(l) and ok_to_send(l,now,True) and media_access.departure(l)==t.departure:
                t.opened=int(now)
                t.opened_revision=l.habitat['revision']
                trace(l,t,'opened',now)
                return
        else:
            if age<8 or now<t.opened+1:return
            # No fallback, no automatic retransmit, including on crash.
            l.pendingLine=None
            trace(l,t,'submitting',now)
            result='uncertain'
            try:
                ok=t.channel(t.line,t.started,t.invitation,t.proof(l))
                if ok is True:result='sent'
            except Exception:pass
    l.pendingLine=None
    from device_session import proactive_result
    proactive_result(l,t,result=='sent',now)
    l.onceAway=0
    receipt(l,t.key,result,now)
    l.journal.safe(l.journal.delivery,t.key,result,int(now))
