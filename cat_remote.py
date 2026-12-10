import csv,io,json,os,re,sys,time,urllib.request
from concurrent.futures import ThreadPoolExecutor
BASE='https://egyptdwa.com'
UA={'User-Agent':'Mozilla/5.0'}
def rep(m):
    print(m,flush=True)
    try: open('catalogue-report.txt','a',encoding='utf-8').write(m+'\n')
    except Exception: pass
def get(url,n=None):
    r=urllib.request.urlopen(urllib.request.Request(url,headers=UA),timeout=25)
    return r.read(n) if n else r.read()
if os.path.exists('data/catalogue.json') and os.path.getsize('data/catalogue.json')>1000000:
    rep('catalogue.json present %d bytes'%os.path.getsize('data/catalogue.json')); sys.exit(0)
t0=time.time()
try:
    h0=get(BASE+'/drugs').decode('utf-8','ignore')
except Exception as e:
    rep('list page 1 failed: '+str(e)[:100]); sys.exit(0)
letters=sorted(set(re.findall(r'/drugs\?letter=([^"&\']+)',h0)))
rep('letters %d'%len(letters))
CARD=re.compile(r'href="/m/(\d+)"(.{0,1400}?)</a>',re.S)
def parse_cards(h):
    out={}
    for m in CARD.finditer(h):
        did=m.group(1); blk=m.group(2)
        if did in out: continue
        nm=re.search(r'drug-card-name[^>]*>(.*?)<',blk,re.S)
        en=re.search(r'drug-card-en[^>]*>(.*?)<',blk,re.S)
        img=re.search(r'<img src="([^"]+)"',blk)
        sm=re.search(r'<small[^>]*>(.*?)</small>',blk,re.S)
        pr=re.search(r'<b[^>]*>([\d.,]+)\s*جنيه',blk)
        comp=upd=None
        if sm:
            parts=[re.sub(r'<[^>]+>','',p).strip() for p in sm.group(1).split('·')]
            comp=parts[0] or None
            if len(parts)>1:
                um=re.search(r'(\d{1,2}/\d{1,2}/\d{4})',parts[1])
                if um: upd=um.group(1)
        out[did]={'ar':(nm.group(1).strip() if nm else None),'en':(en.group(1).strip() if en else None),
                  'img':(img.group(1) if img else None),'mfr':comp,'upd':upd,
                  'price':float(pr.group(1).replace(',','')) if pr else None}
    return out
def page_job(args):
    L,p=args
    try: h=get(BASE+'/drugs?letter='+L+'&page=%d'%p).decode('utf-8','ignore')
    except Exception: return (p,{})
    return (p,parse_cards(h))
cards={}
for L in letters:
    try: h=get(BASE+'/drugs?letter='+L).decode('utf-8','ignore')
    except Exception: continue
    mx=1
    for m in re.finditer(r'page=(\d+)',h):
        try: mx=max(mx,int(m.group(1)))
        except Exception: pass
    mx=min(mx,600)
    cards.update(parse_cards(h))
    if mx>1:
        with ThreadPoolExecutor(max_workers=6) as ex:
            for p,d in ex.map(page_job,[(L,p) for p in range(2,mx+1)]):
                cards.update(d)
rep('cards %d in %.0fs'%(len(cards),time.time()-t0))
LDR=re.compile(r'<script type="application/ld\+json">(.*?)</script>',re.S)
def det_job(did):
    try:
        head=get(BASE+'/m/'+did,12000).decode('utf-8','ignore')
        m=LDR.search(head)
        if not m: return did,None
        d=json.loads(m.group(1)); me=d.get('mainEntity',{}) or {}
        desc=d.get('description','') or ''
        pm=re.search(r'في مصر\s*([\d.]+)\s*جنيه',desc)
        dm=re.search(r'آخر تحديث\s*([\d/]+)',desc)
        return did,{'ing':me.get('activeIngredient'),'form':me.get('dosageForm'),
                    'mfr':(me.get('manufacturer') or {}).get('name'),
                    'price':float(pm.group(1)) if pm else None,'chk':dm.group(1) if dm else None}
    except Exception:
        return did,None
ids=list(cards.keys())
det={}
with ThreadPoolExecutor(max_workers=8) as ex:
    for did,d in ex.map(det_job,ids):
        if d: det[did]=d
rep('details %d/%d in %.0fs'%(len(det),len(ids),time.time()-t0))
eg=[]
for path in ('eg_drugs.csv','data/eg_drugs.csv'):
    if os.path.exists(path):
        eg=list(csv.DictReader(open(path,encoding='utf-8-sig'))); break
if not eg:
    try:
        raw=get('https://raw.githubusercontent.com/mahmoudfalous/eg-drugs/main/data/eg_drugs.csv')
        eg=list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))
    except Exception as e:
        rep('eg-drugs unavailable: '+str(e)[:80])
def narm(s):
    s=re.sub(r'[\u064B-\u0652\u0640]','',str(s or '')).replace('أ','ا').replace('إ','ا').replace('آ','ا').replace('ى','ي').replace('ة','ه')
    s=re.sub(r'[^\w\u0600-\u06FF ]',' ',s)
    return re.sub(r'\s+',' ',s).strip()
def tkey(s): return ' '.join(sorted(narm(s).split()))
def root(s):
    s=(s or '').strip(); return s.split('.')[0].strip() if s else ''
bycat={}
import collections
ing2cat=collections.defaultdict(collections.Counter)
for r in eg:
    k=tkey(r.get('arabic'))
    if k and k not in bycat: bycat[k]=r
    ik=' '.join(sorted(narm(r.get('active')).replace('+',' ').split()))
    c=root(r.get('description'))
    if ik and c: ing2cat[ik][c]+=1
ingbest={}
for k,c in ing2cat.items():
    cat,cnt=c.most_common(1)[0]
    if cnt>=3: ingbest[k]=cat
FORM=[('أقراص','أقراص'),('قرص','أقراص'),('كبسول','كبسولات'),('شراب','شراب'),('معلق','معلق'),('بخاخ','بخاخ'),('سبراي','بخاخ'),
      ('قطرة','قطرة'),('نقط','قطرة'),('لبوس','لبوس'),('تحاميل','لبوس'),('أقماع','لبوس'),('أمبول','أمبولات'),('فيال','فيال'),
      ('أكياس','أكياس'),('كيس','أكياس'),('كريم','كريم'),('مرهم','مرهم'),('جل','جل'),('لوشن','لوشن'),('غسول','غسول'),
      ('شامبو','شامبو'),('محلول','محلول'),('بودرة','بودرة'),('مسحوق','بودرة'),('فوار','فوار')]
def form_of(ar,src):
    if src: return src
    a=ar or ''
    for k,v in FORM:
        if k in a: return v
    return None
def split_ing(s):
    if not s: return None,None
    s=s.strip()
    m=re.match(r'^(.*?)\s+([\d.,]+\s*(?:مجم/مل|مجم/5 مل|مجم|مج|جم|مل|%|وحدة|i\.?u\.?|IU)[^,]*)$',s)
    if m: return m.group(1).strip(), m.group(2).strip()
    return s,None
def slug_of(img,num):
    if img:
        b=os.path.basename(img).rsplit('.',1)[0]
        s=re.sub(r'-\d+$','',b)
        if s: return s
    return 'd'+num
CLSMAP=json.load(open('clsmap.json',encoding='utf-8')) if os.path.exists('clsmap.json') else {}
out=[];seen=set();dropped=0
for did,c in cards.items():
    d=det.get(did,{})
    price=d.get('price') if d.get('price') is not None else c.get('price')
    if price is None: dropped+=1; continue
    sid=slug_of(c.get('img'),did)
    if sid in seen: sid=sid+'-'+did
    seen.add(sid)
    ing,strength=split_ing(d.get('ing'))
    egd=bycat.get(tkey(c.get('ar')),{})
    cls=root(egd.get('description'))
    if not cls and ing: cls=ingbest.get(' '.join(sorted(narm(ing).replace('+',' ').split())),'')
    cls=cls if cls in CLSMAP else 'other'
    row={'id':sid,'ar':c.get('ar'),'en':c.get('en'),'ing':ing,'str':strength,
         'form':form_of(c.get('ar'),d.get('form')),'mfr':d.get('mfr') or c.get('mfr'),
         'price':price,'chk':d.get('chk') or c.get('upd'),'cls':cls,
         'img':os.path.basename(c.get('img')) if c.get('img') else None}
    u=(egd.get('uses') or '').strip()
    if u: row['u']=u
    out.append(row)
keys=['id','ar','en','ing','str','form','mfr','price','chk','cls','img','u']
os.makedirs('data',exist_ok=True)
json.dump({'v':2,'src':'egyptdwa.com + eg-drugs (CC BY 4.0)','keys':keys,'cls':CLSMAP,
           'rows':[[o.get(k) for k in keys] for o in out]},
          open('data/catalogue.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
by=collections.defaultdict(list)
for o in out:
    if o['ing'] and o['str'] and o['form']: by[(o['ing'],o['str'],o['form'])].append(o)
subs={}
for k,v in by.items():
    if len(v)<2: continue
    v.sort(key=lambda x:x['price']); ch=v[0]
    for o in v[1:]:
        if o['price']>ch['price']: subs[o['id']]=ch['id']
json.dump(subs,open('data/subs.json','w'),ensure_ascii=False,separators=(',',':'))
rep('catalogue rows=%d dropped=%d bytes=%d subs=%d total %.0fs'%(len(out),dropped,os.path.getsize('data/catalogue.json'),len(subs),time.time()-t0))
