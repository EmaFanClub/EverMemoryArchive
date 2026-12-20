"""Offline smoke check for an installed shelf. Only temporary state, no inference."""
import tempfile, json, copy
from pathlib import Path
from check_habitat import Example, forbidden
from service import Life, read
import habitat, trajectory
from library_world import classic


def check():
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as td:
        home = Path(td)
        demo = Example(home)
        life = demo.life
        now = demo.now
        life.close()
        snapshot = read(home/'resume.json')
        stale = dict(version=2723055388, page=3, at=122, done=True)
        old = snapshot['habitat']
        old.pop('catalog')
        old.update(mounted=0, hand=0, marks={'0':stale})
        old['bins']['table'] = [10,9,8]
        snapshot.update(edition='previous', sight={'recognized':[0,8]})
        held = copy.deepcopy(snapshot)
        try:
            habitat.reconcile(snapshot)
        except ValueError:
            assert held == snapshot
        else:
            raise AssertionError('replaced a held book')
        old['hand'] = None
        history = snapshot['history']
        (home/'resume.json').write_text(json.dumps(snapshot),encoding='utf8')
        demo.life = life = Life(home,now,forbidden,forbidden)
        h = life.habitat
        assert h['retiredMarks']['0']==stale and not h['marks'] and h['mounted'] is None
        assert life.next == snapshot['next'] and life.history==history and not life.sight.get('recognized')
        assert not habitat.has_book(life) and not demo.view()['lines']
        assert all(not v for v in h['bins'].values())
        demo.reboot()
        scene=demo.step('move',to='shelf')
        assert [b['title'] for b in scene['near']] == ['丽石的日记']
        assert scene['near'][0]['atPage'] is None and scene['near'][0]['canTake']
        assert not {'moveVase','lower'}.intersection(demo.view()['allowed'])
        assert trajectory.sense(demo.view())['catalog']==habitat.CATALOG_KEY
        demo.deny('take',index=8)
        demo.step('take',index=0)
        demo.step('read',to='sofaWindow')
        r=demo.life.r
        assert r.cursor['number']==1 and r.book.author==classic().author
        assert r.book.edition!=classic().edition and len(r.pages)==51
        assert ''.join(r.book.text.split())==''.join(classic().text.split())
        while r.can_next:r.turn(1)
        assert r.cursor['number']==51
        r.mark()
        demo.life.persist()
        demo.reboot()
        assert demo.life.r.cursor['number']==51
        demo.step('move',to='night')
        demo.step('put')
        demo.reboot()
        assert demo.life.habitat['retiredMarks']['0']==stale
        demo.step('take',index=0)
        assert demo.life.r.cursor['number']==51
        demo.life.close()
        print("PASS printed pages 1..51; no missing characters, held guard, archived mark, no phantom slots, recovery, return & resume")


if __name__=='__main__':
    check()
