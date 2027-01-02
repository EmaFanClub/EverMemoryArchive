import { list, history, send, wave, shareStatus, events, type Partner, type Message } from "./directory.js";

type Thread = {
  partner: Partner;
  messages: Message[];
  draft: string;
  reading?: boolean;
  acting?: boolean;
  pending?: string;
  uncertain?: string;
  error?: string;
};

const threads = new Map<string, Thread>();
let current: Thread | undefined;
let stream: EventSource | undefined;
let announced = 0;

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

byId("app").innerHTML = `
  <aside>
    <header>
      <h1><strong>EMA</strong> Studio</h1>
      <button id="refresh" title="刷新伙伴和消息" aria-label="刷新伙伴和消息">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6"/>
        </svg>
      </button>
    </header>
    <nav id="partners" aria-label="伙伴"></nav>
  </aside>
  <main>
    <header><h2 id="name">消息</h2><span id="status" role="status"></span></header>
    <ol id="messages" aria-label="消息记录" tabindex="0"></ol>
    <section>
      <div id="warning" hidden>
        <details id="receipt"><summary>发送结果未确认，请刷新核对。查看原文</summary><p id="original"></p></details>
        <button id="dismiss">知道了</button>
      </div>
      <form id="composer" hidden>
        <textarea id="draft" aria-label="消息内容" rows="2" placeholder="写消息…"></textarea>
        <button id="wave" type="button" title="向伙伴挥手，不发送文字">挥手</button>
        <button id="share" type="button" aria-controls="share-form">分享近况</button>
        <button id="send" type="submit" title="发送 (Ctrl / ⌘ + Enter)">发送</button>
      </form>
      <form id="share-form" hidden>
        <label for="activity">让她知道你在做什么，会记为经历，不是发消息。</label>
        <textarea id="activity" rows="2" maxlength="120" required placeholder="例如：在阳台给花浇水（最多 120 字）"></textarea>
        <button id="cancel" type="button">取消</button>
        <button id="confirm" type="submit">分享</button>
      </form>
    </section>
  </main>`;

const nav = byId("partners");
const refresh = byId<HTMLButtonElement>("refresh");
const log = byId("messages");
const status = byId("status");
const form = byId<HTMLFormElement>("composer");
const draft = byId<HTMLTextAreaElement>("draft");
const gesture = byId<HTMLButtonElement>("wave");
const share = byId<HTMLButtonElement>("share");
const sharing = byId<HTMLFormElement>("share-form");
const activity = byId<HTMLTextAreaElement>("activity");
const cancel = byId<HTMLButtonElement>("cancel");
const confirmShare = byId<HTMLButtonElement>("confirm");
const submit = byId<HTMLButtonElement>("send");
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", style = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = style;
  return element;
}

function avatar(partner: Partner) {
  const face = node("span", Array.from(partner.name)[0], "avatar");
  face.setAttribute("aria-hidden", "true");
  if (partner.avatar) {
    const image = node("img");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => image.remove();
    image.src = partner.avatar;
    face.append(image);
  }
  return face;
}

function label({ name, host }: Partner) {
  const caption = node("span", "", "label");
  caption.append(node("span", name));
  if (host) caption.append(node("small", host));
  caption.title = host ? name + " · " + host : name;
  return caption;
}

function bubble(partner: Partner, role: Message["role"], text: string, label: string) {
  const item = node("li", "", role);
  if (role === "companion") item.append(avatar(partner));
  const content = node("div");
  content.setAttribute("aria-label", role === "user" ? "我" : partner.name);
  content.append(node("p", text));
  if (label) content.append(node("small", label));
  item.append(content);
  return item;
}

function updateButton() {
  const blocked = !current || !!current.partner.paused || !!current.reading ||
    !!current.pending || !!current.uncertain || !!current.acting;
  gesture.disabled = share.disabled = blocked || form.hidden;
  submit.disabled = blocked || form.hidden || !draft.value.trim();
  cancel.disabled = !!current?.acting;
  activity.disabled = !!current?.partner.paused || cancel.disabled;
  confirmShare.disabled = blocked || sharing.hidden || !activity.value.trim() || activity.value.length > 120;
}

function showShare(open: boolean) {
  const atBottom = log.scrollHeight - log.clientHeight - log.scrollTop < 12;
  form.hidden = open || !current;
  sharing.hidden = !open;
  activity.value = "";
  updateButton();
  if (atBottom) log.scrollTop = log.scrollHeight;
}

function render(thread: Thread, preserveScroll = false) {
  if (current !== thread) return;
  const top = log.scrollTop;
  const atBottom = log.scrollHeight - log.clientHeight - top < 12;
  const paused = !!thread.partner.paused;
  draft.disabled = paused;
  status.textContent = thread.reading ? "读取中…" : thread.error || (paused ? "已暂停 · 只读" : "");
  const items = thread.messages.map(({ role, text, at }) => {
    const time = at ? Date.parse(at) : NaN;
    return bubble(thread.partner, role, text, Number.isFinite(time) ? date.format(time) : "");
  });
  if (thread.pending) items.push(bubble(thread.partner, "user", thread.pending, "正在发送"));
  if (!items.length && !thread.reading && !thread.error) items.push(node("li", "暂无消息", "empty"));
  log.replaceChildren(...items);
  byId("warning").hidden = !thread.uncertain;
  byId("original").textContent = thread.uncertain || "";
  updateButton();
  log.scrollTop = preserveScroll && !atBottom ? top : log.scrollHeight;
}

// 首包、重连和发送中的通知只记最新序号；已有请求完成后按需补读。
function catchUp(thread: Thread) {
  if (current !== thread || thread.reading || thread.pending) return;
  if (announced > Number(thread.messages.at(-1)?.id ?? 0)) void read(thread, true);
}

function follow(thread?: Thread) {
  stream?.close();
  stream = undefined;
  announced = 0;
  if (!thread) return;
  try { stream = events(thread.partner); }
  catch { return; } // 无法订阅时仍走原有读取和手动刷新。
  const source = stream;
  source.onmessage = ({ data }) => {
    if (source !== stream || !/^\d+$/.test(data)) return;
    announced = Math.max(announced, Number(data));
    catchUp(thread);
  };
}

function select(thread: Thread) {
  if (current !== thread) {
    current = thread;
    draft.value = thread.draft;
    showShare(false);
    byId<HTMLDetailsElement>("receipt").open = false;
  }
  byId("name").replaceChildren(label(thread.partner));
  nav.querySelectorAll("button").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.key === thread.partner.key));
  });
  follow(thread);
  if (thread.pending || thread.reading) return render(thread);
  void read(thread);
}

async function read(thread: Thread, background = false) {
  announced = 0;
  thread.reading = true;
  thread.error = "";
  if (background) updateButton();
  else render(thread);
  try {
    thread.messages = await history(thread.partner);
  } catch {
    thread.error = "未能读取消息，请刷新";
  } finally {
    thread.reading = false;
    render(thread, background);
    catchUp(thread);
  }
}

async function load() {
  refresh.disabled = true;
  status.textContent = "读取中…";
  try {
    const partners = await list();
    nav.replaceChildren(...partners.map(partner => {
      const thread = threads.get(partner.key) ?? { partner, messages: [], draft: "" };
      thread.partner = partner;
      threads.set(partner.key, thread);
      const button = node("button");
      button.dataset.key = partner.key;
      button.append(avatar(partner), label(partner));
      button.onclick = () => select(thread);
      return button;
    }));
    const selected = current;
    if (selected && partners.some(p => p.key === selected.partner.key)) {
      select(selected);
    } else {
      follow();
      current = undefined;
      draft.value = "";
      showShare(false);
      byId("warning").hidden = true;
      byId("name").textContent = "消息";
      const hint = partners.length ? "选择一位伙伴，查看消息" : "检查 Penguin 的「机器」连接，再点刷新。";
      log.replaceChildren(node("li", hint, "empty"));
      status.textContent = "";
    }
  } catch {
    status.textContent = "未能读取伙伴，请刷新";
  } finally {
    refresh.disabled = false;
  }
}

draft.oninput = () => {
  if (current) current.draft = draft.value;
  updateButton();
};

draft.onkeydown = event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing) {
    event.preventDefault();
    if (!event.repeat && !submit.disabled) form.requestSubmit();
  }
};

function requestId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

share.onclick = () => { showShare(true); activity.focus(); };
cancel.onclick = () => { showShare(false); share.focus(); };
activity.oninput = updateButton;
gesture.onclick = () => act("挥手");
sharing.onsubmit = event => {
  event.preventDefault();
  void act("分享");
};

async function act(action: "挥手" | "分享") {
  const thread = current;
  if (!thread || (action === "挥手" ? gesture : confirmShare).disabled) return;
  thread.acting = true;
  updateButton();
  status.textContent = `正在${action}…`;
  try {
    if (action === "挥手") await wave(thread.partner, requestId());
    else await shareStatus(thread.partner, requestId(), activity.value.trim());
    if (current !== thread) return;
    if (action === "分享") showShare(false);
    if (!thread.partner.paused) status.textContent = `已${action}`;
  } catch {
    if (current === thread && !thread.partner.paused) status.textContent = `${action}未确认`;
  } finally {
    thread.acting = false;
    updateButton();
  }
}

form.onsubmit = async event => {
  event.preventDefault();
  const thread = current;
  if (!thread || submit.disabled) return;
  const text = draft.value;
  thread.pending = text;
  draft.value = thread.draft = "";
  render(thread);
  try {
    thread.messages = await send(thread.partner, text, requestId());
    thread.error = "";
  } catch {
    thread.uncertain = text;
  } finally {
    thread.pending = undefined;
    render(thread, true);
    catchUp(thread);
  }
};

byId("dismiss").onclick = () => {
  if (!current) return;
  current.uncertain = undefined;
  render(current);
};
refresh.onclick = load;
void load();
