from identity import STATE, PERSONA, ACTOR
"""Private projection of committed experience. No requests, model or inspector access."""
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile


def digest(path):
    return hashlib.sha256(str(path).encode()).hexdigest()


def owned(path, directory=False):
    mode = path.lstat()
    return ((stat.S_ISDIR if directory else stat.S_ISREG)(mode.st_mode)
            and mode.st_uid == os.getuid() and not mode.st_mode & 0o077
            and (directory or (mode.st_nlink == 1 and mode.st_size <= 32768)))


def projection(home, root):
    # This adapter is bound to a single installed resident. A request cannot
    # choose an actor, project, private path, or alternative state source.
    if home != root / STATE or home.resolve() != home:
        return
    actor = root / PERSONA
    key = digest(actor)
    private = root / '.local/share/ema/actor-spaces' / key
    grant = private / 'grant.json'
    if (not actor.is_dir() or actor.resolve() != actor or not private.exists()
            or private.resolve() != private or not owned(private, True) or not owned(grant)):
        return
    binding = dict(v=1, actor=actor.name, space='studio:chat', source=digest(home))
    if json.loads(grant.read_bytes()) == dict(binding, project='default_project', key=key):
        return private / 'experience.json', binding


def response(l, now, *, root=None):
    """A short interrupt of a particular scheduled sleep; never a new decision,
    action queue or change to the resident's planned waking time."""
    try:
        j = (getattr(l, 'dwelling', {}) or {}).get('current')
        if not j or j['id'] != 'sleep' or l.pause:
            return
        bound = projection(l.home, root or Path.home())
        if not bound:
            return
        p = bound[0].with_name('response-gesture.json')
        if not p.exists() or not owned(p) or p.stat().st_size > 512:
            return
        g = json.loads(p.read_bytes())
        if not isinstance(g, dict) or set(g) != {'begin', 'until', 'posted', 'end', 'token'}:
            return
        if not all(type(g[k]) is int for k in ('begin','until','posted','end')):
            return
        from uuid import UUID
        if str(UUID(g['token'],version=4)) != g['token']:
            return
        start, finish, posted = g['begin'], g['until'], g['posted']
        if (g['end'] == j['end'] and j['start']*1000 <= start <= now < finish <= j['end']*1000
                and 6000 <= finish-start <= 120000 and (not posted or start <= posted <= now)):
            return g
    except (OSError, KeyError, ValueError, TypeError, AttributeError, OverflowError):
        return


def respond_in_bed(l, home, now):
    previous = getattr(l, 'glance', None)
    g = response(l, int(now*1000))
    l.glance = g
    if g:
        # Only presentation timing crosses into the scene. No account, text,
        # receipt identifiers, message count or private grant.
        home['glance'] = [g['begin'], g['until'], g['posted']]
    return previous != g


def snapshot(l, now, previous, spoken=None):
    current = dict(place=l.habitat['at'], activity=l.activity)
    job = (getattr(l,'dwelling',{}) or {}).get('current') or {}
    g = getattr(l,'glance',None)
    if job.get('id'):
        current.update(activity=job['id'])
    if job.get('id') == 'sleep':
        current.update(activity='sleep', sleep=[job['start'],job['end']])
        if g and g['end']==job['end'] and g['begin']<=now<g['until']:
            current.update(activity='phone', glance=g)
    if not job and l.activity == 'reading' and not hasattr(l, 'lost'):
        current.update(book=l.r.book.title[:64], page=l.r.cursor['number'])
    events = [dict(at=int(e['at']*1000), kind='activity', text=e['what'][:108])
              for e in l.history[-4:]]
    if l.memo and l.memo.get('text'):
        events.append(dict(at=int(l.memo['at']*1000), kind='reflection', text=l.memo['text'][:108]))
    # Private projection only; never export source events, intentions or raw exchanges.
    for m in getattr(l,'retrospect',{}).get('memories',[]):
        events.append(dict(at=m['at']*1000,kind='reflection',text=m['feeling']))
    # Only existing authenticated pair receipts. A seated avatar, one person
    # reading, an invitation, a plan, or a rejected motion is not a shared event.
    joined={'read_with':'一起读书已开始','listen_with':'一起听歌已开始',
            'sit_with':'两人在一起坐下','game_with':'一起玩游戏已开始',
            'meal_with':'一起用餐现场动作已完成'}
    for e in getattr(l,'retrospect',{}).get('events',[]):
        if e.get('source')=='room' and e.get('status')=='completed' and e.get('action') in joined:
            events.append(dict(at=e['at']*1000,kind='together',text=joined[e['action']]))
    # Preserve the last real interruption through the morning, even if the
    # client was closed. Absence of an ACK does not prove a failed transport.
    receipts = [e for e in previous if e.get('kind')=='activity' and e.get('source')=='bedside']
    if current.get('glance'):
        result = '有发送回执' if g['posted'] else '尚无发送回执'
        receipts = [dict(kind='activity',source='bedside',at=g['posted'] or g['begin'],
                         text='收到来信后，我在睡眠中短暂醒来，自动拿起手机查看。'+result+'。')]
    events.extend(receipts[-1:])
    said = [dict(at=e['at'], kind='displayed', text=e['text'][:108])
            for e in previous if e.get('kind') == 'displayed']
    if spoken:
        said.append(dict(at=now, kind='displayed', text=spoken[:108]))
    return dict(at=now, current=current,
                events=[e for e in events + said[-4:] if now-86400000 <= e['at'] <= now])


def publish(l, now, spoken=None, *, root=None):
    """The optional projection cannot block the authoritative life store."""
    try:
        bound = projection(l.home, root or Path.home())
        if not bound or l.pause:
            return False
        path, binding = bound
        previous = []
        if path.exists():
            if not owned(path):
                return False
            old = json.loads(path.read_bytes())
            if any(old.get(k) != v for k, v in binding.items()):
                return False
            previous = old.get('events', [])
        data = dict(binding, **snapshot(l, int(now*1000), previous, spoken))
        # A routing hint in the already-private projection, never a grant.
        # The reader must match the pinned source digest before connecting.
        data['writer'] = l.home.parent.name
        import device_session
        data['media'] = device_session.devices(l)
        data['current']['phone'] = device_session.pocket(l)
        use = device_session.project(l,int(now*1000))
        if use:
            data['device'] = use
            if use['via']=='phone':
                data['current']['phone']='hand'
        body = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
        if len(body) > 32768:
            return False
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.projection-')
        try:
            with os.fdopen(fd, 'wb') as out:
                out.write(body)
            os.replace(tmp, path)
        finally:
            Path(tmp).unlink(missing_ok=True)
        l.projected = now
        return True
    except (OSError, ValueError, AttributeError, KeyError, TypeError, OverflowError):
        return False
