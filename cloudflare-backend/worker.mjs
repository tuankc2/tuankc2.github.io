import {str_,cleanMeta_,frame_,cleanPlan_,parseJson_,instruction_,proDefault_,proParse_,proWeek_,scheduleAt_,proDate_,planName_,specialLessonKind_,specialSource_} from './core.mjs';
const CAP=10, PROJECT='giao-an-ai-pro-free-auth', MAX=800000;
const enc=new TextEncoder();
const err=(message,status=400)=>Object.assign(new Error(message),{status});
const assert=(v,m,s)=>{if(!v)throw err(m,s);return v};
const id=(v)=>{v=String(v||'');return assert(/^[a-zA-Z0-9_-]{8,128}$/.test(v),'ID không hợp lệ.')&&v};
const safeText=(v,n)=>str_(v,n);
const now=()=>new Date().toISOString();
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const response=(x,status,origin)=>new Response(JSON.stringify(x),{status,headers:{'content-type':'application/json;charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','vary':'Origin',...(origin?{'access-control-allow-origin':origin}: {})}});
function authReady(env){assert(env.FIREBASE_WEB_KEY&&env.ADMIN_UID,'Chưa cấu hình Firebase và quản trị viên.',503)}
async function auth(env,action,payload){
 authReady(env);const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:'+action+'?key='+encodeURIComponent(env.FIREBASE_WEB_KEY),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),redirect:'error'});
 if(!r.ok)throw err('Xác thực Firebase thất bại (HTTP '+r.status+'). Kiểm tra tài khoản hoặc quyền.',r.status===429?429:401);
 return await r.json();
}
function claim(token){try { const p=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p),c=>c.charCodeAt(0))))}catch{throw err('Phiên đăng nhập không hợp lệ.',401)}}
const dbBase='https://firestore.googleapis.com/v1/projects/'+PROJECT+'/databases/(default)/documents/';
const documentPath=(...chunks)=>chunks.map(encodeURIComponent).join('/');
const value=v=>typeof v==='boolean'?{booleanValue:v}:typeof v==='number'&&Number.isInteger(v)?{integerValue:String(v)}:{stringValue:String(v)};
function decode(doc){return Object.fromEntries(Object.entries(doc?.fields||{}).map(([k,v])=>[k,v.stringValue??v.booleanValue??(v.integerValue!==undefined?Number(v.integerValue):null)]))}
async function fs(ctx,path,opts={}){
 const url=dbBase+path;const res=await fetch(url,{...opts,headers:{Authorization:'Bearer '+ctx.token,'content-type':'application/json',...(opts.headers||{})},redirect:'error'});
 if(res.status===404&&(!opts.method||opts.method==='GET'))return null;
 if(!res.ok)throw err('Cơ sở dữ liệu Firestore: HTTP '+res.status+'. Kiểm tra cấu hình và quyền.',res.status===409||res.status===412?409:res.status===403?403:503);
 return await res.json();
}
async function put(ctx,path,fields,condition=''){
 const body={fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,value(v)]))};
 assert(enc.encode(JSON.stringify(body)).byteLength<MAX,'Dữ liệu vượt giới hạn. Hãy tách nhỏ.');
 return fs(ctx,path+condition,{method:'PATCH',body:JSON.stringify(body)});
}
async function list(ctx,path){
 let docs=[],next='';do{let r=await fs(ctx,path+'?pageSize=100'+(next?'&pageToken='+encodeURIComponent(next):''));if(!r)return docs;docs.push(...(r.documents||[]));next=r.nextPageToken||'';assert(docs.length<=12000,'Kho quá lớn, cần phân trang theo năm học.')}while(next);return docs
}
async function actor(env,token){
 authReady(env);assert(typeof token==='string'&&token.length<8000,'Cần đăng nhập.',401);const c=claim(token);
 assert(c.aud===PROJECT&&c.iss==='https://securetoken.google.com/'+PROJECT&&c.exp*1000>Date.now(),'Phiên hết hạn hoặc không đúng dự án.',401);
 const uid=id(c.sub),a=(await auth(env,'lookup',{idToken:token})).users?.[0];
 assert(a&&a.localId===uid&&!a.disabled,'Tài khoản không hợp lệ.',401);
 const ctx={env,token,uid,role:uid===env.ADMIN_UID?'admin':'teacher',email:String(a.email||'').toLowerCase(),name:a.displayName||a.email};
 if(ctx.role==='admin')ctx.name='Thầy Tuấn';
 else {const r=decode(await fs(ctx,documentPath('gaRoles',uid)));assert(r.enabled===true&&r.email===ctx.email,'Tài khoản chưa được quản trị viên cấp quyền hoặc đã khóa.',403);ctx.name=r.name||ctx.name}
 return ctx
}
const root=uid=>documentPath('gaUsers',id(uid));
const configPath=uid=>root(uid)+'/config/main';
const plansPath=uid=>root(uid)+'/plans';
const planPath=(uid,pid)=>plansPath(uid)+'/'+id(pid);
const rolePath=uid=>documentPath('gaRoles',id(uid));
const admin=ctx=>assert(ctx.role==='admin','Chỉ quản trị viên được phép.',403);
function planId(m){return crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify([m.year,m.grade,m.week,m.period,m.unit,m.lesson,m.topic,m.part]))).then(b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join(''))}
async function config(ctx,uid){const doc=await fs(ctx,configPath(uid));return doc?{...proDefault_(),...JSON.parse(decode(doc).json)}:proDefault_()}
function configClean(input){
 assert(input&&typeof input==='object','Thiếu cấu hình.');
 let c={year:safeText(input.year,9),monday:safeText(input.monday,10),classes:safeText(input.classes,100000),timetable:safeText(input.timetable,100000),curriculum:safeText(input.curriculum,350000),exceptions:safeText(input.exceptions,15000),indicator:safeText(input.indicator,4000),sources:[]};
 proParse_(c);return c
}
async function saveWeekNotes(ctx,uid,items){
 assert(Array.isArray(items)&&items.length>0&&items.length<=30,'Chọn tối đa 30 bài cần lưu nguồn.');
 const path=configPath(uid),doc=await fs(ctx,path);assert(doc,'Chưa có dữ liệu chuyên môn.');let c={...proDefault_(),...JSON.parse(decode(doc).json)},lines=c.curriculum.split(/\r?\n/),changed=0;
 for(const x of items){const notes=safeText(x.notes,14000).replace(/[\t\r\n]+/g,' ').trim();assert(notes,'Nội dung nguồn trống.');
 const matches=lines.map((line,i)=>({r:line.split('\t'),i})).filter(({r})=>Number(r[0])===Number(x.grade)&&r[1].trim()===x.subject&&Number(r[2])===Number(x.week)&&Number(r[4])===Number(x.period)&&r[7].trim()===x.topic);
 assert(matches.length===1,'PPCT đã thay đổi hoặc không khớp bài '+safeText(x.topic,160)+'. Hãy lấy lại lịch tuần.');
 const {r,i}=matches[0];let old=(r[9]||'').trim();if(!old.includes(notes)){r[9]=notes+(old?' | '+old:'');lines[i]=r.join('\t');changed++}
 }
 if(changed){c.curriculum=lines.join('\n');proParse_(c);await put(ctx,path,{json:JSON.stringify(c),updated:now()},'?currentDocument.updateTime='+encodeURIComponent(doc.updateTime));}
 return {config:c,files:sourceFiles(c),changed};
}
async function saveConfig(ctx,uid,input){const clean=configClean(input);return mutateConfig(ctx,uid,c=>{for(const k of ['year','monday','curriculum','exceptions','indicator'])c[k]=clean[k];if(!c.scheduleHistory?.length){c.classes=clean.classes;c.timetable=clean.timetable}else assert(clean.classes===c.classes&&clean.timetable===c.timetable,'Dữ liệu TKB đã thay đổi. Tải lại và sửa ở mục Thời khóa biểu theo ngày hiệu lực.',409)})}
function scheduleView(c,date){proDate_(date);const v=scheduleAt_(c,date);return {classes:v.classes,timetable:v.timetable,selectedFrom:v.from,revision:c.scheduleRevision||'',versions:(c.scheduleHistory||[]).filter(x=>x.from).map(x=>x.from).sort(),year:c.year,monday:c.monday};}
async function saveSchedule(ctx,uid,x){
 const date=safeText(x.date,10);proDate_(date);
 const classes=safeText(x.classes,100000),timetable=safeText(x.timetable,100000);
 const parsed=proParse_({...proDefault_(),classes,timetable});
 for(const a of parsed.classes)assert(parsed.tt.filter(t=>t.cls===a.cls&&t.subject===a.subject).length===a.count,'Số tiết không khớp phân công '+a.cls);
 const res=await mutateConfig(ctx,uid,c=>{
  assert((c.scheduleRevision||'')===String(x.revision||''),'TKB đã thay đổi. Hãy tải lại.',409);
  const h=Array.isArray(c.scheduleHistory)&&c.scheduleHistory.length?[...c.scheduleHistory]:[{from:'',classes:c.classes||'',timetable:c.timetable||''}];
  const index=h.findIndex(v=>v.from===date);assert(index<0||x.replace===true,'Ngày này đã có TKB. Chọn xác nhận thay thế.');
  const entry={from:date,classes,timetable};
  if(index<0)h.push(entry);else h[index]=entry;
  assert(h.length<=53,'Đã có 52 mốc thay đổi TKB. Liên hệ quản trị để lưu trữ lịch cũ.');
  h.sort((a,b)=>a.from.localeCompare(b.from));c.scheduleHistory=h;c.scheduleRevision=crypto.randomUUID();
  const latest=h[h.length-1];c.classes=latest.classes;c.timetable=latest.timetable;
 });return {...scheduleView(res.config,date),...res};
}
function sourceFiles(c){return [...(c.sources||[]).map(r=>({...r,scope:'private'})),...(c.sharedSources||[]).map(r=>({...r,scope:'shared'}))].filter(r=>r.url).map(r=>({id:r.id,name:r.name,mime:r.mime,url:r.url,size:r.size||0,grade:r.grade,type:r.type,scope:r.scope,updated:r.updated||''}));}
const PROFILE_TEXT={teacher:100,school:150,lessonTitle:120,scheduleTitle:120,objectiveTitle:100,knowledgeTitle:100,competenceTitle:100,qualityTitle:100,materialTitle:100,procedureTitle:100,reflectionTitle:100,teacherColumn:80,pupilColumn:80,approvalTitle:80,signatureTitle:80,lessonRef:500,scheduleRef:500};
function cleanProfile(x){
 const p={};for(const [k,n] of Object.entries(PROFILE_TEXT))p[k]=safeText(x?.[k],n);
 for(const k of ['lessonRef','scheduleRef'])if(p[k]){let u;try{u=new URL(p[k])}catch{}assert(u?.protocol==='https:'&&['drive.google.com','docs.google.com'].includes(u.hostname),'Mẫu Word phải là đường dẫn Google Drive hợp lệ.');}
 p.font=['Times New Roman','Arial','Calibri'].includes(x?.font)?x.font:'Times New Roman';
 p.fontSize=[12,13,14,15,16].includes(Number(x?.fontSize))?Number(x.fontSize):14;
 p.layout=x?.layout==='single'?'single':'table';
 p.scheduleLayout=x?.scheduleLayout==='detail'?'detail':'classic';
 p.locale=['English','Vietnamese','Bilingual'].includes(x?.locale)?x.locale:'English';
 p.minutes=[35,40,45,70].includes(Number(x?.minutes))?Number(x.minutes):35;
 for(const [k,d] of [['left',30],['right',15],['top',20],['bottom',20]]){let n=Number(x?.[k]);p[k]=Number.isFinite(n)&&n>=10&&n<=35?n:d;}
 for(const [k,d] of [['digitalColor','FFF2CC'],['aiColor','E5EFFB'],['headerColor','F2F2F2']])p[k]=/^[0-9a-f]{6}$/i.test(x?.[k])?x[k].toUpperCase():d;
 p.showIdentity=x?.showIdentity===true;return p;
}
async function mutateConfig(ctx,uid,fn){const path=configPath(uid);for(let i=0;i<3;i++){const d=await fs(ctx,path),c=d?{...proDefault_(),...JSON.parse(decode(d).json)}:proDefault_();await fn(c);try{await put(ctx,path,{json:JSON.stringify(c),updated:now()},d?'?currentDocument.updateTime='+encodeURIComponent(d.updateTime):'?currentDocument.exists=false');return {config:c,files:sourceFiles(c)}}catch(e){if(e.status!==409)throw e}}throw err('Dữ liệu được sửa đồng thời. Hãy tải lại.',409)}
async function saveProfile(ctx,uid,x){return mutateConfig(ctx,uid,c=>{c.profile=cleanProfile(x.profile);if(x.academic){for(const k of ['year','monday','curriculum','exceptions','indicator'])if(Object.hasOwn(x.academic,k))c[k]=safeText(x.academic[k],{year:9,monday:10,curriculum:350000,exceptions:15000,indicator:4000}[k]);proParse_(c)}})}
async function publishShared(ctx,ids){admin(ctx);assert(Array.isArray(ids)&&ids.length<=100,'Chọn tối đa 100 nguồn chung.');const mine=await config(ctx,ctx.uid),src=(mine.sources||[]).filter(r=>ids.includes(r.id)&&['SGK','SGV','NangLucSo'].includes(r.type));assert(src.length===new Set(ids).size,'Chỉ chia sẻ SGK, SGV và văn bản năng lực số đã chọn.');await mutateConfig(ctx,ctx.uid,c=>{c.sharedSources=src});let done=0,failed=[];for(const a of await adminAccounts(ctx)){try{await mutateConfig(ctx,a.uid,c=>{c.sharedSources=src});done++}catch(e){failed.push(a.uid)}}return {done,failed,count:src.length};}

function cleanSource(r){let u;try{u=new URL(r.url)}catch{throw err('Dán đường dẫn tệp hoặc thư mục Drive hợp lệ.')};assert(u.protocol==='https:'&&['drive.google.com','docs.google.com'].includes(u.hostname),'Chỉ chấp nhận tài liệu Google Drive/Docs.');const type=safeText(r.type,30),grade=String(r.grade||'');assert(['SGK','SGV','PPCT','PhanCong','TKB','KeHoachNam','NangLucSo','MauWord','HocLieu'].includes(type)&&['','3','4','5'].includes(grade),'Loại nguồn không hợp lệ.');let name=safeText(r.name||r.label,160);assert(name,'Thiếu tên nguồn.');return {id:crypto.randomUUID(),type,grade,name,label:name,url:u.href,mime:r.mime==='application/pdf'?'application/pdf':'text/plain',size:0,updated:now()}}
async function registerSource(ctx,uid,r){const c=await config(ctx,uid),row=cleanSource(r);c.sources=(c.sources||[]).filter(x=>!(x.url===row.url&&x.type===row.type&&x.grade===row.grade));c.sources.push(row);assert(c.sources.length<=500,'Quá nhiều nguồn.');await put(ctx,configPath(uid),{json:JSON.stringify(c),updated:now()});return {config:c,files:sourceFiles(c)}}
async function savePlan(ctx,uid,d){const m=cleanMeta_(d.meta),p=cleanPlan_(d.plan,m,false);m.consent=m.groqConsent=m.cfConsent=false;let pid=await planId(m);const record={meta:m,plan:p,origin:safeText(d.origin,300),sourceName:safeText(d.sourceName,200),updated:now(),id:pid};await put(ctx,planPath(uid,pid),{json:JSON.stringify(record),name:planName_(m)+'.json',updated:record.updated});return {id:pid,name:planName_(m)+'.json'}}
async function loadPlan(ctx,uid,pid){let d=await fs(ctx,planPath(uid,pid));assert(d,'Chưa tìm thấy giáo án.',404);return JSON.parse(decode(d).json)}
async function listPlans(ctx,uid){return (await list(ctx,plansPath(uid))).map(d=>{const p=decode(d);return {id:d.name.split('/').pop(),name:p.name,updated:p.updated,mime:'application/json',size:enc.encode(p.json).length}}).sort((a,b)=>b.updated.localeCompare(a.updated))}
const providers=env=>[...['groq','gemini'].map(p=>{const prefix=p.toUpperCase();return {id:p,model:env[prefix+'_MODEL']||'',keyConfigured:!!env[prefix+'_API_KEY'],confirmedFree:env[prefix+'_FREE_CONFIRMED']==='YES',lastTest:''}}),{id:'cloudflare',model:'@cf/openai/gpt-oss-120b',keyConfigured:typeof env.CF_AI_FREE?.run==='function',confirmedFree:typeof env.CF_AI_FREE?.run==='function',lastTest:''}]
function providersWithHealth(env,c){return providers(env).map(p=>{const h=c.aiHealth?.[p.id];return {...p,lastTest:h?.model===p.model&&typeof h.message==='string'?h.message:''}})}
// Persist real provider outcomes with CAS. No secret or source content is stored.
async function recordAIHealth(ctx,p,message){
 const model=providers(ctx.env).find(q=>q.id===p)?.model;if(!model)return false;
 const path=configPath(ctx.uid);
 for(let i=0;i<3;i++){const d=await fs(ctx,path);let c=d?{...proDefault_(),...JSON.parse(decode(d).json)}:proDefault_();
 c.aiHealth={...(c.aiHealth||{}),[p]:{model,message:safeText(message,350),at:now()}};
 try{await put(ctx,path,{json:JSON.stringify(c),updated:now()},d?'?currentDocument.updateTime='+encodeURIComponent(d.updateTime):'?currentDocument.exists=false');return true}catch(e){if(e.status!==409)throw e}
 }return false;
}
function providerConfig(env,p){const v=providers(env).find(x=>x.id===p);assert(v?.keyConfigured&&v.confirmedFree&&/^[@\w./-]+$/.test(v.model),'Chưa cấu hình '+p+' hoặc chưa xác nhận Free.',503);return {...v,key:env[p.toUpperCase()+'_API_KEY']}}
const quotaPath=p=>documentPath('gaQuota',(p==='cloudflare'?now().slice(0,10):day())+'_'+p);
async function reserve(ctx,p){for(let i=0;i<3;i++){let d=await fs(ctx,quotaPath(p));const count=decode(d).count||0;assert(count<CAP,'Đã đạt hạn mức an toàn của app: '+p+' '+CAP+'/ngày.',429);try{await put(ctx,quotaPath(p),{count:count+1},d?'?currentDocument.updateTime='+encodeURIComponent(d.updateTime):'?currentDocument.exists=false');return}catch(e){if(e.status!==409)throw e}}throw err('Có lượt AI đồng thời. Thử lại.',409)}
async function counts(ctx){return Object.fromEntries(await Promise.all(['gemini','groq','cloudflare'].map(async p=>[p,decode(await fs(ctx,quotaPath(p))).count||0])))}
async function ai(ctx,p,prompt){
 const c=providerConfig(ctx.env,p);await reserve(ctx,p);
 if(p==='cloudflare'){
  let d;try{d=await ctx.env.CF_AI_FREE.run(c.model,{messages:[{role:'user',content:prompt}],max_tokens:prompt.startsWith('Return only JSON:')?256:6000,temperature:.25,response_format:{type:'json_object'}})}catch(e){const msg=String(e.message||'');throw err(/quota|rate limit|neurons|limit exceeded/i.test(msg)?'Cloudflare AI: đã hết hạn mức hoặc giới hạn tốc độ.':/billing|payment/i.test(msg)?'Cloudflare AI: yêu cầu thanh toán, không tiếp tục.':'Cloudflare AI: không nhận được phản hồi.',/quota|rate limit|neurons|limit exceeded/i.test(msg)?429:503)}
  const raw=d?.choices?.[0]?.message?.content??d?.response??d?.output?.find(x=>x.type==='message')?.content?.find(x=>x.type==='output_text')?.text;
  const text=typeof raw==='string'?raw:raw&&typeof raw==='object'?JSON.stringify(raw):'';assert(text,'Cloudflare AI không trả nội dung.',502);return {text,model:c.model};
 }
 let url,headers={},body;
 if(p==='gemini'){url='https://generativelanguage.googleapis.com/v1beta/models/'+c.model+':generateContent';headers['x-goog-api-key']=c.key;body={contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:.25,maxOutputTokens:9000,responseMimeType:'application/json'}}}
 else{url='https://api.groq.com/openai/v1/chat/completions';headers.Authorization='Bearer '+c.key;body={model:c.model,messages:[{role:'user',content:prompt}],temperature:.25,max_completion_tokens:4500,...(c.model==='openai/gpt-oss-120b'?{reasoning_effort:'low',reasoning_format:'hidden'}:{}),response_format:{type:'json_object'}}}
 let res;try{res=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),redirect:'error'})}catch{throw err(p+' không thể kết nối.',503)}
 if(!res.ok){let detail='';try{const d=await res.json(),m=String(d.error?.message||'');if(/location|region|country/i.test(m))detail=' (khu vực gọi API không được hỗ trợ)';else if(/API key|credential|unauthenticated/i.test(m))detail=' (khóa API hoặc xác thực)';else if(/quota|rate limit|resource exhausted/i.test(m))detail=' (hạn mức)';else if(/not found|model.*not supported/i.test(m))detail=' (mô hình không khả dụng)';else if(/billing|payment/i.test(m))detail=' (điều kiện thanh toán)';else if(/permission|denied/i.test(m))detail=' (quyền truy cập)';}catch{}throw err(p+' HTTP '+res.status+detail+' — kiểm tra nhà cung cấp.',res.status===429?429:503);}
 let data;try{data=await res.json()}catch{throw err(p+' trả phản hồi không hợp lệ.',502)}const text=p==='gemini'?(data.candidates?.[0]?.content?.parts||[]).filter(x=>!x.thought).map(x=>x.text||'').join(''):data.choices?.[0]?.message?.content;
 assert(text,'AI không trả nội dung.',502);return {text,model:c.model}
}
async function generate(ctx,uid,input){const m=cleanMeta_(input);assert(m.groqConsent||m.consent||m.cfConsent,'Cần xác nhận đồng ý gửi học liệu đến AI.');const special=specialLessonKind_(m);if(special){if(special==='assessment'){m.digital=false;m.ai=false;}if(!m.notes.startsWith('[PPCT – TIẾT ĐẶC THÙ'))m.notes=[specialSource_(m),m.notes].filter(Boolean).join('\n');}assert(m.notes&&!m.notes.startsWith('[NLS/AI từ kế hoạch năm'),'Cần nội dung đúng bài từ SGK hoặc mẫu giáo án đã đối chiếu; chỉ báo NLS không thay thế nội dung bài. Bản Worker chưa tự đọc PDF riêng tư từ Drive.');let c=await config(ctx,uid),source=m.sourceId?sourceFiles(c).find(f=>f.id===m.sourceId):null;
 if(m.sourceId)assert(source,'Nguồn chưa được đăng ký.');
 let prompt=instruction_(m,{name:special?'PPCT – tiết đặc thù; nội dung/đề kiểm tra chính thức cần giáo viên đối chiếu':source?source.name+' (chỉ tham chiếu, chưa đọc tệp)':'Nội dung giáo viên cung cấp',text:''});
 let failures=[];
 for(const [p,allowed] of [['groq',m.groqConsent],['gemini',m.consent],['cloudflare',m.cfConsent]]){
  if(!allowed)continue;
  try{
   const r=await ai(ctx,p,prompt);let plan;try{plan=cleanPlan_(parseJson_(r.text),m,true)}catch(e){throw err('AI trả nội dung chưa đạt: '+e.message,502)}
   await recordAIHealth(ctx,p,'Kết nối thật OK · '+r.model+' · '+now()).catch(()=>false);
   return {meta:m,plan,origin:'AI thật · '+p+' / '+r.model+' · cần thẩm định',sourceName:special?'PPCT – tiết đặc thù (cần đối chiếu hồ sơ chính thức)':source?source.name+' (tham chiếu, chưa đọc tệp)':'Nội dung giáo viên cung cấp',created:now()}
  }catch(e){if(![429,503,502].includes(e.status))throw e;failures.push(p+': '+e.message)}
 }
 throw err('Các AI được phép chưa tạo được bài: '+failures.join(' | '),failures.every(x=>/hạn mức/.test(x))?429:502);

}
async function week(ctx,uid,w,g){return proWeek_(await config(ctx,uid),w,g)}
async function draft(ctx,uid,w,g,k,o={}){let c=await config(ctx,uid),p=proWeek_(c,w,g);assert(!p.errors.length,p.errors.join('\n'));let x=p.lessons.find(l=>l.key===k);assert(x,'Không tìm thấy bài.');assert(/^(tiếng anh|tieng anh|english)$/i.test(x.subject),'Chỉ hỗ trợ soạn Tiếng Anh.');return cleanMeta_({grade:x.grade,year:p.year,week:p.week,period:x.period,unit:x.unit,lesson:x.lesson,topic:x.topic,part:x.part,notes:[specialSource_({...x,week:p.week}),o.notes,x.notes].filter(Boolean).join('\n'),minutes:Number(o.minutes||c.profile?.minutes||35),lang:c.profile?.locale||'English',school:c.profile?.school||ctx.env.SCHOOL||'Trường Tiểu học Khoái Châu 2',teacher:c.profile?.teacher||ctx.targetName||ctx.name,indicator:c.indicator,digital:specialLessonKind_(x)!=='assessment'&&o.digital!==false,ai:specialLessonKind_(x)!=='assessment'&&!!o.ai,differentiation:true,sourceId:o.sourceId||'',consent:!!o.consent,groqConsent:!!o.groqConsent,cfConsent:!!o.cfConsent})}
async function existing(ctx,uid,w,g){const q=await week(ctx,uid,w,g);if(q.errors.length)return {};const map={};for(let x of q.lessons){let m=await draft(ctx,uid,w,g,x.key),pid=await planId(m),d=await fs(ctx,planPath(uid,pid));if(d){let p=JSON.parse(decode(d).json);map[x.key]={id:pid,origin:p.origin,topic:x.topic,complete:!!p.plan.objectives&&p.plan.activities?.every(a=>a.objective&&a.teacher&&a.pupil&&a.evidence)&&!p.origin?.startsWith('Khung thủ công')}}}return map}
async function adminAccounts(ctx){admin(ctx);return (await list(ctx,'gaRoles')).map(r=>({...decode(r),uid:r.name.split('/').pop(),role:'teacher'}))}
async function migrate(ctx,uid,b){assert(b&&typeof b==='object','Thiếu dữ liệu nhập.');let result={config:false,plans:0,errors:[]};if(b.config){const c=configClean(b.config);await put(ctx,configPath(uid),{json:JSON.stringify(c),updated:now()},'?currentDocument.exists=false');result.config=true}
 if(Array.isArray(b.plans)){assert(b.plans.length<=30,'Tối đa 30 giáo án/lần.');for(let d of b.plans){try{let m=cleanMeta_(d.meta),p=cleanPlan_(d.plan,m,false),pid=await planId(m);m.consent=m.groqConsent=m.cfConsent=false;let rec={meta:m,plan:p,id:pid,origin:'Nhập từ kho cũ · '+safeText(d.origin,200),sourceName:safeText(d.sourceName,200),updated:now()};await put(ctx,planPath(uid,pid),{json:JSON.stringify(rec),name:planName_(m)+'.json',updated:rec.updated},'?currentDocument.exists=false');result.plans++}catch(e){result.errors.push(e.message)}}}return result
}
async function rpc(ctx,uid,method,args){
 const C=()=>config(ctx,uid);let x=args[0];
 switch(method){
 case 'bootstrap':{let c=await C(),drive=ctx.env.DRIVE_FOLDER||'https://drive.google.com/drive/my-drive';return {root:drive,sourceFolder:drive,templateFolder:drive,providers:providersWithHealth(ctx.env,c),counts:await counts(ctx),cap:CAP,sources:sourceFiles(c),templates:[],plans:await listPlans(ctx,uid)}}
 case 'getProfessional':{let c=await C();return {config:c,files:sourceFiles(c)}}
 case 'saveProfessional':return saveConfig(ctx,uid,x);
 case 'saveProfile':return saveProfile(ctx,uid,x);
 case 'publishShared':return publishShared(ctx,x);
 case 'saveWeekNotes':return saveWeekNotes(ctx,uid,x);
 case 'registerDriveLink':return registerSource(ctx,uid,x);
 case 'v6Open':{const c=await C(),r=(c.sources||[]).find(r=>r.type===x&&r.grade===String(args[1])&&r.url.includes('/folders/'));return {url:r?.url||ctx.env.DRIVE_FOLDER||'https://drive.google.com/drive/my-drive'}}
 case 'v6Stats':{let l=await listPlans(ctx,uid);return {sharedBytes:0,privateSourceBytes:0,planCount:l.length,planBytes:l.reduce((s,f)=>s+f.size,0)}}
 case 'buildFrame':{let m=cleanMeta_(x);return {meta:m,plan:frame_(m),origin:'Khung thủ công (không dùng AI)',sourceName:'Ghi chú giáo viên'}}
 case 'generatePlan':return generate(ctx,uid,x);
 case 'savePlan':return savePlan(ctx,uid,x);
 case 'loadPlan':return loadPlan(ctx,uid,x);
 case 'listPlans':return listPlans(ctx,uid);
 case 'v6FindPlan':{let m=cleanMeta_(x),pid=await planId(m),d=await fs(ctx,planPath(uid,pid));return d?{id:pid,...JSON.parse(decode(d).json)}:null}
 case 'buildWeek':return week(ctx,uid,x,args[1]);
 case 'weeklyDraft':return draft(ctx,uid,x,args[1],args[2],args[3]);
 case 'weeklyExisting':return existing(ctx,uid,x,args[1]);
 case 'weeklyGenerate':{let m=await draft(ctx,uid,x,args[1],args[2],args[3]),pid=await planId(m),d=await fs(ctx,planPath(uid,pid));if(d){let r=JSON.parse(decode(d).json);if(!r.origin.startsWith('Khung thủ công'))return {...r,reused:true}}
 let d2=await generate(ctx,uid,m),r=await savePlan(ctx,uid,d2);return {...d2,id:r.id}}
 case 'testProvider':{admin(ctx);let ok=false,message;try{let r=await ai(ctx,x,'Return only JSON: {"ok":true}');assert(parseJson_(r.text).ok===true,'AI phản hồi sai.',502);ok=true;message='Kết nối thật OK · '+r.model+' · '+now()}catch(e){message='Kiểm tra AI thất bại: '+(e.status?e.message:'Lỗi mạng/ phản hồi AI.')+' · '+now()}const saved=await recordAIHealth(ctx,x,message).catch(()=>false);return {ok,message:message+(saved?'':' · Chưa lưu được trạng thái kiểm tra.')}}
 case 'adminList':return adminAccounts(ctx);
 case 'getSchedule':return scheduleView(await C(),x);
 case 'saveSchedule':return saveSchedule(ctx,uid,x);
 case 'adminGetSchedule':{admin(ctx);const c=await config(ctx,id(x));return scheduleView(c,args[1]||day())}
 case 'adminSaveSchedule':{admin(ctx);const t=id(x),role=decode(await fs(ctx,rolePath(t)));assert(role.email,'Không có giáo viên.');return saveSchedule(ctx,t,args[1])}
 case 'adminSetEnabled':{admin(ctx);const who=id(x);assert(who!==ctx.env.ADMIN_UID&&typeof args[1]==='boolean','Yêu cầu không hợp lệ.');const r=decode(await fs(ctx,rolePath(who)));assert(r.email,'Chưa có hồ sơ.');await put(ctx,rolePath(who),{...r,enabled:args[1]});return {ok:true}}
 case 'adminCreate':{admin(ctx);let e=safeText(x.email,254).toLowerCase(),name=safeText(x.name,100);assert(e.includes('@')&&name&&typeof x.password==='string'&&x.password.length>=12,'Kiểm tra email, tên và mật khẩu ít nhất 12 ký tự.');let r=await auth(ctx.env,'signUp',{email:e,password:x.password,returnSecureToken:true});await put(ctx,rolePath(id(r.localId)),{email:e,name,enabled:true,created:now()});const c=await config(ctx,ctx.uid);let sharedWarning=false;if(c.sharedSources?.length)try{await mutateConfig(ctx,r.localId,t=>{t.sharedSources=c.sharedSources})}catch{sharedWarning=true}return {ok:true,uid:r.localId,sharedWarning}}
 case 'changePassword':{assert(typeof args[1]==='string'&&args[1].length>=12,'Mật khẩu mới ít nhất 12 ký tự.');let r=await auth(ctx.env,'signInWithPassword',{email:ctx.email,password:x,returnSecureToken:true});await auth(ctx.env,'update',{idToken:r.idToken,password:args[1],returnSecureToken:true});return {ok:true}}
 case 'adminWeek':{admin(ctx);const target=id(x),role=decode(await fs(ctx,rolePath(target)));assert(role.email,'Không có giáo viên.');const permission=['getProfessional','buildWeek','weeklyDraft','weeklyExisting','weeklyGenerate','listPlans','loadPlan','savePlan','generatePlan','buildFrame','v6FindPlan','saveProfessional','saveProfile','saveWeekNotes','exportPlan','exportSavedPlan','exportWeek','exportSavedWeek'];assert(permission.includes(args[1])&&Array.isArray(args[2]),'Chức năng không được phép.');return rpc({...ctx,targetName:role.name},target,args[1],args[2])}
 case 'migrateJson':return migrate(ctx,uid,x);
 case 'exportPlan': case 'exportSavedPlan': case 'exportWeek': case 'exportSavedWeek':throw err('Xuất Word/PDF đang được chuyển sang trình duyệt. Chưa bật ở bản thử nghiệm.',501);
 case 'uploadSource':case 'uploadProfessional':case 'changeSourceRegistration':case 'validateTemplate':case 'createDefaultTemplate':throw err('Chức năng Drive/mẫu Word chưa được kết nối. Có thể đăng ký đường dẫn hoặc nhập ghi chú.',501);
 default:throw err('Chức năng chưa hỗ trợ của bản Worker.',501);
 }
}
export default {async fetch(request,env){
 let origin=request.headers.get('Origin'),allowed=env.FRONTEND_ORIGIN||'https://giao-an-ai-pro-free.pages.dev';
 if(origin&&origin!==allowed)return response({ok:false,error:'Origin không được phép.'},403,null);
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{'access-control-allow-origin':allowed,'access-control-allow-methods':'POST, GET, OPTIONS','access-control-allow-headers':'Content-Type','cache-control':'no-store','Vary':'Origin'}});
 if(request.method==='GET')return response({ok:true,data:{service:'giao-an-ai-pro-worker',version:'0.1.8-schedule',firebaseConfigured:!!(env.FIREBASE_WEB_KEY&&env.ADMIN_UID),aiConfigured:providers(env).some(p=>p.confirmedFree&&p.keyConfigured&&p.model),status:'Chưa xác minh kết nối nếu chưa đăng nhập và kiểm tra AI.'}},200,origin);
 try{
 assert(request.method==='POST','Phương thức không hỗ trợ.',405);assert(Number(request.headers.get('Content-Length')||0)<1500000,'Yêu cầu quá lớn.',413);const raw=await request.text();assert(enc.encode(raw).length<1500000,'Yêu cầu quá lớn.',413);const {action,args}=JSON.parse(raw);assert(Array.isArray(args)&&args.length<=8,'Yêu cầu không hợp lệ.');
 let data;
 if(action==='authLogin'){let r=await auth(env,'signInWithPassword',{email:args[0],password:args[1],returnSecureToken:true}),a=await actor(env,r.idToken);data={token:r.idToken,user:{uid:a.uid,email:a.email,name:a.name,role:a.role},expiresIn:Number(r.expiresIn)}}
 else if(action==='authReset'){try{await auth(env,'sendOobCode',{requestType:'PASSWORD_RESET',email:args[0]})}catch(e){if(e.status!==401)throw e}data={accepted:true}}
 else if(action==='rpc'){let a=await actor(env,args[0]);assert(Array.isArray(args[2])&&args[2].length<=8,'Yêu cầu không hợp lệ.');data=await rpc(a,a.uid,args[1],args[2])}
 else throw err('Yêu cầu không hợp lệ.');
 return response({ok:true,data},200,origin)
 }catch(e){return response({ok:false,error:e.status?e.message:'Không xử lý được yêu cầu. Kiểm tra dữ liệu hoặc cấu hình.'},e.status||400,origin)}
}};
