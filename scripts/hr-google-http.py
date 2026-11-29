"""HTTPS requests to fixed Google API hosts; honors the host's configured proxy."""
import json,sys,urllib.request,urllib.error,urllib.parse
try:
 d=json.load(sys.stdin);u=urllib.parse.urlsplit(d['url'])
 if u.scheme!='https' or u.hostname not in ('oauth2.googleapis.com','gmail.googleapis.com'):raise ValueError('Invalid Google endpoint')
 req=urllib.request.Request(d['url'],method=d.get('method','GET'),headers=d.get('headers',{}),data=d.get('body','').encode() if 'body' in d else None)
 try:
  with urllib.request.urlopen(req,timeout=40) as r:out={'status':r.status,'data':json.load(r)}
 except urllib.error.HTTPError as e:
  try:body=json.load(e)
  except Exception:body={}
  out={'status':e.code,'data':body}
 print(json.dumps(out))
except Exception:
 print(json.dumps({'status':599,'data':{'error':'Google connection failed'}}))
