'use strict';
// LINEFLOW V2.0: one private repository, local-first, optimistic concurrency.
// A remembered device vault is NOT a security boundary against same-origin scripts.
const LFCloud=(()=>{
 const owner='ktj112511251125112511251125-web',repo='lineflow-pro-backup',branch='main',path='latest.json',legacyPath='latest.encrypted.json';
 const target=owner+'/'+repo,base='https://api.github.com/repos/'+target,MAX=10*1024*1024;
 const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true}),stamp=()=>new Date().toISOString();
 const vaultAAD=encoder.encode('LINEFLOW_TOKEN_V20:'+target+':'+location.pathname.replace(/\/index\.html$/,'/').replace(/\/$/,''));
 let token='',vaultMode='',busy=false,blockedUntil=0;
 const shaOK=s=>typeof s==='string'&&/^[a-f0-9]{40}$/i.test(s),validToken=t=>/^github_pat_[A-Za-z0-9_]+$/.test(t),empty=d=>['events','lines','subs','payouts','bills','homes'].every(k=>d[k].length===0);
 const stateMeta=l=>l.meta?.path===path?l.meta:null;
 function encode(bytes){let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)}
 function decode(s){if(typeof s!=='string'||s.length>MAX*2)throw Error('GitHub 파일 크기 또는 형식 오류');return Uint8Array.from(atob(s.replace(/\s/g,'')),x=>x.charCodeAt(0))}
 function canonical(v){if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';return JSON.stringify(v)}
 const same=(a,b)=>canonical(a)===canonical(b);
 function fail(message,code='error'){let e=Error(message);e.code=code;return e}
 async function api(suffix,method='GET',body,allow404=false,secret=token){
  if(!secret)throw fail('GitHub 연결을 먼저 설정하세요.','locked');
  if(Date.now()<blockedUntil)throw fail('GitHub 요청 제한 중입니다. 잠시 후 다시 연결합니다.','rate');
  let resp;try{resp=await fetch(base+suffix,{method,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(25000)})}catch{throw fail('GitHub에 연결하지 못했습니다. 로컬 데이터는 보관되며, 다시 연결하면 동기화합니다.','network')}
  if(resp.status===404&&allow404)return null;
  if(!resp.ok){
   let retry=Number(resp.headers?.get('retry-after')||0),remaining=resp.headers?.get('x-ratelimit-remaining'),reset=Number(resp.headers?.get('x-ratelimit-reset')||0);
   if(resp.status===429||resp.status===403&&(retry>0||remaining==='0')){blockedUntil=Math.max(Date.now()+60000,Date.now()+retry*1000,remaining==='0'?reset*1000:0);throw fail('GitHub 요청 제한에 도달했습니다. 로컬에 저장했습니다.','rate')}
   let msg=({401:'토큰이 잘못되었거나 폐기되었습니다. 토큰을 재등록하세요.',403:'Private 저장소의 Contents 읽기/쓰기 권한을 확인하세요.',404:'저장소 접근 또는 파일을 확인하세요.',409:'다른 기기와 저장이 충돌했습니다. 최신 데이터를 확인하세요.',422:'GitHub가 변경을 거부했습니다. 최신 버전과 쓰기 권한을 확인하세요.'})[resp.status]||'GitHub 요청 실패';
   throw fail(msg+' (HTTP '+resp.status+')',resp.status===401?'auth':resp.status===409||resp.status===422?'conflict':resp.status===403||resp.status===404?'permission':'network');
  }
  return resp.json();
 }
 async function verify(secret=token){let r=await api('','GET',undefined,false,secret);if(r.private!==true||r.full_name?.toLowerCase()!==target.toLowerCase()||r.default_branch!==branch||r.archived||r.disabled)throw fail('지정한 Private 저장소/main 브랜치가 아닙니다. 공개 저장소에는 저장하지 않습니다.','unsafe');return r;}
 async function remote(file=path,secret=token){let r=await api('/contents/'+file+'?ref='+branch,'GET',undefined,true,secret);if(!r)return null;if(r.type!=='file'||r.path!==file||!shaOK(r.sha)||!Number.isSafeInteger(r.size)||r.size<=0||r.size>MAX)throw fail('GitHub 파일 형식 또는 크기 오류 (최대 10MB).','invalid');return {path:file,sha:r.sha,size:r.size,content:r.encoding==='base64'?r.content:null};}
 async function readFile(r){let s=r.content;if(!s){let b=await api('/git/blobs/'+r.sha);if(b.sha!==r.sha||b.encoding!=='base64'||b.size!==r.size)throw fail('GitHub 파일 검증 실패','invalid');s=b.content;}let bytes=decode(s);if(bytes.length!==r.size)throw fail('GitHub 파일 크기 불일치','invalid');try{return JSON.parse(decoder.decode(bytes))}catch{throw fail('GitHub JSON 파일 오류','invalid')}}
 async function readData(r){let d=await readFile(r);if(d?.format==='LINEFLOW_ENCRYPTED_BACKUP')throw fail('이 파일은 암호화된 V1.9 백업입니다. 이전 백업 복원 기능을 이용하세요.','legacy');if(d?.format==='LINEFLOW_PRIVATE_SYNC'){if(d.version!==1)throw fail('지원하지 않는 동기화 버전입니다.','invalid');return {data:LFWeb.validate(d.data),at:typeof d.savedAt==='string'?d.savedAt:''}}return {data:LFWeb.validate(d),at:''};}
 async function exclusive(fn){if(busy)throw fail('다른 GitHub 작업이 진행 중입니다.','busy');busy=true;try{if(navigator.locks?.request)return await navigator.locks.request('LINEFLOW_SYNC_V20:'+target,{ifAvailable:true},lock=>{if(!lock)throw fail('다른 탭에서 동기화 중입니다.','busy');return fn()});return await fn()}finally{busy=false}}
 async function passwordKey(password,salt){if(typeof password!=='string'||password.length<12)throw Error('잠금 해제 암호는 12자 이상 입력하세요.');let m=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},m,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])}
 async function makeVault(secret,mode,password){let salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));let key=mode==='password'?await passwordKey(password,salt):await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);let bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:vaultAAD},key,encoder.encode(secret));return {version:1,mode,salt:encode(salt),iv:encode(iv),cipher:encode(new Uint8Array(bytes)),...(mode==='device'?{key}:{})};}
 async function init(){let v=await LFWeb.vaultGet();vaultMode=v?.mode||'';return vaultMode;}
 async function connect(secret,mode,password){return exclusive(async()=>{secret=String(secret||'').trim();if(!validToken(secret))throw Error('Fine-grained GitHub 토큰을 입력하세요.');if(!['device','password'].includes(mode))throw Error('토큰 보관 방식을 선택하세요.');await verify(secret);let v=await makeVault(secret,mode,password);await LFWeb.vaultSet(v);token=secret;vaultMode=mode;return mode;})}
 async function unlock(password=''){return exclusive(async()=>{let v=await LFWeb.vaultGet();if(!v||v.version!==1||!['device','password'].includes(v.mode))throw fail('저장된 토큰이 없습니다. 최초 연결을 설정하세요.','locked');let secret;try{let k=v.mode==='device'?v.key:await passwordKey(password,decode(v.salt));secret=decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(v.iv),additionalData:vaultAAD},k,decode(v.cipher)));if(!validToken(secret))throw Error()}catch{throw fail('잠금 해제 암호가 잘못되었거나 토큰 보관 정보가 손상되었습니다.','locked')}token=secret;vaultMode=v.mode;return v.mode;})}
 async function forget(){return exclusive(async()=>{await LFWeb.vaultSet(null);token='';vaultMode='';})}
 function lock(){if(busy)throw fail('동기화가 끝난 뒤 잠가주세요.','busy');token='';}
 function meta(r,at,direction){return {path,sha:r.sha,at:stamp(),remoteAt:at||'',direction}}
 async function record(l,r,at,direction='check'){return LFWeb.cloudRecord(meta(r,at,direction),l.revision,l.meta)}
 async function push(l,r){
  // The snapshot is immutable; later local edits remain dirty for the next sync.
  let envelope={format:'LINEFLOW_PRIVATE_SYNC',version:1,savedAt:stamp(),data:LFWeb.validate(l.data)},bytes=encoder.encode(JSON.stringify(envelope));if(bytes.length>MAX)throw fail('동기화 파일이 10MB를 넘었습니다. 수동 백업을 사용하세요.','invalid');
  let current=await LFWeb.cloudSnapshot();if(current.revision!==l.revision||JSON.stringify(current.meta)!==JSON.stringify(l.meta))throw fail('저장 중 로컬 정보가 변경됐습니다. 다음 동기화에서 다시 확인합니다.','busy');
  await verify();let result=await api('/contents/'+path,'PUT',{message:'LINEFLOW V2.0 sync',content:encode(bytes),branch,...(r?{sha:r.sha}:{})});let sha=result.content?.sha;if(!shaOK(sha))throw fail('저장 결과를 확인하지 못했습니다. 최신 데이터를 다시 비교하세요.','network');let m=await record(l,{sha},envelope.savedAt,'save');return {kind:'saved',meta:m};
 }
 async function pull(l,r,rd,options,force=false){
  if(!force&&options.canPull&&!options.canPull())return {kind:'remote',message:'다른 기기의 최신 데이터가 있습니다. 편집을 마친 뒤 동기화하세요.'};
  let next=LFWeb.validate(options.prepare?options.prepare(rd.data):rd.data);let current=await remote();if(current?.sha!==r.sha)throw fail('불러오는 동안 GitHub 데이터가 바뀌었습니다. 다시 확인하세요.','conflict');
  if(!force&&options.canPull&&!options.canPull())return {kind:'remote',message:'입력 중인 화면이 있어 최신 데이터 적용을 보류했습니다.'};
  let m=meta(r,rd.at,'load');await LFWeb.cloudRestore(next,m,l.revision);options.onPull?.(next);return {kind:'loaded',meta:m};
 }
 async function sync(options={}){return exclusive(async()=>{
  await verify();let l=await LFWeb.cloudSnapshot(),r=await remote(),m=stateMeta(l);
  if(!r){if(m?.sha) return {kind:'missing',message:'기존 최신 파일이 사라졌습니다. 자동 재생성하지 않습니다. GitHub 저장소를 확인하세요.'};let old=await remote(legacyPath);if(old)return {kind:'legacy',message:'V1.9 암호화 백업이 있습니다. 이전 백업을 한 번 복원한 뒤 V2.0으로 이전하세요.'};return {kind:'initial',message:empty(l.data)?'저장할 데이터가 없습니다. 기존 JSON을 먼저 복원하거나 회선을 등록하세요.':'최초 1회 GitHub 저장을 눌러 최신 데이터를 생성하세요.'};}
  let rd=await readData(r);if(options.prepare)rd.data=LFWeb.validate(options.prepare(rd.data));
  if(same(l.data,rd.data)){if(m?.sha===r.sha&&m.revision===l.revision)return {kind:'synced',meta:m};return {kind:'synced',meta:await record(l,r,rd.at)};}
  let dirty=!m||m.revision!==l.revision;
  // No base: do not silently replace nonempty data. Truly new browsers may safely pull.
  if(!m){if(empty(l.data)&&l.revision===0)return pull(l,r,rd,options);return {kind:'conflict',message:'현재 기기와 GitHub에 서로 다른 데이터가 있습니다. 어느 데이터를 사용할지 직접 선택하세요.'};}
  if(m.sha!==r.sha){if(!dirty)return pull(l,r,rd,options);return {kind:'conflict',message:'다른 기기에서도 수정되었습니다. 자동 덮어쓰기를 중단했습니다.'};}
  if(dirty)return push(l,r);
  // Same SHA and a clean recorded revision but changed normalized data: safe remote refresh.
  return pull(l,r,rd,options);
 })}
 async function saveFirst(confirmCreate){return exclusive(async()=>{await verify();let l=await LFWeb.cloudSnapshot(),r=await remote(),old=await remote(legacyPath);if(r||old||stateMeta(l)?.sha)throw fail('기존 데이터가 있습니다. 최신 데이터를 확인하세요.','conflict');if(empty(l.data))throw Error('저장할 데이터가 없습니다.');if(!confirmCreate(l.data))return {kind:'cancelled'};return push(l,null);})}
 async function useRemote(confirmReplace,options={}){return exclusive(async()=>{await verify();let l=await LFWeb.cloudSnapshot(),r=await remote();if(!r)throw Error('V2.0 최신 파일이 없습니다.');let rd=await readData(r);if(!confirmReplace(l.data,rd.data,rd.at))return {kind:'cancelled'};return pull(l,r,rd,options,true);})}
 async function useLocal(confirmReplace){return exclusive(async()=>{await verify();let l=await LFWeb.cloudSnapshot(),r=await remote();if(!r)throw Error('V2.0 최신 파일이 없습니다. 최초 저장을 확인하세요.');let rd=await readData(r);if(!confirmReplace(l.data,rd.data,rd.at))return {kind:'cancelled'};return push(l,r);})}
 async function migrateLegacy(password,confirmReplace,options={}){return exclusive(async()=>{await verify();let l=await LFWeb.cloudSnapshot();if(await remote())throw fail('V2.0 최신 파일이 이미 있습니다. 동기화하세요.','conflict');let old=await remote(legacyPath);if(!old)throw Error('V1.9 백업이 없습니다.');let raw=await readFile(old),d=await LFWeb.decrypt(raw,password);if(!confirmReplace(l.data,d,raw.cloudSavedAt||''))return {kind:'cancelled'};let next=LFWeb.validate(options.prepare?options.prepare(d):d);if((await remote(legacyPath))?.sha!==old.sha||await remote())throw fail('다른 기기가 백업을 변경했습니다.','conflict');await LFWeb.cloudRestore(next,{path:legacyPath,sha:old.sha,at:stamp(),remoteAt:raw.cloudSavedAt||'',direction:'load'},l.revision);options.onPull?.(next);let local=await LFWeb.cloudSnapshot();if(await remote())throw fail('다른 기기가 새 동기화 파일을 생성했습니다. 최신 데이터를 확인하세요.','conflict');return push(local,null);})}
 return {owner,repo,target,path,legacyPath,init,connect,unlock,forget,lock,sync,saveFirst,useRemote,useLocal,migrateLegacy,isConnected:()=>!!token,isBusy:()=>busy,mode:()=>vaultMode,nextRetry:()=>blockedUntil};
})();
