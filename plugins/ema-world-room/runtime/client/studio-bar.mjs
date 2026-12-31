// There is one live utterance, whether the player is walking or typing.
// The saved transcript is read only on demand. It has no path to speech,
// action dispatch, model input, or the delivery outbox.
export function studioBar(doc, voice, info, pause, archive) {
  const $ = sel => doc.querySelector(sel);
  const chat = $("#conversation"), lines = $("#lines"), input = $("#text");
  const say = $("#say"), head = $("#conversation .cline"), help = $("#conversation .help");
  const live = doc.createElement("div");
  live.id = "liveSpeech";
  say.before(live);
  live.append(say);
  say.querySelector("p").setAttribute("aria-live","polite");
  say.querySelector("p").setAttribute("aria-atomic","true");
  const history = doc.createElement("button");
  history.id = "historyToggle";
  history.type = "button";
  history.setAttribute("aria-controls", "lines");
  input.before(history);
  head.append(pause, info);
  $("#sendButton").before(voice);
  $("#sendButton").after($("#shut"));
  $("#sendButton").setAttribute("aria-label","发送");
  $("#shut").setAttribute("aria-label","收起输入栏");
  const scope=doc.createElement("small");
  scope.id="roomHistoryScope";
  if(!archive){
    const empty=doc.createElement("span");
    empty.textContent="本次还没有消息。";
    scope.append(empty,"这里只回看本次进房后的近期消息。");
    lines.append(scope);
  }
  let current, older, pending=false, cursor, loaded=false;
  async function recall(){
    if(!archive||pending||loaded&&!cursor)return;
    if(!older){
      older=doc.createElement("section");
      older.id="roomHistory";
      older.setAttribute("aria-live","off");
      lines.prepend(older);
    }
    let button=older.querySelector("button");
    if(!button){
      button=doc.createElement("button");button.type="button";button.onclick=recall;
      older.prepend(button);
    }
    pending=button.disabled=true;
    button.textContent="正在找回之前的对话…";
    const anchor=cursor&&button.nextElementSibling;
    const ids=()=>Array.from(lines.querySelectorAll(":scope > p"),p=>p.turnId).filter(Boolean);
    try{
      const exclude=ids();
      const page=await archive.load({exclude,cursor});
      if(!page?.ok||!Array.isArray(page.rows)||(!loaded&&ids().join()!==exclude.join()))throw Error();
      const past=doc.createDocumentFragment();
      for(const row of page.rows){
        const p=doc.createElement("p"),who=doc.createElement("b");
        const me=row.role==="user";
        who.textContent=me?"你":archive.name;
        if(me)who.className="self";
        p.append(who,doc.createTextNode(row.text));
        const at=new Date(row.at);
        if(Number.isFinite(at.getTime()))p.title=at.toLocaleString();
        past.append(p);
      }
      const y=anchor?.getBoundingClientRect().top;
      button.after(past);
      cursor=page.cursor;
      loaded=true;
      if(cursor)button.textContent="更早的对话";
      else if(older.querySelector("p"))button.remove();
      else {
        scope.textContent="未查到更早的房间文字记录。";
        button.replaceWith(scope);
      }
      if(anchor)lines.scrollTop+=anchor.getBoundingClientRect().top-y;
      else lines.scrollTop=lines.scrollHeight;
    }catch{button.textContent="暂时没取到记录 · 再试一次";}
    finally{pending=button.disabled=false;}
  }
  function review(on) {
    head.hidden = lines.hidden = help.hidden = !on;
    chat.toggleAttribute("data-history",on);
    history.textContent = on ? "返回" : "回看";
    history.title = on ? "回到当前对话" : archive?"回看和"+archive.name+"的对话":"回看本次对话";
    history.setAttribute("aria-expanded",String(on));
    if (on) {lines.scrollTop = lines.scrollHeight;if(!loaded)void recall();}
  }
  review(false);
  history.onclick = () => {
    review(lines.hidden);
    if (lines.hidden) input.focus({preventScroll:true});
  };
  return {
    show(open) {
      review(false);
      if (open) {
        chat.prepend(live);
        say.hidden = !say.querySelector("p").textContent;
      } else $("#dock").prepend(live);
    },
    back() {
      if (lines.hidden) return false;
      review(false);
      input.focus({preventScroll:true});
      return true;
    },
    // An invitation must remain actionable even with history closed.
    invite(ask, label, answers, badge) {
      current?.finish("邀请已结束");
      const offer = doc.createElement("div");
      offer.id = "roomOffer";
      offer.setAttribute("role","group");
      offer.setAttribute("aria-label",label);
      offer.textContent = label;
      const finish = text => {
        if (current?.ask !== ask) return;
        clearTimeout(current.timer);
        offer.remove();
        badge.textContent = text;
        current = null;
      };
      for (const [title, choose] of answers) {
        const b = doc.createElement("button");
        b.type = "button";
        b.textContent = title;
        b.onclick = () => finish(choose());
        offer.append(b);
      }
      current = {ask, finish, timer:setTimeout(()=>finish("邀请已结束"),25000)};
      live.append(offer);
    },
    sync(ask) {
      if (current && current.ask !== ask) current.finish("邀请已结束");
    },
  };
}
