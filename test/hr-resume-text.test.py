import unittest,sys,base64,io,zipfile
sys.path.insert(0,'scripts')
from importlib.machinery import SourceFileLoader
extract=SourceFileLoader('resume','scripts/hr-resume-text.py').load_module().extract
class ResumeTests(unittest.TestCase):
 def test_text(self):
  self.assertIn('虚构学院',extract({'mime':'text/plain','base64':base64.b64encode('虚构学院，申请RA'.encode()).decode()})['text'])
 def test_docx(self):
  b=io.BytesIO()
  with zipfile.ZipFile(b,'w') as z:z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>虚构学院本科在读</w:t></w:r></w:p></w:body></w:document>')
  self.assertIn('虚构学院',extract({'mime':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','base64':base64.b64encode(b.getvalue()).decode()})['text'])
 def test_scanned_pdf(self):
  from pypdf import PdfWriter
  b=io.BytesIO();w=PdfWriter();w.add_blank_page(width=100,height=100);w.write(b)
  self.assertIn('扫描件',extract({'mime':'application/pdf','base64':base64.b64encode(b.getvalue()).decode()})['warning'])
 def test_image(self):self.assertIn('OCR',extract({'mime':'image/png','base64':base64.b64encode(b'fictional').decode()})['warning'])
unittest.main()
