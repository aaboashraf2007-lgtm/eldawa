import csv,io,json,os,sys,urllib.request
URL='https://raw.githubusercontent.com/mahmoudfalous/eg-drugs/main/data/eg_drugs.csv'
def say(m):
    print(m,flush=True)
    try: open('barcodes-report.txt','a',encoding='utf-8').write(m+'\n')
    except Exception: pass
if os.path.exists('data/barcodes.json') and os.path.getsize('data/barcodes.json')>500000:
    say('barcodes.json already present: %d bytes'%os.path.getsize('data/barcodes.json')); sys.exit(0)
os.makedirs('data',exist_ok=True)
try:
    raw=urllib.request.urlopen(urllib.request.Request(URL,headers={'User-Agent':'Mozilla/5.0'}),timeout=90).read()
    say('csv bytes=%d'%len(raw))
except Exception as e:
    say('download FAILED %s'%str(e)[:140]); sys.exit(0)
try: open('eg_drugs.csv','wb').write(raw)
except Exception: pass
rows=list(csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))))
out=[]
for r in rows:
    bc=(r.get('barcode') or '').strip()
    if not bc or r.get('barcode_valid')!='1': continue
    out.append([bc,(r.get('arabic') or '').strip(),(r.get('name') or '').strip(),
                (r.get('active') or '').strip(),(r.get('company') or '').strip(),
                (r.get('price') or '').strip(),(r.get('units') or '').strip(),
                (r.get('uses') or '').strip()])
json.dump({'v':1,'src':'eg-drugs (CC BY 4.0)','keys':['bc','ar','en','ing','mfr','price','units','uses'],'rows':out},
          open('data/barcodes.json','w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
say('csv rows=%d barcode rows=%d unique=%d bytes=%d'%(len(rows),len(out),len(set(r[0] for r in out)),os.path.getsize('data/barcodes.json')))
