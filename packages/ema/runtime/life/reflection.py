"""Private, bounded retrospective. No scheduler, action dispatch or journal reads.

A source describes an observed transition. The optional feeling belongs to
the *later* turn. Only the resident can connect these, or change her mind.
"""
from habitat import PLACES, CATALOG, RETIRED_TITLES
from lingering import safe, paper
from trajectory import ACTIONS, CLOSE, LOCAL
from dwelling import IDS
from association import TARGETS,effect

DAY = 86400
ROOM = CLOSE + LOCAL + ('look','nod','tilt','smile','wave','sit_with','read_with',
        'listen_with','tea','leave','invite','pillow','tv','web_with','game_with',
        'meal_with','sleep_with')
STAGES = ('completed','cancelled','rejected','failed','unconfirmed')


def number(k):
    return type(k) is int and 0 < k < 2**53


def valid(action, status, source):
    if source == 'room':
        return action in ROOM and status in STAGES
    if source == 'home':
        return action in IDS and status in ('completed','cancelled')
    if source == 'life' and action == 'read' and status in ('page_end','last_line'):
        return True
    return source == 'life' and action in ACTIONS and action not in IDS and status == 'applied'


def clean(data, now):
    """Rebuild the schema, including on upgrades. Drop untrusted surplus fields."""
    if type(data) is not dict:
        data = {}
    seq = data.get('seq')
    out = dict(seq=seq if number(seq) else 0, events=[], memories=[])
    for key, limit, ttl in [('events', 8, DAY), ('memories', 3, 3*DAY)]:
        rows = data.get(key)
        if not isinstance(rows, list):
            continue
        for r in rows[-limit:]:
            if not isinstance(r,dict) or not number(r.get('id')) or not number(r.get('at')):
                continue
            if not 0 <= int(now)-r['at'] < ttl:
                continue
            item = dict(id=r['id'], at=r['at'], turn=r.get('turn') if number(r.get('turn')) else None)
            if key == 'events':
                if not valid(r.get('action'), r.get('status'), r.get('source')):
                    continue
                item.update(action=r['action'], status=r['status'], source=r['source'])
                if r['source']=='life':
                    if isinstance(r.get('place'),str) and r['place'] in PLACES:
                        item['place']=r['place']
                    if paper(r.get('book')):
                        item['book']=r['book']
                    elif type(r.get('retiredBook')) is int and 0 <= r['retiredBook'] < len(RETIRED_TITLES):
                        item['retiredBook']=r['retiredBook']
            else:
                text = safe(r.get('feeling'))
                if not text:
                    continue
                item.update(feeling=text, offered=r.get('offered') is True, returned=r.get('returned') is True)
                if r.get('cue') in ACTIONS+ROOM:
                    item['cue']=r['cue']
                if r.get('anchor') in TARGETS:item['anchor']=r['anchor']
                if number(r.get('wishRevision')):
                    item['wishRevision'] = r['wishRevision']
            out['seq'] = max(out['seq'], item['id'])
            out[key].append(item)
    return out


def record(l, action, status, at, source, turn=None):
    if not valid(action,status,source):
        return False
    state = l.retrospect = clean(l.retrospect, at)
    rows = state['events']
    if rows and source == 'life' and action in ('read','next','rest') and status=='applied' and rows[-1]['action']==action:
        return True  # Page flips and unchanged poses do not vote by repetition.
    state['seq'] += 1
    rows.append(dict(id=state['seq'],at=int(at),action=action,status=status,
                     source=source,turn=turn if number(turn) else None))
    if source=='life':
        rows[-1]['place']=l.habitat['at']
        hand=l.habitat.get('hand')
        if action in ('take','read','next') and paper(hand):
            rows[-1]['book']=hand
    del rows[:-8]
    return True


def outcome(l, req, now):
    # Private, broker-authenticated line channel. No actor supplied by the page.
    if (set(req) != {'op','action','status','at'} or not number(req['at'])
            or not 0 <= int(now)-req['at'] <= 120
            or not valid(req['action'],req['status'],'room')):
        return dict(ok=False,reason='invalid')
    if l.pause:
        return dict(ok=False,reason='busy')
    if any(e['source']=='room' and all(e[k]==req[k] for k in ('action','status','at'))
           for e in l.retrospect['events']):
        return dict(ok=False,reason='stale')
    # A delayed receipt must not evict facts newer than its timestamp.
    record(l,req['action'],req['status'],now,'room')
    l.retrospect['events'][-1]['at']=req['at']
    l.retrospect['events'].sort(key=lambda e:e['at'])
    l.persist()
    return dict(ok=True)


def offer(l, q, now):
    state = clean(l.retrospect, now)
    rows = state['events']
    salient = [e for e in rows if e['status'] not in ('applied','page_end')]
    pause = bool(rows and (int(now)-rows[0]['at'] >= 1200 or rows[-1]['action'] in ('put','lower')))
    # A compact sample, not a to-do list. Keep room outcomes even across a run of page turns.
    events = []
    if salient or pause or (len(rows) >= 2 and not all(
            e['action'] in ('next','read') and e['status'] in ('applied','page_end') for e in rows)):
        keep = {e['id'] for e in salient[-2:]}
        for e in reversed(rows):
            if len(keep) >= 4:
                break
            keep.add(e['id'])
        for e in rows:
            if e['id'] not in keep:
                continue
            event=dict(id=e['id'],action=e['action'],status=e['status'],ago=int(now)-e['at'])
            if 'place' in e:event['place']=e['place']
            if 'book' in e:event.update(book=e['book'],title=CATALOG[e['book']]['title'][:32])
            if 'retiredBook' in e:
                event.update(title=RETIRED_TITLES[e['retiredBook']][:32], retired=True)
            events.append(event)
    previous = next((m for m in reversed(state['memories']) if not m['offered']), None)
    # One later association on a new encounter, not periodic replay.
    if not previous and events:
        cues={e['action'] for e in events}
        previous=next((m for m in reversed(state['memories']) if not m['returned']
                       and int(now)-m['at']>=1800 and m.get('cue') in cues),None)
    if not events and not previous:
        return
    q['review'] = dict(events=events)
    if previous:
        q['review']['previous']=dict(id=previous['id'],at=previous['at'],feeling=previous['feeling'],ago=int(now)-previous['at'])


def copies(text, value):
    if isinstance(value,dict):
        return any(copies(text,v) for v in value.values())
    if isinstance(value,list):
        return any(copies(text,v) for v in value)
    if not isinstance(value,str):
        return False
    if text in value or len(value)>=4 and value in text:
        return True
    return any(text[i:i+8] in value for i in range(len(text)-7))


def accept(l, q, answer, turn):
    # Evaluate against what was shown BEFORE picking up a different book.
    packet=q.get('review') if answer.get('reviewShown') is True else None
    if not packet:
        return
    obj=answer['plan'].get('review')
    if not isinstance(obj,dict):
        obj={}
    refs=obj.get('refs')
    allowed={e['id'] for e in packet['events']}
    text=safe(obj.get('feeling'))
    if (not text or type(refs) is not list or not 1 <= len(refs) <= 4
            or not all(number(i) and i in allowed for i in refs) or len(set(refs))!=len(refs)
            or copies(text,[q.get(k) for k in ('lines','items','events','onMind','previous','review')])
            or copies(text,l.r.span()) or copies(text,answer['plan'].get('publicLine'))
            or any(m['feeling']==text for m in l.retrospect['memories'])):
        text=None
    previous=packet.get('previous',{}).get('id')
    response=obj.get('previous')
    if not (previous and isinstance(response,dict) and number(response.get('id')) and response['id']==previous
            and response.get('effect') in ('echo','release')):
        response={}
    return dict(ids=allowed,used=refs if text else [],text=text,previous=previous,
                effect=response.get('effect'),turn=turn)


def commit(l, proposal, edit, now, q):
    """Called only on a settled, valid decision. Return inspector-safe metadata only."""
    state=l.retrospect=clean(l.retrospect,now)
    memories=state['memories']
    from_wish=[m['turn'] for m in memories if m['turn'] and 'wishRevision' in m
               and 'w'+format(m['wishRevision'],'x') in q['onMind']]
    if not proposal and not from_wish:
        return
    info=dict(events=[],feeling=False,wish=False,prior=None,effect=None,wishes=from_wish)
    if not proposal:
        return info
    p=proposal
    selected=[r for r in state['events'] if r['id'] in p['ids']]
    # Unselected material ages out too. Declining a review is not a retry.
    if selected:
        cutoff=max(r['id'] for r in selected)
        state['events']=[r for r in state['events'] if r['id']>cutoff]
    for m in list(memories):
        if m['id']==p['previous']:
            if m['offered']:m['returned']=True
            m['offered']=True
            info.update(prior=m['turn'],effect=p['effect'] or 'offered')
            if p['effect']=='release':
                memories.remove(m)
    accepted=bool(p['text'] and set(p['used']) <= {e['id'] for e in selected})
    info['events']=[dict(source=e['source'],action=e['action'],status=e['status'],at=e['at'],
                         turn=e['turn'],used=accepted and e['id'] in p['used']) for e in selected]
    if accepted:
        state['seq']+=1
        m=dict(id=state['seq'],at=int(now),turn=p['turn'],feeling=p['text'],offered=False)
        m['cue']=next(e['action'] for e in selected if e['id']==p['used'][0])
        # An association must come from an event she actually cited.
        for event in selected:
            if event['id'] in p['used'] and event['status']=='completed' and effect(event['action']):
                m['anchor']=effect(event['action'])
                break
        info['feeling']=True
        if edit and edit[1] and edit[1].get('kind')=='wish':
            rev=l.habitat['revision']
            if 'w'+format(rev,'x') in l.lingering:
                m['wishRevision']=rev
                info['wish']=True
        memories.append(m)
        del memories[:-3]
    return info
