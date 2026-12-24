"""MIME extraction only; semantic interpretation is performed by the intake API."""
import email,email.policy,hashlib,base64
from html.parser import HTMLParser
class Text(HTMLParser):
 def __init__(self):super().__init__();self.parts=[];self.skip=0
 def handle_starttag(self,t,a):
  if t in ('script','style'):self.skip+=1
 def handle_endtag(self,t):
  if t in ('script','style'):self.skip=max(0,self.skip-1)
  if t in ('p','div','br','li'):self.parts.append('\n')
 def handle_data(self,d):
  if not self.skip:self.parts.append(d)
def parse_message(data):
 m=email.message_from_bytes(data,policy=email.policy.default)
 part=m.get_body(preferencelist=('plain','html')) if m.is_multipart() else m
 try:
  body=part.get_content() if part else ''
  if part and part.get_content_type()=='text/html':
   text=Text();text.feed(str(body));body=''.join(text.parts)
 except Exception:body='（正文解析失败，请查看原邮件）'
 files=[];issues=[]
 allowed={'application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','image/png','image/jpeg','text/plain'}
 for p in m.walk():
  filename=p.get_filename()
  if not filename:continue
  b=p.get_payload(decode=True) or b'';mt=p.get_content_type()
  # Some mail clients label PDFs as generic binary; require both extension and file signature.
  if mt=='application/octet-stream' and filename.lower().endswith('.pdf') and b.startswith(b'%PDF-'):mt='application/pdf'
  if len(files)>=5 or len(b)>8*1024*1024 or mt not in allowed:
   issues.append({'filename':filename,'issue':'附件超限或格式不支持，请人工查看原件'});continue
  files.append({'filename':filename.replace('/','_').replace('\\','_').replace('\r','').replace('\n','')[:180],'mime':mt,'base64':base64.b64encode(b).decode(),'sha256':hashlib.sha256(b).hexdigest()})
 message_id=str(m.get('Message-ID') or hashlib.sha256(data).hexdigest())
 in_reply=str(m.get('In-Reply-To') or '').strip()
 references=' '.join(str(m.get('References') or '').split())
 refs=references.split()
 thread_key=(refs[0] if refs else in_reply or '')
 # 信头写明是系统自动发的或群发的；分信时用
 auto=str(m.get('Auto-Submitted') or 'no').strip().lower()!='no' or str(m.get('Precedence') or '').strip().lower() in ('bulk','list','junk') or bool(m.get('List-Unsubscribe'))
 return {'key':message_id,'auto':auto,'thread_key':thread_key,'in_reply_to':in_reply,'references':references,'sender':str(m.get('From','')),'subject':str(m.get('Subject','')),'body':str(body)[:100000],'attachments':files,'attachment_issues':issues}
