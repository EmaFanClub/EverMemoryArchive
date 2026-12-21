"""Run against an isolated life image. Only fixture journals; no installed actor."""
import json
import os
from contextlib import closing, nullcontext
from pathlib import Path
import tempfile
from types import SimpleNamespace
from unittest.mock import patch

import continuity
from identity import PERSONA, STATE
from trajectory import Journal


def transitions():
    now = 1_800_000_000
    before = dict(at="desk", revision=10, activity="reading", hand=1, page=5)
    after = dict(before, revision=11, page=6)

    def project(action="next", old=before, new=after, plan=None, **extra):
        packet = dict(step="done", end=now, before=old, after=new, plan=dict(action=action, **(plan or {})))
        packet.update(extra)
        return list(continuity._terminal([(1, now-5, json.dumps(packet))], now))

    def event(key):
        return [(now, 1, now, key, 'completed')]

    assert project() == event("turn_page")
    assert project("move", new=dict(after, at="bed"), plan=dict(to="bed")) == event("move")
    assert project("take", old=dict(before, hand=None), plan=dict(book=1)) == event("take_book")
    assert project("put", new=dict(after, hand=None)) == event("put_book")
    assert project("rest", new=dict(after, activity="resting")) == event("begin_rest")
    assert project("read", old=dict(before, activity="resting")) == event("begin_reading")
    assert not project("read") and not project("attention") and not project("rest")
    assert not project("take", old=dict(before, hand=None), plan=dict(book=2))
    assert project(new=dict(after,page=7)) == event("turn_page")
    assert not project(advancedSpread=False)
    for change in [dict(page=5), dict(page=8), dict(revision=12), dict(hand=True),
                   dict(at="bed"), dict(hand=2), dict(activity="resting")]:
        assert not project(new=dict(after, **change))
    for change in [dict(step="execute"), dict(end=now+1), dict(end=now-6),
                   dict(execution=None), dict(execution={"stage":"started"})]:
        assert not project(**change)


def reader_session(root):
    # Exercise the actual two-page reader and subsequent device callback.
    from service import Room, Book
    with patch("room.classic", return_value=Book("Fixture", "Example", "A", "offline", "mock", "example. " * 1200)):
        reader = Room(root)
    now = 1_800_000_000
    j = Journal(root, now)
    actor = SimpleNamespace(r=reader, habitat=dict(at='sofaInner', hand=None, revision=1),
                            next=now+60, activity='reading', errors=0, prevent=False)
    for state in ('reading', 'reading', 'resting'):
        actor.activity = state
        j.begin(actor, now)
        j.selected(dict(action='next'))
        assert reader.turn(1)
        actor.activity = 'reading'
        actor.habitat['revision'] += 1
        j.finish(actor, now+1, 'ok')
        now += 10
    j.begin(actor, now)
    key = j.key
    j.selected(dict(action='rest'))
    device = dict(via='computer', started=now)
    j.data['course'] = dict(medium=device)
    actor.activity = 'resting'
    actor.habitat['revision'] += 1
    j.finish(actor, now+1, 'ok')
    actor.habitat.update(at='desk', revision=actor.habitat['revision']+1)
    j.access(key, dict(device, taken=now+2), actor)
    j.access(key, dict(device, taken=now+2, opened=now+3), actor)
    with closing(j.connect()) as db:
        rows = db.execute("SELECT id,started,packet FROM rounds WHERE status='ok' ORDER BY id")
        assert [r[3] for r in continuity._terminal(rows, now+4)] == ['turn_page']*3 + ['begin_rest']


def check(root):
    transitions()
    reader_session(root / "reader")
    now = 1_800_000_000
    cutoff = now - 72 * 3600
    actor, home = root / PERSONA, root / STATE
    actor.mkdir(parents=True)
    home.mkdir(mode=0o700, parents=True)
    key = continuity.digest(actor)
    private = root / '.local/share/ema/actor-spaces' / key
    private.mkdir(mode=0o700, parents=True)
    binding = dict(v=1, actor=actor.name, space='studio:chat', source=continuity.digest(home))
    grant = private / 'grant.json'
    side = private / 'continuous-life.json'
    main = private / 'experience.json'
    host = SimpleNamespace(home=home, pause='', prevent=False, pendingLine=None, errors=0, next=now+100,
        habitat=dict(at='desk', hand=None, revision=1), activity='resting', dwelling=dict(current=None),
        history=[], memo=None, retrospect=dict(memories=[dict(at=now, feeling='not-for-the-sidecar')]))
    journal = Journal(home, now)

    def lease(start, action, duration, outcome, at):
        journal.begin(host, start-10)
        journal.selected(dict(action=action))
        job = dict(id=action, key=journal.key, start=start, end=start+duration)
        host.dwelling['current'] = job
        journal.finish(host, start, 'ok')
        host.dwelling['current'] = None
        if outcome:
            journal.result(dict(job, status=outcome, at=at))
        return job

    lease(cutoff-18, 'water_break', 18, 'completed', cutoff)
    lease(cutoff-43000, 'sleep', 43200, 'completed', cutoff+200)
    lease(now-200, 'music', 240, 'cancelled', now-191)
    waiting = lease(now-10, 'brew', 48, None, None)
    # Incomplete decisions, unverified plans, invalid leases and corrupt rows.
    with closing(journal.connect()) as db, db:
        def add(packet, status='ok', started=now-100):
            db.execute('INSERT INTO rounds(started,status,packet) VALUES(?,?,?)', (started, status, packet))
        packet = dict(step='done', plan=dict(action='wash'), end=now-90)
        receipt = dict(action='wash', start=now-90, until=now-59, stage='completed', at=now-59)
        add('{"execution":')
        add(json.dumps(dict(packet, execution=receipt)), 'interrupted')
        for change in [dict(action='moveVase'), dict(at=now-80), dict(start=True), dict(at=now+1, until=now+1)]:
            add(json.dumps(dict(packet, execution={**receipt, **change})))
        for action in ('attention', 'read', 'next', 'open', 'wash'):
            add(json.dumps(dict(packet, plan=dict(action=action))))
    original = journal.file.read_bytes()

    def publish(at):
        return continuity.publish(host, at, root=root)

    good = dict(binding, key=key, project='default_project')
    grant.write_bytes(json.dumps(dict(good, source='wrong')).encode())
    grant.chmod(0o600)
    with patch('sqlite3.connect') as reader:
        assert not publish(now) and not side.exists()
        reader.assert_not_called()
    grant.write_bytes(json.dumps(good).encode())
    if hasattr(os, 'getuid'):
        for path, mode in ((home, 0o700), (journal.file, 0o600)):
            path.chmod(mode | 0o044)
            with patch('sqlite3.connect') as reader:
                assert publish(now) and not side.exists()
                reader.assert_not_called()
            path.chmod(mode)
    assert publish(now) and 'not-for-the-sidecar' in main.read_text(encoding='utf8')
    assert side.is_file()
    events = [dict(id='life:2', world='life', action='sleep', participant='self',
                   startedAt=(cutoff-43000)*1000, at=(cutoff+200)*1000, outcome='completed'),
              dict(id='life:3', world='life', action='music', participant='self',
                   startedAt=(now-200)*1000, at=(now-191)*1000, outcome='cancelled')]
    saved = side.read_bytes()
    assert json.loads(saved) == dict(binding, asOf=now*1000, events=events, truncated=False)
    if hasattr(os, 'getuid'):
        assert not side.stat().st_mode & 0o077
    with patch('sqlite3.connect') as reader:
        assert publish(now+1) and side.read_bytes() == saved
        reader.assert_not_called()
    assert journal.file.read_bytes() == original
    journal.result(dict(waiting, status='completed', at=waiting['end']))
    # Losing the grant during a read must not replace the existing export.
    with patch('continuity.projection', side_effect=[continuity.projection(home, root), None]) as grant_check:
        assert publish(now+60) and side.read_bytes() == saved and grant_check.call_count == 2
    replace = os.replace
    failed = []

    def fail_sidecar(src, dst):
        if dst == side:
            failed.append(src)
            raise OSError('simulated private sidecar failure')
        return replace(src, dst)

    with patch('os.replace', fail_sidecar):
        assert publish(now+70) and side.read_bytes() == saved
        assert json.loads(main.read_bytes())['at'] == (now+70)*1000
        assert failed and not list(private.glob('.projection-*'))
    # Rebuild from the journal, not the previous export. The past lease ages out.
    side.unlink()
    assert publish(now+210)
    assert [e['id'] for e in json.loads(side.read_bytes())['events']] == ['life:3', 'life:4']
    with closing(journal.connect()) as db, db:
        for i in range(2049):
            end = now-300-i
            add(json.dumps(dict(packet, end=end-31, execution=dict(receipt, start=end-31, at=end, until=end))),
                started=end-35)
    assert publish(now+300)
    large = json.loads(side.read_bytes())
    rows = large['events']
    assert large['truncated'] and len(set(e['id'] for e in rows)) == len(rows) == 2048
    assert rows[0]['at'] == (now-300-2045)*1000 and rows[-1]['id'] == 'life:4'
    grant.unlink()
    assert not publish(now+400) and json.loads(side.read_bytes()) == large
    grant.write_bytes(json.dumps(good).encode())
    grant.chmod(0o600)
    assert publish(now+73*3600) and not json.loads(side.read_bytes())['events']
    check_room(host, side, lease, publish, now+73*3600+1)


def check_room(host, side, lease, publish, now):
    from service import reflection
    host.retrospect = reflection.clean({}, now)
    host.persist = lambda: publish(now)
    lease(now-50, 'water_break', 18, 'completed', now-32)

    def expected(at, action, stage):
        return dict(id=f'room:{at*1000}:{action}:{stage}', world='room', action=action,
                    at=at*1000, startedAt=at*1000, outcome=stage,
                    participant='together' if stage == 'completed' else 'self')

    cases = [('read_with', 'completed', 'join_reading'), ('listen_with', 'completed', 'join_listening'),
             ('sit_with', 'completed', 'sit_together'), ('meal_with', 'completed', 'meal_together'),
             ('game_with', 'completed', 'join_game'), ('read_with', 'failed', 'join_reading'),
             ('game_with', 'cancelled', 'join_game'), ('game_with', 'unconfirmed', None),
             ('read_with', 'rejected', None), ('hug', 'completed', None)]
    accepted = []
    for i, (source, stage, action) in enumerate(cases):
        at = now-10+i
        request = dict(op='outcome', action=source, status=stage, at=at)
        assert reflection.outcome(host, request, now)['ok']
        if action:
            accepted.append(expected(at, action, stage))
        # Every new authenticated pair result bypasses the ordinary throttle.
        rows = json.loads(side.read_bytes())['events']
        assert rows[0]['world'] == 'life' and rows[1:] == accepted
    # Clear the short retrospective as a review/restart would. Only exact,
    # eligible private receipts survive; corrupt surplus must not be laundered.
    host.retrospect = reflection.clean({}, now+25*3600)
    old = json.loads(side.read_bytes())
    fake = expected(now-50, 'join_game', 'completed')
    old['events'].extend([accepted[0], dict(fake, text='not a receipt'), dict(fake, participant='self'),
        dict(fake, id='room:forged'), dict(fake, startedAt=fake['at']-1),
        expected(now-80, 'join_reading', 'rejected'), expected(now-40, 'read_book', 'completed'),
        expected(now+1, 'join_reading', 'completed'), expected(now-80, 'join_game', 'unconfirmed')])
    side.write_bytes(json.dumps(old).encode())
    assert publish(now+25*3600) and json.loads(side.read_bytes())['events'] == rows
    assert publish(now+72*3600) and not json.loads(side.read_bytes())['events']


if __name__ == '__main__':
    # The owner runs on POSIX; Windows CI can only exercise the regular-file checks.
    def local(path, directory=False, *, max_bytes=32768):
        if path.is_symlink() or directory:
            return directory and path.is_dir() and not path.is_symlink()
        return (path.is_file() and path.stat().st_nlink == 1 and
                (max_bytes is None or path.stat().st_size <= max_bytes))
    with tempfile.TemporaryDirectory() as tmp, (
            nullcontext() if hasattr(os, 'getuid') else patch.object(continuity, 'owned', local)):
        check(Path(tmp).resolve())
