"""Headless HD0: physical ownership and affordances, not the resident's policy.

Each call presents a bounded view, permits one decision, and checks it again
against the same world immediately before execution. Time passing never selects
a title, moves a resident or grants a new capability. No HTTP/GUI dependencies.
"""
import json
from pathlib import Path
from library_world import Book
from hashlib import sha256


def _library():
    """A deployed actor must never silently get the simulation fixtures."""
    from identity import MANAGED
    if MANAGED:
        return [], 0  # No library installed. Never substitute fixture volumes.
    root = Path(__file__).resolve().parent
    path = root/'installed-library.json'
    if not path.exists() and not (root/'installed-resident').exists():
        # Synthetic geometry for an unbound harness. There are no authored
        # pages or account-owned books in the service image.
        return [dict(id=i,version=i+1,title=f'测试册{i}',blurb='fixture',
                     paper=[[f'页{p}行{n}。' * 3 for n in range(9)] for p in range(6)])
                for i in range(11)], 0
    from identity import ACTOR
    from library_world import classic
    doc = json.loads(path.read_bytes())
    if doc.get('schema') != 1 or doc.get('actor') != ACTOR or len(doc['entries']) != 1:
        raise ValueError('incompatible physical library')
    item, = doc['entries']
    source = classic()
    paper = json.dumps(item['paper'], ensure_ascii=False, separators=(',', ':')).encode()
    if (item['id'] != 0 or item['version'] != 4110935817 or
            any(item[k] != getattr(source, k) for k in ('title','author','source','url')) or
            item['blurb'] != '庐隐 · 短篇小说 · 可阅文学' or
            item['digest'] != sha256(source.text.encode()).hexdigest() or
            sha256(paper).hexdigest() != '8b6319f41cd8d724996e3aa8739d39af0bb1731ec86204ca47ee973f86378ac3'):
        raise ValueError('unverified physical edition')
    return doc['entries'], item['version']


CATALOG, CATALOG_KEY = _library()
# A pre-migration installation may still have its private retirement list.
_retired = Path(__file__).with_name('volumes.json')
RETIRED_TITLES = tuple(row['title'] for row in json.loads(_retired.read_bytes())) if CATALOG_KEY and _retired.is_file() else ()
SEATS = ('sofaWindow', 'sofaInner', 'desk', 'bed')
PLACES = dict(sofaWindow='沙发靠窗', sofaInner='沙发内侧', desk='书桌椅', bed='床边',
              shelf='书架和取书托', table='茶几', night='床头柜')
CAPACITY = dict(table=11, night=1, tray=3, sofa=1)
STACK = tuple(i for i in (5, 4, 3) if i < len(CATALOG))
HIGH = tuple(i for i in (6, 7) if i < len(CATALOG))


class Printed(Book):
    """Keep exactly the same sheet breaks and rows as the HD0 edition."""
    @property
    def sheets(self):
        pages, offset = [], 0
        for number, rows in enumerate(self.paper, 1):
            lines, start = [], offset
            for row in rows:
                end = offset + len(row) + 1
                lines.append(dict(a=offset, b=end, s=row, inset=0))
                offset = end
            pages.append(dict(a=start, b=offset, number=number, lines=lines))
        return pages

    @property
    def paper(self):
        return CATALOG[int(self.url.split('/')[-2])]['paper']


def printed(i):
    if type(i) is not int or not 0 <= i < len(CATALOG):
        raise ValueError('unknown spine')
    b = CATALOG[i]
    text = ''.join(row+'\n' for page in b['paper'] for row in page)
    return Printed(b['title'], b.get('author', 'HD0'), b['blurb'], b.get('source', '房间书架'),
                   f"ema://hd0/books/{i}/{b['version']}", text)


def initial():
    return dict(v=1, at='sofaWindow', hand=None, bins=dict(table=list(reversed(range(8,len(CATALOG)))), tray=[], night=[], sofa=[]), layout=0,
                **({'catalog': CATALOG_KEY} if CATALOG_KEY else {}),
                vase=False, revision=0, marks={}, mounted=None)


def reconcile(snapshot):
    """One-time replacement while the hand is empty; never reinterpret a slot."""
    h = snapshot.get('habitat')
    if not h or h.get('catalog', 0) == CATALOG_KEY:
        return
    if h.get('catalog') or not CATALOG_KEY or h['hand'] is not None or snapshot.get('pending'):
        raise ValueError('shelf change deferred')
    # Keep retired bookmarks private. Neither these nor the inactive reader
    # cursor are candidates for the same physical slot in a different edition.
    h['retiredMarks'] = h['marks']
    if h['mounted'] is not None:
        snapshot['memo'] = None
        h['readerParked'] = True  # returning a retired book does not pick up the tablet
    h.update(catalog=CATALOG_KEY, bins=initial()['bins'], marks={}, mounted=None,
             revision=h['revision']+1, layout=h.get('layout',0)+1)
    snapshot['sight'] = {}
    for row in (snapshot.get('lingering') or {}).values():
        if isinstance(row, dict) and row.get('kind') == 'wish' and 'book' in row:
            row.pop('book')
            row.pop('version', None)
    # Keep the experience, but don't bind an old slot to a new work.
    for event in (snapshot.get('retrospect') or {}).get('events', []):
        if 'book' in event:
            event['retiredBook'] = event.pop('book')
    return True


def upgrade(h):
    h['bins'].setdefault('sofa',[])
    h.setdefault('layout',0)


def surface(at):
    return 'sofa' if at in ('sofaWindow','sofaInner') else at


def validate(h):
    if type(h['layout']) is not int or h['layout']<0:
        raise ValueError('unknown layout')
    if h.get('v') != 1 or h.get('at') not in PLACES:
        raise ValueError('unknown habitat')
    if set(h['bins']) != set(CAPACITY):
        raise ValueError('unknown surface')
    seen = set()
    for k, limit in CAPACITY.items():
        pile = h['bins'][k]
        if not isinstance(pile, list) or len(pile) > limit:
            raise ValueError('surface full')
        for i in pile:
            if type(i) is not int or not 0 <= i < len(CATALOG) or i in seen:
                raise ValueError('invalid placement')
            seen.add(i)
    hand = h['hand']
    if hand is not None:
        printed(hand)
        if hand in seen or hand != h['mounted']:
            raise ValueError('invalid loan')


def where(h, i):
    if h['hand'] == i:
        return 'hand'
    return next((k for k, pile in h['bins'].items() if i in pile), 'shelf')


def spine(h, b):
    i = b['id']
    zone = where(h, i)
    block = ''
    if zone in CAPACITY and h['bins'][zone][-1] != i:
        block = '上面还有书'
    if zone == 'shelf':
        if i in HIGH:
            block = '高层，先降到取书托'
        if i in STACK:
            if not h['vase']:
                block = '先移开花瓶'
            elif any(where(h, j) == 'shelf' for j in STACK[STACK.index(i)+1:]):
                block = '先取上面那本'
    mark = h['marks'].get(str(i), {})
    if mark.get('version') != b['version']:
        mark = {}
    return dict(id=i, title=b['title'], clue=b['blurb'], zone=zone,
                atPage=mark.get('page'), lastPageRead=bool(mark.get('done')),
                canTake=not block and h['hand'] is None and zone != 'hand',
                **({'blocked':block} if block else {}))


def nearby(h):
    zones = ('shelf','tray') if h['at']=='shelf' else (surface(h['at']),)
    return [spine(h, b) for b in CATALOG if where(h, b['id']) in zones]


def has_book(l):
    return l.r.book is not None and (l.habitat['hand'] is not None or (not l.habitat.get('readerParked') and not isinstance(l.r.book, Printed)))


def summary(l):
    h, r = l.habitat, l.r
    holding = h['hand']
    return dict(at=h['at'], places=PLACES, seats=SEATS, near=nearby(h), hand=holding,
                heldTitle=CATALOG[holding]['title'] if holding is not None else None,
                currentSource=r.book.source if has_book(l) else None,
                lastPageRead=bool(has_book(l) and r.end and not r.can_next),
                hasNext=bool(has_book(l) and r.can_next), revision=h['revision'])


def put_zone(h):
    at = surface(h['at'])
    if at == 'shelf':
        return 'tray' if h['hand'] in HIGH or h['hand'] >= 8 or h['hand'] in STACK else 'shelf'
    return at


def choices(l):
    h = l.habitat
    actions = ['move']
    hand = h['hand']
    if hand is not None:
        if surface(h['at']) in ('shelf', 'table', 'night','sofa'):
            k = put_zone(h)
            if k == 'shelf' or len(h['bins'][k]) < CAPACITY[k]:
                actions.append('put')
    else:
        near = nearby(h)
        if any(b['canTake'] for b in near):
            actions.append('take')
        if h['at'] == 'shelf':
            if not h['vase'] and any(where(h,i)=='shelf' for i in STACK):
                actions.append('moveVase')
            if len(h['bins']['tray']) < CAPACITY['tray'] and any(where(h, i)=='shelf' for i in HIGH):
                actions.append('lower')
        if l.r.book is not None and not has_book(l) and h['at']=='desk':
            actions.append('reader')
    return actions


def mark(l):
    h, r = l.habitat, l.r
    i = h['hand']
    if i is not None and isinstance(r.book, Printed):
        done = r.end and not r.can_next
        last = h['marks'].get(str(i), {})
        b = CATALOG[i]
        h['marks'][str(i)] = dict(version=b['version'], page=r.cursor['number'],
            at=r.cursor['a'], clock=r.clock, end=r.end,
            done=bool(done or (last.get('version')==b['version'] and last.get('done'))))


def mount(l, i):
    b = printed(i)
    r = l.r
    r.mount(b)
    mark = l.habitat['marks'].get(str(i), {})
    if mark.get('version') == CATALOG[i]['version'] and mark.get('at') == r.cursor['a']:
        r.end = bool(mark.get('end'))
        r.clock = min(mark.get('clock',0), r.duration)
    l.memo = None
    for key in ('lost','lostEdition'):
        if hasattr(l,key):
            delattr(l,key)


def validate_target(l, p):
    a, dest = p.get('action'), p.get('to')
    if a == 'move' and (not dest or dest == l.habitat['at']):
        raise ValueError('destination required')
    if dest not in ('', None):
        if type(dest) is not str or dest not in PLACES or a not in ('move','rest','read','next'):
            raise ValueError('not reachable')
    if a in ('read','next') and (dest or l.habitat['at']) not in SEATS:
        raise ValueError('select a seat')
    if a in ('take','lower'):
        i = p.get('index')
        if type(i) is not int:
            raise ValueError('spine id required')
        can = [b['id'] for b in nearby(l.habitat) if
               (b['canTake'] if a=='take' else b['zone']=='shelf' and b['id'] in HIGH)]
        if i not in can:
            raise ValueError('not in reach')
    if 'revision' in p and (type(p['revision']) is not int or p['revision'] != l.habitat['revision']):
        raise ValueError('old observation')


def commit(l, p, now):
    """Called only for a permitted, revalidated action, by the sole writer."""
    h, r = l.habitat, l.r
    a, i = p['action'], p.get('index')
    dest = p.get('to') or h['at']
    if a == 'move':
        keep = l.activity == 'reading' and dest in SEATS and has_book(l)
        l.pose(now, 'reading' if keep else 'resting')
        event = '到了'+PLACES[dest]
    elif a == 'take':
        zone = where(h, i)
        mount(l,i)
        if zone in CAPACITY:
            h['bins'][zone].remove(i)
        h.pop('readerParked', None)
        h['hand'] = h['mounted'] = i
        l.pose(now, 'resting')
        event = '拿起《'+CATALOG[i]['title']+'》'
    elif a == 'put':
        mark(l)
        zone = put_zone(h)
        i = h['hand']
        if zone in CAPACITY:
            h['bins'][zone].append(i)
        h['hand'] = None
        l.pose(now, 'resting')
        event = '把《'+CATALOG[i]['title']+'》放在'+PLACES[h['at']]
    elif a == 'lower':
        h['bins']['tray'].append(i)
        event = '把《'+CATALOG[i]['title']+'》降到取书托'
    elif a == 'moveVase':
        h['vase'] = True
        event = '把花瓶移到茶几'
    elif a == 'reader':
        from library_world import classic
        r.mount(classic())
        h['mounted'] = None
        h.pop('readerParked', None)
        l.memo = None
        l.pose(now, 'resting')
        event = '拿起阅读器'
    else:
        return False
    h['at'] = dest
    l.event(now,event)
    return True


def public(l):
    """Projection for a separate private HD0 view; no text, URL or profile."""
    h = l.habitat
    i = h['hand']
    return dict(v=1, at=h['at'], hand=i, layout=h['layout'], bins=h['bins'], vase=h['vase'], revision=h['revision'],
                version=CATALOG[i]['version'] if i is not None else None,
                page=l.r.cursor['number'] if i is not None else None)

def relocate(h, req):
    """Owner moves one accessible book between surfaces. No character side effects."""
    from copy import deepcopy
    if type(req) is not dict or set(req)!={'revision','layout','book','source','dest'}:
        raise ValueError('bad-request')
    for k in ('revision','layout'):
        if type(req[k]) is not int or req[k]!=h[k]:
            raise ValueError('stale')
    i,src,dst=req['book'],req['source'],req['dest']
    if type(i) is not int or not 0<=i<len(CATALOG) or type(dst) is not str or type(src) is not str:
        raise ValueError('bad-request')
    if h['hand']==i or src=='hand' or src!=where(h,i) or src==dst:
        raise ValueError('moved')
    if dst not in CAPACITY and not (dst=='shelf' and i in (0,1,2)):
        raise ValueError('surface')
    if dst in CAPACITY and len(h['bins'][dst])>=CAPACITY[dst]:
        raise ValueError('full')
    if spine(h,CATALOG[i]).get('blocked') and not (src=='shelf' and i in HIGH and dst=='tray'):
        raise ValueError('covered')
    out=deepcopy(h)
    if src in CAPACITY:
        out['bins'][src].pop()
    if dst in CAPACITY:
        out['bins'][dst].append(i)
    out['layout']+=1
    validate(out)
    return out
