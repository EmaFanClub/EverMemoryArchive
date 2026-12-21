from identity import STATE, PERSONA, ACTOR
"""Local, independent transcript of typed transitions, never a source of decisions."""
from pathlib import Path
from contextlib import closing
import json, sys, sqlite3, time

from dwelling import IDS
NAME='trajectory.sqlite'
TTL=30*86400
PAGE=10
PLACES=('desk','table','night','shelf','bed','sofaInner','sofaWindow')
ACTIONS=('move','take','put','reader','read','next','lower','moveVase','rest','shelf','bili','open','later','attention')+IDS
# Local wire v2, bit order pinned to hd0Local in EMA. No free-form values.
LOCAL=('sofa','bed','desk','stand','curtain_open','curtain_close','curtain_auto','lamp_dim','lamp_bright','lamp_off',
       *(action+'_'+pot for pot in ('living','balcony','desk','shelf') for action in ('check','water','wipe')))
CLOSE=('hug','pat','kiss')
ZONES=('shelf' ,'table','night','tray','sofa')
FAULTS=('setup','stream','format','auth','quota','rate','upstream','request','timeout','connection','usage','action','transport')
ACTIVITY=('reading','resting','browsing')


def one(x,values):
    return x if type(x) is str and x in values else None


def number(x,top=2**53-1):
    return x if type(x) is int and 0<=x<=top else None


def book(x):
    return number(x,10)


def location(l):
    h=l.habitat
    return dict(at=one(h['at'],PLACES),hand=book(h['hand']),revision=number(h['revision']),
                activity=one(l.activity,ACTIVITY),page=number(l.r.cursor['number']) if l.activity=='reading' else None)


def sense(q):
    # Snapshot the exact offered objects *before* the adapter. Never query the global layout.
    h=q['habitat']
    seen=[dict(book=book(v.get('id')),zone=one(v.get('zone'),ZONES),take=v.get('canTake') is True)
          for v in h.get('near',[])[:11]]
    changes=[dict(kind=one(v.get('kind'),('missing','familiar','added','shifted','reordered')),
                  book=book(v.get('id')),zone=one(v.get('zone'),ZONES)) for v in h.get('changes',[])[:28]]
    pos=q.get('position') or [None,None]
    from habitat import CATALOG_KEY
    return dict(**({'catalog':CATALOG_KEY} if CATALOG_KEY else {}),
                contact=one(q.get('contact'),('near','beside','voice','arrival','room')),at=one(h.get('at'),PLACES),hand=book(h.get('hand')),near=seen,changes=changes,
                **({'ambient':[dict(object=v['object'],count=v['count'],**({'via':[k for k in ('delivery','concern','experience') if k in v['via']]} if v.get('via') else {})) for v in q['nearbyChanges'][:4]
                    if v.get('object') in ('tea','lamp','curtain','dishes','rack','cooler',
                        'plant.living','plant.shelf','plant.balcony','plant.desk') and number(v.get('count'),15)]}
                    if q.get('nearbyChanges') else {}),
                actions=[i for i in q['allowed'][:64] if one(i,ACTIONS)],
                skills=[x for x in LOCAL+CLOSE if x in (q.get('nearbySkills') or []) or x in (q.get('touches') or [])],
                items=len(q.get('items',[])),
                lines=len(q.get('lines',[])),previous=bool(q.get('previous')),
                page=number(pos[0]),row=number(pos[1]))


def recall(row):
    return dict(kind='wish' if 'wish' in row else one(row.get('paused'),('desk','reading')),
                book=book(row.get('book')),at=one(row.get('place'),PLACES),
                page=number(row.get('page')),row=number(row.get('row')),follow=None)


def choice(p):
    if type(p) is not dict:return None
    a=one(p.get('action'),ACTIONS)
    return dict(action=a,**({'skill':p['skill']} if one(p.get('skill'),LOCAL) else {}),**({'touch':p['touch']} if one(p.get('touch'),('hug','pat','kiss')) else {}),**({'wantsSpeech':True} if p.get('publicLine') else {}),focus=one(p.get('focus'),('stay','listen','glance')),to=one(p.get('to'),PLACES),book=book(p.get('index')) if a in ('take','lower') else None,
                item=number(p.get('index'),4) if a=='open' else None,
                seconds=number(p.get('seconds'),43200),untilEnd=p.get('untilEnd') is True)


class Journal:
    """One attempt may have several durable phases, but only one timeline row.

    The host owns writer.lock. No open connection or journal flush on every heartbeat.
    Failed observation must never alter the agent, its reservation or its schedule.
    """
    def __init__(self,home,now):
        self.file=Path(home)/NAME
        self.key=None
        self.expire=0
        self.safe(self.setup,int(now))

    def safe(self,fn,*args):
        try:return fn(*args)
        except Exception as e:
            print('trajectory unavailable',type(e).__name__,file=sys.stderr,flush=True)
            return None

    def connect(self):
        if self.file.is_symlink():raise OSError()
        return sqlite3.connect(self.file,timeout=.2)

    def setup(self,now):
        with closing(self.connect()) as db, db:
            self.file.chmod(0o600)
            db.execute('PRAGMA secure_delete=ON')
            db.execute('CREATE TABLE IF NOT EXISTS rounds(id INTEGER PRIMARY KEY AUTOINCREMENT,started INTEGER NOT NULL,status TEXT NOT NULL,packet TEXT NOT NULL)')
            db.execute('CREATE INDEX IF NOT EXISTS cutoff ON rounds(started)')
            db.execute("UPDATE rounds SET status='interrupted' WHERE status='running'")
            db.execute('DELETE FROM rounds WHERE started<=?',(now-TTL,))
        self.expire=now+60

    def prune(self,now):
        if now<self.expire:return
        self.expire=int(now)+60
        self.safe(self.clean,int(now))

    def clean(self,now):
        with closing(self.connect()) as db,db:
            db.execute('PRAGMA secure_delete=ON')
            db.execute('DELETE FROM rounds WHERE started<=?',(now-TTL,))

    def result(self,job):
        # Same journal row, even if the observer was disconnected at finish.
        with closing(self.connect()) as db,db:
            row=db.execute("SELECT packet FROM rounds WHERE id=? AND status='ok'",(job['key'],)).fetchone()
            if not row:return
            d=json.loads(row[0])
            lease=d.get('execution')
            if not lease or lease['stage']!='started' or lease['start']!=job['start'] or lease['action']!=job['id']:return
            lease.update(stage=job['status'],at=job['at'])
            db.execute("UPDATE rounds SET packet=? WHERE id=?",(json.dumps(d,separators=(',',':')),job['key']))

    def shown(self,key,now,field='shown'):
        # Only the still-active local presentation can acknowledge this record.
        with closing(self.connect()) as db, db:
            row=db.execute("SELECT packet FROM rounds WHERE id=? AND status='ok' AND started>?",(key,int(now)-TTL)).fetchone()
            if not row:return False
            d=json.loads(row[0])
            if field not in ('shown','displayed') or d.get(field):return False
            plan=d.get('plan') or {}
            if field=='shown' and plan.get('focus') not in ('glance','listen'):return False
            if field=='displayed' and not plan.get('wantsSpeech'):return False
            d[field]=int(now)
            db.execute('UPDATE rounds SET packet=? WHERE id=?',(json.dumps(d,separators=(',',':')),key))
        return True

    def begin(self,l,now,source=None):
        self.key=None
        self.refs=[]
        reader=getattr(l, 'r', None)
        self._book=getattr(reader, 'book', None)
        self._spread=getattr(reader, 'spread', None)
        self.data=dict(step='reserve',trigger=source or ('retry' if l.errors else 'timer'),due=int(now if source else l.next),
                       before=location(l),sense=None,recall=[],plan=None,after=None,reason=None,
                       end=None,next=None)
        with closing(self.connect()) as db,db:
            self.key=db.execute("INSERT INTO rounds(started,status,packet) VALUES(?,'running',?)",
                                (int(now),json.dumps(self.data,separators=(',',':')))).lastrowid

    def checkpoint(self,step,status='running'):
        self.data['step']=step
        if self.key is None:return
        with closing(self.connect()) as db,db:
            db.execute("UPDATE rounds SET status=?,packet=? WHERE id=? AND status='running'",
                       (status,json.dumps(self.data,separators=(',',':')),self.key))

    def context(self,answer):
        # Only types in the final transport after trimming, not prompt contents.
        included=answer.get('included')
        if self.data and type(included) is list:
            self.data['included']=[k for k in ('dialogue','activity','reflection','displayed','scene','shared','together','continuous')
                                   if k in included]
            if 'shared' in self.data['included'] and isinstance(answer.get('shared'),list):
                shared=[]
                for row in answer['shared'][:3]:
                    if not isinstance(row,dict):continue
                    state=one(row.get('state'),('offered','accepted','deferred','unclear','declined','withdrawn'))
                    period=one(row.get('period'),('past','before','during'))
                    ref=row.get('ref')
                    if state and period and type(ref) is int and 0<ref<2**48:
                        shared.append(dict(ref=ref,state=state,period=period))
                if shared:self.data['shared']=shared

    def offered(self,l,q):
        self.data['sense']=sense(q)
        for key,row in list(q['onMind'].items())[:5]:
            self.data['recall'].append(recall(row))
            # Only in RAM for testing continuity of an interrupted edition.
            self.refs.append((key,l.lingering.get(key,{}).get('edition')))
        self.checkpoint('model')

    def course(self,a,company,extra):
        if not self.data:return
        d=dict(change=one(a.get('change'),('none','wait','offered','formed','replaced','attempt','dropped','unavailable')),
               company=one(company,('unknown','away','occupied','near','present')),opening=extra is True)
        for k in ('source','ref','duration','delay'):
            if number(a.get(k)):d[k]=a[k]
        if one(a.get('goal'),('formed','dropped','chosen','possible','blocked')):d['goal']=a['goal']
        if one(a.get('channel'),('outside','voice','motion')):d['channel']=a['channel']
        media=('phone','computer')
        if type(a.get('media')) is list:
            d['media']=[k for k in media if k in a['media']]
        path=a.get('medium')
        if (d.get('channel')=='outside' and type(path) is dict and path.get('via') in d.get('media',[])
            and one(path.get('attention'),('foreground','alongside')) and number(path.get('started'))):
            d['medium']=dict(via=path['via'],started=path['started'],travel=path.get('travel') is True,attention=path['attention'])
        if d['change'] and d['company']:self.data['course']=d

    def access(self,key,trace,l):
        with closing(self.connect()) as db,db:
            row=db.execute("SELECT packet FROM rounds WHERE id=? AND status='ok'",(key,)).fetchone()
            if not row:return
            packet=json.loads(row[0])
            d=packet.get('course') or {}
            m=d.get('medium')
            if not m or 'delivery' in d or any(m[k]!=trace.get(k) for k in ('started','via')):return
            previous=m['started']
            for k in ('taken','opened'):
                stamp=number(trace.get(k))
                if not stamp or stamp<=previous or stamp>=m['started']+30:break
                if k in m and m[k]!=stamp:return
                m[k]=previous=stamp
            if m.get("taken"):
                # Device travel is a later effect, not the end of the original decision.
                packet.setdefault('atCommit', packet['after'])
                packet["after"]=location(l)
            db.execute("UPDATE rounds SET packet=? WHERE id=?",(json.dumps(packet,separators=(',',':')),key))

    def delivery(self,key,status,at):
        with closing(self.connect()) as db,db:
            row=db.execute("SELECT packet FROM rounds WHERE id=? AND status='ok'",(key,)).fetchone()
            if not row:return
            msg=json.loads(row[0])
            d=msg.get('course') or {}
            if d.get('channel')!='outside' or 'delivery' in d or status not in ('cancelled','uncertain','sent'):return
            d['delivery']=status
            if number(at):d['reported']=at
            db.execute("UPDATE rounds SET packet=? WHERE id=?",(json.dumps(msg,separators=(',',':')),key))

    def associated(self,a):
        # Only anonymous link ids and source families, no concepts or weather data.
        if not self.data or type(a) is not dict:return
        kinds=('weather','person','object','memory')
        def clip(v):
            return [k for k in kinds if k in v] if type(v) is list else []
        act=one(a.get('change'),('created','forgotten','kept','none','ignored'))
        if not act:return
        rows=[]
        for x in (a.get('recalled') or [])[:2]:
            if type(x) is dict and number(x.get('id')) and type(x.get('depth')) is int and x['depth'] in (1,2):
                rows.append(dict(id=x['id'],depth=x['depth'],via=clip(x.get('via'))))
        if not rows and act=='none':return
        self.data['weave']=dict(change=act,id=number(a.get('id')),kinds=clip(a.get('kinds')),recalled=rows)

    def reviewed(self,metadata):
        self.data['review']=metadata

    def selected(self,p):
        self.data['plan']=choice(p)
        self.checkpoint('execute')

    def finish(self,l,now,status,edit=None):
        if self.key is None:return
        d=self.data
        d.update(end=int(now),after=location(l),next=None if l.prevent else int(l.next),
                 reason=one(l.fault,FAULTS) if status in ('blocked','deferred','failed') else None)
        if status=='ok':
            if (d.get('plan') or {}).get('action') == 'next' and self._book is not None:
                # An open spread can turn from either page. Keep only a boolean;
                # neither the book nor its content belongs in the receipt.
                d['advancedSpread'] = (type(self._spread) is int and self._book is l.r.book
                                       and l.r.spread == self._spread + 2)
            job=getattr(l,'dwelling',{}).get('current')
            if job and job['key']==self.key:
                d['execution']=dict(action=job['id'],start=job['start'],until=job['end'],stage='started')
            for row,(key,edition) in zip(d['recall'],self.refs):
                if d.get('trigger') in ('visit','call','ambient'):continue
                if edit and key==edit[0]:
                    row['follow']='changed' if edit[1] is not None else 'released'
                elif row['kind']=='reading' and l.activity=='reading' and edition==l.r.book.edition:
                    row['follow']='resumed'
                elif row['kind']=='desk' and l.activity=='browsing':
                    row['follow']='resumed'
                elif row['kind']!='wish':
                    row['follow']='not_resumed'
                else:
                    row['follow']='no_link'
        self.checkpoint('done' if status=='ok' else d['step'],status)
        self.key=None
        self.refs=[]


def page(home,now,before=0):
    """Read without importing the resident, taking a lock or advancing any state."""
    if number(before) is None:raise ValueError('cursor')
    f=Path(home)/NAME
    if f.is_symlink() or not f.is_file():raise ValueError('not ready')
    with closing(sqlite3.connect(f.resolve().as_uri()+'?mode=ro',uri=True,timeout=.5)) as db:
        data=db.execute('SELECT id,started,status,packet FROM rounds WHERE started>? AND id<? ORDER BY id DESC LIMIT ?',
                        (int(now)-TTL,before or 2**53-1,PAGE+1)).fetchall()
    rows=[dict(json.loads(p),id=i,start=t,status=s) for i,t,s,p in data[:PAGE]]
    # Keep the v1 trigger vocabulary: peers with an exhaustive decoder would
    # otherwise discard a whole page. This never rewrites the source journal.
    for row in rows:
        if row.get("trigger")=="invitation":
            row.update(trigger="studio",origin="invitation")
    return dict(v=1,rows=rows,more=len(data)>PAGE)


if __name__=='__main__':
    # The pinned operator can supply a page boundary, never SQL, a path or an action.
    try:
        cursor=json.loads(sys.stdin.buffer.read(32))
        if cursor=='review':
            from review_store import archive
            result=archive(Path.home()/STATE,time.time())
        else:
            result=page(Path.home()/STATE,time.time(),cursor)
        print(json.dumps(result,ensure_ascii=cursor!='review',separators=(',',':')))
    except Exception:
        print('{"unavailable":true}')
