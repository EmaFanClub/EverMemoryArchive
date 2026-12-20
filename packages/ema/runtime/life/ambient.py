"""Low-priority attention. Life's owner alone accepts results and writes state.

A new shared object state is evidence, not a message and not a command.
No model in the object write path. Only a fresh, explicitly enabled nearby
sample may open or complete an opportunity; no work is queued for later.
"""
from concurrent.futures import ThreadPoolExecutor
from copy import copy,deepcopy
from math import ceil
from world_attention import Window,permitted,SETTLE
from contact import pick,length,public_line
import dwelling,association,course,eyes

# Time from sampling to a usable answer. Holds are accounted for even if
# the wearer has left, begun talking, or changed the relevant object.
MAX_AGE=21

class Pulse:
    def __init__(self):
        self.buffer=Window()
        self.tickets={}
        self.matches={}
        self.job=self.pool=self.session=None
        self.phase=None
        self.stamp=0
        self.generation=0

    def discard(self,now,phase=None):
        self.generation+=1
        self.buffer.clear()
        self.tickets.clear()
        self.matches.clear()
        self.phase,self.stamp=phase,now

    def open(self,l,now):
        c=l.contact
        return (c.enabled and (c.cue=='room' or (c.cue in ('near','beside') and c.visitor)) and c.until>now
                and c.place==l.habitat['at'] and not l.prevent and not l.errors
                and (l.dwelling['current'] or {}).get('id')!='sleep')

    def changed(self,l,client,prior,now):
        c=l.contact
        if c.cue=='room' or not self.open(l,now) or c.client!=client or now-c.sampled>11:return
        if self.session is not c.session:
            self.discard(now)
            self.session=c.session
        if not self.buffer.view(now):self.tickets.clear()
        for change in dwelling.deltas(prior,l.dwelling,now):
            if not self.buffer.add(change,now,l.dwelling['rev']):continue
            ticket=association.take(prior,l.dwelling,change)
            if ticket:self.tickets[change.fixture]=ticket
            if change.after>change.before and change.field=='otherCupMl':self.tickets.pop(change.fixture,None)
            self.generation+=1
            self.phase='batch' if self.buffer.facts else None
            self.stamp=now

    def observe(self,l,q,now):
        if self.session is l.contact.session and q.get('contact') in ('near','beside') and self.open(l,now):
            rows=self.buffer.view(now)
            if rows:
                q['nearbyChanges']=rows
                association.annotate(l,q,association.match(l,rows,self.tickets,now,self.matches),now)

    def status(self,l,now):
        if l.contact.cue=='room' or self.job and not self.job['rows']:return None
        if not self.open(l,now) or self.session is not l.contact.session:return None
        rows=self.buffer.view(now)
        if self.phase=='batch' and not rows:return None
        if not self.phase or now-self.stamp>45:return None
        if self.phase=='thinking' and self.job:rows=self.job['rows']
        return dict(phase=self.phase,count=sum(x['count'] for x in rows),
                    objects=list(dict.fromkeys(x['object'] for x in rows)))

    def valid(self,l,j,now):
        return (self.open(l,now) and j['generation']==self.generation
                and self.session is l.contact.session and j['rev']==l.habitat['revision']
                and j['serial']==l.dwelling['rev'] and 0<=now-j['start']<MAX_AGE
                and not l.pause and l.next-now>=12 and j['cue']==l.contact.cue
                and j['q'].get('visitor')==l.contact.visitor)

    def poll(self,l,now,fresh=False):
        # Polling only collects a completed future. It **never** starts one.
        j=self.job
        if self.session is not l.contact.session or not self.open(l,now):
            if self.phase or self.buffer.facts:self.discard(now)
        if not j or not j['future'].done():return
        log=j['log']
        if 'answer' not in j:
            try:
                answer=j['future'].result()
                if not isinstance(answer,dict) or not answer.get('usage'):raise ValueError()
                l.energy.settle(j['rid'],answer['usage'])
                if answer.get('error'):raise ValueError()
                log.safe(log.context,answer)
                j['answer']=answer
            except Exception as exc:
                if isinstance(exc,RuntimeError) and str(exc)=='usage outside configured envelope':
                    l.prevent=True
                    l.persist()
                self.finish(l,now,'blocked' if l.prevent else 'failed')
                return
        if not self.valid(l,j,now):
            self.finish(l,now,'expired')
            return
        if not fresh:return
        p=j['answer'].get('plan')
        if (type(p) is not dict or p.get('action') not in j['q']['allowed'] or
            p.get('revision',j['rev'])!=j['rev'] or p.get('touch') or p.get('to') or
            (p.get('skill') and (not j['q'].get('socialWindow') or p['skill'] not in j['q'].get('nearbySkills',()) or
              p['skill'] not in l.contact.local or pick(p) not in ('glance','listen') or l.dwelling['current'] or p['action']!='attention'))):
            self.finish(l,now,'failed')
            return
        action=p['action']
        if action=='attention' and not pick(p):
            self.finish(l,now,'failed')
            return
        clean=dict(action=action,focus=pick(p),hold=length(p))
        line=public_line(j['q'],p)
        if line:clean['publicLine']=line
        if p.get('skill'):clean['skill']=p['skill']
        log.safe(log.selected,clean)
        if action!='attention':
            if action not in dwelling.responses(l,now,j['rows']):
                self.finish(l,now,'expired')
                return
            dwelling.begin(l,action,now,dwelling.DURATION[action],origin='ambient',key=log.key)
            l.habitat['revision']+=1
            l.persist()
        l.contact.commit(l,j['q'],clean,now,key=log.key)
        eyes.resolve(l,j['q'],j['answer'],now)
        if j['q'].get('socialWindow'):course.finish(l,j['q'],j['answer'],clean,log,now,False)
        self.finish(l,now,'ok')
        l.emit(now)

    def finish(self,l,now,status):
        j,self.job=self.job,None
        log=j['log']
        log.safe(log.finish,l,now,status)
        if j['generation']==self.generation:
            self.discard(now,'judged' if status=='ok' else 'expired' if status=='expired' else 'failed')

    def sample(self,l,now):
        if not self.open(l,now):
            self.discard(now)
            self.poll(l,now)
            return
        if self.job:
            self.poll(l,now,fresh=True)
            return
        c=l.contact
        idea=course.idea(l,now)
        social=bool(idea and idea!=l.offeredIdea and c.freeSince is not None and now-c.freeSince>=6)
        if self.session is not c.session:
            if not social:return
            self.discard(now)
            self.session=c.session
        rows=self.buffer.view(now)
        if rows and now-self.buffer.last<SETTLE:return
        if not rows and not social:return
        links=association.match(l,rows,self.tickets,now,self.matches) if rows else []
        if not social and not links and not self.buffer.ready(now):return
        # An imminent ordinary decision gets these facts for free. No alarm,
        # forced response, additional visit or wake-time adjustment.
        if l.next-now<45:
            self.phase='routine'
            return
        if l.pause or now-max(l.last_visit,l.last_attention,l.last_call)<15:
            self.discard(now,'busy')
            return
        if not permitted(l.pulseSlots,now):
            self.discard(now,'cooldown')
            return
        q=l.question(now)
        rows=q.get('nearbyChanges',[])
        if not rows and not social:return
        q['window']=True
        q['allowed']=['attention',*(dwelling.responses(l,now,rows) if rows else [])]
        for k in ('touches','nearbySkills','review'):q.pop(k,None)
        if social:
            q['socialWindow']=True
            # Only independently executable movements already offered by this world.
            if c.visitor and c.cue in ('near','beside') and not l.dwelling['current'] and l.habitat['hand'] is None:
                q['nearbySkills']=[k for k in c.local if k in ('sofa','bed','desk','stand')]
        # A second cursor on the same journal. Never close a foreground turn
        # or run the crash-recovery sweep while an E / Studio receipt arrives.
        log=copy(l.journal)
        log.key=None
        log.safe(log.begin,l,now,'ambient')
        if log.key is None:
            self.discard(now,'failed')
            return
        rid=l.energy.hold(now)
        if rid is None:
            log.safe(log.finish,l,now,'budget')
            self.discard(now,'limited')
            return
        if social:
            l.offeredIdea=idea
            course.attach(l,q,now,log.key,False)
        l.pulseSlots=[t for t in l.pulseSlots if now-t<3600]+[ceil(now)]
        # One *opportunity* per active reference, not one per visible repeat.
        # Neither an interruption nor a restart re-arms this association.
        l.attended=([v for v in l.attended if v['until']>now]+[
            dict(key=v['key'],until=v['until']) for v in links if v['kind']!='delivery'])[-24:]
        l.persist()
        log.safe(log.offered,l,q)
        self.buffer.clear()
        self.tickets.clear()
        self.matches.clear()
        self.phase,self.stamp='thinking',now
        if not self.pool:self.pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='world-observe')
        self.job=dict(start=now,generation=self.generation,rev=l.habitat['revision'],
                      serial=l.dwelling['rev'],cue=l.contact.cue,log=log,rid=rid,rows=rows,q=q,
                      future=self.pool.submit(l.brain,eyes.offer(l,deepcopy(q),now)))
        l.emit(now)

    def close(self,l,now):
        if self.pool:
            self.discard(now)
            self.pool.shutdown(wait=True,cancel_futures=True)
            self.poll(l,now)
