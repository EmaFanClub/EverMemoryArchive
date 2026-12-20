import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";

// check_adapter supplies a temporary HOME, deterministic SDK and private ledger.
// Supply a tiny paper fixture too: no downloaded shelf, user account or network.
const life=fileURLToPath(new URL("../../../../packages/ema/runtime/life/",import.meta.url));
const script=String.raw`
import sys, os, json, copy
from pathlib import Path
sys.path.insert(0,str(Path.cwd()))
os.environ.pop('EMA_SRC',None)
assert not Path('installed-resident').exists() and not Path('installed-library.json').exists()
from check_adapter import check
from library_world import Book
from trajectory import page
import room, course, energy
room.classic=lambda:Book('练习页','纸片','第一页','离线','fixture','窗台有一盆草。'*80)

def scenario(home, ex, send, choose):
    l, start=ex.life, ex.now
    calls=[]
    def sdk(q):
        calls.append(q)
        return send(q)
    l.brain=sdk
    def signal(t,op='near',enabled=True,seat=True):
        args=dict(op=op,client='f'*36,revision=l.habitat['revision'])
        if op=='visit':
            args['cue']='arrival'
        else:
            args.update(cue='near',visitor=dict(seat='sofa',activity='sit'),ambient=enabled,touch='all')
            if seat:args['localV2']=1
        now=start+t
        return l.signal(args,now,lambda:now)
    def unchanged():
        return copy.deepcopy((l.next,l.since,l.activity,l.last_call,l.last_attention,
                              l.habitat,l.dwelling['current'],l.r.cursor['a']))
    def quiet(r):
        assert r['ok'] and not {'skill','touch','remark'} & r.keys(),case
    def attention(**kw):
        choose(dict(action='attention',focus='stay')|kw)
    cap=energy.CAP
    try:
        choose(dict(action='sleep' if case=='sleep' else 'rest',seconds=1500))
        l.decide(start,lambda:start)
        assert not l.errors and l.next==start+1500 and not course.idea(l,start)
        before=unchanged()
        calls.clear()
        if case=='arrival-budget':energy.CAP=energy.HOLD
        topic='雾中的芦苇'
        if case=='occupied':quiet(signal(6,enabled=False))
        if case in ('occupied','sleep'):
            attention(focus='listen',publicLine='来看看窗边吧。',reach=dict(kind='share',theme=topic))
        else:attention(**({} if case=='quiet' else dict(reach=dict(kind='share',theme=topic))))
        arrival=signal(8,'visit')
        if case in ('occupied','sleep'):
            assert arrival==dict(ok=False,reason='busy') and not calls and not course.idea(l,start+8),case
            if case=='sleep':assert l.dwelling['current']['id']=='sleep'
            else:assert l.contact.occupied and l.contact.cue=='near'
            for t in (10,17,24):quiet(signal(t,enabled=case!='occupied'))
            assert not calls and not l.pulse.job
            return
        if case=='arrival-budget':
            assert arrival==dict(ok=False,reason='budget') and not calls and not course.idea(l,start+8)
            return
        quiet(arrival)
        assert len(calls)==1
        q=calls[0]
        assert q['event']==q['contact']=='arrival' and q['allowed']==['attention']
        assert not {'visitor','touches','nearbySkills','review'} & q.keys()
        assert signal(9,'visit').get('reason')=='cooldown'
        idea=course.idea(l,start+9)
        assert q['courseFrame']['company']=='present'
        if case=='quiet':assert idea is None
        else:
            assert idea==1 and l.course['social']['source']==q['courseFrame']['turn']
            assert l.course['social']['born']==start+8
        if case=='pulse-budget':energy.CAP=energy.HOLD
        if case=='cooldown':l.pulseSlots=[start+8]
        if case=='wait':attention(reach=dict(id=idea,choose='wait'))
        elif case=='drop':attention(reach=dict(id=idea,choose='drop'))
        elif case=='silent':attention()
        elif case=='voice':attention(reach=dict(id=idea,choose='try'),publicLine='来看看窗边吧。')
        else:attention(focus='glance',reach=dict(id=idea,choose='try'),skill='sofa')
        # The visit itself is not evidence of a nearby visitor. Two heartbeats
        # still fall inside the quiet period. A fresh third can open one choice.
        for t in (10,17,24):
            quiet(signal(t,enabled=case!='busy'))
            if t<24:assert not l.pulse.job
        if case in ('quiet','busy','pulse-budget','cooldown'):
            assert not l.pulse.job and len(calls)==1
            if case=='pulse-budget':assert l.pulse.phase=='limited'
            if case=='cooldown':assert l.pulse.phase=='cooldown'
            return
        job=l.pulse.job
        assert job
        job['future'].result(timeout=10)
        assert len(calls)==2
        q=calls[-1]
        assert q['event']=='presence' and q['socialWindow'] and q['contact']=='near'
        assert q['courseFrame']['company']=='near' and q['courseFrame']['prior']['social']['id']==idea
        assert q['allowed']==['attention'] and q['nearbySkills']==['sofa'] and not q.get('touches')
        reply=signal(25,enabled=case!='interrupted',seat=case!='revoked')
        assert not l.pulse.job
        if case in ('voice','seat'):
            if case=='voice':assert reply.get('remark')=='来看看窗边吧。' and 'skill' not in reply
            else:assert reply.get('skill')=='sofa' and 'remark' not in reply
            assert not reply.get('touch') and l.course['last']['result']=='attempt'
        else:
            quiet(reply)
            assert 'last' not in l.course
        if case in ('voice','seat','drop'):assert course.idea(l,start+25) is None
        else:assert course.idea(l,start+25)==idea
        # No automatic retry on silence, refusal, permission change or delay.
        for t in range(32,609,7):
            quiet(signal(t))
            assert not l.pulse.job
        assert len(calls)==2
        rows=page(ex.path,start+610)['rows']
        assert topic not in json.dumps(rows,ensure_ascii=False)
        if case in ('wait','drop','silent'):
            assert rows[0]['course']['change']==dict(wait='wait',drop='dropped',silent='offered')[case]
    finally:
        energy.CAP=cap
        try:
            assert before==unchanged() and not l.errors and not l.channel and not l.pendingLine
        finally:l.close()

for case in sys.argv[1:]:
    check(scenario)
    print(case)
`;

test("an observed arrival permits, but never supplies, an intention or its later expression",()=>{
  const cases=["quiet","wait","drop","silent","voice","seat","interrupted","revoked",
    "sleep","occupied","busy","arrival-budget","pulse-budget","cooldown"];
  const lines=execFileSync(process.platform==="win32"?"python":"python3",
    ["-I","-B","-X","utf8","-",...cases],
    {cwd:life,input:script,encoding:"utf8",timeout:60000});
  assert.deepEqual(lines.trim().split(/\r?\n/),cases);
});
