"""Extract local resume text; never execute embedded content or fetch links."""
import sys,json,base64,io,zipfile,xml.etree.ElementTree as ET

def extract(item):
 b=base64.b64decode(item['base64'],validate=True)
 if len(b)>8*1024*1024:raise ValueError('oversize')
 mime=item['mime']
 if mime=='application/pdf':
  from pypdf import PdfReader
  reader=PdfReader(io.BytesIO(b));text='\n'.join(p.extract_text() or '' for p in reader.pages[:30])
 elif mime=='application/vnd.openxmlformats-officedocument.wordprocessingml.document':
  with zipfile.ZipFile(io.BytesIO(b)) as z:
   info=z.getinfo('word/document.xml')
   if info.file_size>5*1024*1024:raise ValueError('oversize XML')
   xml=ET.fromstring(z.read(info));text='\n'.join(''.join(p.itertext()) for p in xml.findall('.//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p'))
 elif mime=='text/plain':text=b.decode('utf-8-sig',errors='replace')
 else:return {'text':'','warning':'图片附件未做OCR，请人工查看原件'}
 return {'text':text[:40000],'warning':('文本超长，需人工查看完整简历' if len(text)>40000 else '未提取到文字，可能为扫描件，请人工查看原件' if not text.strip() else '')}

if __name__=='__main__':
 try:print(json.dumps(extract(json.load(sys.stdin)),ensure_ascii=False))
 except Exception:print(json.dumps({'text':'','warning':'附件解析失败，请人工查看原件'},ensure_ascii=False))
