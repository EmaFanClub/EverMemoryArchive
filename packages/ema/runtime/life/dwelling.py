"""HD0 owner adapter. Object mechanics live in worlds/resident.ts.

Only this owner can authenticate the socket, save, move the resident,
publish a frame, or record journal, attention and reflection effects.
"""
from kernel import call


def _world(op, w=None, now=None, **data):
    return call('world', dict(op=op, dwelling=w, now=now, **data))


_catalog = _world('catalog')
DURATION = _catalog['durations']
IDS = tuple(DURATION)
LAND = _catalog['land']
LAMPS = tuple(_catalog['lamps'])
DRAPES = tuple(_catalog['curtains'])
POTS = {k: tuple(v) for k, v in _catalog['soil'].items()}

# Localized owner events and labels only; not an action grant.
LABEL = dict(cook='做饭', meal='吃饭', clear='收拾餐具', laundry='晾晒衣物', collect='收衣服',
             wash='洗漱', shower='淋浴', sleep='睡觉', music='听唱片', climate='打开房间空调',
             climate_off='关闭房间空调', game='玩游戏', brew='泡茶', drink='喝茶', refill='给对方续茶',
             water_break='接水喝水', night_on='打开自己的床头灯', night_off='关掉自己的床头灯')
LABEL.update(dict.fromkeys(LAMPS, '调节落地灯'))
LABEL.update(dict.fromkeys(DRAPES, '调整窗帘'))
for pot, place in zip(POTS, ('客厅', '阳台', '书桌', '书架')):
    for verb, name in [('check', '检查'), ('water', '浇'), ('wipe', '擦拭')]:
        LABEL[verb + '_' + pot] = name + place + '的盆栽'


def _resident(l, op, now, **data):
    return _world(op, l.dwelling, now, held=l.habitat['hand'] is not None, **data)


def initial(now):
    return _world('initial', now=now)


def levels(w, now):
    return _world('levels', w, now)


def cups(w):
    return _world('cups', w)


def plates(w):
    return _world('plates', w)


def bites(w):
    return _world('bites', w)


def apply(w, j, who=1):
    result = _world('apply', w, job=j, who=who)
    w.clear()
    w.update(result)


def food(w, action, who, t):
    apply(w, dict(id=action, end=t), who)


def deltas(previous, w, now):
    from world_attention import Delta
    for row in _world('deltas', w, now, previous=previous):
        yield Delta(**row)


def responses(l, now, observed):
    return _resident(l, 'responses', now, resting=l.activity == 'resting',
                     changed=[row['object'] for row in observed])


def shared(w, now, who):
    return _world('shared', w, now, who=who)


def resource(skill):
    return _world('resource', skill=skill)


def visitor(w, now):
    return _world('visitor', w, now)


def choices(l, now):
    return _resident(l, 'choices', now)


def summary(w, now):
    return _world('summary', w, now)


def project(l, now):
    # One IPC per frame, including plants, both sides' offers and tableware.
    pulse = l.pulse.status(l, now) if hasattr(l, 'pulse') else None
    frame = _resident(l, 'project', now)
    if pulse:
        frame['pulse'] = pulse
    return frame


def _begin(l, action, now, origin, key, **interval):
    w = _resident(l, 'begin', now, skill=action, origin=origin, key=key, **interval)
    l.dwelling.update(w)
    job = w['current']
    l.pose(job['start'], 'resting')
    l.event(job['start'], '开始' + LABEL[action])
    l.until = False
    return job


def begin(l, action, now, seconds, *, origin='timer', key=None):
    return _begin(l, action, now, origin, key, seconds=seconds)


def finish(l, now, cancel=False, *, commit=True):
    if not l.dwelling['current']:
        return False
    result = _world('finish', l.dwelling, now, cancel=cancel)
    if not result:
        return False
    l.dwelling = result['dwelling']
    if result['landing'] is not None:
        l.habitat['at'] = result['landing']
    l.habitat['revision'] += 1
    last = l.dwelling['last']
    when = last['at']
    l.event(when, ('中断' if cancel else '完成') + LABEL[last['id']])
    l.pose(when, 'resting')
    if hasattr(l, 'retrospect'):
        from reflection import record
        record(l, last['id'], last['status'], when, 'home', last.get('key'))
    if commit:
        l.persist()
        report(l)
    return True


def report(l):
    j = l.dwelling.get('last')
    if j and j.get('key'):
        l.journal.safe(l.journal.result, j)


def _stale(l, req):
    return l.habitat['revision'] != req['revision'] or l.dwelling['rev'] != req['serial']


def _valid(req, extra=()):
    # JSON transport would erase the difference between 1.0 and 1.
    return (set(req) == {'op', 'client', 'revision', 'serial', 'skill', *extra}
            and type(req['revision']) is int and type(req['serial']) is int
            and type(req['skill']) is str)


def serve(l, req, now):
    """The socket selects the role. Never accept a client actor or volume."""
    extra = {'bite': req['bite']} if 'bite' in req else {}
    if (not _valid(req, extra) or req['op'] != 'serve' or
            extra and (req['skill'] != 'meal' or type(req['bite']) is not int or not 1 <= req['bite'] <= 4)):
        return dict(ok=False, reason='invalid')
    if l.pause or l.prevent or l.errors or getattr(l, 'pending', False):
        return dict(ok=False, reason='busy')
    if _stale(l, req):
        return dict(ok=False, reason='stale')
    previous = l.dwelling
    result = _world('serve', previous, now, skill=req['skill'], **extra)
    if not result:
        return dict(ok=False, reason='stale')
    l.dwelling = result['dwelling']
    try:
        l.persist()
    except Exception:
        l.dwelling = previous
        raise
    if result['pulse'] and hasattr(l, 'pulse'):
        l.pulse.changed(l, req['client'], previous, now)
    l.emit(now)
    return dict(ok=True, serial=l.dwelling['rev'])


def start_studio(l, skill, now):
    # Same lease for room and text. The caller owns the single save.
    _begin(l, skill, now, 'studio', l.journal.key, next=l.next)
    l.habitat['revision'] += 1


def studio(l, req, now):
    """A trusted broker selection cannot debit tokens or steal the scheduled turn."""
    if not _valid(req) or req['skill'] not in (*IDS, 'break_activity'):
        return dict(ok=False, reason='invalid')
    if l.pause or l.prevent or l.errors:
        return dict(ok=False, reason='busy')
    skill = req['skill']
    reason = _resident(l, 'studio', now, skill=skill, next=l.next, stale=_stale(l, req))
    if reason:
        return dict(ok=False, reason=reason)
    if skill == 'break_activity':
        finish(l, now, True)
    else:
        j = l.journal
        j.safe(j.begin, l, now, 'studio')
        j.safe(j.selected, dict(action=skill))
        start_studio(l, skill, now)
        l.persist()
        j.safe(j.finish, l, now, 'ok')
    l.emit(now)
    return dict(ok=True, serial=l.dwelling['rev'])
