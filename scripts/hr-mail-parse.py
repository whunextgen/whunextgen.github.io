"""Parse local exported messages; no credentials or network access."""
import sys,pathlib,json
from hr_mail_message import parse_message
rows=[]
for p in pathlib.Path(sys.argv[1]).rglob('*.eml'):
 data=p.read_bytes()
 if len(data)>20000000:continue
 rows.append(parse_message(data))
print(json.dumps(rows,ensure_ascii=False))
