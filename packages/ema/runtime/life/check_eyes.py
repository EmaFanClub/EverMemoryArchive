"""Offline privacy/authority checks. No provider, no contact events."""
from types import SimpleNamespace as NS
import base64,json
import eyes
from owner import bounded

def verify():
    prior=eyes.ENABLED
    try:
        c=NS(lens=True,client='a',cue='near',until=500,session=object(),place=1)
        l=NS(contact=c,habitat={'at':1},dwelling={'current':None})
        q={'contact':'near'}
        eyes.ENABLED=False
        assert eyes.offer(l,q,2) is q
        eyes.ENABLED=True
        def decide(t,x):
            f=eyes.offer(l,q,t)
            eyes.resolve(l,q,{'eyeChoice':x},t+1)
            return f
        decide(3,None)
        decide(5,{'action':'inspect','target':'chat'})
        assert not eyes.public(l,'a',7)
        choice={'action':'lookAt','target':'visitor'}
        decide(8,choice)
        assert not eyes.public(l,'b',9)
        first=eyes.public(l,'a',9)
        assert first['phase']=='chosen'
        assert eyes.offer(l,q,9) is q
        data=b'\xff\xd8\xff\xc0\x00\x11\x08\x02\x40\x03\x80\x03'+bytes(97560)+b'\xff\xd9'
        image=eyes.PREFIX+base64.b64encode(data).decode()
        marks=[dict(id='visitor',view='A',box=[0,150,610,975])]
        assert not eyes.valid_marks([dict(marks[0],view='C')],None)
        assert not eyes.valid_marks(marks+[dict(marks[0],view='D')],None)
        assert not eyes.valid_marks([dict(marks[0],text='x')],None)
        assert not eyes.valid_marks([dict(marks[0],box=[0,0,4,1001])],None)
        assert eyes.valid_marks(marks+[dict(marks[0],view='D')],'visitor')
        msg=dict(op='eye',client='a',id=first['id'],image=image,marks=marks)
        assert bounded(json.dumps(msg).encode())==msg
        try:bounded(json.dumps(dict(msg,op='near')).encode())
        except ValueError:pass
        else:raise AssertionError()
        for patch in [dict(client='b'),dict(id='other'),dict(image=image[:100]),dict(image=image*150),dict(chat='')]:
            assert not eyes.deliver(l,dict(msg,**patch),10)['ok']
        assert eyes.deliver(l,msg,10)['ok']
        assert not eyes.deliver(l,msg,11)['ok']
        assert all(k not in eyes.public(l,'a',11) for k in ('image','marks'))
        offer=eyes.offer(l,q,12)['eyeFrame']
        assert offer['marks']==marks and offer['image']==image and offer['focus'] is None
        assert 'image' not in c.eye and 'eyeFrame' not in q
        eyes.resolve(l,q,{'imageId':first['id'],'imageProof':'b'*64,'imageAccepted':True,'keepPhoto':True,'eyeChoice':dict(choice,focus='visitor')},13)
        second=eyes.public(l,'a',13)
        assert second['previous']=={'id':first['id'],'phase':'used','proof':'b'*64,'keepPhoto':True}
        assert second['focus']=='visitor' and 'keepPhoto' not in second
        assert eyes.deliver(l,dict(msg,id=second['id']),14)['ok']
        assert 'image' not in eyes.offer(l,q,134)['eyeFrame']
        assert c.eye['phase']=='expired'
        decide(155,choice)
        c.session=object()
        assert not eyes.public(l,'a',157)
        decide(166,choice)
        l.dwelling['current']={'id':'sleep'}
        assert not eyes.public(l,'a',168) and eyes.offer(l,q,168) is q
        l.dwelling['current']=None
        decide(172,choice)
        assert eyes.public(l,'a',194)['phase']=='expired'
        assert eyes.offer(l,q,501) is q
        from contact import Contact
        l.contact=c=Contact()
        l.habitat['revision']=1
        l.departed=0
        l.pause=l.prevent=False
        client='a'*36
        req=dict(op='near',lens='quad-v1',client=client,revision=1,cue='room',ambient=True)
        def beat(payload,now):
            assert c.signal(l,payload,now,lambda:now)['ok']
        beat(req,900)
        decide(900,choice)
        key=c.eye['id']
        assert eyes.deliver(l,dict(msg,client=client,id=key),903)['ok']
        beat(dict(op='near',lens='quad-v1',client=client,revision=1,cue='near'),904)
        assert eyes.offer(l,q,906)['eyeFrame']['image']==image
        assert eyes.public(l,client,906)['id']==key
        eyes.resolve(l,q,dict(imageAccepted=True,imageId=key,imageProof='b'*64,keepPhoto=True),906)
        assert eyes.public(l,client,906)['keepPhoto'] is True
        beat({k:v for k,v in req.items() if k!='lens'},907)
        assert eyes.offer(l,q,908) is q and c.eye is None
        beat(req,910)
        decide(911,choice)
        beat(dict(op='gone',client=client,revision=1),915)
        assert c.eye is None and not c.lens
    finally:eyes.ENABLED=prior

if __name__=='__main__':
    verify()
    print("PASS optional, actor scope, session, one shot, shape, expiry, sleep, no pixels in receipts")
