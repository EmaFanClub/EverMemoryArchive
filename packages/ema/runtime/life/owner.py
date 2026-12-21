from identity import STATE, PERSONA, ACTOR
"""Dedicated resident host: one local request/ack on the single writer thread.
No network listener. Calls, enabled visits and verified changes in an opted-in shared scene may open a judgment. No path, account, actor or command in requests.
"""
from pathlib import Path
import json, os, socket, select, stat, sys, time

import eyes
NAME='books.sock'

def bounded(data):
    req=json.loads(data)
    if len(data)>512 and not (isinstance(req,dict) and req.get('op')=='eye'):raise ValueError()
    return req

def line(sock,limit=512):
    buf=b''
    while len(buf)<limit:
        data=sock.recv(limit-len(buf))
        if not data:break
        buf+=data
        if buf.endswith(b'\n'):return buf[:-1]
    raise ValueError('bad-request')


def private_world(l, req, now):
    # Not exposed by --attention. Both ends re-check the installation grant,
    # including on the return trip after the model has chosen. No user text.
    from identity import INSTALLED
    import continuity
    import home_state
    from world_state import reject
    if not INSTALLED:
        return reject('unbound')
    bound = continuity.projection(l.home, Path.home())
    if not bound or req.get('key') != bound[0].parent.name or req.get('source') != bound[1]['source']:
        return reject('unbound')
    args = set(req) - {'op','key','source'}
    if req.get('op') == 'world.device' and args == {'session'}:
        import device_session
        data=req['session']
        if type(data) is not dict or not device_session.permitted(bound,data,int(now*1000)):
            return reject('unbound')
        return device_session.handle(l,data,now)
    if req.get('op') == 'world.view' and not args:
        return dict(ok=True, frame=home_state.observe(l,now))
    if req.get('op') == 'world.choose' and args == {'selection'}:
        return home_state.act(l,req['selection'],now)
    return reject('invalid')


def operator_offer(l,req,now):
    # Not in the room protocol. The operator must also have created a fresh,
    # single-use 0600 capability in the resident's private state directory.
    from identity import INSTALLED
    from continuity import owned
    import secrets
    no=dict(ok=False,reason='unbound')
    invited=req.get('op')=='operator.invitation'
    if not invited and req.get('op')!='operator.opportunity':return no
    path=l.home/('invitation.once' if invited else 'opportunity.once')
    if (not INSTALLED or set(req)!={'op','nonce'} or not isinstance(req['nonce'],str)
        or len(req['nonce'])!=64 or not req['nonce'].isascii()):return no
    try:
        if not owned(path) or not 0<=now-path.stat().st_mtime<15:return no
        parts=path.read_bytes().splitlines()
        if len(parts)!=2 or not secrets.compare_digest(parts[0],req['nonce'].encode()):return no
        if len(parts[1])>12 or not parts[1].isdigit():return no
        confirmed=int(parts[1])
        path.unlink()
    except OSError:return no
    return with_departure(l,now,confirmed,invited=invited)


def with_departure(l,now,confirmed,*,invited=False):
    # An authorized owner can attest their own recent exit once. A live
    # visitor, a later visit or an actual newer departure takes precedence.
    if ((invited and not confirmed) or l.contact.client or confirmed and (not 300<=now-confirmed<1800 or
        max(l.last_visit,l.last_attention,getattr(l,'lastPresence',0))>=confirmed)):
        return dict(ok=False,reason='presence')
    l.onceAway=confirmed
    try:
        return l.answer_invitation(now) if invited else l.offer_once(now)
    finally:
        if not l.pendingLine:l.onceAway=0


class Gate:
    """Used only with the existing exclusive writer lock."""
    def __init__(self,home,life):
        self.life=life
        self.path=Path(home)/NAME
        self.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        if self.path.exists() or self.path.is_symlink():
            st=self.path.lstat()
            if not stat.S_ISSOCK(st.st_mode) or st.st_uid!=os.getuid():
                raise RuntimeError('unsafe existing path')
            self.path.unlink()
        self.sock.bind(str(self.path))
        self.path.chmod(0o600)
        self.sock.listen(3)

    def wait(self,timeout):
        if not select.select([self.sock],[],[],timeout)[0]:
            return
        conn,_=self.sock.accept()
        with conn:
            conn.settimeout(.55)
            try:
                # A client that timed out while the model was busy never sent a move.
                conn.sendall(b'book-v1\n')
                req=bounded(line(conn,192000))
                if isinstance(req,dict) and 'op' in req:
                    if req['op'] in ('world.view','world.choose','world.device'):
                        reply=private_world(self.life,req,time.time())
                    elif req['op'] in ('operator.opportunity','operator.invitation'):
                        reply=operator_offer(self.life,req,time.time())
                    elif req['op']=='eye':
                        reply=eyes.deliver(self.life,req,time.time())
                    else:
                        reply=self.life.signal(req,time.time())
                        if reply.get('ok') and req['op'] in ('near','visit','call'):
                            view=eyes.public(self.life,req.get('client'),time.time())
                            if view:reply['eyes']=view
                else:
                    layout=self.life.move_book(req,time.time())
                    reply=dict(ok=True,layout=layout)
            except ValueError as err:
                tag=str(err)
                reply=dict(ok=False,reason=tag if tag in ('full','covered','moved','surface','stale','busy') else 'invalid')
            except OSError:
                return
            try:conn.sendall(json.dumps(reply).encode()+b'\n')
            except OSError:pass

    def close(self):
        self.sock.close()
        self.path.unlink(missing_ok=True)


def request(home,payload,*,attention=False):
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as sock:
        sock.settimeout(2)
        sock.connect(str(Path(home)/NAME))
        if line(sock)!=b'book-v1':raise ValueError('not ready')
        if attention:sock.settimeout(55)
        sock.sendall(payload+b'\n')
        return json.loads(line(sock,2048 if attention else 512))


def channel(home):
    # One bounded line in, one receipt out. No action on connection or EOF.
    while True:
        line_in=sys.stdin.buffer.readline(192000)
        if not line_in or len(line_in)>191999 or not line_in.endswith(b'\n'):return
        try:
            packet=bounded(line_in)
            if type(packet) is not dict or packet.get('op') not in ('eye','call','visit','near','gone','shown','spoken','seated','house','serve','outcome'):
                raise ValueError()
            result=request(home,line_in.rstrip(),attention=True)
        except (ValueError,OSError):
            result=dict(ok=False,reason='unconfirmed')
        print(json.dumps(result,separators=(',',':')),flush=True)

if __name__=='__main__':
    if sys.argv[1:]==['--attention']:
        channel(Path.home()/STATE)
        sys.exit(0)
    try:
        data=sys.stdin.buffer.read(513).strip()
        if len(data)>512 or b'\n' in data:raise ValueError('invalid')
        out=request(Path.home()/STATE,data)
    except (OSError,ValueError):
        out=dict(ok=False,reason='unconfirmed')
    print(json.dumps(out,separators=(',',':')))
