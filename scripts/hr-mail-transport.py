"""Optional TLS mail connector. Secrets are environment-only; disabled unless explicitly configured.
Receive uses read-only IMAP and BODY.PEEK. Send uses SMTP_SSL or STARTTLS.
"""
import os,sys,json,imaplib,smtplib,email,email.policy,hashlib
from email.message import EmailMessage
from hr_mail_message import parse_message
import base64

def receive(cursor=None):
 host=os.environ['HR_IMAP_HOST'];user=os.environ['HR_IMAP_USER'];password=os.environ['HR_IMAP_PASSWORD']
 batch=cursor is not None
 cursor=cursor or {}
 out=[]
 with imaplib.IMAP4_SSL(host,int(os.getenv('HR_IMAP_PORT','993'))) as client:
  client.login(user,password)
  if client.select(os.getenv('HR_IMAP_FOLDER','INBOX'),readonly=True)[0]!='OK':raise RuntimeError('Unable to select mailbox')
  if batch:
   validity=client.response('UIDVALIDITY')[1][0].decode('ascii')
   if not validity.isdigit():raise RuntimeError('Missing UIDVALIDITY')
   if cursor.get('uidvalidity') and str(cursor['uidvalidity'])!=validity:raise RuntimeError('UIDVALIDITY changed; manual reconciliation required')
   last=int(cursor.get('last_uid',0))
   typ,ids=client.uid('search',None,'UID',str(last+1)+':*')
  else:
   typ,ids=client.uid('search',None,'ALL')
  if typ!='OK':raise RuntimeError('Unable to search mailbox')
  selected=sorted((int(x) for x in ids[0].split()))
  selected=([x for x in selected if x>last][:50] if batch else selected[-50:])
  for uid in selected:
   typ,parts=client.uid('fetch',str(uid).encode('ascii'),'(BODY.PEEK[]<0.20000000>)')
   if typ!='OK':raise RuntimeError('Unable to fetch message; checkpoint unchanged')
   data=b''.join(p[1] for p in parts if isinstance(p,tuple))
   if not data:raise RuntimeError('Empty message; checkpoint unchanged')
   if len(data)>=20000000:raise RuntimeError('Message exceeds safe MIME size; narrow mailbox scope')
   mail=parse_message(data)
   out.append({'uid':uid,'mail':mail} if batch else mail)
 return {'uidvalidity':validity,'messages':out} if batch else out

def build_message(item):
 msg=EmailMessage();msg['From']=os.environ['HR_SMTP_FROM'];msg['To']=item['recipient'];msg['Subject']=item['subject'];msg['Message-ID']='<hr-'+item['id']+'@'+os.environ['HR_SMTP_FROM'].split('@')[-1]+'>';msg.set_content(item['body'])

 for a in item.get('attachments',[]):
  if a.get('mime') not in ('image/png','image/jpeg'):raise ValueError('Only approved invitation images may be sent')
  data=base64.b64decode(a['base64'],validate=True)
  if len(data)>8*1024*1024:raise ValueError('Attachment too large')
  main,sub=a['mime'].split('/');msg.add_attachment(data,maintype=main,subtype=sub,filename=a['filename'])
 return msg

def send(item):
 msg=build_message(item)
 host=os.environ['HR_SMTP_HOST'];port=int(os.getenv('HR_SMTP_PORT','465'))
 if port==465:
  client=smtplib.SMTP_SSL(host,port,timeout=30)
 else:
  import ssl
  client=smtplib.SMTP(host,port,timeout=30);client.starttls(context=ssl.create_default_context())
 with client:
  client.login(os.environ['HR_SMTP_USER'],os.environ['HR_SMTP_PASSWORD'])
  rejected=client.send_message(msg)
  if rejected:raise RuntimeError('Recipient rejected')
 return {'accepted':True}

if __name__=='__main__':
 try:
  if sys.argv[1]=='receive-batch':print(json.dumps(receive(json.load(sys.stdin)),ensure_ascii=False))
  elif sys.argv[1]=='receive':print(json.dumps(receive(),ensure_ascii=False))
  elif sys.argv[1]=='build':print(json.dumps({'raw':base64.urlsafe_b64encode(build_message(json.load(sys.stdin)).as_bytes()).decode().rstrip('=')}))
  elif sys.argv[1]=='send':print(json.dumps(send(json.load(sys.stdin))))
  else:raise ValueError('Unknown operation')
 except Exception:
  # Never print credentials, message body or server responses into process logs.
  print('Mail connector failed; verify configuration and service delivery records.',file=sys.stderr);sys.exit(1)
