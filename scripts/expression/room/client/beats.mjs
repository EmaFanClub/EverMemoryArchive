// Split one official utterance. No synthetic lines, new calls or extra audio.
export function speechBeats(say) {
  const s = say.trim();
  if (!s) return [];
  if (s.length > 650 || /https?:\/\/|[「」“”]/.test(s)) return [s];
  const chunks = s.match(/[^\n。！？!?…]+[。！？!?…]*|[。！？!?…]+/gu);
  if (!chunks) return [s];
  const groups = [];
  for (const raw of chunks) {
    const line = raw.trim();
    if (!line) continue;
    const prev = groups.at(-1);
    if (prev && (groups.length >= 3 || [...prev].length < 4 || [...line].length < 3))
      groups[groups.length - 1] += line;
    else groups.push(line);
  }
  return groups.length > 1 && groups.join("").replace(/\s/g, "") === s.replace(/\s/g, "")
    ? groups
    : [s];
}

// AudioBuffer is local. Approximate phrase boundaries by character weight,
// snapping to nearby low-energy pauses, never by a second paid alignment call.
export function phraseTimes(lines,clip) {
  const end = clip.duration;
  const weights=lines.map(line=>Math.max(1,[...line.replace(/\s/g,"")].length));
  const total=weights.reduce((a,b)=>a+b,0);
  const times=[0];
  const samples=clip.getChannelData?.(0), hz=clip.sampleRate;
  let sum=0;
  for(let i=1;i<lines.length;i++){
    sum+=weights[i-1];
    const at=end*sum/total;
    const radius=Math.min(1.05,0.42*end*Math.min(weights[i-1],weights[i])/total);
    let best=at, cost=Infinity;
    if(samples && hz>0 && radius>=0.09){
      for(let t=at-radius;t<=at+radius;t+=0.015){
        let energy=0;
        for(let j=-24;j<=24;j++)energy+=Math.abs(samples[Math.floor((t+j*0.002)*hz)]||0);
        const score=energy/49+0.005*Math.abs(at-t)/radius;
        if(score<cost){cost=score;best=t;}
      }
    }
    times.push(best);
  }
  return [...times,end];
}

// A generation binds the caption, clip and scheduled callbacks. Aborting a
// fetch, decoding late, a muted output or tab suspension cannot revive it.
export function speechFlow({write,progress,schedule=setTimeout,cancel=clearTimeout}) {
  let token=0,timer=null,waiting=false;
  function cut(){
    ++token;
    if(timer!=null)cancel(timer);
    timer=null;
    waiting=false;
  }
  function start(who,say,historyOnly=false,displayed,voiced=false){
    if(historyOnly){write(who,say,true);return;}
    cut();
    const mine=token, lines=speechBeats(say);
    if(!lines.length)return;
    let index=-1,bound=false;
    const current=()=>token===mine;
    function show(i){
      if(!current())return;
      index=i;
      if(write(who,lines[i],false)===false){cut();return;}
      if(current() && i+1===lines.length)displayed?.();
    }
    function text(){
      if(!current())return;
      waiting=false;
      const delay=Math.min(4300,620+145*[...lines[index]].length);
      if(index+1<lines.length)timer=schedule(()=>{
        if(!current())return;
        timer=null;
        show(index+1);
        text();
      },delay);
    }
    waiting=voiced;
    show(0);
    if(!voiced){text();return;}
    function stopClock(){
      if(timer!=null)cancel(timer);
      timer=null;waiting=false;
    }
    return {
      bind(clip,clock){
        if(!current()||!waiting||bound||!(clip?.duration>0))return false;
        const times=phraseTimes(lines,clip);
        bound=true;
        function tick(){
          if(!current()||!waiting)return;
          const t=clock();
          while(current()&&index+1<lines.length&&t>=times[index+1])show(index+1);
          if(!current())return;
          progress?.(Math.min(1,Math.max(0,(t-times[index])/(times[index+1]-times[index]))));
          if(current()&&waiting)timer=schedule(tick,50);
        }
        tick();
        return true;
      },
      ended(){
        if(!current()||!waiting)return;
        stopClock();
        while(current()&&index+1<lines.length)show(index+1);
        if(current())progress?.(1);
      },
      fallback(){
        if(!current()||!waiting)return;
        stopClock();
        text();
      }
    };
  }
  return {cut,start,get busy(){return waiting||timer!=null;}};
}
