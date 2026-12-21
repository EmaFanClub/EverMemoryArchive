"""Ephemeral local presence. Calls, visits and opt-in shared changes get distinct, budgeted judgments.
No coordinates, input history, visitor speech, synthetic arrival, or stored visitor identity.
"""
import re
from trajectory import FAULTS, one, number

# Mirrors hd0VisitorVerbs. Membership checks reject opaque text and object payloads.
VISITOR_ACTIVITIES=(
    'read','listen','sit','free','game','tv','web','sleep','wash','groom','water','sip','cup','carry','nap','window','cushion','blanket','record','memo','walk','tea','drink','refill','cook','meal','clear','plant','laundry','climate','curtain','lamp','shelf',
)
LEASE=25
COOLDOWN=45
VISIT_GAP=15*60
FOCUS=('glance','listen','stay')
def pick(p):
    return one(p.get('focus'),FOCUS) if type(p) is dict else None

def length(p):
    if pick(p) not in ('glance','listen'):return 0
    return max(2,number(p.get('hold'),9) or (6 if pick(p)=='listen' else 3))

# Only a named, optional public utterance, never notes, reasoning or dialogue history.
from trajectory import LOCAL
import dwelling,course

def public_line(q,p):
    if not q.get('contact') or not pick(p):return None
    text=p.get('publicLine')
    if not isinstance(text,str) or not 0<len(text)<=108:return None
    if not text.isprintable() or re.search(r'[<>{}\[\]/*\x60]|https?:|www\.|@|\d{6}',text,re.I):return None
    text=text.strip()
    if not text or text.startswith(('（','(')):return None
    # Reject literal passages from the private inputs, even when labelled public.
    def strings(x):
        if isinstance(x,str):yield x
        elif isinstance(x,dict):
            for v in x.values():yield from strings(v)
        elif isinstance(x,list):
            for v in x:yield from strings(v)
    for item in strings([q.get('onMind'),q.get('lines'),q.get('items'),q.get('previous'),q.get('events'),q.get('review',{}).get('previous',{}).get('feeling'),
                         (p.get('review') or {}).get('feeling') if type(p.get('review')) is dict else None,p.get('note'),p.get('wish')]):
        if len(item)>=4 and item in text or len(text)>=4 and text in item:return None
        if any(text[i:i+8] in item for i in range(len(text)-7)):return None
    return text

def deny(reason):return dict(ok=False,reason=reason)

import eyes

class Contact:
    def __init__(self):
        self.receipts={}
        self.departureWitness=None
        self.clear()

    def clear(self):
        self.lens=False
        self.eye=self.view_session=None
        self.client=None
        self.enabled=False
        self.occupied=False
        self.sampled=0
        self.sky=None
        self.freeSince=None
        self.session=object()
        self.receipts.clear()
        self.until=self.freeze=0 # compatibility: focus never suspends the clock
        self.changes=[]
        self.cue=self.effect=self.visitor=self.allow=self.room_activity=None
        self.local=()

    def available(self,l,now):
        self.changes=[(t,v) for t,v in self.changes if 0<=now-t<18]
        if self.until<=now or (self.client and self.place!=l.habitat['at']):
            self.clear()
        return self.cue if self.cue in ('near','beside','room') else None

    def observe(self,l,q,now):
        cue=self.available(l,now)
        if cue:q['contact']=cue
        if cue=='room':
            if self.room_activity:q['roomActivity']=self.room_activity
            return
        if cue and self.visitor:
            q['visitor']=self.visitor.copy()
            # A few coarse observations, not inference, persistence or a
            # wake source. Never move them across a visibility gap.
            if self.changes:q['recentNearby']=[v for _,v in self.changes]
        if l.dwelling['current']:return
        if cue and self.allow and l.habitat['hand'] is None:
            q['touches']=list(self.allow)
        if cue and self.local and l.habitat['hand'] is None:
            q['nearbySkills']=list(self.local)

    def commit(self,l,q,p,now,*,key=None):
        # A decision to leave is never an instruction to stare at the old seat.
        if not q.get('contact') or self.client is None:return
        self.effect=None
        self.freeze=0
        if self.place!=l.habitat['at'] or self.until<=now:return
        focus=pick(p)
        if not focus:return
        # Listening is a gaze choice, not an instruction to pause reading.
        if key is None:key=l.journal.key
        if key is not None:
            self.effect=dict(id=key,focus=focus,revision=l.habitat['revision'],
                             end=now+(length(p) or 8),cue=q['contact'])
            line=public_line(q,p)
            # This is a short-lived offer to the same nearby visitor. A
            # departure, occupied hands or renewed scope cannot widen it.
            touch=p.get('touch')
            if (focus!='stay' and p.get('action') in ('rest','attention') and
                touch in q.get('touches',()) and l.habitat['hand'] is None):
                self.effect.update(touch=touch,touch_until=min(self.until,now+9))
            elif (focus!='stay' and p.get('action') in ('rest','attention') and not p.get('to')
                  and p.get('skill') in q.get('nearbySkills',()) and l.habitat['hand'] is None):
                self.effect.update(skill=p['skill'],skill_until=min(self.until,now+9))
            # Presence is polled every 6.5s. Keep the caption for one poll,
            # without prolonging a glance, blocking a book, or renewing the lease.
            if line:self.effect.update(remark=line,expires=min(self.until,now+9))

    def reply(self,l,now):
        f=self.effect
        if f and f['revision']==l.habitat['revision'] and self.until>now:
            remark=f.pop('remark',None) if f.get('expires',0)>now else None
            intent=f.pop('touch',None)
            touch=intent if (self.allow and intent in self.allow and now<f.get('touch_until',0)
                             and l.habitat['hand'] is None) else None
            intent=f.pop('skill',None)
            skill=intent if (intent in self.local and now<f.get('skill_until',0)
                             and l.habitat['hand'] is None) else None
            if f['end']>now or remark or touch or skill:
                if remark:
                    self.receipts={k:v for k,v in self.receipts.items() if v[0]>now}
                    self.receipts[f['id']]=(min(now+22,self.until),self.client,f['revision'],remark)
                return dict(ok=True,id=f['id'],focus=f['focus'],revision=f['revision'],cue=f['cue'],
                            remaining=max(0,min(9000,int((f['end']-now)*1000))),
                            **({'actionRemaining':max(0,min(9000,int((f['touch_until' if touch else 'skill_until']-now)*1000)))} if touch or skill else {}),
                            **({'skill':skill} if skill else {}),
                            **({'touch':touch} if touch else {}),
                            **({'remark':remark} if remark else {}))
        return dict(ok=True)

    def signal(self,l,req,now,clock):
        if type(req) is not dict:return deny('invalid')
        op=req.get('op')
        client=req.get('client')
        if not isinstance(client,str) or not re.fullmatch('[a-f0-9-]{36}',client):return deny('invalid')
        if op=='house':return dwelling.studio(l,req,now)
        if op=='serve':return dwelling.serve(l,req,now)
        if op=='seated':
            if l.dwelling['current']:return deny('busy')
            # A loopback receipt after a Studio decision and an observed arrival.
            # No plan, visitor book, inference, invented reading progress or new timer.
            if (set(req)!={'op','client','revision','seat','kind'} or
                req['seat'] not in ('sofaInner','sofaWindow') or
                req['kind'] not in ('sit','tea','listen','read')):return deny('invalid')
            self.available(l,now)
            if self.client and self.client!=client:return deny('busy')
            if type(req['revision']) is not int or req['revision']!=l.habitat['revision']:return deny('stale')
            if l.pause or l.prevent or l.errors or l.habitat['hand'] is not None:return deny('busy')
            if req['seat']!=l.habitat['at']:
                import habitat
                p=dict(action='move',to=req['seat'])
                habitat.validate_target(l,p)
                habitat.commit(l,p,now)
                l.until=False
                l.outcome='move'
                habitat.mark(l)
            if req['kind']=='tea':
                # Signed-off seat receipt only after BOTH servings arrived.
                from association import delivered
                delivered(l.dwelling,'tea',now)
                l.dwelling.update(cups=[150,150],sips=[0,0],tea=1,rev=l.dwelling['rev']+1)
            l.habitat['revision']+=1
            self.clear()
            l.persist()
            l.emit(now)
            return dict(ok=True)
        if op not in ('call','visit','near','gone','shown','spoken'):return deny('invalid')
        fields={'op','client','revision'}
        lens=op in ('visit','near','call') and req.get('lens')=='quad-v1'
        if lens or req.get('lens') is True:fields.add('lens')
        shared=op=='near' and req.get('cue')=='room'
        if shared:
            if 'roomActivity' in req:
                if not isinstance(req['roomActivity'],str) or req['roomActivity'] not in VISITOR_ACTIVITIES:return deny('invalid')
                fields.add('roomActivity')
            if type(req.get('ambient')) is not bool or set(req)!=fields|{'cue','ambient'}:return deny('invalid')
            fields.add('ambient')
        if op=='gone' and req.get('depart') is True:fields.add('depart')
        if op in ('shown','spoken'):fields.add('id')
        elif op!='gone':fields.add('cue')
        if op in ('near','call') and 'visitor' in req:
            v=req['visitor']
            if (req.get('cue') not in ('near','beside') or type(v) is not dict or set(v)!={'seat','activity'}
                or v['seat'] not in ('sofa','bed','desk','away') or
                not isinstance(v['activity'],str) or v['activity'] not in VISITOR_ACTIVITIES):return deny('invalid')
            fields.add('visitor')
            if op=='near' and 'ambient' in req:
                if type(req['ambient']) is not bool:return deny('invalid')
                fields.add('ambient')
                if 'sky' in req:
                    if not req['ambient'] or req['sky'] not in ('clear','cloudy','fog','rain','snow','storm'):return deny('invalid')
                    fields.add('sky')
            if 'touch' in req:
                t=req['touch']
                if t not in ('all','gentle') or (t=='all' and (v['seat'] not in ('sofa','away')
                    or v['activity']=='read')):return deny('invalid')
                fields.add('touch')
            if 'localV2' in req:
                mask=req['localV2']
                if type(mask) is not int or not 0<mask<(1<<len(LOCAL)):return deny('invalid')
                fields.add('localV2')
        if set(req)!=fields:return deny('invalid')
        self.available(l,now)
        if self.client and self.client!=client:return deny('busy')
        if op=='gone':
            w=self.departureWitness
            if (req.get('depart') is True and w and w[0]==client and 0<=now-w[1]<35):
                l.departed=int(now)
                self.departureWitness=None
                l.persist()
            self.clear()
            return dict(ok=True)
        if op in ('call','visit','near'):
            l.onceAway=0
            l.lastPresence=int(now)
            if l.departed:
                l.departed=0
                l.persist()
        if number(req['revision'])!=l.habitat['revision']:return deny('stale')
        if op=='spoken':
            # No text can be supplied by the visitor. A pose receipt is
            # insufficient: all the public beats must actually have appeared.
            key=number(req['id'])
            proof=self.receipts.get(key)
            if not proof or proof[0]<=now or proof[1:3]!=(client,req['revision']):
                return deny('stale')
            del self.receipts[key]
            import continuity
            ok=l.journal.safe(l.journal.shown,key,now,'displayed')
            if ok:
                course.receipt(l,key,'displayed',now)
                continuity.publish(l,now,proof[-1])
            return dict(ok=True) if ok else deny('unconfirmed')
        if op=='shown':
            if not self.effect or self.effect['focus']=='stay' or self.effect['end']<now or number(req['id'])!=self.effect['id']:
                return deny('stale')
            ok=l.journal.safe(l.journal.shown,req['id'],now)
            self.effect=None
            return dict(ok=True) if ok else deny('unconfirmed')
        cue=req['cue']
        if op=='visit':
            if cue!='arrival':return deny('invalid')
            # Check before replacing a near lease. Merely entering may not
            # interrupt sleep or erase a still-valid busy signal.
            if ((l.dwelling.get('current') or {}).get('id')=='sleep' or
                self.client==client and self.until>now and self.occupied):
                return deny('busy')
            # One signal per stay. This persisted wall-clock fence is independent
            # of the E button; no identity, speech, or coordinates survive.
            if now-l.last_visit<VISIT_GAP:return deny('cooldown')
            if l.errors or now-l.last_attention<COOLDOWN:return deny('busy')
        elif cue not in (('beside','near','voice') if op=='call' else ('beside','near','room')):return deny('invalid')
        if cue=='beside' and l.habitat['at'] not in ('sofaWindow','sofaInner','desk','bed'):return deny('invalid')
        if l.pause or l.prevent:return deny('busy')
        if op=='call':
            if l.errors:return deny('busy')
            if now-l.last_attention<COOLDOWN:return deny('cooldown')
        trail=[]
        visitor=req.get('visitor')
        if visitor and cue in ('near','beside'):
            if self.client==client and self.visitor and self.cue in ('near','beside'):
                trail=[(t,v) for t,v in self.changes if 0<=now-t<18]
                if cue!=self.cue:trail.append((now,cue))
                if visitor['activity']!=self.visitor['activity']:trail.append((now,visitor['activity']))
            else:trail.append((now,cue))
        if self.cue!=cue:
            # Arrival -> room -> nearby is still the same visit. Never
            # inherit across a cleared, expired or different client.
            frame=eyes.sweep(l,now) if lens and self.client==client else None
            self.clear()
            if frame:
                frame['session']=self.session
                self.eye=frame
        self.lens=lens
        if not lens:self.eye=None
        self.changes=trail[-3:]
        self.client=client
        self.cue=cue
        self.visitor=req.get('visitor')
        self.room_activity=req.get('roomActivity') if shared else None
        self.local=tuple(k for i,k in enumerate(LOCAL) if req.get('localV2',0)&(1<<i))
        self.allow={'all':('hug','pat','kiss'),'gentle':('pat','kiss')}.get(req.get('touch'))
        self.place=l.habitat['at']
        self.sky=req.get('sky') if op=='near' else None
        self.until=now+LEASE
        if op=='near':
            self.departureWitness=(client,now)
            self.enabled=req.get('ambient') is True
            self.occupied=req.get('ambient') is False
            if not self.enabled:self.freeSince=None
            elif self.freeSince is None or now-self.sampled>11:self.freeSince=now
            self.sampled=now
            before=l.habitat['revision']
            if hasattr(l,'pulse'):l.pulse.sample(l,now)
            # New work advances the revision; the next fresh frame carries
            # its receipt, never attach it to an older heartbeat.
            if l.habitat['revision']!=before:return dict(ok=True)
            return self.reply(l,now)
        return self.call(l,now,clock)

    def call(self,l,now,clock):
        j=l.journal
        self.effect=None
        # A call is not a normal turn: no run_plan, no book mutation, no
        # wish consumption, no change to last_call, untilEnd, retry or next.
        visit=self.cue=='arrival'
        j.safe(j.begin,l,now,'visit' if visit else 'call')
        if j.key is None:return deny('unconfirmed')
        result='interrupted'
        failure=None
        previous=l.fault
        # Read transport failures are not autonomous planner failures.
        try:
            if visit:l.last_visit=int(now)
            else:l.last_attention=int(now)
            l.persist()
            rid=l.energy.hold(now)
            if rid is None:
                result='budget'
                return deny('budget')
            failure='transport'
            q=l.question(now)
            if hasattr(l,'pulse'):l.pulse.discard(now)
            # Same memories, different execution authority. A cue may not
            # advance a page, mutate a wish or steal the next scheduled turn.
            q.update(contact=self.cue,allowed=['attention'],event='arrival' if visit else 'call')
            # Entrance alone is neither a voice nor spatial permission.
            if visit:
                q.pop('visitor',None)
                q.pop('touches',None)
                q.pop('nearbySkills',None)
                if (l.dwelling.get('current') or {}).get('id')!='sleep' and not self.occupied:
                    course.attach(l,q,now,j.key,False)
                    if 'courseFrame' in q:q['courseFrame']['company']='present'
            j.offered(l,q)
            revision=l.habitat['revision']
            answer=l.attention_decision(eyes.offer(l,q,now))
            j.safe(j.context,answer)
            failure=one(answer.get('cause'),FAULTS) or 'usage'
            if not answer.get('usage'):raise ValueError()
            l.energy.settle(rid,answer['usage'])
            if answer.get('error'):raise ValueError()
            p=answer.get('plan')
            failure='format'
            if not pick(p) or p.get('action')!='attention':raise ValueError()
            clean=dict(action='attention',focus=p['focus'],hold=length(p))
            line=public_line(q,p)
            if line:clean['publicLine']=line
            if clean['focus']!='stay' and p.get('touch') in q.get('touches',()):
                clean['touch']=p['touch']
            elif clean['focus']!='stay' and p.get('skill') in q.get('nearbySkills',()):
                clean['skill']=p['skill']
            j.selected(clean)
            done=clock()
            if done>=self.until or revision!=l.habitat['revision']:
                result='expired'
                return deny('expired')
            self.commit(l,q,clean,done)
            eyes.resolve(l,q,answer,done)
            if visit and (l.dwelling.get('current') or {}).get('id')!='sleep' and not self.occupied:
                course.finish(l,q,answer,clean,j,done,False)
            result='ok'
            return self.reply(l,done)
        except RuntimeError as exc:
            if str(exc)!='usage outside configured envelope':
                result='failed'
                return deny('unconfirmed')
            l.prevent=True
            result='blocked'
            return deny('budget')
        except Exception:
            result='failed'
            return deny('unconfirmed')
        finally:
            done=clock()
            if result in ('failed','blocked'):l.fault=failure
            j.safe(j.finish,l,done,result)
            if not l.prevent:l.fault=previous
            l.persist()
            l.emit(done)
