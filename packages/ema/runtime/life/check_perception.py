"""Independent copies. Neither the live save nor the public network is used."""
from pathlib import Path
import json, sys, tempfile,copy
from service import Life,read,raw
from check_habitat import forbidden

class Visit:
    def __init__(self,root):
        self.root=root
        self.now=1797573934
        self.l=Life(root,self.now,forbidden,forbidden)

    def act(self,a,**kw):
        self.now+=61
        self.l.run_plan(dict(action=a,seconds=180,revision=self.l.habitat['revision'],**kw),self.now)
        self.l.persist();self.l.emit(self.now)

    def f(self):return self.l.question(self.now)
    def changes(self):return self.f()['habitat']['changes']
    def move(self,dst,src='night',i=2):
        h=self.l.habitat
        packet=dict(revision=h['revision'],layout=h['layout'],book=i,source=src,dest=dst)
        self.l.move_book(packet,self.now)
        return packet

    def reboot(self):
        self.l.close()
        self.l=Life(self.root,self.now,forbidden,forbidden)

    def begin(self):
        self.act('move',to='shelf');self.act('take',index=2)
        self.act('read',to='bed')
        for _ in range(10):
            self.now+=1;self.l.tick(self.now,1)
        self.act('move',to='night');self.act('put')
        assert not self.changes()
        self.act('move',to='desk')

    def deny(self,packet):
        saved=raw([self.l.habitat,self.l.sight,self.l.history,self.l.lingering])
        try:self.l.move_book(packet,self.now)
        except ValueError:pass
        else:raise AssertionError('invalid movement allowed')
        assert raw([self.l.habitat,self.l.sight,self.l.history,self.l.lingering])==saved

def offline():
    samples=[]
    for dest in ('sofa','table','tray'):
        with tempfile.TemporaryDirectory() as t:
            v=Visit(Path(t));v.begin();l=v.l
            q=v.f()
            marks=copy.deepcopy(l.habitat['marks'])
            assert marks['2']['at']>0
            state=raw([l.next,l.history,l.outcome,l.sight,l.memo,l.lingering])
            cmd=v.move(dest)
            assert state==raw([l.next,l.history,l.outcome,l.sight,l.memo,l.lingering])
            assert q==v.f() and not v.changes() and marks==l.habitat['marks']
            v.deny(cmd)
            v.deny({**cmd,'layout':1,'source':dest,'book':True})
            v.deny({**cmd,'layout':1,'source':dest,'path':'extra'})
            v.reboot()
            assert q==v.f()
            v.act('move',to='night')
            assert [x['kind'] for x in v.changes()]==['missing'] and v.changes()[0]['id']==2
            assert not v.f()['habitat']['near'] and 'take' not in v.f()['allowed']
            samples.append(raw(v.f()))
            v.l.emit(v.now);v.reboot()
            assert raw(v.f())==samples[-1]
            assert not {'sight','changes','onMind'} & read(v.l.out).keys()
            assert 'changes' not in read(v.l.out)['habitat']
            v.act('rest')
            assert v.l.next==v.now+180 and v.l.habitat['at']=='night' and not v.changes()
            assert not any(x['kind']=='wish' for x in v.l.lingering.values())
            v.act('move',to='sofaInner')
            if dest=='sofa':
                assert v.changes()==[dict(kind='familiar',id=2,zone='sofa')]
                assert 'take' in v.f()['allowed']
                v.act('take',index=2)
                assert not v.changes() and v.l.r.cursor['a']==marks['2']['at']
                v.deny(dict(layout=1,revision=v.l.habitat['revision'],source='hand',book=2,dest='night'))
                v.act('put')
                assert not v.changes() and v.l.habitat['bins']['sofa']==[2]
            else:
                assert not v.changes() and not v.f()['habitat']['near']
            assert v.l.energy.meter(v.now)['calls']==0
            v.l.close()
    assert len(set(samples))==1
    print('three destinations: identical whole model input at empty nightstand; no hint while away, no search on rest; local recognition only')
    with tempfile.TemporaryDirectory() as t:
        v=Visit(Path(t));v.begin()
        v.move('sofa');v.move('night','sofa')
        v.act('move',to='night')
        assert not v.changes()
        v.move('sofa')
        v.l.brain=lambda q:dict(error='timeout')
        v.l.decide(v.now,lambda:v.now)
        assert v.changes()[0]['kind']=='missing'
        v.act('rest');assert not v.changes()
        v.move('night','sofa')
        assert v.changes()[0]['kind']=='familiar'
        v.deny(dict(layout=4,revision=v.l.habitat['revision'],source='table',dest='night',book=8))
        v.deny(dict(layout=4,revision=v.l.habitat['revision'],source='table',dest='sofa',book=10))
        v.l.close()
    print('returned before seeing -> no change; timeout retains observation; held, covered, full, stale and invalid commands rejected')


def gate_test():
    if sys.platform!='linux':return
    import owner,concurrent.futures as cf
    with tempfile.TemporaryDirectory() as t:
        v=Visit(Path(t));v.begin();gate=owner.Gate(v.root,v.l)
        before=v.f()
        try:
            packet=raw(dict(layout=0,revision=v.l.habitat['revision'],book=2,source='night',dest='sofa')).encode()
            with cf.ThreadPoolExecutor(max_workers=2) as ex:
                pending=[ex.submit(owner.request,v.root,packet) for _ in range(2)]
                gate.wait(3);gate.wait(3)
                results=[f.result() for f in pending]
            assert len([r for r in results if r.get('ok')])==1 and any(r.get('reason')=='stale' for r in results)
            assert before==v.f() and v.l.energy.meter(v.now)['calls']==0
            assert read(v.l.out)['habitat']['bins']['sofa']==[2]
        finally:gate.close();v.l.close()
    print('owner socket, duplicate visitors: exactly one accepted, no model call')

if __name__=='__main__':
    offline()
    gate_test()
