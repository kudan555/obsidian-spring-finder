"""Import numeric catalog tables from cached official MISUMI PDFs.

Development dependency: PyMuPDF and lxml. Input PDFs/HTML stay in artifacts/catalog.
Catalog values, rather than estimated wire dimensions, are retained.
"""
from pathlib import Path
import re
import json
import math
import csv
import hashlib
import argparse
from collections import Counter
import pymupdf
from lxml import html

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / 'artifacts' / 'catalog'
NUM = r'\d+(?:\.\d+)?'


def chars(page):
    out = []
    for block in page.get_text('rawdict')['blocks']:
        for line in block.get('lines', []):
            for span in line['spans']:
                for c in span['chars']:
                    out.append((c['origin'][0], c['origin'][1], c['bbox'][2], c['c']))
    return out


def lines(cs, x0=0, x1=9999, y0=0, y1=9999):
    rows = []
    for c in sorted((c for c in cs if x0 <= c[0] < x1 and y0 <= c[1] <= y1), key=lambda c: c[1]):
        if not rows or c[1] - rows[-1][0] > 1.3:
            rows.append([c[1], [c]])
        else:
            rows[-1][1].append(c)
    result = []
    for y, row in rows:
        text = ''
        end = x0
        for x, _, right, ch in sorted(row):
            if x - end > 1.3:
                text += ' '
            text += ch
            end = right
        result.append((y, text.strip()))
    return result


def spans(page):
    return [s for b in page.get_text('dict')['blocks'] for l in b.get('lines', []) for s in l['spans']]


def solid_heights():
    # This matrix defines actual catalog combinations; blanks are not products.
    doc = html.fromstring((CACHE / 'solid.html').read_bytes().decode('utf-8'))
    result = {}
    for table in doc.xpath('//table'):
        rows = table.xpath('.//tr')
        typ = re.search(r'SW[A-Z]', ''.join(rows[0].itertext())).group()
        ds = [float(''.join(c.itertext()).strip()) for c in rows[1].xpath('./th|./td')]
        for row in rows[2:]:
            vals = [''.join(c.itertext()).strip() for c in row.xpath('./th|./td')]
            if row.xpath('./th') and vals and all(re.fullmatch(NUM,v) for v in vals):
                ds=list(map(float,vals));continue
            if vals and typ in vals[0]: vals = vals[1:]
            if not vals or not re.fullmatch(NUM, vals[0]): continue
            length = float(vals[0])
            for diameter, val in zip(ds, vals[1:]):
                if re.fullmatch(NUM, val): result[(typ, diameter, length)] = float(val)
    return result


def record(typ, diameter, length, wire, fmax, pmax, k, solid, source, inner=None, nominal=None):
    return dict(Model=f'{typ}{diameter:g}-{length:g}', Type=typ, Kind='Compression', HookForm='-',
                Material='SWOSC-V相当' if typ.startswith('SW') else 'SWP-A', Range='Standard',
                D=diameter, NominalDiameter=nominal if nominal is not None else diameter,
                InnerReference=nominal is not None, L=length, Wire=wire, Fmax=fmax,
                Pmax=pmax, Pi=0, K=k, SolidLength=solid, InnerDiameter=inner,
                Source=source, WireShape='Shaped' if wire == 0 else 'Round')


def import_shaped():
    solids = solid_heights()
    out = []
    # 100万回条件。耐久回数の異なる最大たわみを混ぜない。
    rates = dict(SWY=.65, SWU=.60, SWR=.50, SWS=.40, SWN=.30,
                 SWC=.50, SWF=.40, SWL=.32, SWM=.256, SWH=.192,
                 SWB=.16, SWG=.16, SWZ=.105, SWV=.105, SWX=.10)
    for n in [*range(1548, 1572), 'swn']:
        page = pymupdf.open(CACHE / f'{n}.pdf')[0]
        cs = chars(page)
        ss = spans(page)
        anchors = []
        for s in ss:
            m = re.match(r'(SW[A-Z])' + (r'\s*' if n == 'swn' else '') + '(' + NUM + r')', s['text'])
            if m and 95 < s['origin'][1] < 680 and not (n == 'swn' and s['origin'][0]>500 and s['origin'][1]>400):
                anchors.append(dict(typ=m[1], d=float(m[2]), x=s['origin'][0], y=s['origin'][1]))
        clusters = []
        for a in sorted(anchors, key=lambda a: a['x']):
            if not clusters or abs(a['x'] - clusters[-1][0]['x']) > 30:
                clusters.append([a])
            else: clusters[-1].append(a)
        for group in clusters:
            group.sort(key=lambda a:a['y'])
            modelx = min(a['x'] for a in group)
            width = min((abs(modelx - g[0]['x']) for g in clusters if g is not group), default=220)
            x0 = modelx - width + 30
            for y, text in lines(cs, x0, modelx - 1, group[0]['y'] - 1, 680):
                match = re.search(r'(\d+)\s+(' + NUM + r')\s*\{', text)
                if not match: continue
                a = next((a for a in reversed(group) if a['y'] <= y + 1), None)
                if not a: continue
                k = float(match[2])
                length = float(match[1])
                key = a['typ'], a['d'], length
                # Internal diameter is a merged cell between D and L.
                next_y = next((b['y'] for b in group if b['y'] > a['y'] + 1), 685)
                dims = lines(cs, x0, x0 + 25, a['y'] - 2, next_y - 5)
                dims = [(yy,t) for yy,t in dims if len(re.findall(NUM,t)) == 2]
                inner = None
                for _,t in dims:
                    vals = [float(v) for v in re.findall(NUM,t)]
                    if abs(vals[0]-a['d']) < .01 and vals[1] < a['d']:
                        inner = vals[1]; break
                rate = rates[a['typ']]
                fmax = round(length * rate, 6)
                out.append(record(a['typ'], a['d'], length, 0, fmax, round(k*fmax,6), k,
                                  solids.get(key, 0), f'press-{n}', inner))
    return out


def clean(text):
    # Braces can overlap the final digit of the preceding load in the PDF.
    text = text.replace('－', '-').replace('−', '-').replace('～',' ')
    text = text.replace('｛', '{').replace('｝', '}')
    text = re.sub(r'\{(?=\d+\.)', ' ', text).replace('{', '').replace('}', ' ')
    return re.sub(r'[^0-9.() A-Z-]', '', text)


def import_round():
    out = []
    doc = pymupdf.open(CACHE / 'fa2018.pdf')
    steel_k = [.1, .2, .3, .5, 1, 1.5, 2, 2.9, 3.9, 4.9, 5.9, 9.8, 14.7, 19.6, 29.4]
    stainless_k = [.05, .098, .2, .29, .3, .49, .5, .98, 1.47, 1.96, 2.94, 3.92, 4.9, 5.9, 9.8, 14.7, 19.6, 29.4]
    sources=[(f'fa2018-{n}',doc[n],n>=16,False) for n in [10,11,12,13,16,17,18]]
    sources += [(f'press-{n}',pymupdf.open(CACHE/f'{n}.pdf')[0],False,False) for n in range(1539,1547)]
    sources += [(f'heat-{n}',pymupdf.open(CACHE/f'heat-{n}.pdf')[0],False,True) for n in [1157,1159]]
    for source,page,stainless,heat in sources:
        cs = chars(page)
        halves=1 if page.rect.width<600 or source=='fa2018-18' else 2
        for half in range(halves):
            for col in range(3):
                x0 = half * 515.9 + 40 + col * 146
                # Columns differ slightly between pages; avoid slicing digits at right.
                x1 = x0 + 143
                typ = None
                diameter = None
                for y,text in lines(cs,x0,x1,95,710):
                    if text.count('｛') + text.count('{') != 1: continue
                    # CMap maps M in some UM labels to a fullwidth glyph.
                    text = text.replace('UＭ', 'UM').replace('WＭ','WM')
                    ct = clean(text)
                    if not stainless:
                        mt = re.search(r'\b(W[YRFLTMHB]H?)\s*(' + NUM + r')\s*-',ct)
                        if mt:
                            typ=mt[1];diameter=float(mt[2])
                            tail=ct[mt.end():]
                            lengths=re.findall(NUM,tail)
                            before=ct[:mt.start()]
                        else:
                            before=ct; lengths=None
                        nums = re.findall(NUM,before)
                        if len(nums)<(5 if lengths else 6) or typ is None:continue
                        wire,solid,fmax,pmax=float(nums[0]),float(nums[1]),float(nums[2]),float(nums[3])
                        length=float(lengths[0]) if lengths else float(nums[5])
                    else:
                        mt = re.match(r'(UL|UTT|UM|UH|UBB)\s*(' + NUM + r')\s*-',ct)
                        if mt:
                            typ=mt[1];diameter=float(mt[2]);ct=ct[mt.end():]
                        if typ is None:continue
                        nums=re.findall(NUM,ct)
                        if len(nums)<6:continue
                        length,wire,solid,fmax,pmax=map(float,nums[:5])
                    if not (0 < wire < diameter/2 and 0 < solid < length and 0 < fmax <= length and pmax>0):continue
                    k=min(stainless_k if stainless else steel_k,key=lambda k:abs(math.log(k/(pmax/fmax))))
                    r=record(typ,diameter,length,wire,fmax,pmax,k,solid,source)
                    if stainless:r['Material']='SUS304-WPB'
                    if heat:r.update(Material='SWOSC-V相当',Note='耐熱用。荷重・ばね定数はカタログ測定条件の値です。')
                    out.append(r)
    return out


def edges(page):
    result=[]
    for path in page.get_drawings():
        for item in path['items']:
            if item[0]=='l':
                a,b=item[1:3]
                if abs(a.y-b.y)<.2:result.append((min(a.x,b.x),max(a.x,b.x),a.y))
            elif item[0]=='re':
                r=item[1];result.extend([(r.x0,r.x1,r.y0),(r.x0,r.x1,r.y1)])
    return result


def cell(cs, hs, x0, x1, y, bounds=(255,650), all_values=False):
    xx=(x0+x1)/2
    ys=[yy for l,r,yy in hs if l-.2<=xx<=r+.2 and bounds[0]<=yy<=bounds[1]]
    lo=max([yy for yy in ys if yy<y-1]+[bounds[0]])
    hi=min([yy for yy in ys if yy>y+1]+[bounds[1]])
    text=' '.join(t for _,t in lines(cs,x0,x1,lo+1,hi+1))
    ns=re.findall(NUM,clean(text))
    if all_values:return list(map(float,ns))
    return float(ns[0]) if ns else None


def import_economy():
    out=[]
    constants=[.05,.098,.2,.29,.3,.49,.5,.98,1.47,1.96,2.94,3.92,4.9,5.9,9.8,14.7,19.6,29.4]
    configs={279:[('E-GUL',(75,87),(87,102),(103,115),(118,143),(145,166),(168,195)),
                  ('E-GUTT',(298,313),(314,330),(331,350),(351,375),(377,398),(399,431))],
             280:[('E-GUM',(78,92),(92,109),(110,125),(128,155),(156,178),(179,204)),
                  ('E-GUH',(295,311),(311,327),(328,344),(345,370),(372,393),(394,420))],
             281:[('E-GUBB',(80,93),(93,113),(114,131),(132,165),(166,192),(193,228))]}
    for n, tables in configs.items():
        p=pymupdf.open(CACHE/f'econ-{n}.pdf')[0];cs=chars(p);hs=edges(p)
        for typ,dc,lc,wc,sc,fc,pc in tables:
            for y,t in lines(cs,*lc,258,640):
                ns=re.findall(NUM,clean(t))
                if len(ns)!=1:continue
                length=float(ns[0])
                if length<5 or length>100:continue
                d=cell(cs,hs,*dc,y);wire=cell(cs,hs,*wc,y);solid=cell(cs,hs,*sc,y)
                fmax=cell(cs,hs,*fc,y);pmax=cell(cs,hs,*pc,y)
                if None in [d,wire,solid,fmax,pmax]:continue
                if not (0<wire<d/2 and 0<solid<length and 0<fmax<=length and pmax>0):continue
                k=min(constants,key=lambda k:abs(math.log(k/(pmax/fmax))))
                r=record(typ,d,length,wire,fmax,pmax,k,solid,f'economy-{n}')
                r.update(Material='SUS304-WPB',Range='Economy');out.append(r)
    return out


def import_guides():
    doc = html.fromstring((CACHE/'guide.html').read_bytes().decode('utf-8'))
    out=[]
    swp = {20:(22.5,20.5,1),22:(24.5,22.5,1),25:(27.9,25.5,1.2),28:(31.3,28.5,1.4),
           32:(35.7,32.5,1.6),38:(42.5,38.5,2),45:(50.1,45.5,2.3),50:(55.7,50.5,2.6),60:(66.9,60.5,3.2)}
    dims = {
        'RSWP':{9:(10.7,9.3,.7),13:(14.1,12.5,.8),16:(17.9,16.3,.8),20:(22.1,20.3,.9),25:(27.2,25.4,.9),
                28:(30,28,1),32:(34.9,32.5,1.2),40:(43.9,40.7,1.6),50:(53.8,50.6,1.6),60:(65.7,60.5,2.6),80:(86.6,81,2.8)},
        'SWPB':dict(zip([20,22,25,28,32,38,45,50,60],[(25,23.2,.9),(27,25,1),(30,27.8,1.1),(35,32.6,1.2),
                       (39,36,1.5),(47,43.4,1.8),(54,50,2),(59,54.4,2.3),(69,63.8,2.6)])),
        'SWP':swp,'SWMY':swp}
    for i,table in enumerate(doc.xpath('//table')):
        typ = 'RSWP' if i<3 else 'SWPB' if i<5 else 'SWP' if i<8 else 'SWMY'
        pd=None
        for tr in table.xpath('.//tr')[1:]:
            vs=[''.join(c.itertext()).strip() for c in tr.xpath('./th|./td')]
            if len(vs)==4: pd=int(vs.pop(0))
            if len(vs)!=3 or pd is None:continue
            length,k,solid=map(float,vs)
            if pd not in dims[typ]:raise ValueError((typ,pd))
            diameter,inner,wire=dims[typ][pd]
            use_typ='SWPL' if typ=='SWP' and length>({20:140,22:140,25:150,28:150,32:190,38:190,45:190,50:190,60:190}[pd]) else typ
            k=round(k*9.80665,8)  # source unit is kgf/mm, NOT N/mm
            r=record(use_typ,diameter,length,wire,round(length-solid,6),round(k*(length-solid),6),k,solid,'guide-reference',inner,pd)
            r.update(Model=f'{use_typ}{pd}-{length:g}',Material='SWP-B',InnerReference=False,
                     NominalLabel='適用ポスト径 PD',LimitKnown=False,
                     Note='ばね定数・密着長は参考値。表示範囲は密着までの幾何学的範囲で、許容たわみ・許容荷重ではありません。')
            out.append(r)
    # BSWP: official product table, upper row = solid height; lower row = gf/mm.
    bs={10:([4.8,5.4,6,6.6,7.2,7.8,8.4,9,9.6,10.2,10.8],[16,14,12,11,9,9,8,7,7,6,6],30,(11.7,10.5,.6)),
        13:([4.9,5.4,6.1,6.6,7.2,7.8,8.4,8.9,9.6,10.1,10.7],[17,15,13,11,10,9,8,8,7,7,6],30,(14.9,13.5,.7)),
        16:([3.2,3.4,3.7,4,4.2,4.5,4.8,5,5.3,5.6,5.8,6.1,6.4],[32,26,23,22,20,19,16,15,14,13,12,12,11],30,(18.3,16.5,.8)),
        20:([4.7,5,5.3,5.6,5.8,6,6.5,7,7.4,7.7,8.1,8.5],[40,35,31,28,26,23,22,20,19,18,16,15],35,(22.5,20.5,1)),
        25:([6,6.3,6.6,7,7.4,7.9,8.4,8.7,9,9.3,9.6],[38,34,30,28,25,24,22,20,19,18,17],40,(27.9,25.5,1.2))}
    for pd,(solids,ks,start,ds) in bs.items():
        for i,(solid,kg) in enumerate(zip(solids,ks)):
            length=start+5*i;k=kg*.00980665
            r=record('BSWP',ds[0],length,ds[2],length-solid,k*(length-solid),k,solid,'bswp-reference',ds[1],pd)
            r.update(Model=f'BSWP{pd}-{length}',Material='SWP-B',InnerReference=False,NominalLabel='適用ポスト径 PD',LimitKnown=False,
                     Note='ばね定数はgf/mmから換算した参考値。密着までの表示範囲は許容値ではありません。')
            out.append(r)
    return out


def import_gate_cut():
    p=pymupdf.open(CACHE/'wsv.pdf')[0];cs=chars(p);out=[]
    # Dimensions and model references are separate columns, so merged cells never
    # shift the length or the spring-constant field.
    for typ,y0,y1,rate in [('WSW',245,420,.25),('WSV',443,647,.20)]:
        for y,model in lines(cs,434,465,y0,y1):
            mm=re.fullmatch(r'(' + NUM + r')-(' + NUM + r')',clean(model))
            if not mm:continue
            d,l=map(float,mm.groups())
            # k sits just right of x=163; find numeric prefix at this row.
            cells=lines(cs,163,197,y-1.5,y+1.5)
            kt=clean(' '.join(t for _,t in cells));ns=re.findall(NUM,kt)
            if not ns:raise ValueError((typ,d,l,kt))
            k=float(ns[0]);f=l*rate
            r=record(typ,d,l,0,f,k*f,k,0,'gate-cut',None)
            r.update(Material='SWOSC-V相当',Note='スプリング＋ホルダ。自由長はユニット全長。常温の100万回条件。密着長・線断面寸法は未掲載。')
            out.append(r)
    return out


def import_long_tension():
    out=[]
    for d,k,wire,pi in [(5,.020,.6,1.57),(6,.050,.8,3.53),(8,.060,1,4.9),(10,.075,1.2,5.49),
                        (12,.190,1.6,14.71),(14,.210,1.8,16.67),(16,.230,2,19.61),(18,.340,2.3,27.46)]:
        for typ in (['LWS','LUS'] if d<=12 else ['LWS']):
            r=record(typ,d,500,wire,250,pi+k*250,k,0,'long-tension')
            r.update(Kind='Tension',HookForm='-',Material='SUS304-WPB' if typ=='LUS' else 'SWP-A',Pi=pi,
                     Adjustable='effectiveLength',Note='切断してフックに組み込むばね。有効長L1を指定。k=500/L1×基準k、最大たわみ=L1×50%。表示長さは有効コイル部（フック部を含まない）。')
            out.append(r)
    return out


def import_inner_steel():
    p=pymupdf.open(CACHE/'1547.pdf')[0];cs=chars(p);hs=edges(p);out=[]
    for typ,offset in [('NWL',0),('NWM',220)]:
        nominal=None
        for y,text in lines(cs,200+offset,251+offset,258,493):
            ct=clean(text)
            mm=re.search(typ+r'\s*('+NUM+r')\s*-\s*('+NUM+r')',ct)
            if mm:nominal=float(mm[1]);length=float(mm[2])
            elif nominal is not None and re.fullmatch(NUM,ct):length=float(ct)
            else:continue
            if length>100:continue
            fields=[cell(cs,hs,a+offset,b+offset,y,(254,493)) for a,b in [(60,76),(77,93),(94,112),(114,133),(136,171),(172,200)]]
            if None in fields:continue
            outer,wire,fmax,solid,pmax,k=fields
            if not (wire>0 and solid<length and fmax<=length and k>0):continue
            r=record(typ,outer,length,wire,fmax,pmax,k,solid,'press-1547',nominal,nominal)
            r['Model']=f'{typ}{nominal:g}-{length:g}';out.append(r)
    return out


def import_parameterized():
    doc=pymupdf.open(CACHE/'fa2018.pdf');out=[]
    p=doc[4];cs=chars(p);hs=edges(p)
    for y,text in lines(cs,150,478,218,675):
        ns=re.findall(NUM,clean(text))
        if len(ns)!=7:continue
        wire,fw,fu,kw,ku,piw,piu=map(float,ns)
        if wire>4 or kw<=0 or ku<=0:continue
        diameter=cell(cs,hs,116,142,y,(215,675))
        rng=[10,300 if diameter is not None and diameter<=4 else 550 if diameter is not None and diameter>=16 else 500]
        if diameter is None or len(rng)!=2:raise ValueError((y,diameter,rng))
        for typ,ref_f,ref_k,pi in [('WFSP',fw,kw,piw),('BWFSP',fw,kw,piw),('UFSP',fu,ku,piu),('BUFSP',fu,ku,piu)]:
            offset=2*(diameter-2*wire);length=50+offset
            r=record(typ,diameter,length,wire,ref_f,pi+ref_f*ref_k,ref_k,0,'free-tension')
            r.update(Model=f'{typ}{diameter:g}-{wire:g}-50',Kind='Tension',HookForm='B' if typ.startswith('B') else 'A',Pi=pi,
                     Material='SUS304-WPB' if 'UFSP' in typ else 'SWP-A',
                     Parameter=dict(Mode='TensionS',Min=rng[0],Max=rng[1],Step=1,ReferenceLength=50,ReferenceK=ref_k,ReferenceF=ref_f,
                                    Offset=offset,Prefix=f'{typ}{diameter:g}-{wire:g}-',Suffix=''),
                     Note='コイル長Sを1mm単位で指定。自由長はS+2×(D−2d)の参考値。k=50/S×基準k、最大たわみ=S/50×基準たわみ。')
            out.append(r)
    p=doc[18];cs=chars(p);hs=edges(p)
    for s in spans(p):
        x,y=s['origin'];load=s['text'].strip()
        if not (680<x<690 and 255<y<515 and load in ['A','B']):continue
        diameter=cell(cs,hs,607,632,y,(253,515))
        rng=cell(cs,hs,633,675,y,(253,515),True)
        if diameter is None or len(rng)!=2:raise ValueError((y,diameter,rng))
        for index,typ in enumerate(['FWR','FWF','FWT','FUR','FUF','FUT']):
            pmax=cell(cs,hs,702+34*index,735+34*index,y,(253,515))
            wire=cell(cs,hs,905+14*(index%3),920+14*(index%3),y,(253,515))
            if pmax is None or wire is None:raise ValueError((typ,y))
            rate=[.6,.5,.4][index%3];length=max(rng[0],min(50,rng[1]));fmax=length*rate;k=pmax/fmax
            r=record(typ,diameter,length,wire,fmax,pmax,k,0,'free-compression')
            r.update(Model=f'{typ}{diameter:g}-{length:g}-{load}',Material='SUS304-WPB' if typ.startswith('FU') else 'SWP-A',
                     Parameter=dict(Mode='CompressionL',Min=rng[0],Max=rng[1],Step=1,Rate=rate,Load=pmax,
                                    Prefix=f'{typ}{diameter:g}-',Suffix=f'-{load}'),
                     Note='自由長Lを1mm単位で指定。k=最大荷重÷(L×許容たわみ率)。密着長は未収録。')
            out.append(r)
    return out


def import_assembled_and_wp():
    out=[]
    specs=[(5,.6,.70,36,1.01,1.32,.045,.040),(6,.8,.70,36,2.28,2.96,.114,.101),
           (8,1,.70,38,3.04,4.26,.145,.128),(10,1.2,.70,38,4.31,6.03,.183,.163),
           (12,1.6,.60,45,8.72,12.21,.470,.415),(14,1.8,.60,45,10.6,14.84,.525,.465),
           (16,2,.60,51,12.6,17.64,.593,.525),(18,2.3,.60,51,18.7,26.18,.850,.753)]
    for d,wire,rate,offset,pw,pu,kw,ku in specs:
        for base,pi,k in [('LWSH',pw,kw),('LUSH',pu,ku)]:
            for form in ['A','B']:
                typ=base+form;free_offset=offset if form=='B' else 0
                r=record(typ,d,200+free_offset,wire,rate*200,pi+k*rate*200,k,0,'assembled-tension')
                r.update(Model=f'{typ}-{d}-200',Kind='Tension',HookForm='-',Pi=pi,Material='SUS304-WPB' if base=='LUSH' else 'SWP-A',
                         Parameter=dict(Mode='AssembledL',Min=50,Max=500,Step=10,ReferenceLength=200,ReferenceK=k,
                                        Offset=free_offset,Rate=rate,Prefix=f'{typ}-{d}-',Suffix=''),
                         Note=('両端フック組込み。表示自由長はフック中心間L1=L+'+str(offset)+'mm。' if form=='B' else '片端フック組込み。表示長さはコイル部L（フック部を含まない）。')+' k=200/L×基準k。LWS/LUSとは異なるばねです。')
                out.append(r)
    p=pymupdf.open(CACHE/'1547.pdf')[0];cs=chars(p);hs=edges(p);no=None
    for y,text in lines(cs,434,475,525,704):
        ct=clean(text);match=re.search(r'WP(\d+)\s*-\s*(\d+)',ct)
        if match:no=int(match[1]);length=float(match[2])
        elif no and re.fullmatch(NUM,ct):length=float(ct)
        else:continue
        solid=cell(cs,hs,313,335,y,(520,704));k=cell(cs,hs,336,372,y,(520,704));fmax=cell(cs,hs,374,395,y,(520,704));pmax=cell(cs,hs,397,432,y,(520,704))
        if None in [solid,k,fmax,pmax]:continue
        outer,wire={8:(11.5,.9),10:(13.5,1),13:(17,1.2)}[no]
        r=record('WP',outer,length,wire,fmax,pmax,k,solid,'press-1547',None,no)
        r.update(Model=f'WP{no}-{length:g}',InnerReference=False,NominalLabel='呼び番号 No.',Note='ロングタイプ。呼び番号は外径・内径寸法と異なります。')
        out.append(r)
    return out


def import_web_tables():
    out=[]
    for path in [*CACHE.glob('inner-economy-*-data.txt')]:
        heavy='heavy' in path.name
        for line in path.read_text(encoding='utf-8').splitlines():
            text=re.sub(r'^L\d+: ','',line)
            vs=[s.strip() for s in text.split('|')]
            if len(vs) != (13 if heavy else 14) or vs[-2]!='対応':continue
            try:
                length,outer,wire,pmax,k,solid,nominal,fmax=map(float,[vs[0],vs[1],vs[2],vs[4],vs[5],vs[6],vs[7],vs[10 if heavy else 11]])
            except ValueError:continue
            typ='E-GVU'+('R' if k<.4 else 'F' if k<.7 else 'L' if k<1.5 else 'M')
            r=record(typ,outer,length,wire,fmax,pmax,k,solid,'economy-inner-heavy' if heavy else 'economy-inner-light',nominal,nominal)
            r.update(Model=f'{typ}{nominal:g}-{length:g}',Material='SUS304-WPB',Range='Economy');out.append(r)
    for path in CACHE.glob('hook-free-data*.txt'):
        for line in path.read_text(encoding='utf-8').splitlines():
            text=re.sub(r'^L\d+: ','',line);vs=[s.strip() for s in text.split('|')]
            if len(vs)!=13 or vs[0] not in ['SUS304-WPB','SWP-B'] or vs[-2]!='対応':continue
            pmax,length,outer,pi,k,wire,fmax=map(float,[vs[2],vs[4],vs[5],vs[6],vs[7],vs[8],vs[9]])
            typ='KUFM' if vs[0]=='SUS304-WPB' else 'KWFM'
            r=record(typ,outer,length,wire,fmax,pmax,k,0,'hook-free-2025')
            r.update(Kind='Tension',HookForm='自在',Material=vs[0],Pi=pi,Note='フック自在タイプ。初張力・ばね定数は参考値。')
            out.append(r)
    # The model-list tab pages at 60 items. The specification tables contain
    # both complete series and are the source for the remaining combinations.
    current=None;typ=None
    for line in (CACHE/'hook-free-web.txt').read_text(encoding='utf-8').splitlines():
        text=re.sub(r'^L\d+: ','',line)
        if '■KWFM' in text:typ='KWFM';current=None
        if '■KUFM' in text:typ='KUFM';current=None
        vs=[s.strip() for s in text.split('|')]
        if vs and vs[0] in ['KWFM','KUFM']:typ=vs.pop(0)
        if typ is None or len(vs)<3:continue
        first=vs[0].replace('−','-').replace('－','-')
        model=re.fullmatch(r'('+NUM+')-('+NUM+')',first)
        try:
            if model and len(vs)>=8:
                diameter,length=map(float,model.groups());wire=float(vs[1]);fmax=float(vs[4]);pmax=float(vs[5]);pi=float(vs[6]);k=float(vs[7])
                current=(diameter,wire,pmax,pi)
            elif current and re.fullmatch(NUM,first) and len(vs) in [3,4]:
                length=float(first);fmax=float(vs[1]);k=float(vs[2]);diameter,wire,pmax,pi=current
            else:continue
        except ValueError:continue
        r=record(typ,diameter,length,wire,fmax,pmax,k,0,'hook-free-2025')
        r.update(Kind='Tension',HookForm='自在',Material='SUS304-WPB' if typ=='KUFM' else 'SWP-B',Pi=pi,Note='フック自在タイプ。初張力・ばね定数は参考値。')
        out.append(r)
    p=pymupdf.open(CACHE/'econ-285.pdf')[0];cs=chars(p);hs=edges(p)
    for y,t in lines(cs,120,139,260,530):
        ns=re.findall(NUM,clean(t))
        if len(ns)!=1:continue
        length=float(ns[0]);diameter=cell(cs,hs,89,117,y,(258,536))
        wire=cell(cs,hs,151,190,y,(258,536));fmax=cell(cs,hs,204,248,y,(258,536));pmax=cell(cs,hs,259,306,y,(258,536))
        pi=cell(cs,hs,322,357,y,(258,536));k=cell(cs,hs,374,410,y,(258,536))
        if None in [diameter,wire,fmax,pmax,pi,k]:continue
        r=record('E-GWAWT',diameter,length,wire,fmax,pmax,k,0,'economy-285')
        r.update(Kind='Tension',HookForm='ダブル',Material='SWP-B',Range='Economy',Pi=pi);out.append(r)
    return out


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--write',action='store_true',help='Write validated additions to data/ExpandedCatalog.json')
    args=parser.parse_args()
    rows = import_shaped() + import_round() + import_economy() + import_guides() + import_gate_cut() + import_long_tension() + import_inner_steel() + import_parameterized() + import_web_tables() + import_assembled_and_wp()
    rows = list({r['Model']:r for r in rows}.values())
    print('Imported:', dict(sorted(Counter(r['Type'] for r in rows).items())),len(rows))
    (CACHE / 'shaped-preview.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
    if args.write:
        existing=set()
        for f in (ROOT/'data').glob('*.csv'):
            for r in csv.DictReader(f.open(encoding='utf-8-sig')):
                d=float(r.get('NominalDiameter',r.get('D',0)));length=float(r.get('Length',r.get('L',0)))
                existing.add(f"{r['Type']}{d:g}-{length:g}")
        rows=sorted((r for r in rows if r['Model'] not in existing),key=lambda r:(r['Type'],r['NominalDiameter'],r['L']))
        for r in rows:
            assert all(math.isfinite(r[k]) and r[k]>=0 for k in ['D','NominalDiameter','L','Wire','Fmax','Pmax','Pi','K','SolidLength']),r
            assert r['D']>0 and r['L']>0 and r['K']>0 and r['Fmax']>0 and r['Pmax']>0,r
            assert r['Kind']=='Tension' or r['SolidLength']<r['L'],r
        out=ROOT/'data'/'ExpandedCatalog.json'
        out.write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
        sources={}
        for key in sorted(set(r['Source'] for r in rows)):
            if key.startswith('press-'):url=f"https://jp.c.misumi-ec.com/book/MSM1_P05/pdf/{key[6:]}.pdf"
            elif key.startswith('heat-'):url=f'https://jp.misumi-ec.com/pdf/mold/2022/22_mo{key[5:]}.pdf'
            elif key.startswith('fa2018-') or key in ['long-tension','free-tension','free-compression','assembled-tension']:url='https://jp.misumi-ec.com/archive/pdf/fa/2018/18-37.pdf'
            elif key=='economy-inner-light':url='https://jp.misumi-ec.com/vona2/detail/110310903959/'
            elif key=='economy-inner-heavy':url='https://jp.misumi-ec.com/vona2/detail/110310904049/'
            elif key=='hook-free-2025':url='https://jp.misumi-ec.com/vona2/detail/110311249919/'
            elif key.startswith('economy-'):url=f'https://jp.c.misumi-ec.com/book/MSM1_E24/pdf/0{key[8:]}.pdf'
            elif key=='gate-cut':url='https://jp.misumi-ec.com/pdf/mold/2022/22_mo1183.pdf'
            elif key=='guide-reference':url='https://jp.misumi-ec.com/tech-info/categories/press_mold_design/pr04/g0003.html'
            elif key=='bswp-reference':url='https://jp.misumi-ec.com/vona2/detail/110100155050/'
            else:raise ValueError(key)
            if key=='press-swn':url='https://jp.misumi-ec.com/pdf/mold/2022/22_mo1167.pdf'
            sources[key]=url
        provenance={'verifiedDate':'2026-12-02','sources':sources,'counts':dict(sorted(Counter(r['Type'] for r in rows).items())),
                    'sha256':hashlib.sha256(out.read_bytes()).hexdigest(),
                    'notes':['公式PDFの掲載規格を追加。元の2815型式は変更しない。','異形線の線径は未掲載のため0を内部値とし画面では—と表示。内外径差を丸線径として代用しない。',
                             'SW系は100万回条件のたわみ率を使用し、荷重は掲載ばね定数×許容たわみから算出。','ガイド用ばねのばね定数はkgf/mmまたはgf/mmからN/mmへ換算。密着までの幾何学的範囲は許容値として使用しない。']}
        (ROOT/'data'/'ExpandedSources.json').write_text(json.dumps(provenance,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        print('Wrote',len(rows),'additional catalog models')
