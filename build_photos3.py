import os,re,sys,time,subprocess
from concurrent.futures import ThreadPoolExecutor
REP=[]
def say(m):
    REP.append(m); print(m,flush=True)
    try: open('photos-report.txt','w',encoding='utf-8').write('\n'.join(REP)+'\n')
    except Exception: pass
safe=lambda s: re.sub(r'[^a-zA-Z0-9._-]','-',s)
VF="scale=160:160:force_original_aspect_ratio=decrease,pad=160:160:(ow-iw)/2:(oh-ih)/2:color=white"
say('python '+sys.version.split()[0])
try:
    v=subprocess.run(['ffmpeg','-version'],capture_output=True,text=True)
    say('ffmpeg rc=%d %s'%(v.returncode,(v.stdout or '').split('\n')[0][:90]))
    ff=v.returncode==0
except Exception as e:
    say('ffmpeg missing: '+str(e)[:80]); ff=False
if not ff:
    say('FATAL no ffmpeg'); raise SystemExit(0)
os.makedirs('photos',exist_ok=True)
rows=[l.rstrip('\n').split('\t') for l in open('photos.tsv',encoding='utf-8') if l.strip()]
rows=[r for r in rows if len(r)>1]
todo=[r for r in rows if not (os.path.exists('photos/%s.webp'%safe(r[0].strip())) and os.path.getsize('photos/%s.webp'%safe(r[0].strip()))>200)]
say('rows=%d todo=%d'%(len(rows),len(todo)))
t0=time.time(); ok=[0]; errs=[]
def one(r):
    rid,src=r[0].strip(),r[1].strip()
    out='photos/%s.webp'%safe(rid)
    url='https://egyptdwa.com'+src
    last=''
    for attempt in (1,2):
        try:
            p=subprocess.run(['ffmpeg','-y','-loglevel','error','-rw_timeout','15000000','-i',url,'-vf',VF,'-frames:v','1','-quality','72','-compression_level','6',out],capture_output=True,text=True,timeout=90)
            if os.path.exists(out) and os.path.getsize(out)>200:
                ok[0]+=1; return
            last=(p.stderr or '')[-90:].replace('\n',' ')
        except Exception as e:
            last=str(e)[:90]
    if len(errs)<12: errs.append(rid+' :: '+last)
with ThreadPoolExecutor(max_workers=8) as ex:
    list(ex.map(one,todo))
n=len([f for f in os.listdir('photos') if f.endswith('.webp')])
say('done ok=%d failed=%d files=%d elapsed=%.0fs'%(ok[0],len(todo)-ok[0],n,time.time()-t0))
for e in errs: say('ERR '+e)
