"""The room is state, not a screenshot. Both visitors and agents invoke visible links.
Presentation (camera, line tracking) is independent of reading evidence."""
import json,math,os,time
from pathlib import Path
from library_world import Book,item,classic,contents,chapter,recent,sha,CLASSIC,LIST,BASE
COLS,ROWS=21,17
STOP='，。；：、！？…—”’》」』）】〕〉,.!?:;)]'
OPEN='“‘《「『（【〔〈(['

def paginate(text):
    # Exact unicode character spans in normalized prose. A paragraph break belongs
    # to its last line; two ems of indentation and folios aren't source text.
    pages=[];page=[];start=0
    while start<len(text):
        indent=2 if start==0 or text[start-1]=='\n' else 0
        end=text.find('\n',start)
        if end<0:end=len(text)
        limit=min(end,start+COLS-indent)
        if limit<end:
            while limit>start+1 and (text[limit] in STOP or text[limit-1] in OPEN):limit-=1
        else:limit+=int(end<len(text))
        page.append(dict(a=start,b=limit,s=text[start:limit].rstrip('\n'),inset=indent))
        start=limit
        if len(page)==ROWS-(3 if not pages else 0) or start==len(text):
            pages.append(dict(number=len(pages)+1,a=page[0]['a'],b=page[-1]['b'],lines=page))
            page=[]
    assert ''.join(text[p['a']:p['b']] for p in pages)==text and pages
    return pages

def node(name,path,rows):return dict(title=name,address=path,links=rows,offset=0)
def lamp():return item('丽石的日记','庐隐  /  可阅文学','classic',CLASSIC)

class Room:
    def __init__(self,home=None,bili=None,*,stocked=True):
        self.root=Path(home or os.environ.get('ROOM_HOME','local/reader'))
        self.root.mkdir(parents=True,exist_ok=True)
        self.file=self.root/'marks.json'
        self.marks=json.loads(self.file.read_text('utf8')) if self.file.exists() else {}
        self.bili=bili
        self.rev=0;self.shot=0;self.history=[];self.nodes={};self.tab=None
        if not stocked:
            self.book=None
            self.tab=node('书桌','ema://desk',[])
            self.clock=0
            self.end=True
            return
        self.mount(classic())
        self.home()
    def mount(self,book,link=None):
        rows=getattr(book,'sheets',None) or paginate(book.text)
        self.book=book; self.pages=rows
        mem=self.marks.get(book.edition,{})
        at=mem.get('at',0)
        p=next((p for p in rows if p['a']<=at<p['b']),rows[0])
        self.spread=(p['number']-1)//2*2+1 if hasattr(book,'sheets') else p['number']//2*2;self.reflow()
        self.line=next((i for i,r in enumerate(self.lines) if r['a']<=at<r['b']),0)
        self.nodes[book.edition]=book
        self.rev+=1
        self.mark(link)
    def reflow(self):
        def page(n):return self.pages[n-1] if 1<=n<=len(self.pages) else dict(number=n,a=0,b=0,lines=[])
        self.leaves=[page(self.spread),page(self.spread+1)]
        self.lines=[{**l,'number':p['number'],'row':i,'side':side} for side,p in enumerate(self.leaves) for i,l in enumerate(p['lines'])]
        self.line=0;self.clock=0;self.end=False
    def mark(self,link=None):
        if self.book is None:return
        mem=self.marks.setdefault(self.book.edition,{})
        if link:mem['link']=link
        mem.update(at=self.cursor['a'],n=self.cursor['number'],row=self.cursor['row'],ts=time.time_ns())
        temp=self.file.with_suffix('.tmp');temp.write_text(json.dumps(self.marks,ensure_ascii=False),encoding='utf8')
        temp.replace(self.file)
    @property
    def cursor(self):return self.lines[self.line]
    def span(self):return self.book.text[self.lines[0]['a']:self.lines[-1]['b']]
    @property
    def can_next(self):return self.spread+2<=len(self.pages)
    def turn(self,delta):
        if delta not in (-1,1) or not 0<=self.spread+delta*2<=len(self.pages):return False
        self.spread+=delta*2;self.reflow();self.rev+=1;self.mark()
        return True
    def follow(self,seconds):
        if self.end:return
        self.clock+=max(0,min(seconds,.2))
        if self.clock>=self.duration:
            if self.line+1==len(self.lines):self.end=True
            else:self.line+=1;self.clock=0;self.mark()
    @property
    def duration(self):
        s=self.cursor['s']
        return .43+len(s)/6.3+sum(.11 for x in s if x in STOP)
    def eyes(self):
        l=self.cursor
        frac=min(1.,self.clock/self.duration)
        col=l['inset']+.55+math.floor(frac*5)/5*max(0,len(l['s'])-1)
        x=(.067 if l['side'] else -.067)+(.1334/900)*(93+34*col-450)
        y=.1783*(.5-(137+57*(l['row']+(3 if l['number']==1 else 0)))/1200)
        return x*.97,y
    def home(self):
        links=[item('百合会','原创小说  /  最近更新','recent',LIST),lamp()]
        if self.bili:links.append(item('哔哩哔哩','游客浏览  /  未接账号','bili'))
        resume=[m for m in sorted(self.marks.values(),key=lambda m:-m['ts']) if m.get('link')]
        for m in resume[:10]:
            link=m['link']
            if link.get('op')=='chapter' and str(link.get('url','')).startswith(BASE+'/novel/view-chapter?id='):
                links.append(item(link['work']+'  ·  '+link['label'],'续读  /  第 '+str(m['n'])+' 页','resume',link['url'],link=link))
        self.history.clear()
        self.tab=node('夜读书架','ema://desk',links);self.rev+=1
    def window(self):
        t=self.tab;s=t['offset']
        return {**t,'links':t['links'][s:s+5],'count':len(t['links']),'back':bool(self.history)}
    def observe(self):
        if self.book is None:return dict(desk=self.window(),bili=False)
        w=self.window()
        return dict(rev=self.rev,book=self.book.details,spread=self.spread,total=len(self.pages),
          leaves=self.leaves,desk=w,next=self.can_next,prev=self.spread>0,bili=bool(self.bili))
    def tick(self):
        return dict(n=self.cursor['number'],line=self.cursor['row'],end=self.end,shot=self.shot,rev=self.rev)
    def navigate(self,op):
        if op=='home':self.home()
        elif op=='back' and self.history:self.tab=self.history.pop();self.rev+=1
        elif op in ('later','earlier'):
            k=self.tab['offset']+(5 if op=='later' else -5)
            if not 0<=k<len(self.tab['links']):raise ValueError('没有更多')
            self.tab['offset']=k;self.rev+=1
        else:raise ValueError('无此操作')
    def fetch_link(self,rev,index):
        """Fetch off the render thread; no state change until commit and revision check."""
        links=self.window()['links']
        if rev!=self.rev or type(index)!=int or not 0<=index<len(links):raise ValueError('旧页面')
        link=links[index];op=link['op']
        if op=='resume':link=link['link'];op=link['op']
        if op=='classic':return classic(),None
        if op=='recent':return node('百合会  /  原创小说',LIST,recent()),None
        if op=='contents':return node(link['label'],link['url'],contents(link)),None
        if op=='chapter':
            saved=next((b for b in self.nodes.values() if b.url==link['url']),None)
            return saved or chapter(link),link
        if op in ('bili','inspect') and self.bili:return self.bili(link),None
        raise ValueError('只读窗口')
    def commit(self,rev,result):
        if rev!=self.rev:raise ValueError('页面变了，忽略旧请求')
        page,link=result
        if isinstance(page,Book):
            self.mount(page,link);self.shot=1
        else:
            self.history=(self.history+[self.tab])[-12:]
            self.tab=page;self.rev+=1;self.shot=2
    def agent(self):
        """No raster image, browser token, history or unseen page enters this view."""
        d=self.window()
        return {'版本':self.rev,'电脑':d['title'],'可选':[(i,l['label'],l['by']) for i,l in enumerate(d['links'])],
                '书名':self.book.title,'章节':self.book.section,'书页':self.cursor['number'],
                '来源':self.book.source,'行':self.cursor['row']+1,'纸面内容':self.span(),'下一张':self.can_next}
    def fragment(self):
        i=self.cursor['a']
        s=self.book.text
        while i>self.lines[0]['a'] and s[i-1] not in '。！？\n':i-=1
        first=s[i:self.lines[-1]['b']].split('\n')[0]
        return next((first[:k+1] for k,c in enumerate(first) if c in '。！？' and k>0),first).strip()
