import importlib.util
import tempfile
import unittest
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

spec=importlib.util.spec_from_file_location('export_tracker',Path(__file__).resolve().parents[1]/'scripts/export-tracker.py')
exporter=importlib.util.module_from_spec(spec);spec.loader.exec_module(exporter)

def workbook(path,rows,sheet='2026 fall'):
 def row(n,values):return '<row r="'+str(n)+'">'+''.join('<c r="'+chr(65+i)+str(n)+'" t="inlineStr"><is><t>'+escape(v)+'</t></is></c>' for i,v in enumerate(values))+'</row>'
 headers=['applied job','applied through','status','resume direction','job location','apply date','岗位链接']
 xml='<worksheet xmlns="'+exporter.NS['m']+'"><sheetData>'+row(1,['starting 8/8/2026'])+row(2,headers)+''.join(row(i+3,r) for i,r in enumerate(rows))+'</sheetData></worksheet>'
 with zipfile.ZipFile(path,'w') as z:
  z.writestr('xl/workbook.xml','<workbook xmlns="'+exporter.NS['m']+'" xmlns:r="'+exporter.NS['r']+'"><sheets><sheet name="'+sheet+'" sheetId="1" r:id="r1"/></sheets></workbook>')
  z.writestr('xl/_rels/workbook.xml.rels','<Relationships xmlns="'+exporter.REL+'"><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>')
  z.writestr('xl/worksheets/sheet1.xml',xml)

class ExportTests(unittest.TestCase):
 def test_sorting_and_status_changes_keep_known_ids_and_never_write_xlsx(self):
  rows=[['Example — AI Engineer','LinkedIn','submitted','AI','Irvine, CA','2026-11-01','https://example.com/1'],['Example — Data Scientist','ATS','rejected','DS','Remote','','https://example.com/2']]
  existing={'snapshot':{'_version':3,'applications':[{'id':'ai-role','label':rows[0][0],'url':rows[0][-1],'appliedAt':'2026-11-01'},{'id':'ds-role','label':rows[1][0],'url':rows[1][-1],'appliedAt':''}]}}
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'tracker.xlsx';rows[0][2]='interview_requested';workbook(p,list(reversed(rows)));before=p.read_bytes()
   got=exporter.prepare(p,existing,{'libraryFileId':'test','version':'404'})
   self.assertEqual([a['id'] for a in got['applications']],['ds-role','ai-role']);self.assertEqual(got['applications'][1]['rawStatus'],'interview_requested');self.assertEqual(p.read_bytes(),before)
   self.assertEqual(got['syncId'],exporter.prepare(p,existing,{'libraryFileId':'test','version':'404'})['syncId'])
 def test_same_label_duplicates_use_recorded_metadata_not_row_number(self):
  label='Example AI Engineer';rows=[[label,'Handshake','submitted','AI','Remote','',''],[label,'Handshake','','','','','']]
  old={'snapshot':{'_version':0,'applications':[{'id':'historical','label':label,'url':'','appliedAt':'','source':'handshake','resumeDirection':'','location':''},{'id':'confirmed','label':label,'url':'','appliedAt':'','source':'handshake','resumeDirection':'AI','location':'Remote'}]}}
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'t.xlsx';workbook(p,rows);got=exporter.prepare(p,old,{'libraryFileId':'test','version':'404'});self.assertEqual([a['id'] for a in got['applications']],['confirmed','historical'])
 def test_wrong_period_and_removed_rows_require_review(self):
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/'t.xlsx';workbook(p,[],sheet='2025')
   with self.assertRaisesRegex(ValueError,'no 2026 fall'):exporter.prepare(p,{'snapshot':{'_version':0,'applications':[]}}, {})
   workbook(p,[])
   with self.assertRaisesRegex(ValueError,'not found'):exporter.prepare(p,{'snapshot':{'_version':0,'applications':[{'id':'missing','label':'Role','url':''}]}}, {})

if __name__=='__main__':unittest.main()
