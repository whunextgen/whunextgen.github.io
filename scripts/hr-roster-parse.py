"""Local-only roster parser. Writes sensitive output exclusively inside ignored data/.
Usage: python hr-roster-parse.py LATEST.xlsx SUPPLEMENT.xlsx VISION.md OUTPUT.json
"""
import sys,json,re,datetime,collections,pathlib
import openpyxl
latest,supplement,vision,target=map(pathlib.Path,sys.argv[1:])
root=pathlib.Path(__file__).resolve().parents[1]
if not target.resolve().is_relative_to(root/'data'):raise ValueError('Output must be inside ignored data/')
def rows(path,sheet):
 r=list(openpyxl.load_workbook(path,data_only=True)[sheet].values);return [dict(zip(r[0],v)) for v in r[1:] if any(x is not None for x in v)]
def name(r):return str(r.get('姓名') or '').strip()
def iso(v):
 try:return datetime.date.fromisoformat(str(v)[:10]).isoformat()
 except (ValueError,TypeError):return None
status={'在职':'active','已离职':'left','非编':'offroll'}
kinds={'科研实习':'ri','访问学者':'visitor','博士':'phd','硕士':'master','科研助理':'ra','导师':'teacher','博士后':'postdoc','科研秘书':'external'}
codes={'RI':'ri','MA':'master','PHD':'phd','VS':'visitor','RA':'ra','PI':'teacher','PDF':'postdoc','SEC':'external'}
primary=rows(latest,'考核表全量');sup=rows(supplement,'在组明细74');counts=collections.Counter(name(r) for r in primary);supcounts=collections.Counter(name(r) for r in sup)
lookup={name(r):r for r in sup if supcounts[name(r)]==1};output=[];issues=[]
for r in primary+[r for r in sup if name(r) not in counts]:
 n=name(r)
 if not n or counts[n]>1 or supcounts[n]>1:issues.append({'name':n,'reason':'empty or ambiguous name'});continue
 s=lookup.get(n,{})
 k=kinds.get(r.get('职位')) or codes.get(s.get('身份代码')) or codes.get(r.get('身份代码'))
 if not k:k={'本科':'ri','硕士':'master','博士':'phd','老师':'teacher','博后':'postdoc'}.get(r.get('学习阶段'),'external');issues.append({'name':n,'reason':'kind inferred from study stage; verify'})
 st=status.get(r.get('状态'),'pending')
 if iso(r.get('离职时间')):st='left'
 if r not in primary:
  st='pending';issues.append({'name':n,'reason':'supplement-only record; pending verification against latest source'})
 md=None
 if r.get('生日'):
  v=re.match(r'^(\d{1,2})[./-](\d{1,2})$',str(r['生日']))
  if v:
   try:md=datetime.date(2000,int(v[1]),int(v[2])).strftime('%m-%d')
   except ValueError:issues.append({'name':n,'reason':'invalid birthday month/day'})
 if r.get('状态') and s.get('状态') and r['状态']!=s['状态']:issues.append({'name':n,'reason':'status conflict; latest source retained'})
 raw={str(k):str(v) for k,v in r.items() if v is not None and k not in ['飞书账号','人员','父记录 2']}
 output.append({'name':n,'kind':k,'status':st,'joined_on':iso(r.get('加入时间')),'left_on':iso(r.get('离职时间')),'school':r.get('学校') or s.get('学校'),'edu':r.get('学习阶段') or s.get('学历层次'),'direction':r.get('研究方向/兴趣领域') or r.get('研究方向') or s.get('研究方向'),'birthday_month_day':md,'research_interests':r.get('研究方向/兴趣领域') or s.get('研究方向'),'source':latest.name if r in primary else supplement.name,'raw':raw})
text=vision.read_text();groups=[]
for match in re.finditer(r'^##\s+\d+\s+([^\n]+)\n(.*?)(?=^##\s|\Z)',text,re.M|re.S):
 n=match[1].strip();body=match[2].strip()
 if n in {x['name'] for x in output}:groups.append({'leader':n,'name':n+'博士课题组','direction':body if '**Vision**' in body else None})
remaining=re.search(r'其余两位（([^）]+)）',text)
if remaining:
 for n in re.split('[、，,]',remaining[1]):
  if n in {x['name'] for x in output}:groups.append({'leader':n,'name':n+'博士课题组','direction':None})
# Project/group leadership is not evidence of doctoral personnel identity.
for g in groups:
 if not any(p['name']==g['leader'] and p['kind']=='phd' for p in output):
  issues.append({'name':g['leader'],'reason':'group leader is not a source-confirmed doctoral person; verify'})
target.parent.mkdir(exist_ok=True,parents=True);target.write_text(json.dumps({'people':output,'groups':groups,'issues':issues},ensure_ascii=False,indent=2))
print(json.dumps({'records':len(output),'groups':len(groups),'issues':len(issues),'statuses':dict(collections.Counter(p['status'] for p in output))},ensure_ascii=False))
