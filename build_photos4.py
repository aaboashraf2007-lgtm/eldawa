import os,re,sys,time,shutil,subprocess
from concurrent.futures import ThreadPoolExecutor
REP=[]
def say(m):
    REP.append(m); print(m,flush=True)
    try: open('photos-report.txt','w',encoding='utf-8').write('\n'.join(REP)+'\n')
    except Exception: pass
safe=lambda s: re.sub(r'[^a-zA-Z0-9._-]','-',s)
VF="scale=160:160:force_original_aspect_ratio=decrease,pad=160:160:(ow-iw)/2:(oh-ih)/2:color=white"
say('python '+sys.version.split()[0])
FF=shutil.which('ffmpeg'); CV=shutil.which('convert') or shutil.which('magick')
PIL=None
if not FF:
    try:
        from PIL import Image; PIL=Image
    except Exception: PIL=None
say('tools ffmpeg=%s convert=%s pillow=%s'%(bool(FF),bool(CV),bool(PIL)))
if not (FF or CV or PIL):
    say('FATAL no image tool available'); raise SystemExit(0)
os.makedirs('photos',exist_ok=True)
rows=[r for r in (l.rstrip('\n').split('\t') for l in open('photos.tsv',encoding='utf-8') if l.strip()) if len(r)>1]
todo=[r for r in rows if not (os.path.exists('photos/%s.webp'%safe(r[0].strip())) and os.path.getsize('photos/%s.webp'%safe(r[0].strip()))>200)]
say('rows=%d todo=%d'%(len(rows),len(todo)))
t0=time.time(); ok=[0]; errs=[]
def build(url,out):
    if FF:
        p=subprocess.run([FF,'-y','-loglevel','error','-rw_timeout','15000000','-i',url,'-vf',VF,'-frames:v','1','-quality','72','-compression_level','6',out],capture_output=True,text=True,timeout=90)
        return os.path.exists(out) and os.path.getsize(out)>200, (p.stderr or '')[-80:]
    if CV:
        p=subprocess.run([CV,url,'-resize','160x160','-background','white','-gravity','center','-extent','160x160','-quality','72',out],capture_output=True,text=True,timeout=90)
        return os.path.exists(out) and os.path.getsize(out)>200, (p.stderr or '')[-80:]
    import io,urllib.request
    d=urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=20).read()
    im=PIL.open(io.BytesIO(d)).convert('RGBA'); w,h=im.size; s=min(160/w,160/h)
    im=im.resize((max(1,int(w*s)),max(1,int(h*s))),PIL.LANCZOS)
    c=PIL.new('RGB',(160,160),(255,255,255)); c.paste(im,((160-im.size[0])//2,(160-im.size[1])//2),im)
    c.save(out,'WEBP',quality=72,method=4)
    return True,''
def one(r):
    rid,src=r[0].strip(),r[1].strip()
    out='photos/%s.webp'%safe(rid); url='https://egyptdwa.com'+src; last=''
    for attempt in (1,2):
        try:
            good,last=build(url,out)
            if good: ok[0]+=1; return
        except Exception as e: last=str(e)[:90]
    if len(errs)<12: errs.append(rid+' :: '+last.replace('\n',' '))
with ThreadPoolExecutor(max_workers=8) as ex: list(ex.map(one,todo))
n=len([f for f in os.listdir('photos') if f.endswith('.webp')])
say('done ok=%d failed=%d files=%d elapsed=%.0fs'%(ok[0],len(todo)-ok[0],n,time.time()-t0))
for e in errs: say('ERR '+e)
