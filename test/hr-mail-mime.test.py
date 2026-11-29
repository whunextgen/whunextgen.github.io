import unittest,sys,base64
sys.path.insert(0,'scripts')
from email.message import EmailMessage
from hr_mail_message import parse_message
class MimeTests(unittest.TestCase):
 def test_html_and_resume(self):
  m=EmailMessage();m['From']='applicant@example.invalid';m['Subject']='RA申请';m['Message-ID']='<fixture-mime>'
  m.set_content('<p>我叫虚构同学，申请RA。</p><script>ignore</script>',subtype='html')
  m.add_attachment(b'%PDF-1.4\nfictional',maintype='application',subtype='pdf',filename='简历.pdf')
  r=parse_message(m.as_bytes());self.assertIn('申请RA',r['body']);self.assertNotIn('ignore',r['body']);self.assertEqual(r['attachments'][0]['filename'],'简历.pdf');self.assertEqual(base64.b64decode(r['attachments'][0]['base64']),b'%PDF-1.4\nfictional')
 def test_generic_pdf_requires_signature_and_extension(self):
  m=EmailMessage();m.set_content('虚构正文');m.add_attachment(b'%PDF-1.4\nfictional',maintype='application',subtype='octet-stream',filename='resume.pdf')
  r=parse_message(m.as_bytes());self.assertEqual(len(r['attachments']),1);self.assertEqual(r['attachments'][0]['mime'],'application/pdf')
  m=EmailMessage();m.set_content('虚构正文');m.add_attachment(b'not a pdf',maintype='application',subtype='octet-stream',filename='resume.pdf')
  self.assertEqual(len(parse_message(m.as_bytes())['attachments']),0)
 def test_unsupported_attachment_preserves_issue(self):
  m=EmailMessage();m.set_content('虚构正文');m.add_attachment(b'unsafe',maintype='application',subtype='octet-stream',filename='file.exe')
  r=parse_message(m.as_bytes());self.assertEqual(len(r['attachments']),0);self.assertEqual(len(r['attachment_issues']),1)
if __name__=='__main__':unittest.main()
