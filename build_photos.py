import io, os, sys
try:
    from PIL import Image
except Exception:
    import subprocess
    subprocess.run([sys.executable,'-m','pip','install','--quiet','--break-system-packages','pillow'],check=False)
    subprocess.run([sys.executable,'-m','pip','install','--quiet','pillow'],check=False)
    from PIL import Image
import urllib.request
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
        im=Image.open(io.BytesIO(data)).convert('RGB')
        im.thumbnail((160,160))
        canvas=Image.new('RGB',(160,160),(255,255,255))
        canvas.paste(im,((160-im.width)//2,(160-im.height)//2))
        canvas.save(out,'WEBP',quality=72,method=4)
        ok+=1
    except Exception as e:
        fail+=1
        if len(errs)<12: errs.append(rid+': '+str(e)[:140])
open('photos-report.txt','w',encoding='utf-8').write('ok=%d fail=%d total=%d\n'%(ok,fail,len(rows))+'\n'.join(errs)+'\n')
print('ok',ok,'fail',fail)
