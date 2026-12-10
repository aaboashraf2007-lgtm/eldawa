import io, os, sys, subprocess, urllib.request, traceback
REPORT=[]
def flush():
    open('photos-report.txt','w',encoding='utf-8').write('\n'.join(REPORT)+'\n')
REPORT.append('python '+sys.version.split()[0])
try:
    import PIL; REPORT.append('pillow present '+getattr(PIL,'__version__','?'))
except Exception as e:
    REPORT.append('pillow missing: '+str(e)[:80])
    for args in (['--break-system-packages'],[]):
        r=subprocess.run([sys.executable,'-m','pip','install','--quiet']+args+['pillow'],capture_output=True,text=True)
        REPORT.append('pip'+str(args)+' rc='+str(r.returncode)+' '+(r.stderr or '')[-120:].replace('\n',' '))
        try:
            import PIL; REPORT.append('pillow now '+getattr(PIL,'__version__','?')); break
        except Exception: pass
flush()
try:
    from PIL import Image
except Exception as e:
    REPORT.append('PIL import failed: '+str(e)[:120]); flush()
    Image=None
REPORT.append('convert present: '+str(bool(subprocess.run(['which','convert'],capture_output=True).returncode==0)))
# network probe
try:
    req=urllib.request.Request('https://egyptdwa.com/uploads/drugs/congestal-syrup-120ml-16727.jpg',headers={'User-Agent':'Mozilla/5.0'})
    d=urllib.request.urlopen(req,timeout=30).read()
    REPORT.append('probe download bytes='+str(len(d)))
except Exception as e:
    REPORT.append('probe download failed: '+str(e)[:160])
flush()
os.makedirs('photos',exist_ok=True)
rows=[l.split('\t') for l in open('photos.tsv',encoding='utf-8').read().strip().split('\n') if l.strip()]
ok=0; fail=0; errs=[]
for row in rows:
    if len(row)<2: continue
    rid,src=row[0].strip(),row[1].strip()
    out='photos/%s.webp'%rid
    if os.path.exists(out) and os.path.getsize(out)>200:
        ok+=1; continue
    try:
        req=urllib.request.Request('https://egyptdwa.com'+src,headers={'User-Agent':'Mozilla/5.0'})
        data=urllib.request.urlopen(req,timeout=30).read()
        if Image is None:
            raise RuntimeError('no imaging lib')
        im=Image.open(io.BytesIO(data)).convert('RGB')
        im.thumbnail((160,160))
        canvas=Image.new('RGB',(160,160),(255,255,255))
        canvas.paste(im,((160-im.width)//2,(160-im.height)//2))
        canvas.save(out,'WEBP',quality=72,method=4)
        ok+=1
    except Exception as e:
        fail+=1
        if len(errs)<10: errs.append(rid+': '+str(e)[:130])
REPORT.append('ok=%d fail=%d total=%d'%(ok,fail,len(rows)))
REPORT.extend(errs)
flush()
print('ok',ok,'fail',fail)
