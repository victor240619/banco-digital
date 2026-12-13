import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from './accounts.mjs';

const db=new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
for(const name of ['0000_recovery','0001_fresh_accounts']) db.exec(readFileSync(new URL('./drizzle/'+name+'.sql',import.meta.url),'utf8'));
const stmt=(sql,args=[])=>({
  bind:(...a)=>stmt(sql,a),
  first:()=>db.prepare(sql).get(...args),
  all:()=>({results:db.prepare(sql).all(...args)}),
  run:()=>db.prepare(sql).run(...args)
});
const env={SITE_OWNER:'owner'+'@example.invalid',VAULT_KEY:crypto.randomUUID().replaceAll('-','').repeat(2),DB:{
  prepare:stmt,
  batch(queries) {
    db.exec('BEGIN');
    try {const out=queries.map(q=>q.all());db.exec('COMMIT');return out;}
    catch(e) { db.exec('ROLLBACK');throw e; }
  }
}};
const root='https://site.example.invalid';
const call=async (path,payload,session,headers={},expected=200)=>{
  const form=payload instanceof URLSearchParams;
  const r=await worker.fetch(new Request(root+path,{method:payload?'POST':'GET',headers:{
    ...(session?{Authorization:'Bearer '+session}:{}),...(form?{}:{'Content-Type':'application/json'}),...headers
  },body:form?payload:JSON.stringify(payload)}),env);
  const data=r.headers.get('content-type')?.startsWith('application/json')?await r.json():await r.text();
  assert.equal(r.status,expected,path+' '+r.status+' '+(data?.code??''));
  assert.match(r.headers.get('cache-control'),/no-store/);
  return data;
};
const login=(username,password,status)=>call('/api/auth/login',{username,password},null,{},status);
const generated=()=>crypto.randomUUID()+'A1b';
const secret=generated();
const adminForm=new URLSearchParams({pass:secret,repeat:secret});
const verified={origin:root,'oai-authenticated-user-id':'verified','oai-authenticated-user-email':env.SITE_OWNER};
assert.equal((await call('/api/health')).status,'ok');
await call('/api/user/me',undefined,null,{},401);
await call('/ativar',adminForm,null,{origin:root},403);
await call('/ativar',adminForm,null,{...verified,origin:'https://example.invalid'},403);
assert.match(await call('/ativar',undefined,null,verified),/aria-pressed="false"/);
assert.match(await call('/ativar',adminForm,null,verified),/Acesso configurado/);
const admin=(await login('admin',secret)).token;
const registration='/api/auth/register';
const cpf=base=>{
  const a=Array.from(base,Number);
  while (a.length<11) a.push(a.reduce((n,v,i)=>n+v*(a.length+1-i),0)*10%11%10);
  return a.join('');
};
const image='data:image/jpeg;base64,'+btoa('\xff\xd8\xff'+'x'.repeat(1024));
const fixture=label=>({
  fullName:'Test '+label,username:'test'+label,cpf:cpf('10300500'+label),email:'test'+label+'@example.invalid',
  documentFrontImage:image,documentBackImage:image,faceImage:image,roles:['ROLE_ADMIN'],balance:1000,
  password:generated(),numericPassword:String(10000000+label),idempotencyKey:crypto.randomUUID()
});
const alice=fixture(1),bob=fixture(2);
await call(registration,{...alice,username:'admin'},null,{},409);
await call(registration,{...alice,faceImage:''},null,{},400);
assert.equal((await call(registration+'/availability',alice)).available,true);
const [first,retry]=await Promise.all([alice,alice].map(b=>call(registration,b,null,{},202)));
assert.equal(first.requestId,retry.requestId);
await call(registration,{...alice,password:generated()},null,{},409);
const second=await call(registration,bob,null,{},202);
assert.notEqual(first.accountNumber,second.accountNumber);
assert.equal(db.prepare('SELECT count(*) n FROM evidence').get().n,6);
const a=await login(alice.username,alice.password);
assert.deepEqual(a.roles,['ROLE_USER']);
await login(alice.email,alice.numericPassword);
await login(alice.cpf,alice.password);
await login(alice.username,generated(),401);
const dash=await call('/api/user/dashboard',undefined,a.token);
assert.equal(dash.profile.balance,0);
assert.equal(dash.profile.outboundOperationsEnabled,false);
assert.equal(JSON.stringify(dash).includes(bob.email),false);
assert.equal(JSON.stringify(dash).includes(alice.password),false);
await call('/api/admin/users',undefined,a.token,{},403);
await call('/api/user/transfer',{},a.token,{},403);
assert.equal((await call('/api/admin/kyc/pending',undefined,admin)).length,2);
const target='/api/admin/kyc/'+alice.username;
assert.equal((await call(target+'/evidence',undefined,admin)).documentFront,image);
const reason={reason:'Synthetic review for local test'};
await call(target+'/approve',reason,admin);
await call(target+'/approve',reason,admin,{},409);
await call('/api/admin/kyc/'+bob.username+'/approve',reason,admin);
const request={destinationAccount:second.accountNumber,amount:100};
const header={'idempotency-key':crypto.randomUUID()};
const transfer='/api/user/transfer';
await call(transfer,request,a.token,header,409);
assert.equal(db.prepare('SELECT count(*) n FROM movements').get().n,0);
// Local funding fixture, never part of hosted migrations.
db.prepare('INSERT INTO movements(reference,payer,receiver,cents,created) VALUES(?,?,?,?,?)').run('test',second.requestId,first.requestId,100,new Date().toISOString());
const settled=await call(transfer,request,a.token,header);
assert.equal((await call(transfer,request,a.token,header)).receiptOrderId,settled.receiptOrderId);
await call(transfer,{...request,amount:101},a.token,header,409);
assert.equal((await call('/api/user/dashboard',undefined,a.token)).profile.balance,0);
await call('/api/auth/logout',{},a.token);
await call('/api/user/me',undefined,a.token,{},401);
db.exec('UPDATE logins SET touched=0');
await call('/api/admin/users',undefined,admin,{},401);
for(let i=0;i<5;i++) await login('nobody',generated(),401);
await login('nobody',generated(),429);
db.close();
console.log('PASS new accounts, identity evidence, owner activation, roles, zero balances, atomic repeats, logout, expiry, throttling');
