"""No commerce, browsers, UI or live inference. Offline keeper and wallet invariants."""
from service import *
from energy import *
import tempfile
from room import item,node
def choose(action,seconds=147,**more):
    return dict(plan=dict(action=action,seconds=seconds,**more),usage=dict(cache_write=1100,cache_read=600,output=120))
def desk(link):
    if link['op']=='bili':return node('测试','ema://bilibili/browse',[item('测试视频','测试作者','inspect',bvid='BV0123456789')])
    return node('测试视频','ema://bilibili/BV0123456789',[item('资料','未播放','text')])
def fail(link):raise PermissionError()
def check(tmp):
    now=dt.datetime(2026,12,15,8,0,tzinfo=CST).timestamp()
    f=lambda:now
    e=Energy(tmp)
    assert price(dict(cache_read=1000000,cache_write=1000000,output=1000000))/CNY==4.84
    x=e.hold(now);e.close();e=Energy(tmp)
    assert e.meter(now)['held']==HOLD/CNY
    e.settle(x,dict(cache_read=4500,cache_write=2000,output=130));assert e.meter(now)['spent']==.0023
    try:e.settle(x,dict(cache_read=5,cache_write=5,output=5))
    except ValueError:pass
    else:raise AssertionError()
    e.db.execute('INSERT INTO meals(d,at,cost) VALUES (?,?,?)',(day(now),now,CAP-230000-HOLD))
    alt=Energy(tmp)
    assert e.hold(now) and not alt.hold(now) and e.meter(now)['left']==0
    assert e.meter(midnight(now))['left']==30 and not alt.hold(midnight(now)-1)
    print('wallet: 1M/1M/1M = 4.84 CNY; cached mix 0.0023; crash hold; double settlement rejected; competing claim denied; midnight +08 resets to 30')
    e.close();alt.close()
    now+=86400
    a=Life(tmp,now,lambda _:choose('read',400,untilEnd=True,line=0,note='我在听雨。'),desk)
    a.decide(now,f);assert a.activity=='reading' and a.memo and a.next==now+400
    for i in range(12):
        now+=1;a.tick(now,1,f)
    line=a.r.cursor['row'];assert line>0 and a.energy.meter(now)['calls']==1
    prev=a.next;a.close()
    a=Life(tmp,now,lambda _:choose('next'),desk)
    assert a.r.cursor['row']==line and a.next==prev and a.memo
    now=prev;a.tick(now,1,f)
    assert a.r.cursor['number']==2
    print('headless: 0 viewers; line 1 ->',line+1,'-> restart same line; next decision -> p2')
    for choice in (choose('bili'),choose('open',index=0),choose('rest',905)):
        now=a.next;a.brain=lambda _:choice;a.tick(now,1,f)
        assert a.outcome==choice['plan']['action']
    assert a.history[-2]['what'].startswith('查看视频资料') and a.next==now+905
    now+=3601;w=a.r.tab.copy();a.r.bili=fail;a.brain=lambda _:choose('bili');a.tick(now,1,f)
    assert a.r.tab==w and a.bili=='expired' and 'bili' not in a.actions(now)
    print('fixture: browse -> inspect -> self-scheduled 905s rest; expiry preserved last desk and blocked guest')
    a.brain=lambda _:dict(error='timeout');now=a.next;a.tick(now,1,f)
    assert a.energy.meter(now)['held']==HOLD/CNY
    a.brain=lambda _:choose('comment');now=a.next;a.tick(now,1,f)
    assert a.outcome=='deferred'
    a.close()
    print('unmetered failure keeps reserve; unsupported outbound action rejected')
with tempfile.TemporaryDirectory() as tmp:check(Path(tmp))
