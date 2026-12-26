// No filesystem dependency: the same encrypted DB format is used by the local service.
type Run=(uid:string|null,sql:string,params:any[])=>Promise<any[]>;
const decode=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encode=(b:Uint8Array)=>{let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return btoa(s);};
const hex=(b:ArrayBuffer)=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
export async function hrPrivate(req:Request,uid:string|null,run:Run,secret?:string):Promise<Response>{
 const reply=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json','cache-control':'no-store','referrer-policy':'no-referrer'}});
 if(!secret)return reply({error:'私密资料服务未配置，请联系管理员设置 HR_PRIVATE_KEY'},503);
 let rawKey:Uint8Array;try{rawKey=decode(secret);}catch{return reply({error:'资料密钥配置无效'},503);}
 if(rawKey.length!==32)return reply({error:'资料密钥配置无效'},503);
 const key=await crypto.subtle.importKey('raw',rawKey as BufferSource,'AES-GCM',false,['encrypt','decrypt']);
 const hmac=await crypto.subtle.importKey('raw',rawKey as BufferSource,{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const seal=async(value:unknown)=>{const iv=crypto.getRandomValues(new Uint8Array(12)),b=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(value))));return[iv,b.slice(-16),b.slice(0,-16)].map(encode).join('.');};
 const unseal=async(s:string)=>{const[iv,tag,b]=s.split('.').map(decode);const all=new Uint8Array(b.length+tag.length);all.set(b);all.set(tag,b.length);return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:iv as BufferSource},key,all)));};
 const hash=async(s:string)=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
 const digest=async(field:string,value:string)=>value?hex(await crypto.subtle.sign('HMAC',hmac,new TextEncoder().encode('hr-personal-v1:'+field+':'+value.trim().toUpperCase()))):null;
 const q=async(sql:string,p:any[]=[])=>{const [r]=await run(uid,sql,p);return r.result;};
 try{
  const url=new URL(req.url);if(!['GET','POST'].includes(req.method))return reply({error:'不支持此方法'},405);
  let b:any={};if(req.method==='POST'){const raw=await req.text();if(new TextEncoder().encode(raw).length>12000000)return reply({error:'请求过大'},413);b=JSON.parse(raw);}
  const pid=req.method==='GET'?url.searchParams.get('person'):b.person;
  const publicForm=url.pathname==='/public/hr/personal';
  if(!uid&&!publicForm)return reply({error:'请先登录'},401);
  const token=publicForm?(req.method==='GET'?url.searchParams.get('token'):b.token):null;
  if(publicForm&&!/^[a-f0-9]{64}$/.test(token||''))throw Error('链接失效');
  const th=token?await hash(token):null;
  if(publicForm||url.pathname==='/api/hr/personal'){
   if(req.method==='GET'){const context=await q('select hr_private_context($1::uuid,$2::text) result',[pid,th]);return reply({submitted:context.submitted,ok:true});}
   const d=b.data||{},required=['name','phone','email','identity','student_no','school','english_level','english_score','age','birthday','research_interests'];
   for(const k of required)if(typeof d[k]!=='string'||!d[k].trim()||d[k].length>2000)throw Error('请完整填写必填资料');
   if(!/^\d{17}[\dXx]$/.test(d.identity)||!/^\+?[\d -]{7,20}$/.test(d.phone)||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email))throw Error('请核对证件、电话及邮箱格式');
   if(!['本校','外校'].includes(d.campus)||! /^[1-9]\d?$/.test(d.age)||!/^\d{4}-\d{2}-\d{2}$/.test(d.birthday)||!Number.isFinite(+new Date(d.birthday))||d.birthday>new Date().toISOString().slice(0,10))throw Error('请核对生日和基本资料');
   if(d.bank_number&&!/^\d{10,30}$/.test(d.bank_number))throw Error('请核对银行卡号');
   const clean=Object.fromEntries(['name','phone','email','identity','student_no','school','campus','english_level','english_score','age','birthday','bank','bank_branch','bank_number','hobbies','research_interests','allergies'].map(k=>[k,String(d[k]||'').trim()]));
   await q('select hr_private_submit($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::jsonb) result',[pid,th,await seal(clean),await digest('identity',clean.identity),await digest('bank_number',clean.bank_number),JSON.stringify({school:clean.school,birthday:clean.birthday,hobbies:clean.hobbies,research_interests:clean.research_interests})]);return reply({ok:true});
  }
  if(url.pathname==='/api/hr/personal-link'&&req.method==='POST'){const t=hex(crypto.getRandomValues(new Uint8Array(32)).buffer);await q('select hr_private_link($1::uuid,$2::text) result',[pid,await hash(t)]);
   // 生成后私信本人（有飞书账号的）；库里只存哈希，原文只在这一步经正则私信发出
   const sent=await q('select hr_private_link_send($1::uuid,$2::text) result',[pid,t]);return reply({token:t,sent:!!sent});}
  // 劳务发放表的收款信息：只有 payroll.run 能读，库里每读一人记一行；full=1 给导出文件用，否则只给后四位
  if(url.pathname==='/api/hr/payout'&&req.method==='GET'){
   const full=url.searchParams.get('full')==='1';
   const r=await q('select hr_private_payout($1::uuid,$2::boolean) result',[url.searchParams.get('sheet'),full]);
   const tail=(s:string)=>s?'****'+s.slice(-4):'';
   const rows:any[]=[];
   for(const x of (r.rows||[]) as any[]){
    if(!x.sealed){rows.push({name:x.name,amount:x.amount,missing:true});continue;}
    const d=await unseal(x.sealed);
    rows.push(full?{name:x.name,amount:x.amount,identity:d.identity||'',bank:d.bank||'',bank_branch:d.bank_branch||'',bank_number:d.bank_number||''}
     :{name:x.name,amount:x.amount,identity:tail(d.identity||''),bank:d.bank||'',bank_number:tail(d.bank_number||'')});
   }
   return reply({month:r.month,pay_type:r.pay_type,card:r.card,rows});
  }
  if(url.pathname==='/api/hr/contracts'&&req.method==='GET')return reply(await q("select hr_private_contract('list',$1::uuid,null,'{}') result",[pid]));
  if(url.pathname==='/api/hr/contract-download'&&req.method==='GET'){const r=await q("select hr_private_contract('download',null,$1::uuid,'{}') result",[url.searchParams.get('id')]);return reply({filename:r.filename,mime:r.mime,base64:(await unseal(r.sealed)).base64});}
  // 个人页上的合同（0753）：GET 取文件，POST 存文件；谁能看能存由库里判断，取一次记一笔
  if(url.pathname==='/api/hr/person-contract'){
   if(req.method==='GET'){const r=await q('select person_contract_doc_io($1::uuid,null) result',[url.searchParams.get('id')]);return reply({filename:r.filename,mime:r.mime,base64:(await unseal(r.sealed)).base64});}
   const bytes=decode(String(b.base64||''));if(!bytes.length||bytes.length>8388608||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-'||! /\.pdf$/i.test(String(b.filename||'')))throw Error('只接受 8MB 以内的 PDF');
   return reply(await q('select person_contract_doc_io($1::uuid,$2::text::jsonb) result',[b.id,JSON.stringify({filename:String(b.filename).replace(/[\r\n/\\]/g,'_').slice(0,160),sealed:await seal({base64:encode(bytes)})})]));
  }
  if(url.pathname==='/api/hr/onboarding-material'){
   const id=req.method==='GET'?url.searchParams.get('id'):b.id;
   const kind=req.method==='GET'?url.searchParams.get('kind'):b.kind;
   let data=null;
   if(req.method==='POST'){
    const bytes=decode(String(b.base64||''));
    if(bytes.length>8388608||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-'||!String(b.filename||'').toLowerCase().endsWith('.pdf'))throw Error('只接受 8MB 以内的 PDF');
    data=JSON.stringify({revision:b.revision,filename:String(b.filename).slice(0,160),sealed:await seal({base64:encode(bytes)})});
   }
   const result=await q('select hr_onboarding_material_file($1::uuid,$2::text,$3::jsonb) result',[id,kind,data]);
   return reply(req.method==='GET'?{filename:result.filename,base64:(await unseal(result.sealed)).base64}:result);
  }
  if(url.pathname==='/api/hr/contract'&&req.method==='POST'){
   const bytes=decode(String(b.base64||''));if(!bytes.length||bytes.length>8388608||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-'||! /\.pdf$/i.test(String(b.filename||'')))throw Error('只接受8MB以内PDF合同');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(b.start)||!/^\d{4}-\d{2}-\d{2}$/.test(b.end)||b.end<=b.start)throw Error('请核对合同日期');
   return reply(await q("select hr_private_contract('upload',null,$1::uuid,$2::jsonb) result",[b.id,JSON.stringify({revision:b.revision,filename:String(b.filename).replace(/[\r\n/\\]/g,'_').slice(0,160),sealed:await seal({base64:encode(bytes)}),start:b.start,end:b.end})]));
  }
  return reply({error:'未知接口'},404);
 }catch(e:any){return reply({error:e.code?'资料权限、版本或提交状态不符合要求':e.message},400);}
}
