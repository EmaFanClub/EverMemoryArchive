"""Reader facts for EMA's short-lived associations. Never send an entire book."""
from habitat import CATALOG, PLACES, nearby, has_book
from kernel import call

_rules = call('lingering', {'op': 'catalog'})
WISH_SPAN = _rules['wish']
TRACE_SPAN = _rules['pause']
_WORLD = dict(places=PLACES, catalog=[dict(title=b['title'], version=b['version']) for b in CATALOG])


def _ask(op, **data):
    return call('lingering', dict(op=op, world=_WORLD, **data))


def safe(text):
    return call('lingering', dict(op='safe', text=text)) if isinstance(text, str) else None


def paper(i):
    return type(i) is int and _ask('paper', book=i)


def live(mem, now):
    return _ask('live', memory=mem, now=int(now))


def present(x, now):
    return _ask('present', entry=x, now=int(now))


def scene(l):
    h = l.habitat
    close = [b['id'] for b in nearby(h)]
    if h['hand'] is not None:
        close.append(h['hand'])
    edition = l.r.book.edition if has_book(l) and not hasattr(l, 'lost') else None
    return dict(at=h['at'], activity=l.activity, close=close, held=h['hand'], edition=edition)


def question(l, now):
    return _ask('question', memory=l.lingering, scene=scene(l), now=int(now))


def before(l, p, now, offered=None):
    """Snapshot only what was visible before the real action."""
    s, r, wish = scene(l), l.r, p.get('wish')
    facts = {}
    if s['activity'] == 'reading' and s['edition']:
        facts['reader'] = dict(page=r.cursor['number'], row=r.cursor['row'], offset=r.cursor['a'],
                               clock=r.clock, end=r.end, canNext=r.can_next)
    text = wish.get('text') if isinstance(wish, dict) else None
    if (s['edition'] and (s['held'] is None or s['activity'] == 'reading')
            and isinstance(text, str) and 10 <= len(text.strip()) <= 42):
        facts['span'] = r.span()
    # The owner can freeze offered keys; no hint bodies need to cross the port.
    shown = dict.fromkeys(offered) if offered is not None else None
    return _ask('before', memory=l.lingering, scene=s, now=int(now), wish=wish, shown=shown, **facts)


def commit(l, observation, now):
    """Only the owner commits, after the action has succeeded."""
    l.lingering = _ask('commit', observation=observation, scene=scene(l), now=int(now),
                       revision=l.habitat['revision'])
