"""Isolated fixture; no actor request. Tests pre-existing material, not self tags."""
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import datetime,timezone
import json, sqlite3, sys
import review_store
from check_habitat import Example
from trajectory import page,NAME,TTL
from identity import ACTOR

def check(path):
    e=Example(path)
    for a,opts in [('move',dict(to='shelf')),('take',dict(index=0)),('read',dict(to='bed'))]:
        e.step(a,**opts)
    l=e.life
    e.now+=60
    mark=(l.next,l.habitat.copy(),l.energy.meter(e.now),l.store.read_bytes())
    record=review_store.archive(path,e.now)
    assert [x['action'] for x in record['rows']]==['move','take','read']
    assert 'retrospect' not in str(record) and not record['observations']
    assert record['rows'][0]['situation'].endswith('free')
    assert mark==(l.next,l.habitat,l.energy.meter(e.now),l.store.read_bytes())
    raw=page(path,e.now)['rows'][0]
    assert not review_store.project(9,e.now,{**raw,'trigger':'call'})
    assert not review_store.project(9,e.now,{**raw,'trigger':'studio'})
    sample=review_store.project(9,e.now,{**raw,'review':{'feeling':True,'prior':2,'effect':'echo',
        'events':[dict(at=e.now-10,used=True),dict(at=e.now-2,used=False)]},'topic':'forged'})
    assert sample['experiencedAt']==e.now-10 and sample['ref']==2 and 'topic' not in sample
    assert not review_store.archive(path,e.now+TTL)['rows']
    t=datetime.fromtimestamp(e.now-120,tz=timezone.utc).isoformat()
    a=dict(at=t,world='studio',channel='studio:chat',role='user',speaker='player',senderId='player',
           text='private speech',os='private actor')
    b=dict(at=t,world='studio',channel='studio:chat',role='companion',speaker=ACTOR,
           os='我还记得那段旋律',text='private words',thinkingChunks=['private'])
    def read(messages,who=ACTOR):
        return list(review_store.studio(dict(messages=messages,personaId=who),e.now,ACTOR))
    assert not read([b]) and not read([a,b],'someone-else')
    assert not read([a,{**b,'channel':'group'}]) and not read([{**a,'world':'qq'},b])
    assert not read([a,{**b,'os':None}])
    out=read([a,b,a,b])
    assert len(out)==1 and out[0]['body']==b['os'] and 'private' not in str(out)
    l.close()
    print('30d private projection, schedule + debit unchanged, known authored studio OS only, no raw chat/trace or cross-space inputs')


if __name__=='__main__':
    with TemporaryDirectory() as d:check(Path(d))
