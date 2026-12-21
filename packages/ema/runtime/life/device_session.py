"""Local media use. One short foreground lease, never a second QQ client.
No contact identifiers, message bodies, replay queue or synthetic visits."""
import json
from world_state import key, reject
import continuity
from media_access import DEVICES


def devices(l):
    if l.pause or l.prevent or l.pendingLine:
        return []
    job = l.dwelling['current']
    if job and job['id'] not in ('drink', 'meal', 'music'):
        return []
    return [d['id'] for d in DEVICES if d['kind'] == 'portable' or
            (not job and l.habitat['hand'] is None)]


def stamp(l):
    h = l.habitat
    return h['revision'], h['at'], l.since, (l.dwelling['current'] or {}).get('start')


def current(l, now):
    session = getattr(l, 'device_use', None)
    if not session:
        return
    if not session['begin'] <= now < session['until'] or session['stamp'] != stamp(l):
        l.device_use = None
        return
    return session


def view(via, phase, begin, until):
    return dict(world='qqbot', via=via, phase=phase, begin=begin, until=until)


def project(l, now):
    # A public body projection contains no key or message. All timestamps in ms.
    g = getattr(l, 'glance', None)
    if g and g['begin'] <= now < g['until']:
        phase = 'posted' if g['posted'] else 'opening' if now < g['begin']+2350 else 'active'
        return view('phone',phase,g['begin'],g['until'])
    ticket = getattr(l, 'pendingLine', None)
    if ticket and 0 <= now - ticket.started*1000 < 30000:
        return view(ticket.via,'active' if ticket.opened else 'opening',
                    ticket.started*1000,(ticket.started+30)*1000)
    s = current(l, now)
    if s:
        return view(s['via'],s['phase'],s['begin'],s['until'])


def proactive_result(l, t, ok, now):
    # The proactive course already obtained and opened the device before send.
    if ok and 0 <= int(now)-t.started <= 60:
        l.device_use = dict(via=t.via,begin=t.started*1000,until=int(now*1000)+26000,
                            phase='posted',stamp=stamp(l))


def permitted(bound, request, now):
    grant = bound[0].with_name('shared-access.json')
    if not continuity.owned(grant):
        return False
    g = json.loads(grant.read_bytes())
    return (isinstance(g,dict) and all(g.get(k)==v for k,v in bound[1].items())
            and g.get('key')==bound[0].parent.name and g.get('project')=='default_project'
            and g.get('route')==request.get('route') and key(g.get('route'))
            and type(g.get('since')) is int and 0 < g['since'] <= now
            and request.get('since')==g['since'])


def handle(l, req, seconds):
    now = int(seconds*1000)
    if (type(req) is not dict or set(req) != {'via','phase','token','route','since'} or
            req.get('via') not in ('phone','computer') or not key(req.get('token'))):
        return reject('invalid')
    via, phase = req['via'], req['phase']
    s = current(l, now)
    if via not in devices(l):
        return reject('busy')
    if phase == 'opening':
        if s and s['phase'] != 'posted':
            return reject('busy')
        resume = s and s['phase']=='posted' and s['via']==via and now-s['begin']<60000
        travel = via=='computer' and l.habitat['at']!='desk'
        delay = 0 if resume else 3000 if travel else 450 if via=='computer' else 1150
        begin = s['begin'] if resume else now
        l.device_use = dict(via=via, token=req['token'], phase=phase, stamp=stamp(l),
                            begin=begin, ready=now+delay, until=now+33000)
    elif not s or s.get('token')!=req['token'] or s['via']!=via:
        return reject('stale')
    elif phase=='active' and s['phase']=='opening' and s['ready']<=now:
        if via=='computer' and l.habitat['at']!='desk':
            # The same physical desk as the room. Walking there is a real
            # location change, never a late animation after network success.
            prev = l.habitat['at']
            l.habitat['at']='desk'
            l.habitat['revision']+=1
            s['stamp']=stamp(l)  # persist may republish the current foreground
            try:
                l.persist()
            except Exception:
                l.habitat['at']=prev
                l.habitat['revision']-=1
                l.device_use=None
                raise
        s.update(phase=phase,stamp=stamp(l))
    elif phase=='posted' and s['phase']=='active':
        s.update(phase=phase,until=now+26000)
    else:
        return reject('stale')
    l.emit(seconds)
    if not continuity.publish(l,seconds):
        return reject('unconfirmed')
    return dict(ok=True,device=project(l,now),delay=delay if phase=='opening' else 0)
