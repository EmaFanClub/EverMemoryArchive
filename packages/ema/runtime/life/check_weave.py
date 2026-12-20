"""Offline decision/transport, restart, revocation, journal and failed commit."""
import copy, json, sys
from check_adapter import check
from check_habitat import forbidden
from service import Life, raw
from trajectory import page


def scenario(home, ex, send, choose):
    t=ex.now
    l=ex.life
    root=home/'state'
    calls=[]
    def fake(q):
        calls.append(len(calls))
        answer=send(q)
        assert 'association' not in answer['plan']
        assert 'publicLine' not in answer['plan']
        return answer
    def near(n,ok=True,**options):
        packet=dict(op='near',revision=l.habitat['revision'],client='a'*36,
            visitor=dict(seat='away',activity='free'),cue='near',ambient=True)
        assert l.signal({**packet,**options},t+n)['ok'] is ok
    def reply(n,sky=False,recalled=0,**options):
        choose(dict(action='rest',mockCheck=dict(offered=True,sky=sky,recalled=recalled),**options))
        l.decide(t+n,lambda:t+n)
    try:
        l.brain=fake
        l.dwelling.update(cups=[150,0])
        l.lingering={'w7':dict(kind='wish',born=t-30,text='留意傍晚的变化')}
        near(0,False,sky='preview')
        near(0,False,sky='rain',ambient=False)
        near(0,sky='snow')
        assert not calls and not l.associations and 'associationBook' not in l.question(t)
        reply(1,True,association=dict(bind=['sky','peer','object:tea','wish:w7'],motif='悄悄庆祝'),
              publicLine='悄悄庆祝',focus='stay')
        assert not l.errors and l.next==t+181
        entry=copy.deepcopy(l.associations)
        assert len(entry['links'])==1 and entry['links'][0]['weight']==1
        assert entry['links'][0]['anchors']==['weather/snow','person/companion','object/tea','memory/w7']
        assert all(x not in raw(entry) for x in ['offline-private','留意傍晚的变化'])
        l.close()
        l=Life(root,t+181,fake,forbidden)
        assert l.associations==entry and l.contact.sky is None
        near(181,sky='rain')
        near(182) # local permission revoked: no new weather, valid earlier memory remains
        assert l.contact.sky is None
        reply(183,recalled=1,publicLine='悄悄庆祝',focus='stay')
        assert not l.errors and l.next==t+363 and len(calls)==2
        assert l.associations['links'][0]==dict(entry['links'][0],seen=t+183)
        batch=page(root,t+185)
        assert batch['rows'][1]['weave']['change']=='created'
        assert batch['rows'][0]['weave']['recalled'][0]['id']==1
        assert all(x not in raw(batch) for x in ['悄悄庆祝','留意傍晚的变化','offline-private','/snow','/companion','w7'])
        saved=copy.deepcopy(l.associations)
        near(355,sky='snow')
        reply(365,association=dict(bind=['sky','object:tea'],motif='候鸟归来'))
        assert not l.errors and l.associations==saved # expired sky not accepted
        assert page(root,t+366)['rows'][0]['weave']['change']=='ignored'
        near(550,sky='rain')
        reply(551,True,seconds=1,association=dict(bind=['sky','peer'],motif='消息到了'))
        assert l.errors==1 and l.associations==saved and len(calls)==4
        assert not page(root,t+552)['rows'][0].get('weave')
        return batch
    finally:
        l.close()


if __name__=='__main__':
    result=check(scenario)
    if '--fixture' in sys.argv:
        print('WEAVE '+json.dumps(result))
    else:
        print('PASS private schedule: 4 mock turns, 1 commit, restart + recall, no stale weather, no auto-learning or failed commit')
