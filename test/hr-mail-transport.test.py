import unittest,importlib.util,os,sys
sys.path.insert(0,"scripts")
from unittest.mock import patch,MagicMock
spec=importlib.util.spec_from_file_location('mail_transport','scripts/hr-mail-transport.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class TransportTests(unittest.TestCase):
 def test_imap_is_readonly_and_peek(self):
  client=MagicMock();client.__enter__.return_value=client;client.select.return_value=('OK',[])
  data=b'From: test@example.invalid\r\nSubject: test\r\nMessage-ID: <fictional>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nhello'
  client.uid.side_effect=[('OK',[b'1']),('OK',[(b'1',data)])]
  with patch.dict(os.environ,{'HR_IMAP_HOST':'example.invalid','HR_IMAP_USER':'fictional','HR_IMAP_PASSWORD':'fictional'}),patch.object(m.imaplib,'IMAP4_SSL',return_value=client):
   result=m.receive();self.assertEqual(result[0]['key'],'<fictional>');client.select.assert_called_once_with('INBOX',readonly=True);self.assertEqual(client.uid.call_args_list[1].args[2],'(BODY.PEEK[]<0.20000000>)')
 def test_batch_preserves_oldest_unread_and_stops_on_failure(self):
  client=MagicMock();client.__enter__.return_value=client;client.select.return_value=('OK',[]);client.response.return_value=('UIDVALIDITY',[b'42'])
  data=b'From: x@example.invalid\r\nSubject: test\r\nMessage-ID: <batch>\r\n\r\nhello'
  client.uid.side_effect=[('OK',[b'1 2 3']),('OK',[(b'2',data)]),('NO',[])]
  with patch.dict(os.environ,{'HR_IMAP_HOST':'example.invalid','HR_IMAP_USER':'fictional','HR_IMAP_PASSWORD':'fictional'}),patch.object(m.imaplib,'IMAP4_SSL',return_value=client):
   with self.assertRaises(RuntimeError):m.receive({'uidvalidity':'42','last_uid':1})
   self.assertEqual(client.uid.call_args_list[1].args[1],b'2')
   with self.assertRaises(RuntimeError):m.receive({'uidvalidity':'41','last_uid':1})
 def test_smtp_acceptance(self):
  client=MagicMock();client.send_message.return_value={}
  with patch.dict(os.environ,{'HR_SMTP_HOST':'example.invalid','HR_SMTP_FROM':'test@example.invalid','HR_SMTP_USER':'fictional','HR_SMTP_PASSWORD':'fictional','HR_SMTP_PORT':'465'}),patch.object(m.smtplib,'SMTP_SSL',return_value=client):
   self.assertTrue(m.send({'id':'fictional-id','recipient':'candidate@example.invalid','subject':'虚构邀约','body':'虚构正文'})['accepted']);self.assertEqual(client.send_message.call_args.args[0]['To'],'candidate@example.invalid')
if __name__=='__main__':unittest.main()
