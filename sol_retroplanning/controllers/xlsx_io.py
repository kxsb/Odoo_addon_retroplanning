"""SOL Planning workbook interchange, matching the supplied two-sheet template."""
from datetime import date, datetime, timedelta
from io import BytesIO
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED, BadZipFile
from lxml import etree as ET

NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG='http://schemas.openxmlformats.org/package/2006/relationships'
Q=lambda t: '{%s}%s'%(NS,t)
EPOCH=date(1899,12,30)
PRIORITIES={'Bas':'low','Moyen':'medium','Haut':'high'}
COLORS=['teal','blue','violet','amber','rose']
MAX_FILE=8*1024*1024
TEMPLATE=Path(__file__).with_name('planning_template.xlsx')

class WorkbookError(ValueError):
    pass

def xml(raw):
    p=ET.XMLParser(resolve_entities=False,no_network=True,load_dtd=False,huge_tree=False)
    root=ET.fromstring(raw,p)
    if root.getroottree().docinfo.doctype:
        raise WorkbookError('DTD XML interdite.')
    return root

def package(raw):
    if not raw or len(raw)>MAX_FILE: raise WorkbookError('Fichier XLSX vide ou supérieur à 8 Mo.')
    try:
        with ZipFile(BytesIO(raw)) as z:
            info=z.infolist()
            if len(info)>200 or len({i.filename for i in info})!=len(info) or sum(i.file_size for i in info)>80*1024*1024:
                raise WorkbookError('Classeur trop volumineux ou archive invalide.')
            if any(i.flag_bits&1 for i in info): raise WorkbookError('Classeur chiffré non accepté.')
            return {i.filename:z.read(i) for i in info if not i.is_dir()}
    except (BadZipFile,RuntimeError,NotImplementedError,OSError) as exc:
        raise WorkbookError('Fichier XLSX illisible.') from exc

def sheets(parts):
    import posixpath
    try:
        w=xml(parts['xl/workbook.xml'])
        rels=xml(parts['xl/_rels/workbook.xml.rels'])
        paths={r.get('Id'):r.get('Target') for r in rels if r.get('TargetMode')!='External'}
        out={}
        for sh in w.find(Q('sheets')):
            t=paths[sh.get('{%s}id'%REL)]
            path=t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join('xl',t))
            if not path.startswith('xl/worksheets/') or path not in parts: raise WorkbookError('Feuille non valide.')
            out[sh.get('name')]=path
        return w,out
    except (KeyError,AttributeError,TypeError) as exc: raise WorkbookError('Structure XLSX non reconnue.') from exc

def shared(parts):
    return [''.join(x.text or '' for x in si.iter(Q('t'))) for si in xml(parts['xl/sharedStrings.xml']).findall(Q('si'))] if 'xl/sharedStrings.xml' in parts else []

def value(c,ss,editable=False):
    if c is None: return ''
    if editable and c.find(Q('f')) is not None: raise WorkbookError(f'{c.get("r")} : formule non acceptée dans une cellule de saisie.')
    v=c.findtext(Q('v')) or ''
    t=c.get('t','n')
    if t=='s':
        try: return ss[int(v)] if v else ''
        except (IndexError,ValueError): raise WorkbookError('Chaîne XLSX invalide.')
    if t=='inlineStr': return ''.join(x.text or '' for x in c.iter(Q('t')))
    if t=='e' and editable: raise WorkbookError(f'{c.get("r")} : erreur de cellule.')
    return v

def cellmap(root): return {c.get('r'):c for c in root.iter(Q('c'))}

def parse_date(v,where,epoch=EPOCH):
    v=str(v or '').strip()
    if not v: return None
    try:
        if re.fullmatch(r'\d{2}/\d{2}/\d{4}',v): return datetime.strptime(v,'%d/%m/%Y').date()
        if re.fullmatch(r'\d{4}-\d{2}-\d{2}',v): return date.fromisoformat(v)
        if re.fullmatch(r'\d+(?:\.0+)?',v):
            n=int(v.split('.')[0]);
            if n==60 and epoch==EPOCH or n<1: raise ValueError()
            # Excel's pre-March-1900 serials account for fictitious leap day.
            return epoch+timedelta(days=n+(1 if epoch==EPOCH and n<60 else 0))
    except (ValueError,OverflowError): pass
    raise WorkbookError(f'{where} : date invalide ({v[:30]}).')

def parse_workbook(raw):
    parts=package(raw); w,paths=sheets(parts); ss=shared(parts)
    if 'Suivi activités' not in paths or 'Calendrier' not in paths: raise WorkbookError('Le modèle doit contenir « Suivi activités » et « Calendrier ».')
    root=xml(parts[paths['Suivi activités']]); cells=cellmap(root)
    get=lambda addr,edit=False: value(cells.get(addr),ss,edit).strip()
    headers=['ID','Axe','Activité / sous-tâche','Début prévu','Fin prévue','Priorité','Nb sous-tâches','Clôture','Statut','Commentaire']
    if [get(f'{c}3') for c in 'ABCDEFGHIJ']!=headers: raise WorkbookError('En-têtes différents du modèle attendu.')
    wp=w.find(Q('workbookPr')); epoch=date(1904,1,1) if wp is not None and wp.get('date1904') in ('true','1') else EPOCH
    dates=[]; warnings=[]; axes=[]
    def task(row):
        v={c:get(f'{c}{row}',True) for c in 'CDEFHJ'}
        v['J']=value(cells.get(f'J{row}'),ss,True)
        if not v['C']:
            if any(v[c] for c in 'DEFHJ' if c!='H') or v['H'] not in ('','Auto'): raise WorkbookError(f'Ligne {row} : données sans intitulé.')
            return None
        if len(v['C'])>500 or len(v['J'])>20000: raise WorkbookError(f'Ligne {row} : texte trop long.')
        a=parse_date(v['D'],f'D{row}',epoch); b=parse_date(v['E'],f'E{row}',epoch)
        if b and (not a or b<a): raise WorkbookError(f'Ligne {row} : la fin nécessite un début antérieur ou égal.')
        if v['F'] and v['F'] not in PRIORITIES: raise WorkbookError(f'F{row} : priorité invalide.')
        if v['H'] not in ('','Auto','Terminé'): raise WorkbookError(f'H{row} : clôture invalide.')
        dates.extend(d for d in (a,b) if d)
        return {'name':v['C'],'date_start':a.isoformat() if a else False,'date_end':b.isoformat() if b else False,'priority':PRIORITIES.get(v['F'],False),'done':v['H']=='Terminé','comment':v['J']}
    for i in range(5):
        ar=4+133*i
        if get(f'A{ar}')!=f'Axe {i+1}': raise WorkbookError(f'Ligne {ar} : structure des axes modifiée. Utilisez le modèle fourni.')
        name=get(f'C{ar}',True); acts=[]
        for j in range(12):
            r=ar+1+j*11; parent=task(r); count=get(f'G{r}',True)
            if count and not re.fullmatch(r'(?:[0-9]|10)(?:\.0+)?',count): raise WorkbookError(f'G{r} : nombre de sous-tâches invalide.')
            n=int(float(count)) if count else 0; kids=[]
            for k in range(1,11):
                child=task(r+k)
                if child:
                    if not parent: raise WorkbookError(f'Ligne {r+k} : sous-tâche sans activité parente.')
                    if k>n: warnings.append(f'Ligne {r+k} : sous-tâche renseignée au-delà du nombre déclaré, conservée.')
                    kids.append(child)
            if parent:
                parent['children']=kids; acts.append(parent)
        if name or acts:
            if not name: raise WorkbookError(f'Ligne {ar} : axe sans intitulé.')
            if len(name)>500: raise WorkbookError(f'Ligne {ar} : intitulé trop long.')
            axes.append({'name':name,'color':COLORS[i],'activities':acts,'_slot':i})
    for addr,c in cells.items():
        if re.fullmatch(r'C\d+',addr) and int(addr[1:])>668 and value(c,ss).strip(): raise WorkbookError('Lignes supplémentaires hors du modèle : import interrompu.')
    if not axes and get('AK3')!='SOL_PLANNING_XLSX_V1': raise WorkbookError('Aucun axe renseigné.')
    name=get('B1',True) or get('A1',True) or 'Rétroplanning importé'
    if len(name)>200: raise WorkbookError('Intitulé du rétroplanning trop long (200 caractères maximum).')
    # Metadata from an earlier SOL export. No DB IDs or user IDs are imported.
    meta=get('AK3')=='SOL_PLANNING_XLSX_V1'
    start=parse_date(get('AK4'),'AK4') if meta else min(dates,default=None)
    end=parse_date(get('AK5'),'AK5') if meta else max(dates,default=None)
    description=value(cells.get('AK6'),ss,True) if meta else ''
    if not meta and dates: warnings.append('Période proposée d’après les dates des activités ; modifiable avant création.')
    if start and end and end<start: raise WorkbookError('Période du rétroplanning invalide.')
    for a in axes:
        slot=a.pop('_slot')
        if meta:
            color=get(f'AK{7+slot}')
            if color in COLORS+['slate']: a['color']=color
    if len(description)>20000: raise WorkbookError('Description trop longue.')
    return {'name':name,'date_start':start.isoformat() if start else '', 'date_end':end.isoformat() if end else '', 'description':description,'axes':axes,'warnings':warnings,'activity_count':sum(len(a['activities']) for a in axes),'child_count':sum(len(t['children']) for a in axes for t in a['activities'])}

def set_value(c,v):
    for x in list(c):
        if x.tag in (Q('f'),Q('v'),Q('is')): c.remove(x)
    c.attrib.pop('t',None)
    if v is None or v=='': return
    if isinstance(v,int): c.set('t','n'); ET.SubElement(c,Q('v')).text=str(v)
    else:
        c.set('t','inlineStr'); node=ET.SubElement(ET.SubElement(c,Q('is')),Q('t')); node.set('{http://www.w3.org/XML/1998/namespace}space','preserve'); node.text=str(v)

def ensure(root,cells,addr):
    if addr in cells: return cells[addr]
    r=int(re.search(r'\d+$',addr).group()); row=root.find(f'{Q("sheetData")}/{Q("row")}[@r="{r}"]')
    if row is None: raise WorkbookError(f'Cellule hors modèle : {addr}')
    c=ET.Element(Q('c'),r=addr)
    def col(a):
        n=0
        for k in re.match(r'[A-Z]+',a).group(): n=n*26+ord(k)-64
        return n
    for i,x in enumerate(row):
        if x.tag==Q('c') and col(x.get('r'))>col(addr): row.insert(i,c);break
    else: row.append(c)
    cells[addr]=c;return c

def dump(parts):
    b=BytesIO()
    with ZipFile(b,'w',ZIP_DEFLATED,compresslevel=6) as z:
        for n,v in parts.items(): z.writestr(n,v)
    return b.getvalue()

def write_xml(root): return ET.tostring(root,encoding='UTF-8',xml_declaration=True,standalone=True)

def export_workbook(payload, template=None):
    axes=payload['axes'];
    if len(axes)>5: raise WorkbookError('Le modèle XLSX accepte 5 axes maximum. Export annulé sans perte de données.')
    for a in axes:
        if len(a['activities'])>12: raise WorkbookError(f'{a["name"]} : plus de 12 activités. Export annulé.')
        for t in a['activities']:
            if len(t['children'])>10: raise WorkbookError(f'{t["name"]} : plus de 10 sous-tâches. Export annulé.')
    parts=package(template if template is not None else TEMPLATE.read_bytes()); w,paths=sheets(parts); ss=shared(parts)
    roots={name:xml(parts[path]) for name,path in paths.items()}
    # Inline every shared string and clear all cached formulas. This removes old personal data.
    for root in roots.values():
        for c in root.iter(Q('c')):
            if c.get('t')=='s': set_value(c,value(c,ss))
            if c.find(Q('f')) is not None:
                for v in c.findall(Q('v')): c.remove(v)
                c.attrib.pop('t',None)
    if 'xl/sharedStrings.xml' in parts:
        parts['xl/sharedStrings.xml']=write_xml(ET.Element(Q('sst'),nsmap={None:NS},count='0',uniqueCount='0'))
    root=roots['Suivi activités']; cells=cellmap(root)
    put=lambda addr,v:set_value(ensure(root,cells,addr),v)
    put('A1',payload['name']);put('B1',payload['name'])
    put('AK3','SOL_PLANNING_XLSX_V1');put('AK4',payload.get('date_start') or '');put('AK5',payload.get('date_end') or '');put('AK6',payload.get('description') or '')
    reverse={v:k for k,v in PRIORITIES.items()}
    def put_task(row,t):
        for k in 'CDEFHJ': put(f'{k}{row}',None)
        if not t:return
        put(f'C{row}',t['name']);
        for k,f in [('D','date_start'),('E','date_end')]:
            d=t.get(f);put(f'{k}{row}',date.fromisoformat(d).strftime('%d/%m/%Y') if d else '')
        put(f'F{row}',reverse.get(t.get('priority'),''));put(f'H{row}','Terminé' if t.get('done') else 'Auto');put(f'J{row}',t.get('comment') or '')
    for i in range(5):
        a=axes[i] if i<len(axes) else None; ar=4+133*i
        put(f'C{ar}',a['name'] if a else '');put(f'AK{7+i}',a.get('color','') if a else '')
        acts=a['activities'] if a else []
        for j in range(12):
            r=ar+1+j*11;t=acts[j] if j<len(acts) else None
            put_task(r,t);kids=t['children'] if t else [];put(f'G{r}',len(kids) if t else '')
            f=cells[f'A{r}'].find(Q('f'));f.text=f'IF(C{r}="","","A{i+1}.{j+1}")'
            for k in range(1,11): put_task(r+k,kids[k-1] if k<=len(kids) else None)
    cal=roots['Calendrier']; cc=cellmap(cal)
    start=date.fromisoformat(payload.get('date_start') or '2026-12-01'); start-=timedelta(days=start.weekday()); finish=start+timedelta(days=279)
    cc['AZ3'].find(Q('f')).text=f'DATE({start.year},{start.month},{start.day})'
    def col(n):
        s=''
        while n:n,r=divmod(n-1,26);s=chr(65+r)+s
        return s
    for i in range(40): set_value(cc[f'{col(7+i)}3'],(start+timedelta(days=7*i)).strftime('%d/%m'))
    if payload.get('date_end') and date.fromisoformat(payload['date_end'])>finish:
        msg=f'Calendrier : 40 semaines à partir du {start:%d/%m/%Y} ; les échéances ultérieures restent dans Suivi activités.'
        set_value(cc['B2'],msg)
    calc=w.find(Q('calcPr'))
    if calc is not None: calc.set('calcMode','auto');calc.set('fullCalcOnLoad','1');calc.set('forceFullCalc','1')
    parts['xl/workbook.xml']=write_xml(w)
    for name,r in roots.items(): parts[paths[name]]=write_xml(r)
    return dump(parts)
