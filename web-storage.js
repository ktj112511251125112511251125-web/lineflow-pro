'use strict';
// Browser-only persistence, independent of the old localhost server.
const LFWeb=(()=>{
 const KEYS=['events','lines','subs','payouts','bills','homes'];
 const scope=location.pathname.replace(/\/index\.html$/,'/').replace(/\/$/,'')||'/';
 const DB='LINEFLOW_PRO_WEB_V18:'+scope;
 const cp=x=>JSON.parse(JSON.stringify(x));
 const blank=()=>Object.fromEntries(KEYS.map(k=>[k,[]]));
 const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const safeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
 function validate(d){
  if(!plain(d))throw Error('백업 형식 오류');
  let out={};for(let k of KEYS){let a=k==='homes'&&d[k]==null?[]:d[k];if(!Array.isArray(a)||a.some(x=>!plain(x)))throw Error('데이터 형식 오류: '+k);out[k]=a;}
  for(let k of KEYS){let ids=new Set();for(let x of out[k]){if(x.id!=null){if(!safeId(x.id)||ids.has(x.id))throw Error('잘못되거나 중복된 ID: '+k);ids.add(x.id);}else if(['events','lines','subs','payouts','homes'].includes(k))throw Error('ID 누락: '+k);for(let f of ['lineId','subId','eventId'])if(x[f]&&!safeId(x[f]))throw Error('참조 ID 오류: '+k);}}
  for(let e of out.events)if(!Array.isArray(e.plans)||!Array.isArray(e.rules)||!Array.isArray(e.warnings||[]))throw Error('이벤트 데이터 형식 오류');
  for(let h of out.homes){if(!plain(h.internet)||['tvs','gifts','bills','memberIds'].some(k=>!Array.isArray(h[k]))||h.memberIds.some(x=>!safeId(x)))throw Error('인터넷/TV 데이터 형식 오류');for(let g of [...h.tvs,...h.gifts,...h.bills])if(!plain(g)||g.id!=null&&!safeId(g.id))throw Error('인터넷/TV 항목 형식 오류');}
  for(let s of out.subs)if(typeof s.start!=='string'||typeof s.provider!=='string'||typeof s.plan!=='string')throw Error('휴대폰 가입 데이터 형식 오류');
  return cp(out);
 }
 let opening,revision=null,lastSaved='',lastBackup='',lastCloud=null;
 const changeListeners=new Set();
 function onChange(fn){changeListeners.add(fn);return ()=>changeListeners.delete(fn)}
 function notifyChange(source){for(let fn of changeListeners)try{fn({source,revision})}catch{}}
 const now=()=>new Date().toISOString();
 function date(){let d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
 function db(){if(!opening)opening=new Promise((res,rej)=>{try{let r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('records');r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();opening=null;};res(r.result)};r.onerror=()=>rej(Error('브라우저 저장소를 열 수 없습니다. 일반 브라우저 창에서 접속하세요.'));r.onblocked=()=>rej(Error('다른 LINEFLOW 탭을 닫고 다시 접속하세요.'));}catch(e){rej(e)}});return opening;}
 async function get(key){let d=await db();return new Promise((res,rej)=>{let t=d.transaction('records','readonly'),r=t.objectStore('records').get(key);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
 async function load(){let r=await get('state');revision=r?.revision||0;lastSaved=r?.savedAt||'';lastBackup=(await get('backupAt'))||'';lastCloud=(await get('cloudSync'))||null;return validate(r?.data||blank());}
 async function change(fn,recovery,cloud=null){let d=await db();return new Promise((resolve,reject)=>{let t=d.transaction('records','readwrite'),store=t.objectStore('records'),r=store.get('state'),error,result,nextRev,stamp;function fail(e){error=e;try{t.abort()}catch{}}r.onsuccess=()=>{try{let prev=r.result||{revision:0,data:blank()};if(cloud&&prev.revision!==cloud.expectedRevision)throw Error('작업 중 로컬 데이터가 변경되었습니다. 새로고침 후 다시 시도하세요.');if(revision===null||prev.revision!==revision)throw Error('다른 탭에서 데이터가 변경되었습니다. 이 탭을 새로고침한 뒤 다시 작업하세요.');let old=validate(prev.data);let update=fn(cp(old));let next=validate(update.state);result=update.result;stamp=now();nextRev=prev.revision+1;let key='daily:'+date();let daily=store.get(key);daily.onsuccess=()=>{try{if(!daily.result&&prev.revision>0)store.put({date:date(),data:old},key);let ks=store.getAllKeys();ks.onsuccess=()=>{let days=ks.result.filter(k=>typeof k==='string'&&k.startsWith('daily:')).sort();let combined=[...new Set([...days,...(prev.revision>0?[key]:[])])].sort();for(let k of combined.slice(0,-14))store.delete(k);};if(recovery)store.put(old,'recovery:'+recovery);store.put({revision:nextRev,savedAt:stamp,data:next},'state');if(cloud)store.put({...cloud.meta,revision:nextRev},'cloudSync');}catch(e){fail(e)}};}catch(e){fail(e)}};t.oncomplete=()=>{revision=nextRev;lastSaved=stamp;if(cloud)lastCloud={...cloud.meta,revision:nextRev};resolve(result);notifyChange(cloud?'cloud':'local')};t.onabort=t.onerror=()=>reject(error||Error('브라우저 저장 실패. 저장 공간과 권한을 확인하세요.'));});}
 async function setBackupAt(){let d=await db();let stamp=now();await new Promise((res,rej)=>{let t=d.transaction('records','readwrite');t.objectStore('records').put(stamp,'backupAt');t.oncomplete=res;t.onerror=t.onabort=()=>rej(t.error||Error('백업 시간 저장 실패'));});lastBackup=stamp;return stamp;}
 async function daily(){let d=await db(),ks=await new Promise((res,rej)=>{let r=d.transaction('records').objectStore('records').getAllKeys();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)}),k=ks.filter(x=>typeof x==='string'&&x.startsWith('daily:')).sort().pop();if(!k)throw Error('일별 자동 백업이 아직 없습니다.');return get(k);}
 const str=(v)=>{if(typeof v!=='string')throw Error('이벤트 텍스트 형식 오류');return v};
 const arr=(v)=>{if(!Array.isArray(v))throw Error('이벤트 목록 형식 오류');return v};
 const obj=(v)=>{if(!plain(v))throw Error('이벤트 항목 형식 오류');return v};
 const num=(v)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e12)throw Error('이벤트 숫자 형식 오류');return v};
 const bool=(v)=>{if(typeof v!=='boolean')throw Error('이벤트 체크 항목 형식 오류');return v};
 const ds=v=>{if(v==='')return '';if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00Z'))||new Date(v+'T00:00:00Z').toISOString().slice(0,10)!==v)throw Error('이벤트 날짜 형식 오류');return v};
 const ms=v=>v===''?'':ds(v+'-01').slice(0,7);
 const PUBLIC=new Set('ntcartseq sbstctg eventbranch eventid eventno eventseq eventcode eventcd event_id event_no event_seq event_code seq idx id no boardseq boardno bbsseq postid page type category tab'.split(' '));
 function cleaner(state=blank()){
  let names=[...new Set(state.lines.map(x=>String(x.owner||'').trim()).filter(x=>x.length>=2))].sort((a,b)=>b.length-a.length),phones=[...new Set(state.lines.map(x=>String(x.phone||'').replace(/\D/g,'')).filter(x=>x.length>=10))];let redacted=0,urlsChanged=0;
  function scrub(v){let s=str(v).replace(/(?<!\d)(?:\+82[\s.-]*10|01[016789])[\s.()-]*\d{3,4}[\s.()-]*\d{4}(?!\d)/g,'[전화번호 제외]').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gi,'[이메일 제외]');for(let x of names)s=s.split(x).join('[명의 제외]');for(let x of phones)s=s.split(x).join('[전화번호 제외]');if(s!==v)redacted++;return s;}
  function url(v){str(v);if(!v)return '';let result='';try{let u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443'||scrub(decodeURIComponent(u.hostname+u.pathname))!==decodeURIComponent(u.hostname+u.pathname))throw Error();let p=new URLSearchParams();for(let [k,val] of u.searchParams)if(PUBLIC.has(k.toLowerCase())&&/^[A-Za-z0-9_.-]{1,128}$/.test(val)&&scrub(val)===val)p.append(k,val);result=u.origin+u.pathname+(p.size?'?'+p.toString():'');}catch{}if(result!==v)urlsChanged++;return result;}
  function fields(o,ks){obj(o);return Object.fromEntries(ks.split(' ').map(k=>[k,scrub(o[k]??'')]));}
  function rule(r){let x=fields(r,'name condition plan benefitType receiveVia sourceTiming sourceTarget sourceType');Object.assign(x,{amount:num(r.amount),count:num(r.count),offset:num(r.offset??0),day:num(r.day??1),mode:str(r.mode??'unknown'),dayMode:str(r.dayMode??'unknown'),startMonth:ms(r.startMonth||''),conditional:bool(r.conditional??false),ongoing:bool(r.ongoing??false),firstOnActivation:bool(r.firstOnActivation??false),eligibleFrom:ds(r.eligibleFrom||''),eligibleTo:ds(r.eligibleTo||'')});if(!x.name.trim()||x.amount<=0||!Number.isInteger(x.count)||x.count<1||x.count>120||!Number.isInteger(x.offset)||x.offset>120||!Number.isInteger(x.day)||x.day<1||x.day>31||!['relative','fixed','unknown'].includes(x.mode)||!['unknown','end','day'].includes(x.dayMode)||x.mode==='fixed'&&!x.startMonth||x.eligibleFrom&&x.eligibleTo&&x.eligibleFrom>x.eligibleTo)throw Error('혜택 지급 규칙 오류');return x;}
  function plan(p){obj(p);let x={name:scrub(p.name??''),fee:num(p.fee)};if(!x.name.trim())throw Error('요금제명 누락');for(let k of ['discountMonths','afterFee','reward','reward_count','sim_bonus','naver_monthly','maximum'])if(Object.hasOwn(p,k))x[k]=p[k]===null?null:num(p[k]);if((x.discountMonths==null)!==(x.afterFee==null)||x.discountMonths!=null&&(!Number.isInteger(x.discountMonths)||x.discountMonths<1||x.discountMonths>120))throw Error('할인 요금 기간 오류');if(Object.hasOwn(p,'pricingNote'))x.pricingNote=scrub(p.pricingNote);if(Object.hasOwn(p,'pricingReview'))x.pricingReview=bool(p.pricingReview);return x;}
  function pending(p){let x=fields(p,'name target amountText countText timing sourceType reason');x.rules=arr(p.rules??[]).map(rule);x.linkedPlans=arr(p.linkedPlans??[]).map(scrub);return x;}
  function event(e){let x=fields(e,'provider title network code conditions');if(!x.provider.trim()||!x.title.trim())throw Error('이벤트명 또는 통신사 누락');if(!['','SKT','KT','LG U+','SKT망','KT망','LG U+망'].includes(x.network))throw Error('통신망 형식 오류');Object.assign(x,{start:ds(e.start||''),end:ds(e.end||''),url:url(e.url||''),officialUrl:url(e.officialUrl||''),plans:arr(e.plans).map(plan),rules:arr(e.rules).map(rule),pendingBenefits:arr(e.pendingBenefits??[]).map(pending),warnings:arr(e.warnings??[]).map(scrub),reviewed:bool(e.reviewed??false)});if(x.start&&x.end&&x.start>x.end)throw Error('이벤트 기간 오류');let ns=new Set(x.plans.map(p=>p.name));if(ns.size!==x.plans.length||x.rules.some(r=>r.plan&&!ns.has(r.plan)))throw Error('이벤트 요금제 연결 오류');return x;}
  return {event,stats:()=>({redacted,urlsChanged})};
 }
 function bundle(s){let c=cleaner(s),events=s.events.map(c.event);return {bundle:{format:'LINEFLOW_EVENT_SHARE',version:1,events},...c.stats()};}
 function merge(s,d){if(!plain(d)||Object.keys(d).sort().join(',')!=='events,format,version'||d.format!=='LINEFLOW_EVENT_SHARE'||d.version!==1)throw Error('이벤트 전용 공유 JSON 형식 오류');let incoming=arr(d.events).map(cleaner().event),events=cp(s.events),rows=[],added=0,skipped=0;let key=v=>String(v||'').trim().replace(/\s+/g,' ').toLowerCase(),ctx=e=>JSON.stringify([key(e.provider),key(e.network).replace(/망|\s/g,''),e.start||'',e.end||'']);for(let e of incoming){let duplicate=events.some(o=>ctx(o)===ctx(e)&&!(key(o.code)&&key(e.code)&&key(o.code)!==key(e.code))&&(key(o.title)===key(e.title)||key(o.code)&&key(o.code)===key(e.code)));rows.push({provider:e.provider,title:e.title,start:e.start,end:e.end,plans:e.plans.length,rules:e.rules.length,duplicate});if(duplicate)skipped++;else{events.push({...e,id:crypto.randomUUID(),source:'shared_event',evidence:''});added++;}}return {events,rows,added,skipped};}
 const enc=new TextEncoder(),dec=new TextDecoder();
 function b64(a){let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s);}
 function un64(s){if(typeof s!=='string'||s.length>48e6)throw Error('암호화 백업 크기/형식 오류');return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
 const ITERS=600000, AAD=enc.encode('LINEFLOW_ENCRYPTED_BACKUP:v1');
 async function key(password,salt){if(!crypto.subtle)throw Error('HTTPS에서 접속해야 암호화 백업을 사용할 수 있습니다.');let material=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}
 async function encrypt(s,password){if(typeof password!=='string'||password.length<12)throw Error('12자 이상 비밀번호를 입력하세요.');let salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),k=await key(password,salt);let cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},k,enc.encode(JSON.stringify(validate(s))));return {format:'LINEFLOW_ENCRYPTED_BACKUP',version:1,kdf:'PBKDF2-SHA256',iterations:ITERS,alg:'AES-256-GCM',salt:b64(salt),iv:b64(iv),data:b64(new Uint8Array(cipher))};}
 async function decrypt(d,password){if(!plain(d)||d.format!=='LINEFLOW_ENCRYPTED_BACKUP'||d.version!==1||d.kdf!=='PBKDF2-SHA256'||d.alg!=='AES-256-GCM'||d.iterations!==ITERS)throw Error('지원하지 않는 암호화 백업입니다.');try{let salt=un64(d.salt),iv=un64(d.iv);if(salt.length!==16||iv.length!==12)throw Error();let k=await key(password,salt),plain=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:AAD},k,un64(d.data));return validate(JSON.parse(dec.decode(plain)));}catch{throw Error('비밀번호가 틀리거나 백업 파일이 손상되었습니다.');}}
 async function request(path,data){
  if(path==='/state'&&data===undefined)return load();
  if(path==='/health')return {ok:true,version:'2.0.3',service:'LINEFLOW PRO WEB'};
  if(path==='/state'||['/restore','/correct-start','/exit-change','/plan-change','/delete-payout-state'].includes(path)){let state=validate(data);return change(()=>({state,result:{ok:true}}),({'/restore':'restore','/correct-start':'date','/exit-change':'exit','/delete-payout-state':'payout'})[path]);}
  if(path==='/daily-recovery')return daily();
  let recovery=({'/recovery':'restore','/delete-recovery':'delete','/date-recovery':'date','/home-recovery':'home','/exit-recovery':'exit','/payout-recovery':'payout'})[path];if(recovery){let r=await get('recovery:'+recovery);if(!r)throw Error('해당 작업 직전 백업이 아직 없습니다.');return r;}
  if(path==='/event-share')return bundle(validate((await get('state'))?.data||blank()));
  if(path==='/event-import-preview'){let {events,...summary}=merge(validate((await get('state'))?.data||blank()),data);return summary;}
  if(path==='/event-import')return change(s=>{let r=merge(s,data);return {state:{...s,events:r.events},result:r}},'event');
  if(path==='/delete-home')return change(s=>{if(!s.homes.some(x=>x.id===data.id))throw Error('인터넷 가입 건을 찾지 못했습니다.');s.homes=s.homes.filter(x=>x.id!==data.id);return {state:s,result:s}},'home');
  if(path==='/delete-line')return change(s=>{let id=data.id;if(!s.lines.some(x=>x.id===id))throw Error('회선을 찾지 못했습니다.');let ids=new Set(s.subs.filter(x=>x.lineId===id).map(x=>x.id));s.lines=s.lines.filter(x=>x.id!==id);s.subs=s.subs.filter(x=>x.lineId!==id);s.payouts=s.payouts.filter(x=>!ids.has(x.subId));s.bills=s.bills.filter(x=>!ids.has(x.subId));s.homes=s.homes.map(x=>({...x,memberIds:x.memberIds.filter(y=>y!==id)}));return {state:s,result:s}},'delete');
  if(path==='/line-import-xlsx')return LFExcel.read(data);
  if(path==='/analyze')return LFEvents.analyze(data);
  if(path==='/ocr-status')return {ready:false};
  if(path==='/ocr')throw Error('웹 버전은 PC OCR 실행을 지원하지 않습니다. 인식한 텍스트를 붙여넣으세요.');
  throw Error('지원하지 않는 웹 기능: '+path);
 }
 // Cloud metadata is deliberately non-secret. Keep the V1.8 DB name for upgrade compatibility.
 async function cloudSnapshot(){let d=await db();return new Promise((resolve,reject)=>{let t=d.transaction('records','readonly'),o=t.objectStore('records'),a=o.get('state'),b=o.get('cloudSync');t.oncomplete=()=>{try{let r=a.result||{revision:0,data:blank()};if(revision===null||revision!==r.revision)throw Error('다른 탭에서 데이터가 변경되었습니다. 새로고침하세요.');lastCloud=b.result||null;resolve({data:validate(r.data),revision:r.revision,meta:lastCloud});}catch(e){reject(e)}};t.onerror=t.onabort=()=>reject(Error('브라우저 데이터 확인 실패'));});}
 // The recorded revision is the one actually uploaded, not any subsequent local edit.
 function metaKey(m){return JSON.stringify([m?.path||'',m?.sha||'',m?.revision??null]);}
 async function cloudRecord(meta,expectedRevision,expectedMeta){let d=await db();return new Promise((resolve,reject)=>{let t=d.transaction('records','readwrite'),o=t.objectStore('records'),r=o.get('state'),c=o.get('cloudSync');let next={...meta,revision:expectedRevision},error;r.onsuccess=()=>{c.onsuccess=()=>{let current=r.result?.revision||0;if(current!==revision||current<expectedRevision||metaKey(c.result)!==metaKey(expectedMeta)){error=Error('다른 탭에서 데이터 또는 동기화 기록이 변경되었습니다. 새로고침 후 최신 데이터와 비교하세요.');t.abort();return;}o.put(next,'cloudSync');};};t.oncomplete=()=>{lastCloud=next;resolve(next)};t.onerror=t.onabort=()=>reject(error||Error('GitHub 동기화 기록 저장 실패. 다시 확인하세요.'));});}
 // Device-specific credential vault. Stored outside the exportable application data.
 async function vaultGet(){return (await get('cloudVaultV20'))||null;}
 async function vaultSet(value){let d=await db();return new Promise((resolve,reject)=>{let t=d.transaction('records','readwrite'),o=t.objectStore('records');if(value===null)o.delete('cloudVaultV20');else o.put(value,'cloudVaultV20');t.oncomplete=resolve;t.onerror=t.onabort=()=>reject(Error('이 브라우저에 연결 정보를 저장하지 못했습니다.'));});}
 async function cloudRestore(data,meta,expectedRevision){return change(()=>({state:validate(data),result:{ok:true}}),'restore',{meta,expectedRevision});}
 return {request,validate,encrypt,decrypt,setBackupAt,cloudSnapshot,cloudRecord,cloudRestore,onChange,vaultGet,vaultSet,info:()=>({lastSaved,lastBackup,db:DB,lastCloud:cp(lastCloud),revision}),bundle};
})();
