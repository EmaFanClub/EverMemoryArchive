"""Dwelling adapter. Both the visible scene and private dialogue address
the same world parts. No new observer, visitor, presence event or wakeup."""
from copy import deepcopy
import re
import dwelling, device_session
import habitat
from world_state import WorldState, reject


def create(now):
    return WorldState('hd0', habitat=habitat.initial(), dwelling=dwelling.initial(now))


def visible(value):
    return re.sub(r'[<>\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]', '', value).strip()[:56] or '书'


def subject(l):
    job = l.dwelling['current']
    activity = {'reading':'读书','resting':'休息','browsing':'浏览资料'}.get(l.activity, '空闲')
    if job:
        activity = dwelling.LABEL[job['id']]
        if job['id'] == 'sleep' and getattr(l, 'glance', None):
            activity = '短暂醒来查看手机'
    return dict(place=habitat.PLACES[l.habitat['at']], activity=activity)


def objects(l, now):
    """Only personally observable facts. No visitor status or global book map."""
    h, w = l.habitat, l.dwelling
    here = habitat.surface(h['at'])
    device = device_session.project(l,int(now*1000))
    if device:
        yield dict(id='communication',label='手机' if device['via']=='phone' else '电脑',
                   state={'opening':'正在打开 QQ','active':'正在使用 QQ','posted':'QQ 已发送'}[device['phase']])
    if not device or device['via'] != 'phone':
        dry = device_session.pocket(l) == 'dry'
        yield dict(id='phone',label='自己的手机',state='淋浴间外的干处，洗完取回' if dry else '在自己口袋里')
    if h['hand'] is not None:
        yield dict(id='book.'+str(h['hand']), label=visible(l.r.book.title), state='在手里')
    if l.activity == 'reading' and not hasattr(l, 'lost'):
        yield dict(id='reading', label=visible(l.r.book.title), state='第%d页' % l.r.cursor['number'])
    for book in habitat.nearby(h):
        yield dict(id='book.'+str(book['id']), label=visible(book['title']),
                   state=book.get('blocked') or '在附近')
    yield dict(id='lamp', label='落地灯', state=('关','微亮','亮')[w['lamp']])
    yield dict(id='curtain', label='窗帘', state=('自动','拉开','合上')[w['curtain']])
    if here in ('sofa','table'):
        ml = dwelling.cups(w)[1]
        yield dict(id='cup', label='自己的茶杯', state='%d毫升' % ml if ml else '空的')
        yield dict(id='plate', label='自己的餐具', state=('已收好','有饭','用完待洗')[dwelling.plates(w)[1]])
    if here in ('bed','night'):
        yield dict(id='night', label='自己的床头灯', state='亮' if w['night'] else '关')
    if here in ('desk','shelf','sofa'):
        k = 'living' if here == 'sofa' else here
        wet, dust = dwelling.levels(w, now)[k]
        yield dict(id='plant.'+k, label='身边的盆栽', state='湿润度%d%%，积灰%d%%' % (wet,dust))


def choices(l, now):
    """Return opaque choices for the resident only. No external I/O, partner,
    invitations, rendered proximity or implicit preparation. No queue."""
    if device_session.current(l,int(now*1000)) or l.pause or l.errors or l.prevent or l.pendingLine or l.next-now < 3:
        return {}
    w, h = l.dwelling, l.habitat
    job = w['current']
    if job:
        return {'break_activity':'停下当前活动'} if job['end'] > now else {}
    available = l.actions(now)
    options = {k:dwelling.LABEL[k] for k in available if k in dwelling.IDS
               and k != 'refill' and l.next-int(now) >= min(60,dwelling.DURATION[k])}
    if 'move' in available:
        for place, name in habitat.PLACES.items():
            if place != h['at']:
                options['move.'+place] = '走到'+name
    if 'put' in available:
        options['put'] = '把手里的书放下'
    if 'read' in available and h['at'] in habitat.SEATS and l.activity != 'reading' and not l.r.end:
        options['read'] = '从现有书签开始读'
    if 'rest' in available and l.activity != 'resting':
        options['rest'] = '暂停手上的事休息'
    return options


def observe(l, now, at=None):
    h, w = l.habitat, l.dwelling
    last = w['last']
    # A fresh issue time bounds a turn. Reading a line, camera updates and
    # shrinking time estimates must not invalidate an unrelated action.
    version = [h['revision'], h['layout'], w['rev'], h['at'], h['hand'], l.activity, l.since]
    return l.world.frame(int(now*1000) if at is None else at, version, subject(l),
                         list(objects(l,now)), choices(l,now),
                         dict(id=last['id'],label=dwelling.LABEL[last['id']],status=last['status'])
                         if last else None)


def act(l, req, now):
    journal = l.journal
    started = False

    def prepare(choice):
        nonlocal started
        # No book mounting, external fetch, service scheduling or owner input
        # during this transaction. Roll back transient fields on a failed save.
        old = {k:deepcopy(getattr(l,k)) for k in ('since','activity','history','until','retrospect')}
        shot = l.r.shot

        def undo():
            l.__dict__.update(old)
            l.r.shot = shot

        try:
            if choice == 'break_activity':
                if not dwelling.finish(l,now,True,commit=False):
                    raise ValueError('not running')
                return 'cancelled',undo
            name, _, target = choice.partition('.')
            plan = dict(action=name, **({'to':target} if target else {}))
            started = True
            journal.safe(journal.begin,l,now,'studio')
            journal.safe(journal.selected,plan)
            if choice in dwelling.IDS:
                dwelling.start_studio(l,choice,now)
                return 'started',undo
            habitat.validate_target(l,plan)
            if name in ('read','rest'):
                l.pose(now,'reading' if name == 'read' else 'resting')
                l.event(now,'从书签继续读' if name == 'read' else '停一会儿')
            elif name not in ('move','put') or not habitat.commit(l,plan,now):
                raise ValueError('not a local operation')
            l.habitat['revision'] += 1
            if l.activity != 'reading':
                l.until = False
            return ('started' if name == 'read' else 'completed'),undo
        except Exception:
            undo()
            raise

    try:
        result = l.world.select(req, int(now*1000), lambda at:observe(l,now,at), prepare, l.persist)
    except (ValueError, OSError):
        if started:
            journal.safe(journal.finish,l,now,'failed')
        return reject('failed')
    if result['ok'] and not result['duplicate']:
        if started:
            journal.safe(journal.finish,l,now,'ok')
        else:
            dwelling.report(l)
        l.emit(now)
    return result
