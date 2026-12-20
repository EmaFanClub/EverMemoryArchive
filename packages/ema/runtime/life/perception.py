"""Local evidence, not a world event log. No destination, identity, action or clock."""
from copy import deepcopy
from habitat import CATALOG, nearby, surface

AREAS={'night':('night',),'sofa':('sofa',),'table':('table',),'shelf':('shelf','tray')}


def clean(record):
    out={}
    if not isinstance(record,dict):
        return out
    for area,zones in AREAS.items():
        view=record.get(area)
        if not isinstance(view,dict) or set(view)!=set(zones):
            continue
        if not all(isinstance(row,list) and len(row)<=len(CATALOG) for row in view.values()):
            continue
        ids=[i for row in view.values() for i in row]
        if all(type(i) is int and 0<=i<len(CATALOG) for i in ids) and len(ids)==len(set(ids)):
            out[area]=deepcopy(view)
    ids=record.get('recognized',[])
    if isinstance(ids,list):
        out['recognized']=sorted({i for i in ids if type(i) is int and 0<=i<len(CATALOG)})
    return out


def snapshot(h):
    area=surface(h['at'])
    if area not in AREAS:
        return None
    # The same visibility aperture as real actions. No scanning the whole
    # layout for the missing ID and no access to the visitor's commands.
    seen=nearby(h)
    groups={}
    for zone in AREAS[area]:
        ids={v['id'] for v in seen if v['zone']==zone}
        groups[zone]=sorted(ids) if zone=='shelf' else [i for i in h['bins'][zone] if i in ids]
    return area,groups


def contents(view):
    return {i:zone for zone,row in view.items() for i in row}


def compare(known, shot):
    if not shot:
        return []
    site,current=shot
    previous=known.get(site)
    before=contents(previous or {})
    here=contents(current)
    elsewhere=set(known.get('recognized',()))
    changes=[]
    for i,zone in before.items():
        if i not in here:
            changes.append(dict(kind='missing',id=i,title=CATALOG[i]['title'],zone=zone))
    for i,zone in here.items():
        if i not in before:
            if previous is not None or i in elsewhere:
                changes.append(dict(kind='familiar' if i in elsewhere else 'added',id=i,zone=zone))
        elif before[i]!=zone:
            changes.append(dict(kind='shifted',id=i,zone=zone))
    if previous:
        for zone,items in current.items():
            was=previous[zone]
            if [i for i in was if i in items]!=[i for i in items if i in was]:
                changes.append(dict(kind='reordered',zone=zone))
    return changes


def remember(known,shot):
    if not shot:
        return
    site,view=shot
    known['recognized']=sorted(set(known.get('recognized',())).union(contents(view)))
    known[site]=view
