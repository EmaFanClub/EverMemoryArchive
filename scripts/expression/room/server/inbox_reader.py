"""Private, actor-bound Inspector bridge. Source is a fixed local program;
stdin may only select a numeric page or one response preference. No actor RPC.
"""
import sys, os, json, sqlite3, time, stat, tempfile
from pathlib import Path
from contextlib import closing

MODES=('prompt','balanced','arrival')
BASIS=('direct','reply','owner','contact','ordinary')
STAGES=('queued','batched','session','submitted','returned','posted','done','failed','changed','unrouted','observed','included','contextReturned','contextFailed')
TIMES=('queued','batched','session','submitted','returned','posted','closed')
LIMIT=20


def safe(f):
    s=f.lstat()
    return (stat.S_ISREG(s.st_mode) and s.st_nlink==1 and not s.st_mode&0o077 and
            s.st_uid==os.getuid() and f.resolve()==f)


def report(directory,request,now):
    if type(request) is not dict:raise ValueError()
    before=request.get('before',0)
    if type(before) is not int or not 0<=before<2**53:raise ValueError()
    mode=directory/'inbox-mode.json'
    if mode.is_symlink() or (mode.exists() and not safe(mode)):raise ValueError()
    if set(request)=={'mode'} and request['mode'] in MODES:
        with tempfile.NamedTemporaryFile(dir=directory,delete=False) as tmp:
            tmp.write(json.dumps(request).encode())
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp.name,mode)
    elif set(request)!={'before'}:raise ValueError()
    selected='prompt'
    if mode.is_file() and mode.stat().st_size<=64:
        value=json.loads(mode.read_bytes()).get('mode')
        if value in MODES:selected=value
    rows=[]
    f=directory/'inbox.sqlite'
    if f.is_symlink():raise ValueError()
    if f.is_file():
        if not safe(f):raise ValueError()
        with closing(sqlite3.connect(f.as_uri()+'?mode=ro',uri=True,timeout=.3)) as db:
            db.row_factory=sqlite3.Row
            extra=',phone' if any(r['name']=='phone' for r in db.execute('PRAGMA table_info(inbox)')) else ''
            sql=('SELECT rowid AS n,mode,basis,stage,size,attempts,'+','.join(TIMES)+extra+
                 ' FROM inbox WHERE queued>? AND rowid<? ORDER BY rowid DESC LIMIT ?')
            for row in db.execute(sql,(now-30*86400000,before or 2**53-1,LIMIT+1)):
                if row['mode'] not in MODES or row['basis'] not in BASIS or row['stage'] not in STAGES:raise ValueError()
                if any(type(row[k]) is not int for k in ('n','attempts','queued')):raise ValueError()
                if any(row[k] is not None and type(row[k]) is not int for k in (*TIMES,'size')):raise ValueError()
                rows.append(dict(row))
    return dict(v=1,mode=selected,rows=rows[:LIMIT],more=len(rows)>LIMIT)


# Inspect only the current, already-bound pair. The child prints one enum;
# a missing database, permission or compatible host is not a closed window.
def passive(directory):
    import subprocess
    code=r"""
import {join,resolve} from 'node:path';
import {realpathSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
const h=process.env.HOME, parent=realpathSync(join(h,'.penguin/data/plugins/node_modules/@penguinharness/use-ema'));
const dist=file=>pathToFileURL(join(parent,'../ema/dist',file));
const {loadEmaGlobalConfig}=await import(dist('config.js'));
const {sharedRoute}=await import(dist('cognition/shared-moments.js'));
const {actorBinding}=await import(dist('cognition/actor-turn.js'));
const cfg=loadEmaGlobalConfig(join(h,'.penguin/data/projects/default_project/agents/system_agent/app/data/ema/config.toml'));
const bound=JSON.parse(readFileSync('shared-access.json','utf8'));
const actor=bound.actor,q=cfg.world.qqbot,t=cfg.activities.personas[actor],ch=t.channelId;
const b=actorBinding(join(cfg.personasDir,actor),'default_project','studio:chat');
if(!b||b.privateDir!==process.cwd()||bound.key!==b.key||bound.source!==b.source||bound.space!==b.space||
   bound.project!==b.project||bound.v!==1||!q?.appId||q.defaultPersona!==actor||cfg.world.bindings.qqbot!==actor||
   t.world!=='qqbot'||t.allowRouteDrift!==false||!ch.startsWith('qqbot:group:'))throw Error();
const g=q.observerGroups,links=q.observerGroupMap;
const users=Object.entries(q.observerUserMap??{}).filter(([,v])=>String(v)!==String(q.observerBotUserId));
if(users.length!==1||g.length!==1||Object.keys(links).length!==1||String(links[ch]??links[ch.slice(12)])!==String(g[0]))throw Error();
const [[u,v]]=users;
if(bound.route!==sharedRoute({world:'qqbot',channel:ch,account:JSON.stringify([String(q.appId),String(g[0])]),people:[u,'obs:'+v]}))throw Error();
const f=resolve(cfg.world.dataDir,'qqbot-world.sqlite');
if(f!==realpathSync(f)||f!==resolve(b.directory,'../../worlds/qqbot-world.sqlite'))throw Error();
const db=new DatabaseSync(f,{readOnly:true});
try{
 const row=db.prepare('SELECT 1 FROM reply_windows WHERE channel_id=? AND expires_at>? AND next_seq<=max_seq LIMIT 1').get(ch,Date.now());
 process.stdout.write(row?'open':'closed');
}finally{db.close();}
"""
    try:
        if not safe(directory/'shared-access.json'):return 'unknown'
        proc=subprocess.run(['node','--no-warnings','--input-type=module','-e',code],
            cwd=directory,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=3)
        if proc.returncode==0 and proc.stdout in (b'open',b'closed'):return proc.stdout.decode()
    except Exception:pass
    return 'unknown'


if __name__=='__main__':
    try:
        sys.path.insert(0,'life')
        from identity import STATE
        from continuity import projection
        root=Path.home()
        bound=projection(root/STATE,root)
        if not bound:raise ValueError()
        body=json.loads(sys.stdin.buffer.read(72))
        data=report(bound[0].parent,body,int(time.time()*1000))
        data['passive']=passive(bound[0].parent)
        print(json.dumps(data,separators=(',',':')))
    except Exception:
        print('{"unavailable":true}')
