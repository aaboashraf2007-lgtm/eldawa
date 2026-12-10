import os,re,sys,time,json,shutil,subprocess
from concurrent.futures import ThreadPoolExecutor
REP=[]
def say(m):
    REP.append(m); print(m,flush=True)
    try: open('photos-report.txt','w',encoding='utf-8').write('\n'.join(REP)+'\n')
    except Exception: pass
safe=lambda s: re.sub(r'[^a-zA-Z0-9._-]','-',s)
BATCH=int(os.environ.get('PHOTO_BATCH','4000'))
SIZE=int(os.environ.get('PHOTO_SIZE','160'))
Q=int(os.environ.get('PHOTO_Q','72'))
FF=shutil.which('ffmpeg')
say('ffmpeg=%s batch=%d size=%d q=%d'%(bool(FF),BATCH,SIZE,Q))
if not FF: say('FATAL no ffmpeg'); raise SystemExit(0)
VF="scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=white"%(SIZE,SIZE,SIZE,SIZE)
P='data/catalogue.json'
if not os.path.exists(P): say('FATAL no catalogue'); raise SystemExit(0)
d=json.load(open(P,encoding='utf-8'))
keys=d['keys']; rows=d['rows']
ix={k:i for i,k in enumerate(keys)}
if 'ph' not in ix: keys.append('ph'); ix['ph']=len(keys)-1
    # pad rows
for r in rows:
    while len(r)<len(keys): r.append(None)
def imgsplit(b):
    return safe(b.rsplit('.',1)[0]) if b else None
os.makedirs('photos',exist_ok=True)
todo=[]; have=0
for r in rows:
    b=r[ix['img']]
    if not b: r[ix['ph']]=None; continue
    s=imgsplit(b)
    if not s: r[ix['ph']]=None; continue
    out='photos/%s.webp'%s
    if os.path.exists(out) and os.path.getsize(out)>200:
        r[ix['ph']]=out; have+=1
    else:
        r[ix['ph']]=None; todo.append((out,'https://egyptdwa.com/uploads/drugs/'+b))
say('rows=%d have=%d missing=%d batch=%d'%(len(rows),have,len(todo),min(BATCH,len(todo))))
todo=todo[:BATCH]
t0=time.time(); ok=[0]; errs=[]
def one(t):
    out,url=t; last=''
    for attempt in (1,2):
        try:
            p=subprocess.run([FF,'-y','-loglevel','error','-rw_timeout','15000000','-i',url,'-vf',VF,'-frames:v','1','-quality',str(Q),'-compression_level','6',out],capture_output=True,text=True,timeout=90)
            if os.path.exists(out) and os.path.getsize(out)>200: ok[0]+=1; return
            last=(p.stderr or '')[-70:]
        except Exception as e: last=str(e)[:70]
    if len(errs)<15: errs.append(os.path.basename(out)+' :: '+last.replace('\n',' '))
if todo:
    with ThreadPoolExecutor(max_workers=8) as ex: list(ex.map(one,todo))
    for r in rows:
        b=r[ix['img']]
        if b:
            s=imgsplit(b)
            if s and os.path.exists('photos/%s.webp'%s) and os.path.getsize('photos/%s.webp'%s)>200: r[ix['ph']]='photos/%s.webp'%s
withph=sum(1 for r in rows if r[ix['ph']])
json.dump({'v':d.get('v',2),'src':d.get('src',''),'keys':keys,'cls':d.get('cls',{}),'rows':rows},open(P,'w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
say('done ok=%d failed=%d withph=%d/%d elapsed=%.0fs size=%.1fMB'%(ok[0],len(todo)-ok[0],withph,len(rows),time.time()-t0,os.path.getsize(P)/1048576.0))
for e in errs: say('ERR '+e)
