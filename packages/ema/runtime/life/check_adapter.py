from identity import STATE, PERSONA, ACTOR
"""Entire stdout protocol through the installed adapter, with a fake SDK in a temporary HOME."""
import json,os,sys,tempfile,subprocess
from pathlib import Path
from service import Life, raw
from check_habitat import Example

def write(f, value):
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(value if isinstance(value,str) else raw(value), encoding='utf8')

def check(extra=None):
    with tempfile.TemporaryDirectory() as temp:
        home=Path(temp)
        # Isolated temporary HOME; use only the compiled SDK or our own
        # erasable TS files, never the human's configured model or session.
        src=Path(os.environ['EMA_SRC']) if 'EMA_SRC' in os.environ else Path(__file__).resolve().parents[4]
        for stem in ('world-actions','worlds/hd0-actions'):
            file=src/('packages/ema/dist/'+stem+'.js')
            if not file.exists():file=src/('packages/ema/src/'+stem+'.ts')
            write(home/('packages/ema/dist/'+stem+'.js'),"export * from '"+file.resolve().as_uri()+"';")
        write(home/'packages/ema/package.json',{'type':'module'})
        nm=home/'.penguin/lib/node_modules'
        data=home/'.penguin/data'
        stub=nm/'@prismshadow/penguin-core/dist/index.js'
        write(nm/'@prismshadow/penguin-core/package.json',{'type':'module'})
        write(stub,"""
import assert from 'node:assert/strict';
export const projectConfigPath=d=>d+'/offline.json',projectConfigFromTable=(_,t)=>t,mapThinkingLevel=x=>x,usageToTokenCounts=x=>x;
export async function* streamProjectModel(args,finish){
 const items=args.messages[0].content_items;
 const attached=items[1]?.type==="image_url.done";
 assert.equal(args.uniConfig.system_prompt.includes("keepPhoto"),attached);
 const q=JSON.parse(items[0].text.split("\\n").at(attached?-3:-1));
 assert(args.messages[0].content_items[0].text.includes('</ActorContext>'+q.event));
 assert(!args.uniConfig.system_prompt.includes('你独自在家'));
 const plan=JSON.parse(process.env.MOCK_RESULT);
 assert(!('associationBook' in q));
 const display=args.messages[0].content_items[0].text;
 if(q.life?.outside){
   assert(q.life.media?.length && (q.life.thought || q.life.opening===true));
   if(q.life.opening)assert(!q.life.thought && q.life.company==="away");
   assert(args.uniConfig.system_prompt.includes("via") && args.uniConfig.system_prompt.includes("life.media"));
   assert(!display.includes("courseFrame") && !display.includes("outsideLine"));
 }
 if(plan.mockRef){
   assert.equal(q.previous.textRef,"experience[0]");
   assert.equal(q.review.previous.feelingRef,"experience[0]");
   assert.equal(q.review.previous.id,9);
   assert.equal(display.split("offline-feeling").length,2);
   delete plan.mockRef;
 }
 if(plan.mockCheck){
   const c=plan.mockCheck;
   assert.equal(!!q.weave,c.offered);
   if(c.offered){
     assert.equal('sky' in q.weave.cues,c.sky);
     assert.equal(q.weave.recall.length,c.recalled);
     assert(!JSON.stringify(q.weave).includes("offline-private"));
   }
   delete plan.mockCheck;
 }
 if(plan.review && q.event==="clock")assert(q.review?.events?.length);
 if(q.event==="call"||q.event==="arrival")assert(!q.review);

 if(q.habitat.at==="sofaInner" && q.current==="reading")assert(display.includes('你在<X id="sofa">沙发</X>内侧，正在看书。'));
 if(q.habitat.hand===0)assert(display.includes('手中：<X id="book.0">实体书</X>'));
 if(plan.action==="take" && plan.index===0)assert(display.includes('<X id="book.0">实体书</X>（index=0）'));
 assert(q.allowed.includes(plan.action));
 assert(args.messages[0].content_items[0].text.includes('HD0 此刻可选：'));
 if(q.nearbySkills && !q.socialWindow)assert(display.includes('water_living='));
 if(q.socialWindow){
   assert(q.life?.thought&&!q.touches&&q.window);
   assert(!q.nearbySkills||q.nearbySkills.every(k=>['sofa','bed','desk','stand'].includes(k)));
   assert(!display.includes('courseFrame')&&!display.includes('outsideLine'));
 }
 assert(q.habitat && q.habitat.places.shelf && args.uniConfig.system_prompt.includes('near'));
 if(plan.action==='take')assert(q.habitat.near.some(x=>x.id===plan.index&&x.canTake));
 if(plan.to)assert(q.habitat.places[plan.to]);
 const text=JSON.stringify({...plan,revision:-1});
 yield {content_items:[{type:"text.done",text:plan.mockDuplicate?'{"keepPhoto":false,'+text.slice(1):text}]};
 yield {event_type:'stop',finish_reason:'stop'};
 finish({status:'completed',usage:{cache_write:50,cache_read:2,output:10}});
}
""")
        write(nm/'smol-toml/index.js','exports.parse=JSON.parse')
        write(home/'packages/use-ema/package.json',{'type':'module'})
        write(home/'packages/use-ema/dist/module.js', '''export const assembleActorTurn=(role,project,event)=>({identity:'x'.repeat(5000),included:['dialogue'],reflectionRef:(at,t)=>at===3000&&t==="offline-feeling"?"experience[0]":undefined,allowsUtterance:s=>!s.includes('offline-private'),context:'<ActorContext>{"dialogue":[{"visitor":"offline-private","self":"reader"}],"scenes":[],"experience":[{"kind":"reflection","at":3000,"text":"offline-feeling"}]}</ActorContext>'+event});''')
        write(data/PERSONA.relative_to('.penguin/data')/'trained-checkpoint.json',{'personality':{}})
        write(data/'offline.json',{'models':[dict(provider='custom',model_id='gpt-6.3-astra',pricing=dict(cache_read=.04/7,cache_write=.8/7,output=4/7))]})
        # Only the fake model sees this ephemeral adapter installation.
        import shutil
        from identity import BINDING
        source=Path(__file__).resolve().parent
        for file in ('semantic.mjs','life-frame.mjs'):
            shutil.copy2(source/file,home/file)
        for name in ('plan.mjs','turn.mjs'):
            shutil.copy2(src/'packages/use-ema/life'/name,home/name)
        shutil.copy2(src/'packages/ema/src/worlds/hd0-vision.ts',home/'eye-world.mjs')
        for file in ('life-continuity','vision','semantic-memory'):
            shutil.copy2(src/('packages/ema/src/cognition/'+file+'.ts'),home/(file+'.ts'))
        write(home/'installed-resident',ACTOR)
        write(home/'identities.json',{ACTOR:BINDING})
        if not os.environ.get('LIFE_SHELF'):
            import room
            from library_world import Book
            room.classic=lambda:Book('模拟读本','作者','节','离线','fixture','窗前有花。'*250)
        ex=Example(home/'state');l=ex.life
        def send(q,invalid=False):
            p=subprocess.run(['node','--no-warnings',str(home/'plan.mjs')],input=raw(q).encode(),capture_output=True,timeout=10,
                 env={**os.environ,'HOME':str(home),'EMA_SRC':str(home),'MOCK_RESULT':raw({'seconds':180,**choice})})
            if invalid:
                assert p.returncode==1 and b'"error":"format"' in p.stdout and b'"plan"' not in p.stdout
                return
            assert p.returncode==0, p.stdout
            out=json.loads(next(t[5:] for t in p.stdout.splitlines() if t.startswith(b'LIFE ')))
            assert out['plan']['revision']==q['habitat']['revision']
            assert out['included']==['dialogue']
            return out
        if extra is not None:
            def choose(plan):
                nonlocal choice
                choice=plan
            try:return extra(home,ex,send,choose)
            finally:l.energy.close()
        q=l.question(ex.now)
        assert "events" not in q  # history already travels in the scoped actor frame
        check_pressure(home,q)
        assert not q.get("contact") and "cook" in q['allowed']
        q['review']=dict(events=[dict(id=3,action='hug',status='cancelled',ago=92)])
        choice=dict(action='rest',review=dict(refs=[3],feeling='还想有个安静的片刻'))
        choice['mockRef']=True
        prior=dict(id=9,at=3,ago=50,feeling='offline-feeling')
        send(dict(q,review=dict(q['review'],previous=prior),previous=dict(at=3,text=prior['feeling'])))
        del choice['mockRef']
        reviewed=send(q)
        assert reviewed['reviewShown'] and reviewed['plan']['review']==choice['review']
        choice['review']['feeling']='offline-private'
        assert 'feeling' not in send(q)['plan']['review']
        short=send({**q,'event':'arrival','contact':'arrival'})
        assert not short['reviewShown'] and 'review' not in short['plan']
        choice=dict(action='cook',target='plant.desk')
        send(q,invalid=True)
        choice=dict(action='cook',target='stove')
        assert send(q)['plan']['action']=='cook'
        q.update(event="call",contact='near',visitor=dict(seat='away',activity='free'),nearbySkills=['water_living'],touches=['hug'])
        choice=dict(action='rest',focus='stay',keepPhoto=True)
        frame=dict(targets=['desk'],age=2,id='a'*24,marks=[],image='data:image/jpeg;base64,'+'A'*256)
        assert 'keepPhoto' not in send(q)
        assert 'keepPhoto' not in send(dict(q,eyeFrame=dict(frame,image='invalid')))
        seen=send(dict(q,eyeFrame=frame))
        assert seen['imageAccepted'] and seen['imageId']==frame['id'] and len(seen['imageProof'])==64
        assert seen['keepPhoto'] is True and 'keepPhoto' not in seen['plan']
        for choice in [dict(action='rest',keepPhoto='true'),dict(action='rest',keepPhoto=True,mockDuplicate=True)]:
            assert 'keepPhoto' not in send(dict(q,eyeFrame=frame))
        choice=dict(action='rest',focus='listen',skill='water_living',target='plant.desk')
        send(q,invalid=True)
        choice=dict(action='rest',focus='listen',skill='water_living',target='plant.living')
        assert send(q)['plan']['skill']=='water_living'
        choice=dict(action='rest',focus='listen',skill='hug')
        assert send(q)['plan']['touch']=='hug'
        choice=dict(action='rest',focus='listen',skill='game')
        assert 'skill' not in send(q)['plan']
        l.brain=send
        try:
            for choice in [dict(action='move',to='shelf'),dict(action='take',index=0,target='book.0'),dict(action='read',to='desk'),dict(action='move',to='sofaInner')]:
                l.decide(ex.now,lambda:ex.now)
                assert l.health()['mode']=='ready' and l.outcome==choice['action']
                ex.now=l.next
            assert l.habitat['at']=='sofaInner' and l.habitat['hand']==0 and l.activity=='reading'
            choice=dict(action='rest',wish=dict(book=0,text='有点惦记那场雨'))
            l.decide(ex.now,lambda:ex.now);ex.now=l.next
            hint=l.question(ex.now)['onMind']
            ref=next(k for k,v in hint.items() if v.get('wish')=='有点惦记那场雨' and v['book']==0)
            choice=dict(action='rest',wish=dict(ref=ref,text='想换去床边坐坐',place='bed'))
            l.decide(ex.now,lambda:ex.now);ex.now=l.next
            hint=l.question(ex.now)['onMind']
            ref=next(k for k,v in hint.items() if v.get('wish')=='想换去床边坐坐' and v.get('place')=='bed')
            choice=dict(action='rest',wish=dict(ref=ref,drop=True))
            l.decide(ex.now,lambda:ex.now)
            assert l.habitat['at']=='sofaInner' and l.habitat['hand']==0
            assert l.outcome=='rest' and not any(x['kind']=='wish' for x in l.lingering.values())
            from trajectory import page
            p=dict(client='c'*36,revision=l.habitat['revision'],cue='beside')
            choice=dict(action='attention',focus='listen',hold=7,publicLine='抬头看看云吧。')
            before=(l.last_call,l.activity,l.next,l.habitat.copy())
            receipt=l.signal(dict(op='call',**p),ex.now,lambda:ex.now+1)
            assert receipt['remark']=='抬头看看云吧。' and receipt['focus']=='listen' and receipt['remaining']==7000
            assert before==(l.last_call,l.activity,l.next,l.habitat)
            choice=dict(action='read',to='sofaInner',focus='stay',publicLine='窗外放晴了。')
            assert l.signal(dict(op='near',**p),ex.now+2)['ok']
            l.decide(ex.now+3,lambda:ex.now+4)
            assert not l.signal(dict(op='near',**p),ex.now+5)['ok']
            p['revision']=l.habitat['revision']
            assert l.signal(dict(op='near',**p),ex.now+5)['remark']=='窗外放晴了。'
            turns=page(ex.path,ex.now+5)['rows']
            assert turns[0]['plan']['focus']=='stay' and turns[1]['plan']['focus']=='listen'
            assert all(t['plan'].get('wantsSpeech') for t in turns[:2]) and '窗外放晴' not in str(turns) and '抬头看看' not in str(turns)
            print('stub SDK: optional public speech on call and timer, no text stored in timeline')
            print('stub SDK preserves optional wish + change + drop, no movement or extra turn')
            print('stub SDK -> plan.mjs -> Life: move, book id zero, choose desk, keep reading at sofaInner; revision assigned by host')
        finally:l.close()

def check_pressure(home,q):
    # Featureless fixtures left a generous gap. Fill the envelope with current
    # state instead; a real receipt must fit AND actually appear in the text.
    module=home/'packages/use-ema/dist/module.js'
    original=module.read_text('utf8')
    patch="""
export function assembleActorTurn(...args){
 const a=fixture(...args)
 let fits=0
 a.supplement=room=>{
   if(++fits>1)throw Error("projected history twice")
   return room<641?undefined:{
   context:'e'.repeat(640)+'\\n'+a.context,
   memoryStats:{bytes:640},included:['dialogue','continuous']}}
 return a
}
"""
    def dry(data):
        p=subprocess.run(['node','--no-warnings',str(home/'plan.mjs'),'check'],
            input=raw(data).encode(),capture_output=True,timeout=10,
            env={**os.environ,'HOME':str(home),'EMA_SRC':str(home)})
        assert p.returncode==0,p.stdout
        return json.loads(next(t[5:] for t in p.stdout.splitlines() if t.startswith(b'LIFE ')))
    try:
        state=dict(q,lines=['a'],items=[],notice='')
        first=dry(state)['requestBytes']
        for slack in (700,120):
            state['notice']='p'*(16384-first-slack)
            before=dry(state)
            assert before['included']==['dialogue']
            write(module,original.replace('const assembleActorTurn=', 'const fixture=')+patch)
            after=dry(state)
            assert after['included']==['dialogue','continuous'] and after['requestBytes']<=16384
            assert after['requestBytes']==before['requestBytes']+641
            write(module,original)
        print('actor: 640-byte receipt fits both a roomy and a nearly full clock tick')
    finally:
        write(module,original)


if __name__=='__main__':check()
