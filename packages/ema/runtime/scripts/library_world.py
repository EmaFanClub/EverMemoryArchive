"""Public shelf. A browser action is a link on the current page, never an arbitrary URL.
Only the public-domain reading copy is pinned. Other public chapters stay in the reader's
session; no credentials, headless login, script execution, crawler or bulk export.
"""
import hashlib,html,json,re,urllib.request as req
from dataclasses import dataclass
from pathlib import Path

import os
SHELF=Path(os.environ.get('LIFE_SHELF',Path(__file__).resolve().parents[1]/'shelf'))
BASE='https://www.yamibo.com'
LIST=BASE+'/novel/list?q=1'
CLASSIC='https://www.kepub.net/book/40823/10001'
CLASSIC_TITLE='丽石的日记'
class Limited(req.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
def fetch(url):
    # One second attempt only for public GET transport timeouts, never access denials or model calls.
    try:return _read(url,7)
    except (TimeoutError,ConnectionResetError):
        return _read(url,13)
    except req.URLError as err:
        if not isinstance(err.reason,(TimeoutError,ConnectionResetError)):raise
        return _read(url,13)
def _read(url,seconds):
    if url not in (LIST,CLASSIC) and not re.fullmatch(re.escape(BASE)+r'/novel/(?:[0-9]{1,10}|view-chapter\?id=[0-9]{1,12})',url):
        raise ValueError('不在这台电脑的书库里')
    with req.build_opener(Limited).open(req.Request(url,headers={'User-Agent':'EMA-Shelf/0.1 personal reader','Accept':'text/html'}),timeout=seconds) as r:
        buf=r.read(1000001)
        if len(buf)>1000000 or r.status!=200 or r.headers.get_content_type()!='text/html':raise ValueError('页面不可用')
        return buf.decode('utf-8-sig')

def clean(txt):
    return re.sub(r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]','',html.unescape(re.sub(r'<[^>]*>','',txt))).strip()
def prose(markup):
    if re.search(r'<(?:script|iframe|style|img|svg|form)\b|登录后|仅限会员|付费阅读|解锁章节|需先登录',markup,re.I):raise ValueError('请到原站阅读')
    text='\n'.join(p for p in map(clean,re.split(r'<(?:br\b[^>]*|/?p(?:\s[^>]*)?)>',markup,flags=re.I)) if p)
    if not 240<=len(text)<=60000:raise ValueError('无法确认正文，保留原书')
    return text
def sha(text):return hashlib.sha256(text.encode()).hexdigest()
@dataclass(frozen=True)
class Book:
    title:str
    author:str
    section:str
    source:str
    url:str
    text:str
    @property
    def edition(self):return sha(self.url+'\n'+self.text)
    @property
    def details(self):return {**{k:v for k,v in vars(self).items() if k!='text'},'edition':self.edition}
def classic():
    meta=json.loads((SHELF/'edition.json').read_text('utf8'))
    text=(SHELF/'40823.txt').read_text('utf8')
    if sha(text)!=meta['digest'] or meta['url']!=CLASSIC:raise ValueError('书本与版本不符')
    return Book(CLASSIC_TITLE,'庐隐','短篇','可阅文学',CLASSIC,text)
def pin():
    b=fetch(CLASSIC)
    if '<title>《丽石的日记》' not in b:raise ValueError('来源已改变')
    text=prose(re.search(r'<div id="content"[^>]*>(.*?)</div>',b,re.S)[1])
    assert len(text)>5200
    (SHELF/'40823.txt').write_bytes(text.encode())
    (SHELF/'edition.json').write_text(json.dumps(dict(url=CLASSIC,digest=sha(text),size=len(text))),encoding='utf8')
    print('public source',CLASSIC,'normalized',len(text),'paragraphs',text.count('\n')+1,'sha256',sha(text))
def item(title,by,op,url='',**rest):
    return dict(label=title,by=by,op=op,url=url,**rest)
def recent():
    b=fetch(LIST)
    rows=re.findall(r'<a href="/novel/(\d+)">([^<>]+)</a></td><td><a [^>]+>([^<]+)</a>',b)
    if not rows:raise ValueError('没有可确认的书目')
    return [item(clean(name)[:80],clean(by)[:44],'contents',BASE+'/novel/'+n) for n,name,by in rows[:50]]
def matches(b,link):
    # Index pages abbreviate long titles with an ellipsis. Compare the full header, not prose.
    title=re.search(r'<title>(.*?)</title>',b,re.S)
    if not title:return False
    actual=clean(title[1]).removesuffix(' - 百合会')
    short=link['label']
    return actual==short or (short.endswith('…') and len(short)>4 and actual.startswith(short[:-1]))
def contents(link):
    b=fetch(link['url'])
    if not matches(b,link):raise ValueError('书名不匹配')
    rows=re.findall(r'href="/novel/view-chapter\?id=(\d+)">([^<>]*)</a>',b)
    if not rows:raise ValueError('本站没有开放章节')
    return [item(clean(title)[:72],link['by'],'chapter',BASE+'/novel/view-chapter?id='+n,work=link['label']) for n,title in rows]
def chapter(link):
    b=fetch(link['url'])
    m=re.search(r'<div id="txt"\s[^>]*>.*?<div class="panel-body">(.*?)</div>',b,re.S)
    if not m or not '<p>' in m[1] or not matches(b,link):raise ValueError('本章请到原站阅读')
    return Book(link['work'],link['by'],clean(re.search(r'<title>(.*?)</title>',b,re.S)[1]).removesuffix(' - 百合会'),'百合会',link['url'],prose(m[1]))

if __name__=='__main__':
    import sys
    if sys.argv[-1]=='pin':pin()
    else:
        a=recent()
        choice=next((r for r in a if r['label']=='桃花渡往事'),a[0])
        b=contents(choice)
        print('live catalog',len(a),'links; selected',choice['label'],'toc size',len(b),'first link',b[0]['url'],flush=True)
        c=chapter(b[0])
        print('read-only preview chars',len(c.text),'hash',sha(c.text),'NO persist')
