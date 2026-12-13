import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {makeProvider,boundedJSON} from '../src/provider.mjs';
import {toolDefs,createTools,redact,summarize} from '../src/tools.mjs';
import {stub,fixtureResponse,a,r,b,c,other,reservation,conversation} from './fixture.mjs';
const p={property:'rockingham'};
const win={...p,start:'2026-12-10',end:'2026-12-12'};
const withOverride=(key,result)=>stub((kind,id,arg)=>kind===key?result:fixtureResponse(kind,id,arg));

function start(file,args=[]) {
  const child=spawn(process.execPath,[file,...args],{stdio:['pipe','pipe','pipe'],cwd:new URL('..',import.meta.url)});
  const it=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const send=msg=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n');
  const read=async()=>JSON.parse((await it.next()).value);
  let sequence=0;
  const request=async(method,params)=>{send({id:++sequence,method,params});return read();};
  const close=()=>{child.stdin.end();child.kill();};
  return {send,request,close,read,child};
}
async function handshake(h) {
  const init=await h.request('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}});
  assert.equal(init.result.protocolVersion,'2025-11-25');h.send({method:'notifications/initialized'});
}
test('genuine stdio lifecycle and all eight tools', {timeout:8000}, async t=>{
  const h=start('test/fixture.mjs',['serve']);t.after(h.close);
  assert.equal((await h.request('tools/list')).error.code,-32002);
  await handshake(h);
  const list=(await h.request('tools/list')).result.tools;
  assert.equal(list.length,8);assert.ok(list.every(x=>x.annotations.readOnlyHint&&x.inputSchema.additionalProperties===false));
  const call=async(name,args)=>(await h.request('tools/call',{name,arguments:args})).result.structuredContent;
  assert.equal((await call('guesty_scope',{})).auth.status,'mock');
  assert.equal((await call('guesty_listing',p)).minNights,2);
  assert.equal((await call('guesty_listing',{property:'baldivis'})).property,'Baldivis fixture');
  assert.equal((await call('guesty_calendar',win)).dates[0].available,true);
  assert.equal((await call('guesty_reservations',win)).reservations.length,2);
  assert.equal((await call('guesty_performance',win)).months['2026-12'].AUD.knownHostPayout,75);
  const ref=(await call('guesty_conversations',p)).results[0].reference;
  const m=await call('guesty_messages',{...p,reference:ref});
  assert.match(m.messages[0].excerpt,/parking/);assert.doesNotMatch(m.messages[0].excerpt,/123456|Eva|555|example/i);
  assert.equal((await call('guesty_local_draft',{...p,kind:'faq',draft:'Parking FAQ for review.'})).delivery,'not sent or saved');
  assert.equal((await h.request('tools/call',{name:'send_guesty_message',arguments:{}})).error.code,-32602);
  assert.equal((await h.request('tools/call',{name:'guesty_listing',arguments:{property:'april'}})).result.isError,true);
  assert.equal((await h.request('resources/list')).error.code,-32601);
  h.child.stdin.write('x'.repeat(69000)+'\n');assert.equal((await h.read()).error.code,-32600);
  h.child.stdin.write('bad json\n');assert.equal((await h.read()).error.code,-32700);
  assert.deepEqual((await h.request('ping')).result,{});
});
test('registered production entrypoint starts offline and fails closed', {timeout:6000}, async t=>{
  const h=start('src/server.mjs');t.after(h.close);await handshake(h);
  const out=(await h.request('tools/call',{name:'guesty_listing',arguments:p})).result;
  assert.equal(out.isError,true);
  assert.match(out.content[0].text,/cache_unavailable|cache_expired|cache_unverified/);
});
test('exact property match and scope, including wrong Rockingham unit', async()=>{
  for(const row of [{_id:r,accountId:a,address:{street:'1/123 Example Street',city:'Rockingham'}},{_id:r,accountId:other,address:{street:'7/123 Example Street',city:'Rockingham'}}]) {
    await assert.rejects(createTools(withOverride('listings',{results:[row]}))('guesty_listing',p),/listing_match/);
  }
});
test('bad dates, unknown tool, extras and limits rejected',async()=>{
  const t=createTools(stub());
  for(const x of [{...win,start:'2026-02-30'},{...win,street:'private'},{...win,end:'2028-09-01'},{...win,end:'2026-12-10'},{...win,skip:-1}])
    await assert.rejects(t('guesty_reservations',x),/invalid_/);
  await assert.rejects(t('guesty_send',{}),/tool_not_available/);
});
test('read report scope, truncation and payout basis', async()=>{
  const hit=reservation(c);
  const res={results:[hit],pagination:{hasMore:true}};
  const t=createTools(stub((which,id,args)=>['reservations','report'].includes(which)?res:fixtureResponse(which,id,args)));
  const rs=await t('guesty_reservations',win); assert.equal(rs.nextSkip,1);assert.equal(rs.partial,true);
  const revenue=await t('guesty_performance',win);
  assert.equal(revenue.bookedNightShare,null);
  assert.equal(revenue.distinctBookedNights,2);
  assert.equal(revenue.months['2026-12'].AUD.knownAccommodation,100);
  await assert.rejects(createTools(withOverride('reservations',{...res,results:[{...hit,listingId:b}]}))('guesty_reservations',win),/scope/);
  await assert.rejects(createTools(withOverride('reservations',{...res,results:[hit,hit]}))('guesty_reservations',win),/pagination_unstable/);
  await assert.rejects(createTools(withOverride('reservations',{...res,results:[{...hit,checkInDate:'2026-08-01',checkOutDate:'2026-08-02'}]}))('guesty_reservations',win),/date_mismatch/);
  await assert.rejects(createTools(withOverride('reservations',{...res,pagination:{}}))('guesty_reservations',win),/shape/);
});
test('payout null when absent and amounts grouped by currency',()=>{
  const records=[
    {status:'confirmed',source:'airbnb',checkIn:'2026-12-09',checkOut:'2026-12-11',nights:2,currency:'AUD',accommodation:60,hostPayout:null},
    {status:'confirmed',source:'direct',checkIn:'2026-12-11',checkOut:'2026-12-12',nights:1,currency:'USD',accommodation:100,hostPayout:null},
    {status:'confirmed',source:'direct',checkIn:'2026-12-11',checkOut:'2026-12-12',nights:1,currency:'AUD',accommodation:150,hostPayout:100},
  ];
  const report=summarize(records,win,false);
  assert.equal(report.distinctBookedNights,2);assert.equal(report.bookedNightShare,1);
  assert.equal(report.months['2026-12'].USD.knownHostPayout,null);
  assert.equal(report.months['2026-12'].AUD.knownAccommodation,150);
});
test('calendar rejects out-of-scope records and labels date gaps',async()=>{
  assert.equal((await createTools(stub())('guesty_calendar',win)).partial,true);
  await assert.rejects(createTools(withOverride('calendar',{listingId:b,days:[]}))('guesty_calendar',win),/scope/);
  await assert.rejects(createTools(withOverride('calendar',{days:[{date:'2026-12-20'}]}))('guesty_calendar',win),/date_mismatch/);
});
test('messages require fresh link proof before posts endpoint',async()=>{
  let requestedPosts=0, good=true;
  const t=createTools(stub((which,id,p)=>{
    if(which==='posts')requestedPosts++;
    if(which==='conversations'&&!good)return {status:200,data:{conversations:[{...conversation,meta:{account:{_id:a},reservations:[{listing:{_id:b}}]}}],count:1,cursor:{after:''}}};
    return fixtureResponse(which,id,p);
  }));
  const reference=(await t('guesty_conversations',p)).results[0].reference;
  good=false;
  await assert.rejects(t('guesty_messages',{...p,reference}),/conversation_scope_not_verified/);
  assert.equal(requestedPosts,0);
});
test('post scope, malformed cursor and thread limited by account',async()=>{
  const bad={status:200,data:{posts:[{accountId:other,conversationId:c}],count:1,cursor:{after:''}}};
  const t=createTools(withOverride('posts',bad));
  const reference=(await t('guesty_conversations',p)).results[0].reference;
  await assert.rejects(t('guesty_messages',{...p,reference}),/scope/);
  await assert.rejects(createTools(withOverride('conversations',{status:200,data:{conversations:[],count:1,cursor:{after:5}}}))('guesty_conversations',p),/shape/);
});
test('redaction strips names, links, numbers, secrets and html',()=>{
  const str=redact('Hello <em>Mary Smith</em>, ready? Password: ABC. https://sample.invalid. 12345678. test@example.invalid. Gate south.', ['Mary Smith']);
  assert.match(str,/ready/);assert.doesNotMatch(str,/Mary|Smith|example|ABC|https|12345678|south|<em>/);
});
test('transport guarantees GET, fixed host, limited authorization and 429 backoff', async()=>{
  let now=10000, count=0, opts, u;
  const auth=()=>({token:'fixture-credential',accountId:a,expiresAt:1e9});
  const f=makeProvider({auth,clock:()=>now,pause:async ms=>{now+=ms;},fetcher:async(url,options)=>{
    count++;u=url;opts=options;
    if(count===2)return new Response('{}',{status:429,headers:{'retry-after':'4'}});
    return Response.json({okay:true});
  }});
  assert.equal((await f.read('calendar',r,{x:'https://foreign.invalid'})).okay,true);
  assert.equal(u.hostname,'open-api.guesty.com');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
  await assert.rejects(f.read('posts','../../oauth2/token',{}),/invalid_id/);
  await assert.rejects(f.read('oauth',null,{}),/read_not_supported/);
  await assert.rejects(f.read('listings',null,{}),/http_429/);
  await assert.rejects(f.read('listings',null,{}),/read_budget_wait/);
  assert.equal(count,2);now+=5000;await f.read('listings',null,{});assert.equal(count,3);
});
test('transport error paths preserve provider status without secret disclosure or refresh',async()=>{
  let hit=0;
  const auth=()=>({token:'fixture-credential',accountId:a,expiresAt:1e9});
  for(const response of [401,403,500]) {
    const p=makeProvider({auth,clock:()=>1000,fetcher:async()=>{hit++;return new Response('verbose provider data',{status:response});}});
    await assert.rejects(p.read('listings',null,{}),new RegExp('http_'+response));
  }
  const expired=makeProvider({auth:()=>({...auth(),expiresAt:0}),fetcher:async()=>{hit++;}});
  await assert.rejects(expired.read('listings',null,{}),/cache_expired/);
  assert.equal(hit,3);
});
test('transport rejects oversized, malformed and failed reads',async()=>{
  await assert.rejects(boundedJSON(new Response('payload'),3),/too_large/);
  await assert.rejects(boundedJSON(new Response('payload',{headers:{'content-length':'7'}}),3),/too_large/);
  for(const [f,e] of [[async()=>{throw Error('do not leak');},/unavailable/],[async()=>new Response('oops'),/shape_unsupported/]]) {
    const p=makeProvider({auth:()=>({token:'fixture-credential',accountId:a,expiresAt:1e14}),fetcher:f});
    await assert.rejects(p.read('listings',null,{}),e);
  }
});

test('cross-month stays split into 2 December and 1 January nights without counting checkout',()=>{
 const stay={status:'confirmed',source:'direct',checkIn:'2026-12-30',checkOut:'2027-01-02',nights:3,currency:'AUD',accommodation:300,hostPayout:200};
 const inquiry={...stay,status:'inquiry'};
 const cancelled={...stay,status:'canceled'};
 const report=summarize([stay,inquiry,cancelled],{start:'2026-12-01',end:'2027-02-01'},false);
 assert.equal(report.stayNightsByMonth['2026-12'],2);
 assert.equal(report.stayNightsByMonth['2027-01'],1);
 assert.equal(report.distinctBookedNights,3);
 assert.equal(report.months['2026-12'].AUD.knownHostPayout,200);
 assert.equal(summarize([stay],{start:'2027-01-01',end:'2027-01-03'},false).distinctBookedNights,1);
});
test('financial enrichment rejects duplicates and never substitutes guest total or zero',async()=>{
 const hit=reservation(c);
 for(const reports of [[{...hit,money:{currency:'AUD',totalPrice:900000}}],[]]) {
  const t=createTools(stub((kind,id,arg)=>kind==='report'?{results:reports,pagination:{hasMore:false}}:fixtureResponse(kind,id,arg)));
  const out=await t('guesty_performance',win);
  assert.ok(Object.values(out.months['2026-12']).every(m=>m.knownHostPayout===null));
 }
 const x=createTools(withOverride('report',{results:[hit,hit],pagination:{hasMore:false}}));
 await assert.rejects(x('guesty_performance',win),/pagination_unstable/);
});
test('current v3 filters and mixed-property segmented reservations fail closed',async()=>{
 const good={...reservation(c),listingId:undefined,stays:[{unitTypeId:r}]};
 let criteria;
 const x=createTools(stub((kind,id,arg)=>{
  if(kind==='reservations'){criteria=arg;return {results:[good],pagination:{hasMore:false}};}
  return fixtureResponse(kind,id,arg);
 }));
 assert.equal((await x('guesty_reservations',win)).reservations.length,1);
 assert.equal(criteria['filter[checkIn][lt]'],win.end);assert.equal(criteria['filter[checkOut][gt]'],win.start);
 await assert.rejects(createTools(withOverride('reservations',{results:[{...good,stays:[{unitTypeId:r},{unitTypeId:b}]}],pagination:{hasMore:false}}))('guesty_reservations',win),/scope/);
});
test('real AES-GCM compatible cache reader enforces account, identity, time and owner protections',async(t)=>{
  const {mkdtempSync,writeFileSync,chmodSync,symlinkSync,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {createCipheriv,createHash,randomBytes}=await import('node:crypto');
  const {readCachedToken,host}=await import('../src/provider.mjs');
  const dir=mkdtempSync(tmpdir()+'/guesty-fixture-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const now=1800000000000,client='fixture-client',secret='fixture-secret',key='fixture-encryption-key';
  const authFile=dir+'/auth',file=dir+'/entry';
  const bytes=x=>createHash('sha256').update(x).digest();
  writeFileSync(authFile,`GUESTY_CLIENT_ID=${client}\nGUESTY_CLIENT_SECRET=${secret}\nGUESTY_ENCRYPTION_KEY=${key}\n`,{mode:0o600});
  const make=(accountId,expiry,change={})=>{
    const claims={accountId,aud:host,cid:client,exp:expiry/1000,...change};
    const token=['synthetic',Buffer.from(JSON.stringify(claims)).toString('base64url'),'no-signature'].join('.');
    const identity=bytes([client,secret,a].join(String.fromCharCode(0))).toString('hex');
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',bytes(key),iv);
    const data=Buffer.concat([cipher.update(JSON.stringify({token,identity,expiresAt:expiry})),cipher.final()]);
    writeFileSync(file,JSON.stringify({v:1,iv:iv.toString('base64url'),ciphertext:data.toString('base64url'),tag:cipher.getAuthTag().toString('base64url')}),{mode:0o600});
    return token;
  };
  const config={now,directory:dir,file,authFile,expectedAccount:a};
  const token=make(a,now+3600000);
  assert.equal(readCachedToken(config).token,token);
  chmodSync(file,0o644);assert.throws(()=>readCachedToken(config),/cache_unverified/);chmodSync(file,0o600);
  symlinkSync(file,dir+'/link');assert.throws(()=>readCachedToken({...config,file:dir+'/link'}),/cache_unverified/);
  assert.throws(()=>readCachedToken({...config,file:dir+'/missing'}),/unavailable/);
  make(other,now+3600000);assert.throws(()=>readCachedToken(config),/cache_unverified/);
  make(a,now+3600000,{aud:'https://foreign.invalid'});assert.throws(()=>readCachedToken(config),/cache_unverified/);
  make(a,now+3600000,{exp:now/1000});assert.throws(()=>readCachedToken(config),/cache_expired/);
  make(a,now+3600000);writeFileSync(file,'{}');assert.throws(()=>readCachedToken(config),/cache_unverified/);
  const writeBroker=(expire,override={})=>{
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',bytes(key),iv);
    const data=Buffer.concat([cipher.update(token),cipher.final()]);
    writeFileSync(file,JSON.stringify({accountId:a,clientFingerprint:bytes(client).toString('hex'),
      credentialFingerprint:bytes([client,secret].join(String.fromCharCode(0))).toString('hex'),
      accessTokenExpiresAt:new Date(expire).toISOString(),
      encryptedAccessToken:['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join(':'),...override}));
  };
  const broker={...config,broker:true};
  writeBroker(now+3600000);assert.equal(readCachedToken(broker).token,token);
  writeBroker(now+3600000,{clientFingerprint:'unexpected'});assert.throws(()=>readCachedToken(broker),/cache_unverified/);
  writeBroker(now+3600000,{encryptedAccessToken:'invalid'});assert.throws(()=>readCachedToken(broker),/cache_unverified/);
  writeBroker(now-10000);assert.throws(()=>readCachedToken(broker),/cache_expired/);

});
test('protocol in-process boundaries and oversized split-frame handling',async()=>{
 const {Readable,Writable}=await import('node:stream');
 const {serve}=await import('../src/protocol.mjs');
 const init={jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'future',capabilities:{},clientInfo:{name:'offline',version:'1'}}};
 const output=[];
 const input=Readable.from([Buffer.from(JSON.stringify(init)+'\n'),
   Buffer.from(JSON.stringify(init)+'\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n'+ 'x'.repeat(64000)),
   Buffer.from('x'.repeat(12000)+'\n{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{}}\n{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"guesty_scope"}}\n')]);
 await serve({input,output:new Writable({write(chunk,enc,cb){output.push(JSON.parse(chunk));cb();}}),call:async()=>{throw Error('sensitive failure details');}});
 assert.equal(output[0].result.protocolVersion,'2025-11-25');
 assert.equal(output[1].error.code,-32602);assert.equal(output[2].error.code,-32600);assert.equal(output[3].error.code,-32602);
 assert.deepEqual(JSON.parse(output[4].result.content[0].text),{reason:'request_failed'});
});
