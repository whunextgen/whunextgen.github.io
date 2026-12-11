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
 urls=[];const recovered=await receiveGmailPage({history_id:'1'},{...opts,fetcher:async u=>{urls.push(u);if(u.includes('history?'))return reply({},404);return f(u);}});
 assert.equal(recovered.messages.length,1);assert.equal(recovered.messages[0].key,'<gmail-fixture>');assert.equal(recovered.cursor.history_id,'100');assert(urls.some(u=>u.includes('messages?labelIds=INBOX&maxResults=20')));
 console.log('PASS Google readonly scope, PKCE/state, secure token file, refresh, raw MIME, initial20, history dedup and expired history auto-recovery; no live Google request');
}finally{await rm(dir,{recursive:true,force:true})}
