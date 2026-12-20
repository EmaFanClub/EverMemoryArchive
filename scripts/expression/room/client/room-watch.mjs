import { residentLabel } from "../scene/label.mjs";
import {editions} from '../scene/editions.mjs';
import {mountTrajectory} from './trajectory.mjs';
import {hd0Fixture} from "../../../../packages/ema/src/worlds/hd0-actions.ts";
import {title} from './room-log.mjs';

export function pulseHint(p){
  if(!p)return "";
  const text={
    batch:"只缓存在附近 · 未调用 Astra",routine:"留给原定判断 · 不另调用",
    cooldown:"间隔或本小时限额内 · 未调用",busy:"前台优先 · 未调用",
    thinking:"已合并，正在判断 · 不代表已注意",failed:"判断未完成 · 不补做",
    expired:"现场已变化 · 未执行",judged:"已选择 · 见生活轨迹",limited:"本轮未预留 · 未调用"
  }[p.phase];
  return ["实时感知",p.objects?.map(k=>hd0Fixture(k)?.label).filter(Boolean).join("、"),
    p.count?p.count+" 次变化":"",text].filter(Boolean).join(" · ");
}
// The only remote capability passed here reads one page. No actor controls.
export function mountWatch(trace,current,toast,readHistory,synced=()=>false){
  const panel=document.querySelector('#panel');
  if(!panel?.querySelector)return ()=>{};
  const root=document.createElement('section');
  root.id='roomWatch';
  root.setAttribute('aria-label','实况调试');
  root.innerHTML='<div class="rw-top"><strong>房间观察</strong><small>北京时间</small>'+
    '<button data-rw="pin" type="button" aria-pressed="false">固定</button>'+
    '<button data-rw="copy" type="button">复制诊断</button></div>'+
    '<div class="rw-live"><div class="rw-head"><b data-rw="state"></b><span data-rw="stamp"></span></div>'+
    '<div class="rw-issue" data-rw="health"></div><div class="rw-pose" data-rw="formal"></div>'+
    '<div data-rw="pulse" class="rw-dim" hidden></div>'+
    '<div data-rw="schedule"></div><div class="rw-dim" data-rw="detail"></div></div>'+
    `<div id="rwContact" class="rw-dim">仅观察 · 走近后提供附近线索，按 E 叫${residentLabel}</div>`+
    '<button data-rw="inspect" type="button" aria-haspopup="dialog"><b>生活轨迹</b><span>最近 30 天</span><i aria-hidden="true">›</i></button>'+
    '<div class="rw-line"><em>画面</em><span data-rw="stage"></span></div>'+
    '<div class="rw-line"><em>同步</em><span data-rw="sync"></span></div>'+
    '<div class="rw-latest" data-rw="latest"></div>'+
    '<details data-rw="objects"><summary>物件引用 · HD0</summary>'+
    `<div class="rw-dim">工坊视角预览：「你」是${residentLabel}，「对方」是你。只展示当前场景，不表示她已注意到。</div>`+
    '<div class="rw-position" data-rw="refs" aria-label="当前物件引用"></div></details>'+
    '<details class="rw-books"><summary>查一本书 <span data-rw="name"></span></summary>'+
    '<select aria-label="查看实体书位置"></select>'+
    '<div data-rw="book" class="rw-position"></div>'+
    '<div class="rw-dim">按正式站位估算可见范围，不代表她已经注意到。这里只查看，不会移动书。</div></details>'+
    '<details class="rw-history" open><summary>本页时间线 <span data-rw="count"></span></summary>'+
    '<ol aria-label="最近观测"></ol><div class="rw-end"><span>最新在上 · 最多 40 条 · 刷新即清空</span>'+
    '<button type="button" data-rw="clear">清空</button></div></details>'+
    '<details><summary>同步详情</summary><div data-rw="numbers"></div>'+
    '<div class="rw-dim">心跳只表示服务更新过。决定编号变化表示完成了新决定；布局编号记录手动移书。倒计时是计划时间，不承诺届时成功。</div></details>';
  const find=k=>root.querySelector('[data-rw="'+k+'"]');
  const list=root.querySelector('ol'), select=root.querySelector('select');
  const textTop=root.querySelector('small');
  const anchor=panel.querySelector('.cline');
  anchor.after(root);
  mountTrajectory(find("inspect"),readHistory);
  panel.querySelector('h2').textContent='实况与调试';
  const note=panel.querySelector('#mark')?.parentElement?.nextElementSibling;
  if(note?.tagName==='P')note.textContent=`以下作息和参数仅影响本机演练，不会改变正式${residentLabel}的计划。`;
  const tools=document.querySelector('#settings');
  tools.title='实况与调试（C）';
  tools.setAttribute('aria-label','实况与调试（C）');
  const key=document.createElement('kbd');
  key.textContent='C';tools.append(key);
  select.add(new Option('跟随书架选中项','auto'));
  for(const b of editions)select.add(new Option(b.title,String(b.id)));
  let pinned=false,last=-1;
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'){if(pinned&&panel.hidden)unpin();return;}
    if(e.target===select||e.key===' '||e.key==='Enter')e.stopPropagation();
  });
  const text=(k,s)=>{const node=find(k); if(node.textContent!==(s||''))node.textContent=s||'';};
  function toggle(value){
    pinned=value;root.classList.toggle('rw-float',value);
    find('pin').setAttribute('aria-pressed',String(value));
    text('pin',value?'收回':'固定');
    textTop.textContent=value?'C 详情':'北京时间';
    if(value)root.scrollTop=0;
    if(value){
      document.body.append(root);
      if(!panel.hidden)panel.querySelector('#dismiss').click();
    }else anchor.after(root);
  }
  function unpin(){toggle(false);}
  find('pin').onclick=()=>toggle(!pinned);
  const id=s=>select.value==='auto'?(s?.library?.selected??0):Number(select.value);
  find('copy').onclick=async()=>{
    try{
      const {s}=current();
      await navigator.clipboard.writeText(trace.report(s,id(s)));
      toast('已复制诊断 · 仅状态、书位和本页事件');
    }catch{toast('未能复制，仍可直接查看本页时间线');}
  };
  find('clear').onclick=()=>{trace.clear();draw();};
  select.onchange=()=>draw();
  function draw(){
    if(pinned&&!panel.hidden){unpin();panel.scrollTop=0;}
    if(!pinned&&panel.hidden)return;
    const {s}=current();
    const snapshot=trace.facts(s);
    root.dataset.mode=snapshot.code;
    const info=synced(s)?pulseHint(s?.house?.dwelling?.pulse):"";
    if(find("pulse")){find("pulse").hidden=!info;text("pulse",info);}
    for(const k of ['state','health','stamp','formal','schedule','stage','sync','detail'])text(k,snapshot[k]);
    text('numbers',[snapshot.remote,snapshot.seq!=null?'心跳 #'+snapshot.seq:'',snapshot.since?'活动起点 '+snapshot.since:''].filter(Boolean).join('　')||'暂无数据');
    const n=id(s), b=trace.book(s,n);
    const visible=find('objects').open;
    text("refs",!visible?"":synced(s)?current().ai?.objectPreview?.(s)||"当前没有可引用的物件":"等待房间实况同步");
    text('name',title(n)+" · book."+n);
    text('book',b?'正式：'+b[0]+'　/　本机：'+b[1]+'\n按她的位置：'+b[2]:'暂时没有有效书位');
    if(last===trace.version)return;
    last=trace.version;
    const rows=trace.events();
    text('count',String(rows.length));
    text('latest',rows.length?rows[0].who+' · '+rows[0].text:'等待下一次变化');
    list.replaceChildren(...rows.map(row=>{
      const item=document.createElement('li');
      for(const part of ['at','who','text']){
        const v=document.createElement('span');
        v.textContent=row[part];item.append(v);
      }
      item.dataset.source=row.who;
      return item;
    }));
    if(!rows.length)list.textContent='等待下一次变化，不会自动发起操作。';
  }
  return draw;
}
