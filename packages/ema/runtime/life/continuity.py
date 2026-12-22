from identity import STATE, PERSONA, ACTOR, SPACES, MANAGED
"""Private projection of committed experience. No requests, model or inspector access."""
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile

EVENT_WINDOW = 72 * 3600
EVENT_LIMIT = 2048
EVENT_BYTES = 512 * 1024
PAIR_ACTIONS = dict(read_with='join_reading', listen_with='join_listening', sit_with='sit_together',
                    game_with='join_game', meal_with='meal_together')


def digest(path):
    return hashlib.sha256(str(path).encode()).hexdigest()


def owned(path, directory=False, *, max_bytes=32768):
    mode = path.lstat()
    return ((stat.S_ISDIR if directory else stat.S_ISREG)(mode.st_mode)
            and ((MANAGED and os.name == 'nt') or
                 (mode.st_uid == os.getuid() and not mode.st_mode & 0o077))
            and (directory or (mode.st_nlink == 1 and (max_bytes is None or mode.st_size <= max_bytes))))


def projection(home, root):
    # This adapter is bound to a single installed resident. A request cannot
    # choose an actor, project, private path, or alternative state source.
    if home != root / STATE or home.resolve() != home:
        return
    actor = root / PERSONA
    key = digest(actor)
    private = root / SPACES / key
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


def _replace(path, body):
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.projection-')
    try:
        with os.fdopen(fd, 'wb') as out:
            out.write(body)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def _observed_transition(packet):
    """A choice is not evidence. Match it to a single committed state change.

    Expose only what changed: a page advanced, not 'finished reading'; began
    resting, not 'rested'. Unknown or conflicting witnesses stay out.
    """
    from trajectory import PLACES, book, number
    before, after, plan = packet['before'], packet.get('atCommit', packet['after']), packet['plan']
    action = plan['action']
    rev = number(before['revision'])
    if rev is None or number(after['revision']) != rev + 1:
        return
    here, there = before['at'], after['at']
    if here not in PLACES or there not in PLACES or there != (plan.get('to') or here):
        return
    held, now_held = before['hand'], after['hand']
    if any(v is not None and book(v) is None for v in (held, now_held)):
        return
    if action == 'take' and held is None and now_held is not None and book(plan['book']) == now_held:
        return 'take_book'
    if action == 'put' and held is not None and now_held is None:
        return 'put_book'
    if held != now_held:
        return
    if action == 'move' and here != there:
        return 'move'
    old, new = before['activity'], after['activity']
    if action == 'next' and new == 'reading' and number(after['page']) is not None:
        if 'advancedSpread' in packet:
            return 'turn_page' if packet['advancedSpread'] is True else None
        # Older journals lack an explicit spread witness; the left and right
        # pages both advance to the first page of the next spread.
        page = number(before['page'])
        if old == 'reading' and page is not None and after['page'] - page in (1, 2):
            return 'turn_page'
    if action == 'read' and old in ('resting', 'browsing') and new == 'reading' and number(after['page']) is not None:
        return 'begin_reading'
    if action == 'rest' and old in ('reading', 'browsing') and new == 'resting':
        return 'begin_rest'


def _terminal(rows, now):
    """Leases require Journal.result; immediate changes require a state witness."""
    from dwelling import DURATION
    for key, issued, raw in rows:
        try:
            packet = json.loads(raw)
            if 'execution' not in packet:
                at = packet['end']
                if (packet['step'] == 'done' and
                        all(type(t) is int and t > 0 for t in (key, issued, at)) and
                        issued <= at <= now and now - EVENT_WINDOW < at):
                    action = _observed_transition(packet)
                    if action:
                        yield at, key, at, action, 'completed'
                continue
            lease = packet['execution']
            action, stage = lease['action'], lease['stage']
            start, until, at = lease['start'], lease['until'], lease['at']
            if (packet['step'] != 'done' or action not in DURATION or packet['plan']['action'] != action
                    or stage not in ('completed', 'cancelled')
                    or not all(type(t) is int and t > 0 for t in (key, issued, start, until, at, packet['end']))
                    or not issued <= start <= packet['end'] <= now
                    or not 0 < until-start <= (43200 if action == 'sleep' else DURATION[action])
                    or not start <= at <= until
                    or (stage == 'completed' and at != until)
                    or not now - EVENT_WINDOW < at <= now):
                continue
            yield at, key, start, action, stage
        except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
            continue


def _room_event(action, outcome, at, as_of):
    # reflection.outcome identifies a receipt by this triple. Joining is an
    # instant, not evidence of finishing a book, song or game.
    if (action not in PAIR_ACTIONS.values() or outcome not in ('completed', 'cancelled', 'failed')
            or type(at) is not int or at <= 0 or at % 1000 or not as_of-EVENT_WINDOW*1000 < at <= as_of):
        return
    return dict(id=f'room:{at}:{action}:{outcome}', world='room', startedAt=at, at=at,
                action=action, outcome=outcome, participant='together' if outcome == 'completed' else 'self')


def _room_events(l, as_of):
    events = {}
    for e in getattr(l, 'retrospect', {}).get('events', []):
        if (e.get('source') != 'room' or type(e.get('id')) is not int or not 0 < e['id'] < 2**53
                or type(e.get('at')) is not int or not isinstance(e.get('action'), str)):
            continue
        event = _room_event(PAIR_ACTIONS.get(e['action']), e.get('status'), e['at']*1000, as_of)
        if event:
            events[event['id']] = event
    return events


def _retain_room(old, events, as_of):
    # A review can consume the short retrospective before 72 hours. Retain
    # only exact canonical room entries from the same owned, bound snapshot.
    # Life rows are always reconstructed from the journal, never copied here.
    if (set(old) != {'v','actor','space','source','asOf','events','truncated'}
            or type(old['v']) is not int or type(old['truncated']) is not bool
            or type(old['asOf']) is not int or not 0 < old['asOf'] <= as_of
            or type(old['events']) is not list or len(old['events']) > EVENT_LIMIT):
        return
    for e in old['events']:
        if type(e) is not dict or type(e.get('startedAt')) is not int:
            continue
        event = _room_event(e.get('action'), e.get('outcome'), e.get('at'), as_of)
        if event == e and event['at'] <= old['asOf']:
            events[event['id']] = event


def _continuous(l, now, root, bound):
    from contextlib import closing
    from heapq import nlargest
    import sqlite3
    from trajectory import NAME

    path, binding = bound
    side = path.with_name('continuous-life.json')
    as_of = int(now*1000)
    room = _room_events(l, as_of)
    current = frozenset(room)
    # Page-turn saves and device updates can publish many times per minute.
    # Only throttle successful writes, in RAM; a restart rebuilds from evidence.
    if side.is_symlink():
        return
    if side.exists():
        if (0 <= now - getattr(l, '_continuous_at', -30) < 30
                and current.issubset(getattr(l, '_continuous_room', ()))):
            return
        if not owned(side, max_bytes=EVENT_BYTES):
            return
        old = json.loads(side.read_bytes())
        if any(old.get(k) != v for k, v in binding.items()):
            return
        _retain_room(old, room, as_of)
    source = l.home / NAME
    if not owned(l.home, True) or not owned(source, max_bytes=None):
        return
    # Include the longest possible lease (12h) plus an hour for the bounded
    # decision before it starts. Use the journal's started index for this scan,
    # but use the confirmed finish for both the actual cutoff and the cap.
    earliest = int(now) - EVENT_WINDOW - 13*3600
    with closing(sqlite3.connect(source.as_uri()+'?mode=ro', uri=True, timeout=0)) as db:
        rows = db.execute("""SELECT id, started, packet FROM rounds
            WHERE status='ok' AND started>? AND started<=?""",
            (earliest, int(now)))
        recent = nlargest(EVENT_LIMIT+1, _terminal(rows, int(now)))
    events = [dict(id=f'life:{key}', world='life', startedAt=start*1000, at=at*1000,
                   action=action, outcome=stage, participant='self')
              for at, key, start, action, stage in reversed(recent[:EVENT_LIMIT])]
    events.extend(room.values())
    events.sort(key=lambda e: (e['at'], e['id']))
    data = dict(binding, asOf=as_of, events=events[-EVENT_LIMIT:],
                truncated=len(recent) > EVENT_LIMIT or len(events) > EVENT_LIMIT)
    body = json.dumps(data, separators=(',', ':')).encode()
    if len(body) > EVENT_BYTES or projection(l.home, root) != bound:
        return
    _replace(side, body)
    l._continuous_at = now
    l._continuous_room = current


def publish(l, now, spoken=None, *, root=None):
    """The optional projection cannot block the authoritative life store."""
    try:
        root = root or Path.home()
        bound = projection(l.home, root)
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
        _replace(path, body)
        l.projected = now
        try:
            _continuous(l, now, root, bound)
        except Exception:
            # An absent/locked journal or damaged sidecar never breaks the
            # independent live projection or the authoritative life store.
            pass
        return True
    except (OSError, ValueError, AttributeError, KeyError, TypeError, OverflowError):
        return False
