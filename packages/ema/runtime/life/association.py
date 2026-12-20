"""Adapt existing private references to EMA. No parsing words for interests.

A reference to a real delivery, a still-current object wish, or a reflection
on a completed action can lower the threshold. Never create an action here.
"""
from pathlib import Path
import json,subprocess
from identity import ACTOR

# Public fixtures only. Map completed effects to their result, not the tool
# used to produce them. A failed or declined action is not a delivery.
TARGETS=('tea','dishes','lamp','curtain','rack','cooler',
         'plant.living','plant.shelf','plant.desk','plant.balcony')
def effect(action):
    if type(action) is not str:return None
    verb,_,part=action.partition('_')
    if verb in ('water','wipe','check') and 'plant.'+part in TARGETS:return 'plant.'+part
    return dict(brew='tea',drink='tea',refill='tea',tea='tea',cook='dishes',meal='dishes',
        clear='dishes',lamp='lamp',curtain='curtain',climate='cooler',collect='rack',laundry='rack').get(verb)

def delivered(w,target,now):
    # Never called for a proposed, pending, cancelled or merely verbal offer.
    w.setdefault('handoffs',{})[target]=dict(at=int(now),rev=w['rev']+1)

def consume(w,target):
    w.get('handoffs',{}).pop(target,None)

def evidence(l,now):
    from lingering import live,WISH_SPAN
    from reflection import clean
    for k,v in live(l.lingering,now).items():
        if v['kind']=='wish' and v.get('target') in TARGETS:
            yield 'concern',k,v['target'],v['born'],WISH_SPAN,None
    for m in clean(l.retrospect,now)['memories']:
        if m.get('anchor') in TARGETS:
            yield 'experience','r'+str(m['id']),m['anchor'],m['at'],21600,None

def take(prior,current,delta):
    k=delta.fixture
    ticket=prior.get('handoffs',{}).get(k)
    if not ticket or k in current.get('handoffs',{}):return
    if delta.field not in ('otherCupMl','guestPlate'):return
    if delta.field=='otherCupMl' and delta.after>=delta.before:return
    if delta.field=='guestPlate' and (delta.before,delta.after)!=(1,2):return
    key='g'+str(ticket['rev'])
    return ('delivery',key,k,ticket['at'],7200,key)

def match(l,rows,tickets,now,cache):
    targets={x['object'] for x in rows}
    if not targets:return []
    scope=dict(world='hd0',actor=ACTOR)
    spent=[x['key'] for x in l.attended if x['until']>now]
    facts=[dict(target=k,**(dict(instance=tickets[k][5]) if k in tickets else {})) for k in sorted(targets)]
    refs=[dict(**scope,kind=kind,key=key,target=k,since=t,until=t+span,
               **({'instance':instance} if instance else {}))
          for kind,key,k,t,span,instance in [*tickets.values(),*evidence(l,now)]
          if k in targets and t<=now<t+span and key not in spent]
    if not refs:return []
    # Re-evaluate only a changed set of possible links, not every heartbeat.
    # No field value, chat, wish, feeling or page is passed to the matcher.
    packet=dict(**scope,observed=facts,evidence=refs,changes=1,spent=[])
    if cache.get('packet')==packet:return cache['links']
    try:
        run=subprocess.run(['node','--no-warnings',str(Path(__file__).with_name('rank.mjs'))],
          input=json.dumps(dict(packet,now=now)).encode(),stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
          check=True,timeout=1.5)
        linked=json.loads(run.stdout)['links']
        links=[x for x in refs if dict(key=x['key'],target=x['target'],kind=x['kind']) in linked]
    except (OSError,subprocess.SubprocessError,ValueError,KeyError,TypeError):
        # Failure never opens an extra judgment. The ordinary group path remains.
        links=[]
    cache.update(packet=packet,links=links)
    return links

def annotate(l,q,links,now):
    from lingering import present
    # Only the actor receives the matching private wish. Inspector gets a
    # finite reason, never a wish, a memory string or a local reference key.
    for link in links:
        for x in q.get('nearbyChanges',[]):
            if x['object']==link['target'] and link['kind'] not in x.get('via',[]):
                x.setdefault('via',[]).append(link['kind'])
        if link['kind']=='concern':
            k=link['key']
            if k in l.lingering:q['onMind'][k]=present(l.lingering[k],now)
