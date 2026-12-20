"""HD0 durable object world. One writer. No actor, renderer, network, inference or schedule here.
An activity is a lease on ONE operation, not a queued routine. An elapsed lease
applies only the effect the Actor already chose, never a follow-up action.
"""
from copy import deepcopy
from association import delivered,consume

POTS={'living':(180,26),'balcony':(150,18),'desk':(22,82),'shelf':(45,32)}
LABEL={'cook':'做饭','meal':'吃饭','clear':'收拾餐具','laundry':'晾晒衣物','collect':'收衣服',
       'wash':'洗漱','shower':'淋浴','sleep':'睡觉','music':'听唱片',
       'climate':'打开房间空调','climate_off':'关闭房间空调','game':'玩游戏','brew':'泡茶','drink':'喝茶'}
LABEL.update(water_break='接水喝水',night_on='打开自己的床头灯',night_off='关掉自己的床头灯')
DURATION={'water_break':18,'night_on':5,'night_off':5,'cook':54,'meal':38,'clear':43,'laundry':45,'collect':25,'wash':31,'shower':55,
          'sleep':28800,'music':240,'game':1200,'climate':7,'climate_off':7,'brew':48,'drink':12}
for category,modes in [('lamp',('dim','bright','off')),('curtain',('open','close','auto'))]:
    for mode in modes:
        key=category+'_'+mode
        DURATION[key]=4
        LABEL[key]='调节落地灯' if category=='lamp' else '调整窗帘'
for pot,place in zip(POTS,['客厅','阳台','书桌','书架']):
    for verb,duration,name in [('check',18,'检查'),('water',51,'浇'),('wipe',32,'擦拭')]:
        key=verb+'_'+pot
        LABEL[key]=name+place+'的盆栽'
        DURATION[key]=duration
DURATION['refill']=9
LABEL['refill']='给对方续茶'
IDS=tuple(DURATION)
# Keep one authoritative location for interaction with books. Worksites are
# transient: do not claim an observation at a shelf en route.
LAND={'water_break':'table','night_on':'night','night_off':'night','sleep':'bed','game':'desk','music':'sofaWindow','drink':'sofaWindow','meal':'sofaWindow',
      'brew':'table','refill':'table','cook':'table','clear':'table','laundry':'table','collect':'table',
      'wash':'night','shower':'night'}
LAMPS=('lamp_off','lamp_dim','lamp_bright')
DRAPES=('curtain_auto','curtain_open','curtain_close')

def initial(now):
    return dict(v=1,rev=0,current=None,last=None,kitchen='clean',tea=0,night=False,water=0,washAt=0,showerAt=0,
                linen='basket',dryAt=0,climate=False,lamp=2,curtain=0,rested=0,played=0,record=0,
                pots={k:dict(wet=int(now) if k=='desk' else 0,dose=0,dust=0,checked=0) for k in POTS})

def levels(w,now):
    # Exactly the four HD0 plants; age against wall time, not rendered frames.
    return {k:[max(0,min(100,round(100*(1-(now-p['wet'])/(3600*POTS[k][1]))))) if p['wet'] else 0,
               max(0,min(100,round(100*(now-p['dust'])/(94*3600)))) if p['dust'] else 87]
            for k,p in w['pots'].items()}

# Cup slots are world objects, not an avatar mode: 0 visitor, 1 resident.
# Older saves only had the host tea bit. Read it lazily, including during
# recovery from a pre-upgrade lease. No manufactured sips on migration.
def cups(w):
    return list(w.get('cups',[0,150 if w['tea'] else 0]))

def plates(w):
    # 0 = cleared, 1 = served, 2 = finished. Old dirty dishes are NOT food.
    # Never guess who cooked or attribute a delivery to a legacy snapshot.
    return list(w.get('plates',dict(clean=(0,0),served=(1,1),dirty=(2,2))[w['kitchen']]))

def bites(w):
    # Older snapshots have no visitor progress. The existing plate still
    # determines whether any food is present. No clock infers consumption.
    return w.get('bites',0) if plates(w)[0]==1 else 0

def food(w,action,who,t):
    sides=plates(w)
    if action=='cook':
        # When someone has kept their portion, make only the missing one.
        if who and not sides[0]:delivered(w,'dishes',t)
        sides=[n or 1 for n in sides]
    elif action=='meal':
        if sides[who]!=1:raise ValueError('missing serving')
        sides[who]=2
        if not who:consume(w,'dishes')
    else:
        # Cleaning dirty bowls never clears the other person's meal.
        sides=[0 if n==2 else n for n in sides]
        if who==0 and w.get('chef')==0 and w.get('plates')==[1,1] and not bites(w):
            sides=[0,0] # explicit withdrawal of an untouched batch I prepared
        if not sides[0]:consume(w,'dishes')
    if sides[0]!=1 or plates(w)[0]!=1:w.pop('bites',None)
    if action=='cook':w['chef']=who if not any(plates(w)) else None
    if not any(sides):w.pop('chef',None)
    w.update(plates=sides,kitchen='served' if 1 in sides else 'dirty' if 2 in sides else 'clean')

def deltas(previous,w,now):
    # Compare the two versions at the SAME instant. Ambient drying, age,
    # duplicate commands and failed writes cannot simulate a new interaction.
    from world_attention import Delta
    def facts(d):
        guest,own=cups(d)
        yield 'tea','otherCupMl',guest
        yield 'tea','myCupMl',own
        yield 'tea','topped',int(bool((d['current'] or {}).get('topped')))
        yield 'dishes','guestPlate',plates(d)[0]
        yield 'dishes','residentPlate',plates(d)[1]
        yield 'rack','hanging',int(d['linen']=='hanging')
        yield 'lamp','level',d['lamp']
        yield 'curtain','position',d['curtain']
        yield 'cooler','power',int(d['climate'])
        for pot,(wet,dust) in levels(d,now).items():
            yield 'plant.'+pot,'moisture',wet
            yield 'plant.'+pot,'dust',dust
    for (fixture,field,a),(_,_,b) in zip(facts(previous),facts(w)):
        if a!=b:yield Delta(fixture,field,a,b,consumable=field=='otherCupMl')

def responses(l,now,observed):
    # Existing house permission is necessary but not sufficient: a short
    # attention window cannot consume a meal, move a person or interrupt work.
    if l.activity!='resting' or l.habitat['hand'] is not None:return []
    changed={d['object'] for d in observed}
    return [k for k in choices(l,now) if {'refill':'tea'}.get(k) in changed]

def shared(w,now,who):
    ids=['climate_off' if w['climate'] else 'climate']
    other=1-who
    amounts=cups(w)
    j=w['current']
    recent=w.get('sips',[0,0])[other]
    # A sip leaves a cup on the table. It can be topped up once during
    # the drink itself, or for a while afterwards, even between frames.
    drinking=not who and j and j['id']=='drink' and j['start']<=now<j['end']
    if not (not who and j and j['id']=='refill'):
        ids.append('drink' if amounts[who] else 'brew')
    if (drinking and not j.get('topped')) or (amounts[other]<150 and recent and 0<=now-recent<1200):
        ids.append('refill')
    sides=plates(w)
    if sides[who]==0 and 2 not in sides:ids.append('cook')
    if sides[who]==1:ids.append('meal')
    if 2 in sides or (who==0 and w.get('chef')==0 and sides==[1,1] and not bites(w)):ids.append('clear')
    if w['linen']=='basket':ids.append('laundry')
    elif w['linen']=='hanging' and w['dryAt']<=now:ids.append('collect')
    ids.extend(k for k in LAMPS if k!=LAMPS[w['lamp']])
    ids.extend(k for k in DRAPES if k!=DRAPES[w['curtain']])
    for k,(wet,dust) in levels(w,now).items():
        ids.append('check_'+k)
        if wet<45:ids.append('water_'+k)
        if dust>=50:ids.append('wipe_'+k)
    return ids

def resource(skill):
    if skill in ('cook','meal','clear'):return 'kitchen'
    if skill in ('collect','laundry'):return 'laundry'
    if skill.startswith(('check_','wipe_','water_')):return skill.split('_')[1]
    return skill.split('_')[0]

def visitor(w,now):
    job=w['current']
    return [k for k in shared(w,now,0) if not job or resource(k)!=resource(job['id'])
            or k==job['id']=='meal'
            or (k in ('brew','drink') and job['id'] in ('brew','drink'))]

def choices(l,now):
    w=l.dwelling
    if w['current'] or l.habitat['hand'] is not None:return []
    ids=['sleep','game','music']+shared(w,now,1)
    ids.append('night_off' if w['night'] else 'night_on')
    if not w['water'] or now-w['water']>=300:ids.append('water_break')
    if not w['washAt'] or now-w['washAt']>1800:ids.append('wash')
    if not w['showerAt'] or now-w['showerAt']>3600:ids.append('shower')
    return ids

def summary(w,now):
    j=w['current']
    return dict(nowDoing=j['id'] if j else None,remaining=max(0,j['end']-int(now)) if j else 0,
                kitchen=w['kitchen'],myPlate=plates(w)[1],otherPlate=plates(w)[0],tea=w['tea'],myCupMl=cups(w)[1],otherCupMl=cups(w)[0],linen=w['linen'],dryIn=max(0,w['dryAt']-int(now)),
                bedLamp=w['night'],lastWater=w['water'] or None,air=w['climate'],lamp=w['lamp'],curtain=w['curtain'],moistureDust=levels(w,now),
                last=w['last']['id'] if w['last'] else None)

def project(l,now):
    # No history, free text, owner, model output, arbitrary paths or script commands.
    w=l.dwelling;j=w['current']
    pulse=l.pulse.status(l,now) if hasattr(l,'pulse') else None
    return dict(v=1,rev=w['rev'],**({'pulse':pulse} if pulse else {}),night=w['night'],active=[j['id'],j['start'],j['end']] if j else None,
                state=[('clean','served','dirty').index(w['kitchen']),w['tea'],int(w['linen']=='hanging'),
                       int(w['climate']),w['lamp'],w['curtain']],plants=list(levels(w,now).values()),
                available=choices(l,now),cups=cups(w),plates=plates(w),bites=bites(w),visitor=visitor(w,now))

def begin(l,action,now,seconds,*,origin='timer',key=None):
    if action not in choices(l,now):raise ValueError('unavailable')
    w=l.dwelling
    now=int(now)
    duration=max(1,min(int(seconds),DURATION[action] if action!='sleep' else 43200))
    w['rev']+=1
    w['current']=dict(id=action,start=now,end=now+duration,origin=origin,key=key)
    l.pose(now,'resting')
    l.event(now,'开始'+LABEL[action])
    l.until=False
    return w['current']

def apply(w,j,who=1):
    action=j['id'];t=j['end']
    if action=='water_break':w['water']=t
    elif action in ('night_on','night_off'):w['night']=action=='night_on'
    elif action in ('cook','meal','clear'):food(w,action,who,t)
    elif action in ('brew','drink','refill'):
        if not who and action in ('brew','drink'):consume(w,'tea')
        if who and action=='refill':delivered(w,'tea',t)
        amounts=cups(w)
        times=list(w.get('sips',[0,0]))
        if action=='drink':
            amounts[who]=(150 if j.get('topped') else 0) if who else max(0,amounts[who]-50)
            times[who]=t
        elif action=='brew':
            amounts[who]=150
            times[who]=0
        else:
            amounts[1-who]=150
            times[1-who]=0
            if not who and w['current'] and w['current']['id']=='drink':
                w['current']['topped']=True
        w.update(cups=amounts,sips=times,tea=int(bool(amounts[1])))
    elif action=='laundry':w.update(linen='hanging',dryAt=t+5400)
    elif action=='collect':w.update(linen='putAway',dryAt=0)
    elif action=='wash':w['washAt']=t
    elif action=='shower':
        w['showerAt']=t
        if w['linen']=='putAway':w['linen']='basket'
    elif action=='sleep':w['rested']+=t-j['start']
    elif action=='game':w['played']+=t-j['start']
    elif action=='music':w['record']+=t-j['start']
    elif action in ('climate','climate_off'):w['climate']=action=='climate'
    elif action in LAMPS:w['lamp']=LAMPS.index(action)
    elif action in DRAPES:w['curtain']=DRAPES.index(action)
    else:
        verb,k=action.split('_',1)
        p=w['pots'][k]
        if verb=='water':p.update(wet=t,dose=POTS[k][0])
        elif verb=='wipe':p['dust']=t
        p['checked']=t

def finish(l,now,cancel=False,*,commit=True):
    j=l.dwelling['current']
    if not j or (not cancel and now<j['end']):return False
    w=deepcopy(l.dwelling)
    when=int(now) if cancel else j['end']
    if not cancel:
        apply(w,j)
        if j['id'] in LAND:l.habitat['at']=LAND[j['id']]
    w['last']={**j,'at':when,'status':'cancelled' if cancel else 'completed'}
    w['current']=None;w['rev']+=1
    l.dwelling=w
    l.habitat['revision']+=1
    l.event(when,('中断' if cancel else '完成')+LABEL[j['id']])
    l.pose(when,'resting')
    if hasattr(l,'retrospect'):
        from reflection import record
        record(l,j['id'],w['last']['status'],when,'home',j.get('key'))
    if commit:
        l.persist()
        report(l)
    return True

def report(l):
    j=l.dwelling.get('last')
    if j and j.get('key'):l.journal.safe(l.journal.result,j)

def serve(l,req,now):
    """Owner action. The socket selects the role; no client actor/volume.
    A write changes only the object revision. Not an automatic decision,
    schedule change, model call, or forged choice in trajectory."""
    fail=lambda reason:dict(ok=False,reason=reason)
    key='bite' in req
    if key and (req.get('skill')!='meal' or type(req['bite']) is not int or not 1<=req['bite']<=4):
        return fail('invalid')
    if set(req)!=({'op','client','revision','serial','skill'}|({'bite'} if key else set())) or req['op']!='serve' or any(
       type(req[k]) is not int for k in ('revision','serial')) or type(req['skill']) is not str:
        return fail('invalid')
    if l.pause or l.prevent or l.errors or getattr(l,'pending',False):return fail('busy')
    w=l.dwelling
    if l.habitat['revision']!=req['revision'] or w['rev']!=req['serial']:return fail('stale')
    if req['skill'] not in visitor(w,now):return fail('stale')
    copy=deepcopy(w)
    if key and req['bite']!=bites(w)+1:return fail('stale')
    if key and req['bite']<4:
        copy['bites']=req['bite']
    else:
        # Legacy whole-meal writes cannot swallow a partially served meal.
        if not key and req['skill']=='meal' and bites(w):return fail('stale')
        apply(copy,dict(id=req['skill'],end=int(now)),who=0)
    copy['rev']+=1
    l.dwelling=copy
    try:l.persist()
    except Exception:
        l.dwelling=w
        raise
    if (not key or req['bite']==4) and hasattr(l,'pulse'):l.pulse.changed(l,req['client'],w,now)
    l.emit(now)
    return dict(ok=True,serial=copy['rev'])

def start_studio(l,skill,now):
    # Identical lease for room and text. The caller owns the single save.
    begin(l,skill,now,min(l.next-int(now),600),origin='studio',key=l.journal.key)
    l.habitat['revision']+=1

def studio(l,req,now):
    # Only the trusted loopback broker can deliver a still-fresh actor selection.
    # Never let it debit tokens, move the visitor or steal the scheduled turn.
    fail=lambda reason:dict(ok=False,reason=reason)
    if (set(req)!={'op','client','revision','serial','skill'} or
        type(req['revision']) is not int or type(req['serial']) is not int or
        type(req['skill']) is not str or req['skill'] not in (*IDS,'break_activity')):return fail('invalid')
    if l.pause or l.prevent or l.errors or l.next-now<3:return fail('busy')
    if l.habitat['revision']!=req['revision'] or l.dwelling['rev']!=req['serial']:return fail('stale')
    if req['skill']=='break_activity':
        if not l.dwelling['current'] or l.dwelling['current']['end']<=now:return fail('stale')
        finish(l,now,True)
    else:
        if req['skill'] not in choices(l,now):return fail('stale')
        if l.next-int(now)<min(60,DURATION[req['skill']]):return fail('busy')
        j=l.journal
        j.safe(j.begin,l,now,'studio')
        j.safe(j.selected,dict(action=req['skill']))
        start_studio(l,req['skill'],now)
        l.persist()
        j.safe(j.finish,l,now,'ok')
    l.emit(now)
    return dict(ok=True,serial=l.dwelling['rev'])
