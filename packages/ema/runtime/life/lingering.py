"""Short-lived associations, not plans. No timers, model calls, actions or IO.

Only a resident-authored line can express a desire. Observed interruptions
are facts with a separate lifetime, never a decision to continue.
"""
import re
import unicodedata
from habitat import CATALOG, PLACES, nearby, has_book
from association import TARGETS

WISH_SPAN = 24 * 3600
TRACE_SPAN = 12 * 3600
LIMITS = {'wish': 3, 'pause': 2}


def safe(text):
    if not isinstance(text, str) or not 2 <= len(text.strip()) <= 42:
        return None
    if any(unicodedata.category(c).startswith('C') or c in '\u2028\u2029' for c in text):
        return None
    if re.search(r'[<>{}\[\]\x60]|://|www\.|https?:|[\\/]|[\w.-]+@[\w.-]+|[A-Za-z0-9_-]{20}|\U0001f36c', text, re.I):
        return None
    return text.strip()


def paper(i):
    return type(i) is int and 0 <= i < len(CATALOG)


def valid(x, now):
    if not isinstance(x, dict) or x.get('kind') not in ('wish','pause'):
        return False
    span = WISH_SPAN if x['kind']=='wish' else TRACE_SPAN
    if type(x.get('born')) is not int or not 0 <= int(now)-x['born'] < span:
        return False
    if 'place' in x and (type(x['place']) is not str or x['place'] not in PLACES):
        return False
    if 'book' in x and (not paper(x['book']) or x.get('version') != CATALOG[x['book']]['version']):
        return False
    if x['kind']=='wish':
        return ('target' not in x or x['target'] in TARGETS) and bool(safe(x.get('text')))
    if x.get('paused')=='desk':
        return x.get('place')=='desk'
    return (x.get('paused')=='reading' and isinstance(x.get('edition'),str)
            and all(type(x.get(k)) is int and x[k]>=1 for k in ('page','row')))


def live(mem, now):
    if not isinstance(mem, dict):
        return {}
    out = {}
    for kind, n in LIMITS.items():
        group = [(k,v) for k,v in mem.items() if isinstance(k,str)
                 and re.fullmatch(r'[wp][0-9a-f]{1,14}',k) and valid(v, now) and v['kind']==kind]
        # Use age only to evict excess records. No rank in what the resident sees.
        if len(group)>n:
            group=sorted(group,key=lambda pair:(pair[1]['born'],int(pair[0][1:],16)),reverse=True)[:n]
        for k,v in group:
            out[k] = dict(v)
    return out


def scene(l):
    h,r = l.habitat,l.r
    close = {b['id'] for b in nearby(h)}
    if h['hand'] is not None:
        close.add(h['hand'])
    edition = r.book.edition if has_book(l) and not hasattr(l,'lost') else None
    return dict(at=h['at'], activity=l.activity, close=close, held=h['hand'], edition=edition)


def linked(x, s):
    # Unrelated moments don't count as reminders during another reading.
    if s['activity']=='reading' and not ('book' in x and x['book']==s['held']):
        return False
    if 'book' in x:
        return x['book'] in s['close']
    if x.get('paused')=='reading':
        return x['edition']==s['edition'] and s['activity']!='browsing'
    if 'place' in x:
        return s['at']==x['place']
    return s['activity']=='resting'


def present(x,now):
    if x['kind']=='wish':
        val = dict(wish=x['text'])
        if 'target' in x:val['target']=x['target']
    else:
        val = dict(paused=x['paused'])
        if x['paused']=='reading':
            val.update(page=x['page'],row=x['row'])
    if 'book' in x:
        val.update(book=x['book'],title=CATALOG[x['book']]['title'])
    if 'place' in x:
        val['place']=x['place']
    if x['kind']=='wish':
        age=int(now)-x['born']
        val['when']='刚才' if age<900 else '先前' if age<4*3600 else '好几个小时前'
    return val


def recall(mem, s, now):
    # Only at the first quiet moment or on a change of context. Never nag
    # repeatedly just because the same input is polled every few minutes.
    hints={}
    for k,x in mem.items():
        match = linked(x,s)
        quiet = (x['kind']=='wish' and not x.get('seen') and s['activity']=='resting'
                 and int(now)-x['born']<4*3600)
        if quiet or (match and not x.get('linked')):
            hints[k]=present(x,now)
    return hints


def question(l,now):
    return recall(live(l.lingering,now),scene(l),now)


def edit(l, raw, mem, shown, s, now):
    """Validate against the pre-action view. A bad optional annotation is a no-op."""
    if type(raw) is not dict or set(raw)-{'ref','text','drop','book','place','target'}:
        return None
    ref=raw.get('ref')
    if 'ref' in raw and (type(ref) is not str or ref not in shown or ref not in mem):
        return None
    if 'drop' in raw:
        if raw['drop'] is not True:
            return None
        if set(raw)=={'drop'} and s['activity'] in ('reading','browsing'):
            return None,None  # no reminder for the activity being put aside
        return (ref,None) if set(raw)=={'ref','drop'} else None
    text=safe(raw.get('text'))
    if not text:
        return None
    # Never preserve passages as wishes.
    if len(text)>=10 and s['edition'] and (s['held'] is None or s['activity']=='reading'):
        span=l.r.span()
        if any(text[i:i+10] in span for i in range(len(text)-9)):
            return None
    x=dict(kind='wish',text=text,born=int(now))
    if sum(k in raw for k in ('target','book','place'))>1:
        return None
    if 'target' in raw:
        if raw['target'] not in TARGETS:return None
        x['target']=raw['target']
    elif 'book' in raw:
        i=raw['book']
        if not paper(i) or i not in s['close']:
            return None
        x.update(book=i,version=CATALOG[i]['version'])
    elif 'place' in raw:
        if type(raw['place']) is not str or raw['place'] not in PLACES:
            return None
        x['place']=raw['place']
    elif ref:
        old=mem[ref]
        if 'book' in old:
            x.update(book=old['book'],version=old['version'])
        elif 'place' in old:
            x['place']=old['place']
        elif 'target' in old:
            x['target']=old['target']
    # Repeating a previous line is not a new experience or a way to reset its lifetime.
    if any(v.get('text')==text for v in mem.values()):
        return None
    return ref,x


def before(l,p,now,offered=None):
    s=scene(l)
    mem=live(l.lingering,now)
    hints=recall(mem,s,now) if offered is None else offered
    change=edit(l,p.get('wish'),mem,hints,s,now)
    for k,x in mem.items():
        x['linked']=linked(x,s)
        if k in hints:
            x['seen']=True
    trace=None
    r=l.r
    if s['activity']=='reading' and s['edition'] and (r.cursor['a'] or r.clock>0 or r.end):
        if not (r.end and not r.can_next):
            trace=dict(kind='pause',paused='reading',born=int(now),edition=s['edition'],
                       page=r.cursor['number'],row=r.cursor['row']+1,place=s['at'])
            if s['held'] is not None:
                i=s['held']
                trace.update(book=i,version=CATALOG[i]['version'])
    elif s['activity']=='browsing':
        # The tab was open; this makes no claim that a video played or was watched.
        trace=dict(kind='pause',paused='desk',born=int(now),place='desk')
    return mem,s,trace,change


def commit(l, observation, now):
    """Called only after the single real action has succeeded. No world effects."""
    mem,s,trace,change=observation
    dst=scene(l)
    rev=format(l.habitat['revision'],'x')
    for k,x in list(mem.items()):
        if x['kind']!='pause':
            continue
        if x['paused']=='desk':
            if dst['activity']=='browsing':
                del mem[k]
        elif dst['activity']=='reading' and x['edition']==dst['edition']:
            del mem[k]
        elif s['held'] is not None and dst['held'] is None and x.get('book')==s['held']:
            # Seen placement, not an omniscient lookup of the current furniture.
            x['place']=dst['at']
    interrupted = (s['activity']!=dst['activity'] or
                   (s['activity']=='reading' and s['edition']!=dst['edition']))
    if trace and interrupted:
        mem['p'+rev]=trace
    if change:
        ref,x=change
        old=mem.pop(ref,None)
        # An intentional stop must not recreate the very same reminder as
        # "unfinished" in this step. No bookmarks or position data are erased.
        if ref is None and x is None and interrupted:
            mem.pop('p'+rev,None)
            if s['activity']=='reading' and s['held'] is not None:
                for k,row in list(mem.items()):
                    if row.get('book')==s['held']:
                        del mem[k]
        if old and 'book' in old:
            for k,row in list(mem.items()):
                if row['kind']=='pause' and row.get('book')==old['book']:
                    del mem[k]
        if x:
            if 'book' in x:
                for k,row in list(mem.items()):
                    if row['kind']=='wish' and row.get('book')==x['book']:
                        del mem[k]
            mem['w'+rev]=x
    l.lingering=live(mem,now)
