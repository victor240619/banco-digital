const encoding = new TextEncoder();
const text = value => encoding.encode(value);
const decode = bytes => new TextDecoder().decode(bytes);
const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');
const random = size => crypto.getRandomValues(new Uint8Array(size));
const normalized = value => String(value ?? '').trim().toLowerCase();
const now = () => new Date().toISOString();
const reply = (data,status=200) => Response.json(data,{status});
const fail = (status,message,code='UNAVAILABLE') => { throw reply({message,code},status); };
const unauthorized = () => fail(401,'Entre novamente.','SESSION_REQUIRED');
const restricted = () => fail(403,'Operação indisponível para esta conta.','RESTRICTED');
const invalid = () => fail(400,'Confira os dados informados.','INVALID_INPUT');
const statusKyc = {pending:'PENDENTE_VALIDACAO_IDENTIDADE',approved:'APROVADO_IDENTIDADE',rejected:'REJEITADO_IDENTIDADE'};
const originList = new Set(['https://vantyxbank.com','https://www.vantyxbank.com','https://bravusbank.com','https://www.bravusbank.com','https://localhost','capacitor://localhost']);
const imageKinds = ['documentFront','documentBack','face'];
const approval = 'PENDING_ADMIN_REVIEW';
const balanceSql = '(SELECT coalesce(sum(cents),0) FROM movements WHERE receiver=m.id)-(SELECT coalesce(sum(cents),0) FROM movements WHERE payer=m.id)';
const selectMember = 'SELECT m.*, ('+balanceSql+') AS balance FROM members m ';
const referencePattern = /^[A-Za-z0-9_-]{16,100}$/;
const passwordRule = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;
const secretEqual = (a,b) => {
  if (!a || !b || a.length!==b.length) return false;
  let diff=0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
};

async function vault(key) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('Configuration');
  const master = await crypto.subtle.importKey('raw',text(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sign = data => crypto.subtle.sign('HMAC',master,text(data));
  const tag = async data => hex(await sign(data));
  const aes = await crypto.subtle.importKey('raw',await sign('vault:v1'), 'AES-GCM',false,['encrypt','decrypt']);
  return {
    tag,
    async hash(value,salt) {
      const input = await crypto.subtle.importKey('raw',await sign('password:'+value),'PBKDF2',false,['deriveBits']);
      return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:text(salt),iterations:100000},input,256));
    },
    async seal(label,value) {
      const iv=random(12);
      const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:text(label)},aes,text(value));
      const combined=new Uint8Array(body.byteLength+12);
      combined.set(iv); combined.set(new Uint8Array(body),12);
      return combined.buffer;
    },
    async open(label,value) {
      const all=new Uint8Array(value);
      return decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:all.slice(0,12),additionalData:text(label)},aes,all.slice(12)));
    }
  };
}

function validDocument(value) {
  if (!/^\d{11}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  for (const n of [9,10]) {
    const sum=[...value.slice(0,n)].reduce((s,d,i)=>s+Number(d)*(n+1-i),0);
    if ((sum*10%11)%10 !== Number(value[n])) return false;
  }
  return true;
}

function checkImage(url) {
  if (typeof url!=='string' || url.length<1024 || url.length>1600000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)) {
    fail(400,'Envie fotos válidas da frente, do verso e do rosto.','INVALID_EVIDENCE');
  }
  let raw;
  try { raw=atob(url.split(',')[1]); } catch { invalid(); }
  if (!(url.startsWith('data:image/jpeg;') && raw.startsWith('\xff\xd8\xff') ||
    url.startsWith('data:image/png;') && raw.startsWith('\x89PNG\r\n\x1a\n') ||
    url.startsWith('data:image/webp;') && raw.startsWith('RIFF') && raw.slice(8,12)==='WEBP')) invalid();
}

function page(content) {
  return new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vantyx · Administração</title><style>body{background:#040b16;color:#f2f6ff;font:16px/1.6 system-ui;padding:20px}main{max-width:420px;margin:9vh auto;padding:28px;background:#091527;border:1px solid #213653;border-radius:20px}header{letter-spacing:.3em;font-weight:650}input,button{box-sizing:border-box;width:100%;min-height:48px;font:inherit;border-radius:10px;border:1px solid #3d5776;padding:10px;margin:6px 0 16px}a{color:#9acaff}button{background:#065dda;color:white;cursor:pointer}div{position:relative}div button{position:absolute;right:0;top:0;width:52px;color:#122744;background:transparent;border:none}input{padding-right:52px}button:focus-visible,input:focus-visible{outline:3px solid #fabf43}svg{width:24px;height:24px;vertical-align:middle}button[aria-pressed=false] line{display:none}</style><main><header>VANTYX BANK</header>'+content+'</main></html>',{headers:{'Content-Type':'text/html; charset=utf-8'}});
}
const field = (id,label) => '<label for="'+id+'">'+label+'</label><div><input type="password" autocomplete="new-password" required minlength="14" maxlength="128" id="'+id+'" name="'+id+'"><button type="button" data-field="'+id+'" aria-controls="'+id+'" aria-pressed="false" aria-label="Mostrar '+label+'"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12Q12 -3 23 12Q12 27 1 12Z"/><circle cx="12" cy="12" r="3"/><line x1="3" y1="3" x2="21" y2="21"/></svg></button></div>';
const toggles = "document.querySelectorAll('[data-field]').forEach(b=>b.onclick=()=>{const i=document.getElementById(b.dataset.field);const show=i.type==='password';i.type=show?'text':'password';b.setAttribute('aria-pressed',String(show));b.setAttribute('aria-label',(show?'Ocultar ':'Mostrar ')+i.labels[0].textContent)})";

async function serve(req,env,url) {
  const db = env.DB;
  const v = await vault(env.VAULT_KEY);
  const query = (sql,...args) => args.length ? db.prepare(sql).bind(...args) : db.prepare(sql);
  const one = (...args) => query(...args).first();
  const list = async (...args) => (await query(...args).all()).results;
  const {pathname:path}=url;
  const post=req.method==='POST';
  const get=req.method==='GET';
  if (get && path==='/api/health') {
    await one('SELECT id FROM members LIMIT 1');
    if (!env.SITE_OWNER) throw Error('Owner missing');
    return reply({status:'ok',service:'vantyx-accounts-v1'});
  }
  if (get && path==='/toggle.js') return new Response(toggles,{headers:{'Content-Type':'text/javascript'}});
  if (path==='/' && get) return page('<h1>Vantyx Bank</h1><p>Use o site da Vantyx para acessar sua conta ou iniciar um novo cadastro.</p><a href="https://vantyxbank.com/login">Acessar a Vantyx</a>');
  if (path==='/ativar' && (post||get)) {
    const actor=req.headers.get('oai-authenticated-user-id');
    const email=normalized(req.headers.get('oai-authenticated-user-email'));
    if (!actor && get) return page('<h1>Primeiro acesso</h1><p>Entre com a conta do proprietário deste projeto.</p><a target="_top" href="/signin-with-chatgpt?return_to=%2Fativar">Entrar com o ChatGPT</a>');
    if (!actor || !email || email!==env.SITE_OWNER) restricted();
    const ready=()=>page('<h1>Acesso configurado</h1><p>Use o usuário <b>admin</b> e sua senha na Vantyx.</p><a href="https://vantyxbank.com/login">Ir para o login</a>');
    if (await one("SELECT id FROM members WHERE state='owner'")) return ready();
    const form = message=>page('<h1>Ativar administrador</h1><p>Usuário <b>admin</b>. Use no mínimo 14 caracteres com maiúscula, minúscula e número.</p>'+message+'<form method="post" action="/ativar">'+field('pass','Nova senha')+field('repeat','Confirmação da senha')+'<button type="submit">Ativar administrador</button></form><script src="/toggle.js"></script>');
    if (get) return form('');
    if (req.headers.get('origin')!==url.origin || !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) restricted();
    const data=await req.formData();
    const password=data.get('pass');
    if (typeof password!=='string' || password!==data.get('repeat') || password.length<14 || !passwordRule.test(password)) return form('<p role="alert">Confira a senha e a confirmação.</p>');
    const id=crypto.randomUUID(), salt=hex(random(16));
    await query("INSERT INTO members(id,username,email_tag,sealed,salt,pass,state,created,request_tag,fingerprint) VALUES(?,'admin',?,?,?,?,'owner',?,?,?)",
      id,await v.tag('email:'+email),hex(await v.seal(id,JSON.stringify({email,fullName:'Administrador'}))),salt,await v.hash(password,salt),now(),await v.tag('owner:'+actor),id).run();
    return ready();
  }
  if (!path.startsWith('/api/')) return new Response(null,{status:404});
  const body = async () => {
    if (!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||'')) invalid();
    const maximum = path==='/api/auth/register'?5000000:8192;
    if (Number(req.headers.get('content-length'))>maximum) invalid();
    const raw=await req.text();
    if (raw.length>maximum) invalid();
    let data;
    try { data=JSON.parse(raw); } catch { invalid(); }
    if (!data || typeof data!=='object' || Array.isArray(data)) invalid();
    return data;
  };
  const limit = async (key,max) => {
    const stamp=Date.now();
    const subject=await v.tag('limit:'+key);
    const row=await one('INSERT INTO throttle VALUES(?,?,1) ON CONFLICT(subject) DO UPDATE SET attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END RETURNING attempts',subject,stamp+900000,stamp,stamp);
    if (row.attempts>max) fail(429,'Muitas tentativas. Aguarde 15 minutos.','RATE_LIMITED');
    if (random(1)[0]<12) await db.batch([query('DELETE FROM throttle WHERE expires<=?',stamp),query('DELETE FROM logins WHERE expires<=?',stamp)]);
  };
  const ip=req.headers.get('cf-connecting-ip')||'shared';
  const details = async m => JSON.parse(await v.open(m.id,Uint8Array.from(m.sealed.match(/../g),s=>parseInt(s,16))));
  const profile = async m => ({
    ...await details(m), username:m.username,id:m.id,accountNumber:m.number,accountType:'CORRENTE',
    roles:[m.state==='owner'?'ROLE_ADMIN':'ROLE_USER'],createdAt:m.created,statusKyc:statusKyc[m.state],
    identityEvidenceRequired:false, outboundOperationsEnabled:m.state==='approved', active:m.state!=='rejected',
    isActive:m.state!=='rejected',balance:m.balance,ledgerBalanceCentavos:String(m.balance),
    availableBalanceCentavos:String(m.balance),heldBalanceCentavos:'0',accountStatus:m.state==='rejected'?'BLOCKED':'ACTIVE'
  });

  if (post && ['/api/auth/register','/api/auth/register/availability'].includes(path)) {
    await limit('signup:'+ip,60);
    const b=await body();
    const username=normalized(b.username), email=normalized(b.email), cpf=String(b.cpf??'').replace(/\D/g,'');
    const available=path.endsWith('availability');
    const problem=(message,code='REGISTRATION_INVALID_INPUT')=>reply({available:false,message,code},available?200:409);
    if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username) || /^\d{11}$/.test(username) || username==='admin') return problem('Escolha outro usuário.','USERNAME_ALREADY_EXISTS');
    if (!validDocument(cpf) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length>254) return problem('Confira CPF e e-mail.');
    const emailTag=await v.tag('email:'+email), cpfTag=await v.tag('cpf:'+cpf);
    const duplicate=()=>problem('Já existe um cadastro com esses dados. Confira o usuário, CPF e e-mail.','ACCOUNT_ALREADY_EXISTS');
    const match=await one('SELECT id FROM members WHERE username=? OR cpf_tag=? OR email_tag=?',username,cpfTag,emailTag);
    if (email===env.SITE_OWNER) return duplicate();
    if (available) return match?duplicate():reply({available:true,code:'REGISTRATION_AVAILABLE',message:'Dados disponíveis.'});
    const {password,numericPassword,idempotencyKey}=b;
    const fullName=String(b.fullName??'').trim(),phone=String(b.phone??'').replace(/\D/g,'');
    if (fullName.length<5||fullName.length>120||phone.length>16||typeof password!=='string'||!passwordRule.test(password)||
        typeof numericPassword!=='string'||!/^\d{8}$/.test(numericPassword)||typeof idempotencyKey!=='string'||!referencePattern.test(idempotencyKey)) invalid();
    const requestTag=await v.tag('request:'+idempotencyKey);
    const fingerprint=await v.tag('signup:'+JSON.stringify([username,email,cpf,fullName,phone,password,numericPassword,...imageKinds.map(k=>b[k+'Image'])]));
    const answer=(m,replayed)=>reply({requestId:m.id,accountNumber:m.number,accountCreated:true,adminReviewRequired:true,
      status:approval,duplicateRequest:replayed,message:'Cadastro recebido. Sua conta está em análise.'},202);
    const replay=async()=>{
      const prior=await one('SELECT id,number,fingerprint FROM members WHERE request_tag=?',requestTag);
      return prior?.fingerprint===fingerprint?answer(prior,true):duplicate();
    };
    if (match) return replay();
    const id=crypto.randomUUID(),salt=hex(random(16));
    const files=[];
    for (const kind of imageKinds) {
      const data=b[kind+'Image'];
      checkImage(data);
      files.push(query('INSERT INTO evidence VALUES(?,?,?)',id,kind,await v.seal(id+kind,data)));
    }
    const sealed=hex(await v.seal(id,JSON.stringify({fullName,cpf,email,phone})));
    const pass=await v.hash(password,salt),pin=await v.hash(numericPassword,salt+'-pin');
    for (let i=0;i<5;i++) {
      const number=String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000);
      try {
        await db.batch([query("INSERT INTO members(id,number,username,email_tag,cpf_tag,sealed,salt,pass,pin,state,created,request_tag,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?,?)",
          id,number,username,emailTag,cpfTag,sealed,salt,pass,pin,now(),requestTag,fingerprint),...files]);
        return answer({id,number},false);
      } catch (error) {
        if (!/UNIQUE constraint failed: members\./i.test(error.message)) throw error;
        if (!error.message.includes('members.number')) return replay();
      }
    }
    throw Error('Allocation failed');
  }
  if (post && path==='/api/auth/login') {
    const b=await body(),login=normalized(b.username);
    if (!login||login.length>254||typeof b.password!=='string'||!b.password||b.password.length>128) invalid();
    await limit('login:'+ip,120);
    const key=login.includes('@')? 'email_tag':/^[\d.\s-]+$/.test(login)&&login.replace(/\D/g,'').length===11?'cpf_tag':'username';
    const value=key==='username'?login:await v.tag(key==='cpf_tag'?'cpf:'+login.replace(/\D/g,''):'email:'+login);
    const m=await one(selectMember+'WHERE m.'+key+'=?',value);
    const attempt='attempt:'+(m?.id||key+value);
    await limit(attempt,5);
    const byPin=/^\d{8}$/.test(b.password);
    const hash=await v.hash(b.password,(m?.salt||hex(random(16)))+(byPin?'-pin':''));
    if (!m||!secretEqual(hash,byPin?m.pin:m.pass)) fail(401,'Usuário ou senha inválidos. Use os dados do novo cadastro.','INVALID_CREDENTIALS');
    if (m.state==='rejected') restricted();
    const token=hex(random(32)), time=Date.now();
    await db.batch([query('DELETE FROM throttle WHERE subject=?',await v.tag('limit:'+attempt)),
      query('INSERT INTO logins VALUES(?,?,?,?)',await v.tag('session:'+token),m.id,time+28800000,time)]);
    const {username,email,fullName,roles,accountNumber,statusKyc:kyc,balance}=await profile(m);
    return reply({username,email,fullName,roles,accountNumber,statusKyc:kyc,balance,token,identityEvidenceRequired:false});
  }
  const bearer=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i);
  if (!bearer) unauthorized();
  const digest=await v.tag('session:'+bearer[1]);
  const stamp=Date.now();
  const user=await one(selectMember+"JOIN logins l ON l.member=m.id WHERE l.digest=? AND l.expires>? AND l.touched>? AND m.state<>'rejected'",digest,stamp,stamp-900000);
  if (!user) unauthorized();
  if (post && path==='/api/auth/logout') {
    await query('DELETE FROM logins WHERE digest=?',digest).run();
    return reply({revoked:true});
  }
  await query('UPDATE logins SET touched=? WHERE digest=? AND touched<?',stamp,digest,stamp-30000).run();
  const transactions = async (m) => (await list('SELECT x.*,p.username AS sender,r.username AS recipient,p.number AS source,r.number AS destination FROM movements x JOIN members p ON p.id=x.payer JOIN members r ON r.id=x.receiver WHERE x.payer=? OR x.receiver=? ORDER BY x.id DESC LIMIT 200',m.id,m.id)).map(x=>({
    id:x.id,username:m.username,type:x.payer===m.id?'TRANSFER_OUT':'TRANSFER_IN',amount:x.cents,status:'COMPLETED',createdAt:x.created,
    destinationAccount:x.payer===m.id?x.destination:x.source,description:'Transferência Vantyx'
  }));
  if (path.startsWith('/api/admin/')) {
    if (user.state!=='owner') restricted();
    if (get && path==='/api/admin/dashboard') return reply(await one("SELECT count(*) totalUsers,count(CASE WHEN state!='rejected' THEN 1 END) activeUsers,(SELECT count(*) FROM movements) totalTransactions,0 totalBalance FROM members WHERE state!='owner'"));
    if (get && path==='/api/admin/transactions') return reply(await list("SELECT x.id,p.username,x.cents AS amount,x.created AS createdAt,r.number AS destinationAccount,'TRANSFER_OUT' AS type,'COMPLETED' AS status FROM movements x JOIN members p ON p.id=x.payer JOIN members r ON r.id=x.receiver ORDER BY x.id DESC LIMIT 200"));
    if (get && ['/api/admin/users','/api/admin/kyc/pending','/api/admin/account-requests'].includes(path)) {
      const users=await list(selectMember+(path.endsWith('/users')?"WHERE state!='owner'":"WHERE state='pending'")+' ORDER BY created DESC');
      return reply(await Promise.all(users.map(async m=>({...await profile(m),requestId:m.id,status:m.state==='pending'?approval:m.state,documentEvidenceReceived:true,faceEvidenceReceived:true}))));
    }
    const review=path.match(/^\/api\/admin\/(kyc|account-requests)\/([a-z0-9._-]+)\/(approve|reject|evidence)$/);
    if (review) {
      const target=await one(selectMember+"WHERE state='pending' AND "+(review[1]==='kyc'?'username':'id')+'=?',review[2]);
      if (!target) fail(409,'Solicitação indisponível.');
      const evidence=await list('SELECT kind,ciphertext FROM evidence WHERE member=?',target.id);
      if (evidence.length!==3) restricted();
      if (get && review[3]==='evidence') {
        const info=await profile(target);
        const view={username:target.username,fullName:info.fullName,maskedCpf:'***.***.***-'+info.cpf.slice(-2),statusKyc:info.statusKyc};
        for(const row of evidence) view[row.kind]=await v.open(target.id+row.kind,row.ciphertext);
        return reply(view);
      }
      if (post && review[1]==='kyc' && review[3]!=='evidence') {
        const reason=String((await body()).reason??'').trim();
        if(reason.length<10||reason.length>500) invalid();
        const state=review[3]==='approve'?'approved':'rejected';
        try {
          await db.batch([query('INSERT INTO reviews VALUES(?,?,?,?,?)',target.id,user.id,state,reason,now()),
            query("UPDATE members SET state=? WHERE id=? AND state='pending'",state,target.id),
            query("DELETE FROM logins WHERE member=? AND ?='rejected'",target.id,state)]);
        } catch(e) { if (/UNIQUE constraint/.test(e.message)) fail(409,'Solicitação já analisada.'); throw e; }
        return reply({statusKyc:statusKyc[state],username:target.username});
      }
    }
    fail(404,'Módulo indisponível.');
  }
  if (user.state==='owner') restricted();
  const p=await profile(user);
  const me={username:p.username,accountNumber:p.accountNumber,conta:{statusKyc:p.statusKyc},dadosBancarios:{conta:p.accountNumber},saldos:{saldoDisponivelCentavos:p.balance}};
  const creditSummary={username:p.username,creditoDisponivelCentavos:0,creditoTotalConcedidoCentavos:0,creditoTotalUsadoCentavos:0};
  if (get && path==='/api/user/dashboard') return reply({profile:p,me,transactions:await transactions(user),creditSummary,externalOrders:[]});
  if (get && path==='/api/user/me') return reply(me);
  if (get && path==='/api/user/profile') return reply(p);
  if (get && path==='/api/user/transactions') return reply(await transactions(user));
  if (get && path==='/api/user/external-transfers') return reply([]);
  if (get && path==='/api/credit/summary') return reply(creditSummary);
  if (get && path==='/api/user/balance') return reply({balance:p.balance});
  if (user.state!=='approved') restricted();
  if (get && path==='/api/user/transfer/resolve') {
    await limit('resolve:'+user.id,60);
    const d=normalized(url.searchParams.get('destination'));
    const target=await one(selectMember+"WHERE m.state='approved' AND m.id!=? AND m.number=?",user.id,d);
    if (!target) return reply({found:false});
    return reply({found:true,name:(await details(target)).fullName,accountNumber:target.number});
  }
  if (post && path==='/api/user/transfer') {
    const {destinationAccount,amount}=await body();
    const ref=req.headers.get('idempotency-key');
    if(!ref||!referencePattern.test(ref)||typeof destinationAccount!=='string'||!/^\d{6}$/.test(destinationAccount)||
       destinationAccount===user.number||!Number.isSafeInteger(amount)||amount<1||amount>999999999) invalid();
    // A single append is both sides of a transfer. Recheck the available balance in that write.
    const key=ref.startsWith('nearby-')?ref:user.id+':'+ref;
    const batch=await db.batch([
      query("INSERT OR IGNORE INTO movements(reference,payer,receiver,cents,created) SELECT ?,m.id,r.id,?,? FROM members m JOIN members r ON r.number=? JOIN logins l ON l.member=m.id WHERE m.id=? AND m.id<>r.id AND m.state='approved' AND r.state='approved' AND l.digest=? AND l.expires>? AND ("+balanceSql+")>=?",key,amount,now(),destinationAccount,user.id,digest,Date.now(),amount),
      query('SELECT x.*,r.number FROM movements x JOIN members r ON r.id=x.receiver WHERE reference=?',key)]);
    const row=batch[1].results[0];
    if (!row) fail(409,'Verifique o saldo disponível e a conta de destino.','INSUFFICIENT_AVAILABLE_BALANCE');
    if (row.payer!==user.id||row.number!==destinationAccount||row.cents!==amount) fail(409,'Referência já utilizada.','IDEMPOTENCY_CONFLICT');
    return reply({provider:'BRAVUS_INTERNAL_LEDGER',settlementStatus:'LIQUIDADA_CONFIRMADA',status:'COMPLETED',receiptOrderId:row.id,
      order:{id:row.id,idempotencyKey:ref},transaction:{id:row.id,amount,destinationAccount,createdAt:row.created}});
  }
  fail(404,'Serviço indisponível nesta base.');
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    const origin=request.headers.get('origin');
    const allowed=origin && (originList.has(origin)||origin===url.origin);
    let response;
    try {
      if (origin && !allowed) restricted();
      if (request.method==='OPTIONS') response=new Response(null,{status:204});
      else response=await serve(request,env,url);
    } catch (error) {
      response=error instanceof Response?error:reply({message:'O serviço está indisponível. Tente novamente.',code:'SERVICE_UNAVAILABLE'},503);
    }
    const h=response.headers;
    h.set('Cache-Control','private, no-store');
    h.set('Vary','Origin');
    h.set('X-Content-Type-Options','nosniff');
    h.set('Referrer-Policy','no-referrer');
    h.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (allowed && url.pathname.startsWith('/api/')) {
      h.set('Access-Control-Allow-Origin',origin);
      h.set('Access-Control-Allow-Headers','Content-Type, Authorization, Idempotency-Key, X-Bravus-Client');
      h.set('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    }
    return response;
  }
};
