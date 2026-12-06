#!/usr/bin/env python3
"""Read one authoritative XLSX sheet and prepare a reviewed dashboard sync payload.

No network access, workbook writes, third-party packages, or credentials.
"""
import argparse
import datetime as dt
import hashlib
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

NS={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main','r':'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
REL='http://schemas.openxmlformats.org/package/2006/relationships'
SHEET='2026 fall'

def read_sheet(path):
 with zipfile.ZipFile(path) as z:
  if sum(i.file_size for i in z.infolist())>60_000_000:raise ValueError('Expanded workbook exceeds 60 MB.')
  book=ET.fromstring(z.read('xl/workbook.xml'))
  links={r.attrib['Id']:r.attrib['Target'] for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))}
  sheet=next((s for s in book.findall('m:sheets/m:sheet',NS) if s.attrib['name']==SHEET),None)
  if sheet is None:raise ValueError('The workbook has no 2026 fall worksheet.')
  target=links[sheet.attrib['{'+NS['r']+'}id']]
  part=target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/'+target)
  strings=[]
  if 'xl/sharedStrings.xml' in z.namelist():strings=[''.join(s.itertext()) for s in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si',NS)]
  doc=ET.fromstring(z.read(part));rows=[]
  for row in doc.findall('m:sheetData/m:row',NS):
   values={}
   for c in row.findall('m:c',NS):
    ref=c.attrib.get('r','');col=re.sub(r'\d','',ref);v=c.find('m:v',NS);value=v.text or '' if v is not None else ''
    if c.attrib.get('t')=='s':value=strings[int(value)] if value else ''
    elif c.attrib.get('t')=='inlineStr':value=''.join(c.find('m:is',NS).itertext())
    values[col]=value
   rows.append((int(row.attrib.get('r',len(rows)+1)),values))
  hyperlink_targets={}
  rp=posixpath.join(posixpath.dirname(part),'_rels',posixpath.basename(part)+'.rels')
  if rp in z.namelist():hyperlink_targets={r.attrib['Id']:r.attrib['Target'] for r in ET.fromstring(z.read(rp)) if r.attrib.get('TargetMode')=='External'}
  for h in doc.findall('m:hyperlinks/m:hyperlink',NS):
   target=hyperlink_targets.get(h.attrib.get('{'+NS['r']+'}id',''),h.attrib.get('location',''))
   ref=h.attrib.get('ref','');match=re.fullmatch(r'([A-Z]+)(\d+)',ref)
   if match and target.startswith(('https://','http://')):
    for rn,values in rows:
     if rn==int(match[2]) and not values.get(match[1]):values[match[1]]=target
  props=book.find('m:workbookPr',NS);date1904=props is not None and props.attrib.get('date1904') in ('1','true')
  return rows,date1904

def normalize(v):return ' '.join(str(v).split()).casefold()
def date_value(value,date1904=False):
 if not value:return ''
 if re.match(r'^\d{4}-\d{2}-\d{2}',str(value)):
  try:return dt.date.fromisoformat(str(value)[:10]).isoformat()
  except ValueError:return ''
 try:
  n=float(value)
  if 20000<n<80000:return ((dt.datetime(1904,1,1) if date1904 else dt.datetime(1899,12,30))+dt.timedelta(days=int(n))).date().isoformat()
 except (ValueError,TypeError):pass
 return ''

def prepare(workbook,workspace,source):
 snapshot=workspace.get('snapshot',workspace)
 if 'applications' not in snapshot or '_version' not in snapshot:raise ValueError('Read the backend workspace and its revision before exporting.')
 rows,date1904=read_sheet(workbook)
 header=next(((i,rn,v) for i,(rn,v) in enumerate(rows) if any(normalize(x)=='applied job' for x in v.values())),None)
 if header is None:raise ValueError('Expected an applied job header in 2026 fall.')
 i,_,h=header;cols={normalize(v):k for k,v in h.items()}
 required=['applied job','applied through','status','resume direction','job location','apply date']
 if any(k not in cols for k in required):raise ValueError('Required tracker columns are missing.')
 def get(v,k):return str(v.get(cols.get(k,''),'')).strip()
 existing=snapshot['applications'];used=set();applications=[];pending=[]
 for rn,v in rows[i+1:]:
  label=get(v,'applied job')
  if not label:continue
  url=get(v,'岗位链接') or get(v,'url')
  if not url.startswith(('https://','http://')):url=''
  date=date_value(get(v,'apply date'),date1904)
  candidates=[a for a in existing if a['id'] not in used and a.get('url')==url] if url else []
  if len(candidates)>1:candidates=[a for a in candidates if normalize(a['label'])==normalize(label)]
  if len(candidates)!=1:candidates=[a for a in existing if a['id'] not in used and normalize(a['label'])==normalize(label)]
  if len(candidates)>1:candidates=[a for a in candidates if a.get('appliedAt','')==date]
  if len(candidates)>1:
   metadata_matches=[a for a in candidates if normalize(a.get('resumeDirection',''))==normalize(get(v,'resume direction')) and normalize(a.get('location',''))==normalize(get(v,'job location')) and normalize(a.get('source',''))==normalize(get(v,'applied through'))]
   if len(metadata_matches)==1:candidates=metadata_matches
  if len(candidates)>1:pending.append({'row':rn,'label':label,'reason':'Multiple existing applications match this row.'});continue
  identity=SHEET+'|'+(url or label.casefold())+'|'+date
  aid=candidates[0]['id'] if candidates else hashlib.sha256(identity.encode()).hexdigest()[:20]
  if aid in used:pending.append({'row':rn,'label':label,'reason':'Duplicate application identity needs review.'});continue
  used.add(aid)
  parts=re.split(r'\s[—–]\s',label,maxsplit=1)
  applications.append(dict(id=aid,label=label,company=parts[0] if len(parts)>1 else '',role=parts[1] if len(parts)>1 else '',source=get(v,'applied through'),rawStatus=get(v,'status'),resumeDirection=get(v,'resume direction'),location=get(v,'job location'),appliedAt=date,url=url,sheet=SHEET,sourceRow=rn))
 if pending:raise ValueError('Pending row identities: '+json.dumps(pending,ensure_ascii=False))
 missing=[a['id'] for a in existing if a['id'] not in used]
 if missing:raise ValueError(f'{len(missing)} existing applications were not found. Reconcile identities or removals first.')
 sha=hashlib.sha256(Path(workbook).read_bytes()).hexdigest()
 metadata={**source,'sha256':sha,'sheet':SHEET,'name':Path(workbook).name}
 syncid=hashlib.sha256(json.dumps({'source':metadata,'applications':applications},ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
 return {'syncId':syncid,'expectedVersion':snapshot['_version'],'complete':True,'source':metadata,'applications':applications}

def main():
 p=argparse.ArgumentParser(description=__doc__)
 p.add_argument('--workbook',required=True);p.add_argument('--workspace',required=True);p.add_argument('--source-id',required=True);p.add_argument('--source-version',required=True);p.add_argument('--source-modified',default='');p.add_argument('--output',required=True)
 a=p.parse_args();workspace=json.loads(Path(a.workspace).read_text())
 payload=prepare(a.workbook,workspace,{'libraryFileId':a.source_id,'version':a.source_version,'modifiedAt':a.source_modified})
 Path(a.output).write_text(json.dumps(payload,ensure_ascii=False,indent=2))
 print(json.dumps({'output':str(Path(a.output).resolve()),'applicationCount':len(payload['applications']),'expectedVersion':payload['expectedVersion'],'syncId':payload['syncId']},ensure_ascii=False))

if __name__=='__main__':
 try:main()
 except (ValueError,KeyError,zipfile.BadZipFile,ET.ParseError) as e:print(str(e),file=sys.stderr);sys.exit(2)
