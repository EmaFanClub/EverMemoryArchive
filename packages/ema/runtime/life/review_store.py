"""Read-only view over the existing 30-day evidence. Never amend a turn."""
from contextlib import closing
import json, sqlite3, subprocess as sp
from pathlib import Path


def project(i,at,packet):
    from trajectory import ACTIONS, PLACES, ACTIVITY, number, one
    if packet.get('trigger') not in ('timer','retry'):
        return
    act=one((packet.get('plan') or {}).get('action'),ACTIONS)
    if not act or act=='attention':
        return
    lease=packet.get('execution')
    stage=one(lease.get('stage'),('completed','cancelled','started')) if lease else 'applied'
    row=dict(turn=i,at=at,action=act,result=stage or 'unconfirmed')
    before=packet.get('before') or {}
    view=packet.get('sense') or {}
    if (one(before.get('activity'),ACTIVITY) and one(before.get('at'),PLACES)
            and view.get('actions') and not view.get('contact')):
        row['situation']=':'.join([before['at'],before['activity'],
                                  'free' if before.get('hand') is None else 'book'])
        row['menu']=[x for x in view['actions'] if one(x,ACTIONS)]
    review=packet.get('review') or {}
    if review.get('feeling') is True:
        row['feeling']=True
        used=[r for r in review.get('events',[]) if r.get('used') is True and number(r.get('at'))]
        if used:
            row['experiencedAt']=max(e['at'] for e in used)
            row['considered']=[e['action'] for e in used if isinstance(e.get('action'),str)][:4]
    prior=number(review.get('prior'))
    effect=one(review.get('effect'),('echo','release','offered'))
    if prior and effect and prior<i:row.update(ref=prior,effect=effect)
    return row


def archive(home,now):
    from trajectory import NAME,TTL
    f=home/NAME
    if f.is_symlink() or not f.is_file():raise ValueError('unavailable')
    now=int(now)
    with closing(sqlite3.connect(f.resolve().as_uri()+'?mode=ro',uri=True,timeout=2)) as db:
        db.execute('BEGIN')
        rows=[]
        anchors={}
        for i,t,p in db.execute("SELECT id,started,packet FROM rounds WHERE status='ok' AND started>? AND started<=? ORDER BY id",(now-TTL,now)):
            packet=json.loads(p)
            x=project(i,t,packet)
            if x:
                rows.append(x)
                anchors[i]=((packet.get('after') or {}).get('revision'),packet.get('end') or t)
    # A missing grant or an unavailable optional reader must never take the
    # ordinary timeline down. No substitute source is consulted.
    try:
        observations,os_rows=inspect_private(home,now,rows,anchors)
    except (OSError,ValueError,TypeError,KeyError,AttributeError,OverflowError,TimeoutError,sp.TimeoutExpired):
        observations,os_rows=[],[]
    return dict(v=1,at=now,days=30,rows=rows,observations=observations,studio=os_rows)


def studio(chat,now,actor):
    # Private studio OS is a character-authored field. Never parse a model
    # trace, inferred thought, transcript, message body or another channel.
    from datetime import datetime
    if type(chat) is not dict or chat.get('personaId')!=actor:return
    items=chat.get('messages')
    if not isinstance(items,list):return
    seen=set()
    for i in range(1,len(items)):
        a,b=items[i-1],items[i]
        if type(a) is not dict or type(b) is not dict:continue
        if not (a.get('world')==b.get('world')=='studio' and a.get('channel')==b.get('channel')=='studio:chat'
                and a.get('role')=='user' and a.get('speaker')==a.get('senderId')=='player'
                and b.get('role')=='companion' and b.get('speaker')==actor):continue
        if not isinstance(b.get('os'),str) or not 1<len(b['os'])<=240:continue
        try:
            end=datetime.fromisoformat(b['at'].replace('Z','+00:00'))
            start=datetime.fromisoformat(a['at'].replace('Z','+00:00'))
            if not end.tzinfo or not start.tzinfo or start>end:continue
            t=int(end.timestamp())
            key=int(end.timestamp()*1000)
        except (ValueError,AttributeError,TypeError,KeyError,OverflowError):continue
        if t<=now-30*86400 or t>now or key in seen:continue
        seen.add(key)
        yield dict(turn=key,at=t,kind='os',body=b['os'])


def materials(home,root,now,rows,anchors):
    import continuity,os
    from identity import ACTOR,PERSONA
    try:
        if not continuity.projection(home,root):return []
    except (OSError,ValueError,AttributeError,KeyError,TypeError,OverflowError):
        return []
    def load(f,size):
        try:
            if f.is_symlink() or f.resolve()!=f:return {}
            with f.open('rb') as fh:
                meta=os.fstat(fh.fileno())
                if meta.st_nlink!=1 or meta.st_uid!=os.getuid() or not 0<meta.st_size<=size:return {}
                content=json.loads(fh.read(size+1))
                return content if type(content) is dict else {}
        except (OSError,ValueError):
            return {}
    state=load(home/'resume.json',4*1024*1024)
    chat=load(root/PERSONA/'chat-session.json',12*1024*1024)
    data=list(studio(chat,now,ACTOR))[-800:]
    for fact in rows:
        k=fact['turn']
        meta=anchors.get(k)
        if not meta:continue
        rev,at=meta
        item=(state.get('lingering') or {}).get('w'+format(rev,'x')) if rev else None
        if item and item.get('kind')=='wish' and fact['at']<=item.get('born',0)<=at:
            data.append(dict(turn=k,at=item['born'],kind='wish',body=item.get('text')))
        note=state.get('memo')
        if fact['action']=='read' and note and fact['at']<=note.get('at',0)<=at:
            data.append(dict(turn=k,at=note['at'],kind='note',body=note.get('text')))
    for m in state.get('retrospect',{}).get('memories',[]):
        if m.get('turn') in anchors and m.get('at',0)>now-3*86400:
            data.append(dict(turn=m['turn'],at=m['at'],kind='feeling',body=m.get('feeling')))
    return [dict(actor=ACTOR,space='studio:chat',**e) for e in data if isinstance(e['body'],str)]


def inspect_private(home,now,rows,anchors):
    from identity import ACTOR
    worker=Path(__file__).with_name('ema-observer.mjs')
    if not worker.is_file() or worker.is_symlink():return [],[]
    inputs=materials(home,Path.home(),now,rows,anchors)
    if not inputs:return [],[]
    payload=json.dumps(dict(actor=ACTOR,now=now,material=inputs),ensure_ascii=False).encode()
    # Never put private text in process arguments or stdout from this entry.
    import shutil
    node=shutil.which('node')
    if not node:return [],[]
    out=sp.run([str(node),str(worker)],input=payload,capture_output=True,timeout=5)
    if out.returncode:raise ValueError('review unavailable')
    safe=json.loads(out.stdout)
    matched={i['turn'] for i in safe}
    os_rows=[dict(turn=i['turn'],at=i['at'],action='studio_os',result='unconfirmed') for i in inputs
             if i['kind']=='os' and i['turn'] in matched]
    return safe,os_rows
