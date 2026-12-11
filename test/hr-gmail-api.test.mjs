import assert from 'node:assert/strict';import {beginGoogleConsent,finishGoogleConsent,gmailAccessToken,GMAIL_SCOPE} from '../scripts/hr-gmail-oauth.mjs';import {receiveGmailPage,parseRawGmail} from '../scripts/hr-gmail-api.mjs';import {mkdtemp,rm,stat} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'gmail-api-'));try{
 const client={client_id:'fictional.apps.googleusercontent.com',client_secret:'fictional'},path=join(dir,'token.json'),r=beginGoogleConsent(client,'http://127.0.0.1:5183/oauth/google/callback');
 const url=new URL(r.url);assert.equal(url.searchParams.get('scope'),GMAIL_SCOPE);assert.equal(url.searchParams.get('code_challenge_method'),'S256');
 await assert.rejects(finishGoogleConsent(client,r.pending,{state:'bad',code:'bad'},path));
 const reply=(data,status=200)=>({ok:status===200,status,json:async()=>data});
 const fetcher=async u=>u.endsWith('/token')?reply({refresh_token:'fictional-refresh',access_token:'fictional-access',scope:GMAIL_SCOPE}):reply({emailAddress:'fictional@example.invalid'});
 await finishGoogleConsent(client,r.pending,{state:r.pending.state,code:'fictional-code'},path,fetcher);assert.equal((await stat(path)).mode&0o777,0o600);assert.equal(await gmailAccessToken(path,fetcher),'fictional-access');
 let urls=[];const f=async u=>{urls.push(u);if(u.endsWith('/profile'))return reply({historyId:'100'});if(u.includes('messages?'))return reply({messages:[{id:'abc'}]});if(u.includes('history?'))return reply({historyId:'101',history:[{messagesAdded:[{message:{id:'abc',labelIds:['INBOX']}},{message:{id:'abc',labelIds:['INBOX']}}]}]});return reply({raw:Buffer.from('From: fictional@example.invalid\r\nMessage-ID: <gmail-fixture>\r\nSubject: fictional\r\n\r\nfictional body').toString('base64url'),internalDate:'1795680000000'});};
 const opts={fetcher:f,access:async()=> 'fictional',parse:parseRawGmail};const page=await receiveGmailPage({},opts);assert.equal(page.messages[0].key,'<gmail-fixture>');assert.equal(page.cursor.history_id,'100');assert(urls.some(u=>u.includes('maxResults=20')));
 urls=[];const incremental=await receiveGmailPage({history_id:'100'},opts);assert.equal(incremental.messages.length,1);assert.equal(incremental.cursor.history_id,'101');
 await assert.rejects(receiveGmailPage({history_id:'1'},{...opts,fetcher:async()=>reply({},404)}),/进度过期/);
 // 大页拆分：一页按累计体积拆开，未发完的把位置记进 offset，下次从那封接着发。
 const mime=(id,fill)=>Buffer.from('From: fictional@example.invalid\r\nMessage-ID: <'+id+'>\r\nSubject: fictional\r\n\r\n'+fill).toString('base64url');
 const bigRaw=mime('gmail-big','x'.repeat(1400000)),smallRaw=mime('gmail-small','y'.repeat(20));
 const paged=raws=>{const u2=[];const f2=async u=>{u2.push(u);if(u.includes('history?'))return reply({historyId:'101',history:raws.map((x,i)=>({messagesAdded:[{message:{id:'id'+i,labelIds:['INBOX']}}]}))});const m=/messages\/(id\d+)\?/.exec(u);return reply({raw:raws[Number(m[1].slice(2))],internalDate:'1795680000000'});};return {u2,fetcher:f2};};
 const identity=async raw=>{const s=Buffer.from(raw,'base64url').toString(),id=/Message-ID: <([^>]+)>/.exec(s)[1];return {key:'<'+id+'>',body:'fictional'};};
 process.env.HR_GMAIL_PAGE_MAX_BYTES='1600000';
 const split=await receiveGmailPage({history_id:'100'},{...opts,fetcher:paged([bigRaw,bigRaw,bigRaw]).fetcher,parse:identity});
 assert.equal(split.messages.length,1);assert.equal(split.has_more,true);assert.equal(split.remaining,2);assert.equal(split.cursor.offset,1);
 const resumed=await receiveGmailPage({history_id:'100',offset:split.cursor.offset},{...opts,fetcher:paged([bigRaw,bigRaw,bigRaw]).fetcher,parse:identity});
 assert.equal(resumed.messages.length,1);assert.equal(resumed.cursor.offset,2);
 const last=await receiveGmailPage({history_id:'100',offset:2},{...opts,fetcher:paged([bigRaw,bigRaw,bigRaw]).fetcher,parse:identity});
 assert.equal(last.messages.length,1);assert.equal(last.has_more,false);assert.equal(last.cursor.offset,undefined);
 delete process.env.HR_GMAIL_PAGE_MAX_BYTES;
 // 条数上限：一页最多 20 封，第 21 封留到下次。
 const many=Array.from({length:25},(_,i)=>mime('gmail-m'+i,'z'));
 const byCount=await receiveGmailPage({history_id:'100'},{...opts,fetcher:paged(many).fetcher,parse:identity});
 assert.equal(byCount.messages.length,20);assert.equal(byCount.has_more,true);assert.equal(byCount.cursor.offset,20);
 const byCountTail=await receiveGmailPage({history_id:'100',offset:20},{...opts,fetcher:paged(many).fetcher,parse:identity});
 assert.equal(byCountTail.messages.length,5);assert.equal(byCountTail.has_more,false);assert.equal(byCountTail.cursor.offset,undefined);
 assert.equal(smallRaw.length>0,true);
 console.log('PASS Google readonly scope, PKCE/state, secure token file, refresh, raw MIME, initial20, history dedup, page byte/count split with offset resume and expired history guard; no live Google request');
}finally{await rm(dir,{recursive:true,force:true})}
