"""Dedicated owner's optional delivery adapter. No raw route or payload on disk."""
from pathlib import Path
import os,subprocess,json,time,sqlite3,re
from contextlib import closing
from identity import STATE,ACTOR,PERSONA

def bound_channel(home):
    folder=Path(__file__).resolve().parent
    grant=folder/'outside-grant.json'
    if not grant.is_file() or grant.is_symlink() or home.resolve()!=Path.home()/STATE:return None
    try:
        spec=json.loads(grant.read_bytes())
        if spec['actor']!=ACTOR or not re.fullmatch('[a-f0-9]{64}',spec['pin']):return None
    except Exception:return None
    def open_world():
        if not grant.is_file() or grant.is_symlink() or json.loads(grant.read_bytes())!=spec:return False
        p=subprocess.run(['node','--no-warnings',str(folder/'private-route.mjs'),'check'],
            stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5)
        return p.returncode==0 and p.stdout.strip()==b'locked'
    def send(text,stamp,invitation,proof):
        if not grant.is_file() or grant.is_symlink() or json.loads(grant.read_bytes())!=spec:return False
        now=int(time.time())
        if not 0<=now-stamp<30 or not 9<=((now//3600+8)%24)<22:return False
        # A conversation on the old channel wins over a leisure impulse.
        f=(Path.home()/PERSONA).parents[1]/'worlds/qqbot-world.sqlite'
        if not f.is_file() or f.is_symlink():return False
        with closing(sqlite3.connect(f.as_uri()+'?mode=ro',uri=True,timeout=.25)) as c:
            recent=c.execute("SELECT max(created_at) FROM messages WHERE channel_id LIKE 'qqbot:group:%'").fetchone()[0]
            if recent and now-recent/1000<3600:return False
        p=subprocess.run(['node','--no-warnings',str(folder/'private-route.mjs'),'once'],
            input=json.dumps(dict(text=text,stamp=stamp,invitation=invitation,proof=proof)).encode(),stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,timeout=9)
        return p.returncode==0 and p.stdout.strip()==b'confirmed'
    send.open=open_world
    return send
