'use strict';
// Explicit, encrypted backups only. Credentials never go to browser storage or source files.
const LFCloud=(()=>{
 const owner='ktj112511251125112511251125-web',repo='lineflow-pro-backup',branch='main',path='latest.encrypted.json';
 const target=owner+'/'+repo,base='https://api.github.com/repos/'+target,contentPath='/contents/'+path;
 const MAX=10*1024*1024, encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
 let token='',connected=false,busy=false;
 function encode(bytes){let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)}
 function decode(s){if(typeof s!=='string'||s.length>MAX*2)throw Error('GitHub 백업 크기 또는 형식 오류');return Uint8Array.from(atob(s.replace(/\s/g,'')),x=>x.charCodeAt(0))}
 async function api(suffix,method='GET',body,allow404=false,secret=token){
  if(!secret)throw Error('먼저 GitHub 토큰을 연결하세요.');
  let resp;try{resp=await fetch(base+suffix,{method,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+secret,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(30000)});}catch(e){throw Error('GitHub 연결 실패 또는 응답 시간 초과. 저장 요청 중이었다면 최신 백업을 확인한 후 다시 시도하세요.');}
  if(resp.status===404&&allow404)return null;
  if(!resp.ok){let msg=({401:'토큰이 만료되었거나 잘못되었습니다.',403:'저장소 접근 권한 또는 API 요청 한도를 확인하세요.',404:'백업 저장소 또는 파일을 찾을 수 없습니다. 토큰의 저장소 선택을 확인하세요.',409:'다른 기기의 저장과 충돌했습니다. 최신 백업을 확인하세요.',422:'GitHub에서 변경을 거부했습니다. 최신 백업 및 쓰기 권한을 확인하세요.',429:'GitHub API 요청 한도에 도달했습니다.'})[resp.status]||'GitHub 요청 실패';throw Error(msg+' (HTTP '+resp.status+')');}
  return resp.json();
 }
 async function verify(secret=token){let r=await api('','GET',undefined,false,secret);if(r.private!==true||r.full_name?.toLowerCase()!==target.toLowerCase()||r.default_branch!==branch||r.archived||r.disabled)throw Error('지정한 Private 저장소/main 브랜치가 아닙니다. 공개 저장소에는 저장하지 않습니다.');return r;}
 function shaOK(s){return typeof s==='string'&&/^[a-f0-9]{40}$/i.test(s)}
 async function remote(secret=token){let r=await api(contentPath+'?ref='+branch,'GET',undefined,true,secret);if(r===null)return null;if(r.type!=='file'||r.path!==path||!shaOK(r.sha)||!Number.isSafeInteger(r.size)||r.size<=0||r.size>MAX)throw Error('GitHub 최신 백업 파일의 형식 또는 크기를 확인하세요 (최대 10MB).');return {sha:r.sha,size:r.size,content:r.encoding==='base64'?r.content:null};}
 async function readFile(r){let s=r.content;if(!s){let b=await api('/git/blobs/'+r.sha);if(b.sha!==r.sha||b.encoding!=='base64'||b.size!==r.size)throw Error('GitHub 파일 검증 실패');s=b.content;}let bytes=decode(s);if(bytes.length!==r.size)throw Error('GitHub 파일 크기 불일치');let file;try{file=JSON.parse(decoder.decode(bytes))}catch{throw Error('GitHub 백업 JSON 파일 오류');}if(file?.format!=='LINEFLOW_ENCRYPTED_BACKUP')throw Error('암호화된 LINEFLOW 백업만 불러올 수 있습니다.');return file;}
 async function exclusive(fn){if(busy)throw Error('다른 GitHub 작업이 진행 중입니다.');busy=true;try{return await fn()}finally{busy=false}}
 async function connect(value){return exclusive(async()=>{let secret=String(value||'').trim();if(!/^github_pat_[A-Za-z0-9_]+$/.test(secret))throw Error('Fine-grained GitHub 토큰을 입력하세요.');await verify(secret);let r=await remote(secret);token=secret;connected=true;return {exists:!!r,sha:r?.sha||null}})}
 function disconnect(){if(busy)throw Error('작업 진행 중에는 연결을 해제할 수 없습니다.');token='';connected=false;}
 async function status(){return exclusive(async()=>{await verify();let r=await remote(),local=await LFWeb.cloudSnapshot();return {exists:!!r,sha:r?.sha||null,changed:!!r&&local.meta?.sha!==r.sha,localChanged:!local.meta||local.meta.revision!==local.revision};})}
 function allowed(local,r){if(r&&local.meta?.sha!==r.sha)throw Error('GitHub에 다른 기기에서 저장한 백업이 있습니다. 먼저 로컬 JSON을 별도로 백업하고 GitHub에서 불러오세요.');if(!r&&local.meta?.sha)throw Error('기존 GitHub 백업 파일이 사라졌습니다. 저장소 상태를 확인하세요.');}
 function stamp(){return new Date().toISOString()}
 async function save(password,confirmCreate){return exclusive(async()=>{
  await verify();let local=await LFWeb.cloudSnapshot(),r=await remote();allowed(local,r);
  if(!local.data.lines.length&&!local.data.events.length&&!local.data.subs.length&&!local.data.homes.length&&!local.data.payouts.length&&!local.data.bills.length)throw Error('저장할 데이터가 없습니다. 기존 JSON을 먼저 복원하세요.');
  if(r){await LFWeb.decrypt(await readFile(r),password);}else if(!confirmCreate)throw Error('최초 백업 암호를 한 번 더 확인하세요.');
  let file=await LFWeb.encrypt(local.data,password);file.cloudSavedAt=stamp();let bytes=encoder.encode(JSON.stringify(file));if(bytes.length>MAX)throw Error('암호화 백업 크기가 10MB를 초과했습니다. 수동 JSON 백업을 사용하세요.');
  // Verify local revision and remote identity again after encryption; PUT SHA is the final atomic conflict check.
  let latest=await LFWeb.cloudSnapshot();if(latest.revision!==local.revision)throw Error('작업 중 로컬 데이터가 변경되었습니다. 다시 시도하세요.');await verify();let current=await remote();if((current?.sha||null)!==(r?.sha||null))throw Error('다른 기기에서 백업을 변경했습니다. 먼저 불러오세요.');
  let result=await api(contentPath,'PUT',{message:'LINEFLOW encrypted backup',content:encode(bytes),branch,...(r?{sha:r.sha}:{})});let sha=result.content?.sha;if(!shaOK(sha))throw Error('GitHub 응답을 확인할 수 없습니다. 저장소의 최신 파일을 확인하세요.');let meta={sha,at:stamp(),remoteAt:file.cloudSavedAt,direction:'save'};await LFWeb.cloudRecord(meta,local.revision);return meta;
 })}
 async function load(password,confirmReplace,prepare){return exclusive(async()=>{
  await verify();let local=await LFWeb.cloudSnapshot(),r=await remote();if(!r)throw Error('저장소에 LINEFLOW 최신 백업이 없습니다. 기존 데이터가 있는 기기에서 먼저 GitHub 저장을 실행하세요.');let file=await readFile(r),data=await LFWeb.decrypt(file,password);let remoteAt=typeof file.cloudSavedAt==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(file.cloudSavedAt)&&Number.isFinite(Date.parse(file.cloudSavedAt))?file.cloudSavedAt:'';
  if(!confirmReplace(local.data,data,remoteAt,!local.meta||local.meta.revision!==local.revision))return null;
  let latest=await remote();if(latest?.sha!==r.sha)throw Error('불러오는 동안 GitHub 데이터가 변경됐습니다. 다시 시도하세요.');let meta={sha:r.sha,at:stamp(),remoteAt,direction:'load'};let next=prepare?prepare(data):data;await LFWeb.cloudRestore(next,meta,local.revision);return {meta,data:next};
 })}
 return {owner,repo,target,path,connect,disconnect,status,save,load,isConnected:()=>connected,isBusy:()=>busy};
})();
