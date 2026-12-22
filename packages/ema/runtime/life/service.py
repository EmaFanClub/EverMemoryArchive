"""Installed-world IO for EMA's shared Life driver. Keeps the existing
reader, Unix port, grants and journals; it never runs its own scheduler."""
from kernel import call
from pathlib import Path
import os,json,sys,subprocess as sp,datetime as dt,time,math,re
from energy import Energy,CST,midnight
BASE=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(BASE/'scripts'))
from room import Room,CLASSIC,LIST
from library_world import chapter,recent,contents,Book
import eyes
import habitat
import dwelling
import home_state,device_session
import course
import continuity
import lingering
import reflection
import perception
from trajectory import Journal
from contact import Contact, public_line
from ambient import Pulse
def raw(x):return json.dumps(x,separators=(',',':'),ensure_ascii=False)
def save(path,x):
    temp=path.with_suffix('.new')
    temp.write_text(raw(x),encoding='utf8');temp.replace(path)
def read(path):return json.loads(path.read_bytes()) if path.is_file() else {}
def proc(name,obj,timeout):
    p=sp.run(['node','--no-warnings',str(BASE/'life'/name)],input=raw(obj).encode(),stdout=sp.PIPE,stderr=sp.DEVNULL,timeout=timeout,cwd=BASE)
    rows=[json.loads(l[5:]) for l in p.stdout.splitlines() if l.startswith(b'LIFE ') and len(l)<80000]
    if len(rows)!=1:raise ValueError('transport')
    return rows[0]
def web(link):
    payload=dict(op=link['op'])
    if link['op']=='inspect':payload.update(bvid=link['bvid'])
    got=proc('browser.mjs',payload,68)
    if got.get('error')=='auth':raise PermissionError('session')
    if not got.get('page'):raise ValueError('unavailable')
    return got['page']
def short(t):
    s=re.sub(r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]',' ',t)
    return s.strip()[:90]
FAULTS={'setup','stream','format','auth','quota','rate','upstream','request','timeout','connection','usage','action','transport'}
class Life:
    def __init__(self,home,now,brain=None,world=web):
        self.home=home;home.mkdir(exist_ok=True,parents=True)
        self.out=home/'now.json';self.store=home/'resume.json'
        # Refuse a managed checkpoint before opening its ledger or reader.
        if self.store.exists() and 'source' in read(self.store):
            raise ValueError('managed checkpoint')
        self.pump_calls=brain is None
        self.pumped=0.
        self.energy=Energy(home);self.brain=brain or (lambda q:proc('plan.mjs',q,50))
        self.can_browse=world is not web or (BASE/'life/browser.mjs').is_file()
        self.r=Room(home/'reader',bili=world)
        next(x for x in self.r.tab['links'] if x['op']=='bili')['by']='Penguin  /  只读'
        self.seq=read(self.out).get('seq',0)
        self.fault=None;self.activity='resting';self.until=False;self.next=call('restore',dict(now=now));self.bili='unverified'
        self.frozen=False;self.pause='';self.notice='';self.history=[];self.since=int(now)
        self.last_web=0;self.last_shelf=0;self.errors=0;self.last_call=0
        self.memo=None;self.failed_until=0;self.seen=[];self.outcome='';self.prevent=False
        self.world=home_state.create(now)
        self.device_use=None
        self.lingering={}
        self.sight={}
        self.last_attention=0
        self.last_visit=0
        self.contact=Contact()
        self.pulse=Pulse()
        self.pulseSlots=[]
        self.attended=[]
        self.associations={}
        self.course={};self.courseTurn=0;self.offeredIdea=0
        self.channel=None;self.pendingLine=None;self.lineAttempt=0;self.departed=0
        self.opening=False;self.lastOpportunity=0;self.lastInvited=0;self.invited=False
        self.retrospect={}
        migrated = self.recover(now)
        self.retrospect=reflection.clean(self.retrospect,now)
        self.attended=[dict(key=x['key'],until=x['until']) for x in
          (self.attended if type(self.attended) is list else []) if type(x) is dict
          and type(x.get('until')) is int and now<x['until']<=now+86400
          and isinstance(x.get('key'),str) and len(x['key'])<40][-24:]
        self.journal=Journal(home,now)
        self.projected=0
        course.recover(self,now)
        # A restart may finish a previously chosen operation, never schedule
        # a new one or replay the elapsed interval.
        if not dwelling.finish(self,now):dwelling.report(self)
        if migrated:self.persist()
    # Existing adapters operate on the same parts, not parallel copies.
    @property
    def habitat(self):return self.world.parts['habitat']
    @habitat.setter
    def habitat(self,value):self.world.parts['habitat']=value
    @property
    def dwelling(self):return self.world.parts['dwelling']
    @dwelling.setter
    def dwelling(self,value):self.world.parts['dwelling']=value
    def recover(self,now):
        d=read(self.store);r=self.r
        if not d:return
        migrated = habitat.reconcile(d)
        self.world.restore(d)
        for k in self.fields():
            if k in d:setattr(self,k,d[k])
        if d.get('tab'):r.tab=d['tab']
        if not d.get('habitat') and self.activity=='browsing':self.habitat['at']='desk'
        habitat.upgrade(self.habitat)
        habitat.validate(self.habitat)
        self.sight=perception.clean(self.sight)
        self.lingering=lingering.live(self.lingering,now)
        if self.habitat['mounted'] is not None:
            b=habitat.printed(self.habitat['mounted'])
            if b.edition!=d.get('edition'):raise ValueError('room edition mismatch')
            r.mount(b)
        elif d.get('link'):
            try:
                book=chapter(d['link'])
                if book.edition!=d['edition']:raise ValueError()
                r.mount(book,d['link'])
            except Exception:
                # Keep the reference if a previously open chapter is temporarily unavailable.
                self.lost=d['link'];self.lostEdition=d['edition']
                self.activity='resting';self.notice='上次的章节暂时打不开，保留原书签';self.memo=None
        if d.get('edition')==r.book.edition and r.cursor['a']==d.get('at'):
            r.clock=min(d.get('clock',0),r.duration);r.end=bool(d.get('end'))
        r.shot=2 if self.activity=='browsing' else 0
        if d.get('pending'):self.notice='上次操作中断，保留已预扣的额度'
        # The old reader wrote time.time()+300 on interrupted restarts.
        # Round only those legacy fractional seconds up, never wake early.
        if type(self.next) is float and self.next>0 and math.isfinite(self.next):
            self.next=math.ceil(self.next)
        self.next=call('restore',dict(now=now,previous=dict(next=self.next,pending=bool(d.get('pending')))))
        return migrated
    @staticmethod
    def fields():return ('fault','next','until','since','activity','last_web','last_shelf','last_call','errors','history','notice','bili','memo','failed_until','seen','outcome','prevent','lingering','sight','last_attention','last_visit','retrospect','pulseSlots','attended','associations','course','courseTurn','offeredIdea','lineAttempt','departed','lastOpportunity','lastInvited')
    def persist(self):
        habitat.mark(self)
        r=self.r
        tab=r.tab
        if len(tab['links'])>250:
            tab={**tab,'offset':0,'links':tab['links'][tab['offset']:tab['offset']+80]}
        snapshot={k:getattr(self,k) for k in self.fields()}
        snapshot.update(self.world.fields())
        # Preserve rollback to the previous reader until the new surface is in use.
        if not self.habitat['bins']['sofa']:
            bins={k:v for k,v in self.habitat['bins'].items() if k!='sofa'}
            snapshot['habitat']={**self.habitat,'bins':bins}
        save(self.store,dict(**snapshot,pending=bool(self.pause),
          tab=tab,edition=getattr(self,'lostEdition',r.book.edition),link=getattr(self,'lost',r.marks.get(r.book.edition,{}).get('link')),
          at=r.cursor['a'],clock=r.clock,end=r.end))
        if not self.pause:continuity.publish(self,time.time())
    def event(self,now,what):
        self.history=(self.history+[dict(at=int(now),what=short(what))])[-10:]
    def health(self):
        # A fresh writer heartbeat is not a successful decision. Never invent an activity.
        mode='blocked' if self.prevent else 'deciding' if self.pause else 'deferred' if self.errors else 'ready'
        return dict(mode=mode,fault=self.fault if self.fault in FAULTS else None)
    def emit(self,now):
        eyes.sweep(self,now)
        r=self.r;self.seq+=1
        home=dwelling.project(self,now)
        changed=continuity.respond_in_bed(self,home,now)
        device=device_session.project(self,int(now*1000))
        if device:home['device']=device
        changed=changed or getattr(self,'projected_device',None)!=device
        self.projected_device=device
        save(self.out,dict(schema=1,at=int(now),seq=self.seq,status='deferred' if self.prevent or self.errors else 'active',activity=self.activity,planner=self.health(),
           home=home,title=r.book.title,edition=r.book.edition,room=r.observe(),habitat=habitat.public(self),cursor=r.tick(),clock=r.clock,duration=r.duration,
           since=self.since,next_at=int(self.next),untilEnd=self.until,history=self.history,
           budget=self.energy.meter(now),memo=self.memo,bili=self.bili,busy=self.pause,notice=self.notice))
        # Acknowledge only after the same physical state has been emitted.
        if not self.pause and (changed or now-self.projected>=55 or self.glance and now-self.projected>=3):
            continuity.publish(self,now)
    def actions(self,now):
        r=self.r;t=r.tab
        if self.dwelling['current']:return []
        out=['rest',*habitat.choices(self)]
        if habitat.has_book(self) and not hasattr(self,'lost'):
            out.append('read')
            if r.can_next and (self.habitat['hand'] is None or self.activity=='reading'):out.append('next')
        if self.habitat['hand'] is not None:return out
        if now-self.last_shelf>=1800:out.append('shelf')
        if self.can_browse and now-self.last_web>=1800 and now>=self.failed_until:out.append('bili')
        if self.habitat['at']=='desk' and t['links'] and t['links'][0]['op'] in ('chapter','contents','inspect') and (t['links'][0]['op']!='inspect' or self.can_browse and now>=self.failed_until):out.append('open')
        if self.habitat['at']=='desk' and t['offset']+5<len(t['links']):out.append('later')
        return out+dwelling.choices(self,now)
    def question(self,now):
        r=self.r;w=r.window();m=self.energy.meter(now)
        readable=habitat.has_book(self) and not hasattr(self,"lost")
        here=habitat.summary(self)
        here['changes']=perception.compare(self.sight,perception.snapshot(self.habitat))
        q=dict(habitat=here,time=dt.datetime.fromtimestamp(now,CST).strftime('%Y-%m-%d %H:%M'),budgetCNY=dict(
            剩余元=m['left'],饥饿百分比=m['hunger'],本次上限元=.069,距重置分钟=int((m['renew']-now)/60)),
            current=self.activity,home=dwelling.summary(self.dwelling,now),allowed=self.actions(now),
            book=[r.book.title,r.book.section] if readable else None,
            position=[r.cursor['number'],r.cursor['row']+1] if readable else None,atEndOfSpread=r.end if readable else None,
            lines=[l['s'] for l in r.lines] if readable and (self.habitat['hand'] is None or self.activity=='reading') else [],desk=w['title'][:70] if self.habitat['at']=='desk' else None,
            items=[[i,x['label'][:60],x['by'][:25]] for i,x in enumerate(w['links'])] if self.habitat['hand'] is None and self.habitat['at']=='desk' else [],
            previous=self.memo if readable else None,notice=self.notice,
            onMind=lingering.question(self,now))
        self.contact.observe(self,q,now)
        self.pulse.observe(self,q,now)
        q['event']='presence' if q.get('contact') else 'clock'
        return q
    def signal(self,req,now,clock=time.time):
        if type(req) is dict and req.get('op')=='outcome':return reflection.outcome(self,req,now)
        return self.contact.signal(self,req,now,clock)
    def pose(self,now,what):
        self.activity=what;self.r.shot=2 if what=='browsing' else 0
        self.since=int(now)
    def run_plan(self,p,now,*,offered=None,interval=None):
        r=self.r;a=p.get('action')
        if a not in self.actions(now):raise ValueError('not offered')
        delay=interval if interval is not None else call('seconds',self._selection(p,now))
        habitat.validate_target(self,p)
        observation=perception.snapshot(self.habitat)
        thoughts=lingering.before(self,p,now,offered)
        saw_page=self.habitat["hand"] is None or self.activity=="reading"
        self.notice='';self.until=False
        if a in dwelling.IDS:
            dwelling.begin(self,a,now,delay,key=self.journal.key)
        elif habitat.commit(self,p,now):
            pass
        elif a in ('shelf','bili','open','later'):
            if a=='later':r.navigate('later')
            else:
                rev=r.rev
                if a=='open':
                    i=p.get('index');links=r.window()['links']
                    if type(i)!=int or not 0<=i<len(links):raise ValueError('not visible')
                    link=links[i]
                    if link['op'] not in ('inspect','contents','chapter'):raise ValueError('not readable')
                if a=='bili' or (a=='open' and link['op']=='inspect'):
                    if a=='bili':self.last_web=int(now)
                    self.pause='正在打开 B 站';self.persist();self.emit(now)
                    try:
                        page=r.bili(dict(op='bili') if a=='bili' else link)
                        if not page.get('links'):raise ValueError()
                    except Exception as ex:
                        self.failed_until=now+(6*3600 if isinstance(ex,PermissionError) else 1800)
                        self.bili='expired' if isinstance(ex,PermissionError) else 'offline'
                        self.notice='B 站登录待确认，未使用游客页' if self.bili=='expired' else 'B 站暂时未连接，保留上次位置'
                        raise
                    self.bili='authenticated';self.failed_until=0;result=(page,None)
                elif a=='shelf':
                    self.last_shelf=int(now)
                    from room import node
                    result=(node('百合会  /  原创小说',LIST,recent()),None)
                else:result=r.fetch_link(rev,i)
                r.commit(rev,result)
                if isinstance(result[0],Book):
                    self.habitat['mounted']=None
                    self.habitat.pop('readerParked',None)
                    self.memo=None
                    for key in ('lost','lostEdition'):
                        if hasattr(self,key):delattr(self,key)
            self.habitat['at']='desk'
            if r.shot==1 and a=='open':
                self.pose(now,'reading');self.event(now,f'翻开《{r.book.title}》 · {r.book.section}')
            else:
                self.pose(now,'browsing')
                what='查看视频资料 · ' if r.tab['links'][0]['op']=='text' else '浏览 · '
                self.event(now,what+r.tab['title'])
        elif a=='rest':
            self.pose(now,'resting');self.event(now,'停一会儿')
        else:
            if a=='next':
                if not r.turn(1):raise ValueError()
                self.memo=None
            elif r.end:r.line=0;r.clock=0;r.end=False;r.mark()
            self.pose(now,'reading')
            self.event(now,f'读《{r.book.title}》 · 第 {r.cursor["number"]} 页')
            j=p.get('line');memo=p.get('note')
            if saw_page and a=='read' and type(j)==int and 0<=j<len(r.lines) and isinstance(memo,str) and 2<=len(memo)<=52:
                ref=r.lines[j]
                # This is a reflection, not a quote, inbound message or automatically sent reply.
                if not re.search(r'[<>]|https?:|www\.|\U0001f36c',memo) and not any(memo[i:i+12] in r.span() for i in range(len(memo)-11)):
                    self.memo=dict(text=short(memo),n=ref['number'],row=ref['row'],at=int(now),a=ref['a'],b=ref['b'])
        if a in ('rest','read','next') and p.get('to'):self.habitat['at']=p['to']
        self.habitat['revision']+=1
        habitat.mark(self)
        self.until=self.activity=='reading' and p.get('untilEnd') is True
        if self.until:delay=max(delay,round(sum(.6+len(l['s'])/6.3+.1*sum(c in '，！？、。；' for c in l['s']) for l in r.lines[r.line:]))+8)
        # A connector may persist a pending checkpoint before finish. Never
        # pair an applied action with the previous, already-due alarm.
        self.next=call('alarm',dict(now=now,interval=delay))
        self.outcome=a
        lingering.commit(self,thoughts,now)
        perception.remember(self.sight,observation)
        # Remember one's own completed handling, never acknowledge a new
        # destination until that scene has actually been presented.
        if a in ('take','put','lower','moveVase'):
            perception.remember(self.sight,perception.snapshot(self.habitat))
        return thoughts[3] if interval is None else (thoughts[3],delay if self.until else None)
    def move_book(self,req,now):
        if self.pause:raise ValueError('busy')
        self.habitat=habitat.relocate(self.habitat,req)
        self.persist()
        self.emit(now)
        return self.habitat['layout']
    def offer_once(self,now,clock=time.time):
        return self._consider_contact(now,clock,False)

    def answer_invitation(self,now,clock=time.time):
        # Authenticated one-use invitation, not a received QQ message or an automatic retry.
        return self._consider_contact(now,clock,True)

    def _consider_contact(self,now,clock,invited):
        # Explicit local owner request, not a timer or a drafted message.
        # The opportunity itself is spent before any paid work, even if
        # nothing is said. All existing transport/permission checks still run.
        last=self.lastInvited if invited else self.lastOpportunity
        if (self.pause or self.pendingLine or self.dwelling['current'] or
            last and now-last<86400 or
            now-self.last_call<60 or device_session.current(self,int(now*1000)) or
            not course.ok_to_send(self,now)):
            return dict(ok=False,reason='unavailable')
        try:
            if not self.channel.open():return dict(ok=False,reason='route')
        except Exception:return dict(ok=False,reason='route')
        if invited:self.lastInvited=int(now)
        else:self.lastOpportunity=int(now)
        self.persist()
        self.invited=invited
        self.opening=True
        try:
            self.decide(now,clock)
            return dict(ok=True,stage='chosen' if self.pendingLine else 'deferred' if self.errors or self.prevent else 'quiet')
        finally:
            self.opening=False;self.invited=False

    @staticmethod
    def _selection(plan,now):
        # Never put questions, model text, frames or private plans on the control pipe.
        return dict(now=now,**{k:plan[k] for k in ('action','seconds','untilEnd') if k in plan})

    def decide(self,now,clock=time.time):
        return self._drive('invited',now,0,clock)

    def tick(self,now,elapsed,clock=time.time):
        return self._drive('tick',now,elapsed,clock)

    def serve(self,gate,stop):
        self._drive('serve',time.time(),0,time.time,gate,stop)

    def _drive(self,mode,now,elapsed,clock,gate=None,stop=None):
        j=self.journal
        previous=time.monotonic()
        edit=rid=observation=answer=offered=None

        def effect(name,args):
            nonlocal previous,now,elapsed,edit,rid,observation,answer,offered
            if name=='frame':
                if stop or self.pause:return None
                if gate:
                    now=clock()
                    elapsed=time.monotonic()-previous
                if mode!='invited':
                    self._advance(now,elapsed)
                job=self.dwelling['current']
                return dict(now=now,next=self.next,prevent=self.prevent,errors=self.errors,
                            occupiedUntil=job['end'] if job else None)
            if name=='wait':
                previous=time.monotonic()
                if not stop:self.wait_for_events(gate,stop)
                return not stop
            if name=='idle':
                self.emit(now)
                return
            if name=='begin':
                edit=observation=answer=offered=None
                j.safe(j.begin,self,now,'invitation' if self.invited else None)
                rid=self.energy.hold(now)
                if rid is None:return dict(now=now,error='budget_limit',renew=midnight(now))
                self.last_call=int(now);self.pause='在想下一件事'
                self.persist();self.emit(now)
                return
            if name=='finish':
                self.next=args['next'];self.errors=args['errors'];self.fault=args['fault']
                result=args['stage']
                if result!='ok':
                    self.until=False
                    if result=='budget':self.notice='今日额度预留不足，明天再想'
                    else:
                        self.outcome='deferred'
                        if result=='blocked':
                            self.prevent=True;self.notice='用量超出预留，已暂停自主请求'
                        elif not self.notice or self.fault!='action':
                            self.notice='自主决定暂时不可用，保留上次位置'
                self.pause=''
                self.persist()
                done=clock()
                j.safe(j.finish,self,done,result,edit)
                self.emit(done)
                answer=observation=offered=None
                return
            if name=='choose':
                self.fault='transport'
                observation=self.question(now)
                self.pulse.discard(now)
                reflection.offer(self,observation,now)
                offered=frozenset(observation["onMind"])
                j.safe(j.offered,self,observation)
                # Existing paid decisions only. Do not add an event, wakeup,
                # attention opportunity, action, or raw archive to the projection.
                c=self.contact
                bank=dict(now=int(now),graph=self.associations)
                if (c.sky and c.enabled and c.visitor and observation.get('contact') in ('near','beside')
                    and c.place==self.habitat['at'] and 0<=now-c.sampled<9 and c.until>now
                    and (self.dwelling['current'] or {}).get('id')!='sleep'):
                    bank['sky']=c.sky
                observation['associationBook']=bank
                course.attach(self,observation,now,j.key,True)
                if self.invited and self.opening and observation.get('courseFrame',{}).get('opening'):
                    observation['contactRequest']={'source':'owner_invitation','via':'Ema',
                        'meaning':'Ema 转达了姐姐的邀请：她现在希望收到你亲自写的一句 QQ。不是群里的来信。你可以不发；如果也想和她说话，请用自己的话新写一句，选择 life.media 中可用的设备。不是课堂练习，决定发送时会真的发到绑定的私人群。只用普通文字和中文标点，不转述私下的谈话。'}
                answer=self.brain(eyes.offer(self,observation,now))
                observation.pop('associationBook',None)
                j.safe(j.context,answer)
                reason=answer.get('cause',answer.get('error'))
                self.fault=reason if isinstance(reason,str) and reason in FAULTS else 'usage'
                if not answer.get('usage'):raise ValueError('no counts')
                self.energy.settle(rid,answer['usage'])
                if answer.get('error'):raise ValueError('model')
                plan=answer.get('plan')
                self.fault='action'
                if type(plan) is not dict:raise ValueError('action')
                return self._selection(plan,clock())
            if name=='apply':
                self.fault='action'
                self.pause='正在翻看';at=int(clock())
                plan=answer.get('plan')
                if type(plan) is dict and 'publicLine' in plan:
                    line=public_line(observation,plan)
                    if line:plan['publicLine']=line
                    else:del plan['publicLine']
                if type(plan) is dict and isinstance(plan.get('note'),str) and reflection.copies(
                        plan['note'],[m['feeling'] for m in self.retrospect['memories']]+[plan.get('review')]):
                    plan.pop('note')
                proposal=reflection.accept(self,observation,answer,j.key) if type(plan) is dict else None
                j.safe(j.selected,plan)
                edit,reading=self.run_plan(plan,at,offered=offered,interval=args)
                done=clock()
                self.contact.commit(self,observation,answer['plan'],done)
                eyes.resolve(self,observation,answer,done)
                audit=course.finish(self,observation,answer,plan,j,done,True)
                info=reflection.commit(self,proposal,edit,done,observation)
                if info:j.safe(j.reviewed,info)
                # Household work only becomes a source at finish/cancel, never on dispatch.
                if plan['action'] not in dwelling.IDS:
                    reflection.record(self,plan['action'],'applied',done,'life',j.key)
                # The graph is constructed by EMA, never taken from plan fields.
                # Publish only after usage, permissions and the actual decision succeeded.
                linked=answer.get('associationUpdate')
                if type(linked) is dict:
                    graph=linked.get('graph')
                    if (type(graph) is dict and graph.get('v')==1 and type(graph.get('links')) is list
                        and len(graph['links'])<=32 and type(graph.get('scope')) is str
                        and len(graph['scope'])==64 and len(raw(graph).encode())<=32768):
                        self.associations=graph
                        j.safe(j.associated,linked.get('audit'))
                job=self.dwelling['current']
                applied=dict(now=done,reading=reading)
                if job and job.get('key')==j.key and job['id']==plan['action']:
                    applied.update(duration=job['end']-job['start'],audit=audit)
                return applied
            raise ValueError('unknown effect')

        def port(name,args):
            try:return effect(name,args)
            except Exception as err:
                if name not in ('choose','apply'):raise
                return dict(now=clock(),error=self.fault or 'transport',blocked=isinstance(err,RuntimeError))
        call(mode,{},port)

    def attention_decision(self,q):
        # An E / arrival judgment is not a stop-the-world operation. No
        # speculative second decision. Pump only time already authorised.
        if not self.pump_calls or not (self.dwelling['current'] or self.activity=='reading'):
            return self.brain(q)
        from concurrent.futures import ThreadPoolExecutor,wait
        import copy
        previous=last_emit=time.monotonic()
        with ThreadPoolExecutor(max_workers=1,thread_name_prefix='hd0-observe') as worker:
            job=worker.submit(self.brain,copy.deepcopy(q))
            while not wait([job],timeout=.2).done:
                t=time.monotonic()
                dt=t-previous
                self.pumped+=dt
                previous=t
                now=time.time()
                changed=self.advance_world(now,dt)
                if changed or t-last_emit>=1:
                    self.emit(now)
                    last_emit=t
            return job.result()

    def advance_world(self,now,elapsed):
        changed=dwelling.finish(self,now)
        r=self.r
        if self.activity=='reading' and not r.end:
            left=min(3,max(0,elapsed));old=r.line
            while left>.0001:r.follow(min(left,.2));left-=.2
            if r.end:
                self.event(now,f'视线停在第 {r.cursor["number"]} 页末')
                reflection.record(self,'read','page_end' if r.can_next else 'last_line',now,'life')
                if self.until:
                    self.next=call('page-end',dict(now=now,next=self.next,last=self.last_call))
                    self.until=False
            if old!=r.line or r.end:
                self.persist()
                changed=True
        return changed

    def _advance(self,now,elapsed):
        self.journal.prune(now)
        self.contact.available(self,now)
        elapsed,self.pumped=max(0.,elapsed-self.pumped),0.
        self.advance_world(now,elapsed)
        self.pulse.poll(self,now)
        course.dispatch(self,now)
    def wait_for_events(self,gate,stop):
        pending=self.dwelling['current']
        if self.pendingLine:
            # Progress an already chosen device path; no model call or new alarm.
            gate.wait(1)
        elif pending:
            timeout=min(4,max(.1,pending['end']-time.time()))
            if pending['id']=='sleep':
                # Poll the tiny local receipt, not the model or QQ. No
                # extra saves, decisions or changes to wake-up schedule.
                until=time.monotonic()+timeout
                while time.monotonic()<until and not stop:
                    gate.wait(min(.35,max(0,until-time.monotonic())))
                    if (pending is not self.dwelling['current'] or
                            continuity.response(self,int(time.time()*1000))!=self.glance):
                        break
            else:gate.wait(timeout)
        else:
            cap=1 if self.activity=='reading' and not self.r.end else 8
            gate.wait(max(.1,call('wait',dict(now=time.time(),next=self.next,prevent=self.prevent,heartbeat=cap))))

    def close(self):
        self.pulse.close(self,time.time())
        self.persist();self.r.mark();self.energy.close()

def main():
    from identity import INSTALLED, STATE
    from keeper import run_owner
    from owner import Gate
    from private_route import bound_channel
    if not INSTALLED or not (BASE/'life/plan.mjs').is_file():
        raise SystemExit('Life requires an installed actor and decision adapter')
    home=Path(os.environ['LIFE_HOME'])
    if home.resolve() != (Path.home()/STATE).resolve():
        raise SystemExit('Life state does not belong to this actor')
    run_owner(home,Life,Gate,bound_channel)

if __name__=='__main__':main()
