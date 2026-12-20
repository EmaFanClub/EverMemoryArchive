"""Real writer. No Internet, real archive, observer, model, voice, or visitor."""
from pathlib import Path
from uuid import uuid4
import tempfile
import dwelling as d
from check_habitat import Example,Life,forbidden
from service import read

def check(path):
    e=Example(path)
    client=str(uuid4())
    def change(skill,**extra):
        l=e.life
        req=dict(op='serve',skill=skill,revision=l.habitat['revision'],serial=l.dwelling['rev'],client=client)
        req.update(extra)
        return l.signal(req,e.now)
    l=e.life
    schedule,rev,calls=l.next,l.habitat['revision'],l.energy.meter(e.now)['calls']
    legacy=d.initial(e.now)
    legacy['tea']=1
    assert d.cups(legacy)==[0,150] and 'cups' not in legacy
    assert not change('brew',actor='resident')['ok']
    assert not change('sleep')['ok']
    assert not change('refill')['ok']
    assert change('brew')['ok']
    assert 'refill' not in e.view()['allowed']
    assert not change('drink',serial=0)['ok']
    assert change('drink')['ok']
    assert read(l.out)['home']['cups']==[100,0]
    assert l.next==schedule and l.habitat['revision']==rev and l.energy.meter(e.now)['calls']==calls
    assert not l.dwelling['current'] and 'refill' in e.view()['allowed']
    assert 'refill' not in d.choices(l,e.now+1201)
    l.close()
    l=e.life=Life(path,e.now,forbidden,forbidden)
    assert d.cups(l.dwelling)==[100,0] and 'refill' in e.view()['allowed']
    e.step('refill')
    assert not change('drink')['ok'] and d.cups(l.dwelling)==[100,0]
    assert d.finish(l,e.now,True) and d.cups(l.dwelling)==[100,0]
    e.step('refill')
    assert d.finish(l,l.dwelling['current']['end'])
    assert d.cups(l.dwelling)==[150,0] and 'refill' not in e.view()['allowed']
    e.step('brew')
    e.now=l.dwelling['current']['end']
    assert d.finish(l,e.now)
    e.step('drink')
    job=l.dwelling['current']
    assert change('refill')['ok'] and not change('refill')['ok']
    assert l.dwelling['current']['end']==job['end']
    e.now=job['end']
    assert d.finish(l,e.now)
    assert d.cups(l.dwelling)==[150,150] and not change('refill')['ok']
    assert change('cook')['ok'] and 'meal' in e.view()['allowed']
    assert change('clear')['ok'] and change('water_living')['ok']
    assert not change('water_living')['ok']
    assert change('lamp_dim')['ok'] and change('curtain_open')['ok'] and change('climate')['ok']
    assert change('laundry')['ok'] and not change('collect')['ok']
    l.close()
    l=Life(path,e.now,forbidden,forbidden)
    assert d.cups(l.dwelling)==[150,150] and l.dwelling['lamp']==1
    assert l.dwelling['kitchen']=='clean' and l.dwelling['linen']=='hanging'
    l.close()
    print('PASS shared cups: guest sip 150->100, autonomous option only, cancel 100, selected refill 150, host top-up 150, replay blocked, 2 restores; kitchen/plants/lamp/curtain/climate/laundry')

if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:check(Path(tmp))
