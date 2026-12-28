from pathlib import Path
import re
s=Path('/workspace/shared/giao-an-cloudflare-preview/index.html').read_text()
s=s.replace('GIÁO ÁN AI PRO – Cloudflare chuyển tiếp','GIÁO ÁN AI PRO • Worker thử nghiệm')
s=s.replace('GIÁO ÁN AI PRO FREE V6.8','GIÁO ÁN AI PRO FREE · WORKER')
s=re.sub(r'const API_ENDPOINT="https://script\.google\.com/[^"]+";', 'const API_ENDPOINT="https://giao-an-ai-pro-api.tuantran-gv668-2.workers.dev/";',s)
s=s.replace("if(!API_ENDPOINT.startsWith('https://script.google.com/macros/s/'))throw Error('Bản V6 chưa được cấu hình URL triển khai mới.');","if(!API_ENDPOINT.endsWith('.workers.dev/'))throw Error('Máy chủ Worker chưa được cấu hình.');")
# The original API function executes only against the Worker; browser exports are intercepted separately.
s=s.replace('async function directCall(name,...args){','async function rawWorkerCall(name,...args){',1)
s=s.replace("if(!r.ok)throw Error('Máy chủ phản hồi HTTP '+r.status);", "")
s=s.replace("if(!p||p.ok!==true)throw Error(p&&p.error||'Không xử lý được yêu cầu.');", "if(!r.ok||!p||p.ok!==true)throw Error(p&&p.error||'Máy chủ phản hồi HTTP '+r.status);")
extras=Path('cloudflare-backend/frontend/export.js').read_text()
extras+='''
async function directCall(name,...args){
 if(name!=='rpc')return rawWorkerCall(name,...args);
 const [token,method,values]=args;let m=method,a=values,target='';
 if(method==='adminWeek'){[target,m,a]=values}
 const invoke=(method,...v)=>rawWorkerCall('rpc',token,target?'adminWeek':method,target?[target,method,v]:v);
 if(!['exportPlan','exportSavedPlan','exportWeek','exportSavedWeek'].includes(m))return rawWorkerCall(name,...args);
 if(m==='exportPlan'||m==='exportSavedPlan'){let d=m==='exportPlan'?a[0]:await invoke('loadPlan',a[0]);return exports2.make('KHBD_'+d.meta.year+'_Tuan_'+d.meta.week+'_Tiet_'+d.meta.period,a[1],null,[d])}
 let year=m==='exportSavedWeek'?a[0]:null,week=m==='exportSavedWeek'?a[1]:a[0],grade=m==='exportSavedWeek'?a[2]:a[1],fmt=m==='exportSavedWeek'?a[3]:a[2],include=m==='exportSavedWeek'||a[3],w=await invoke('buildWeek',week,grade);if(year&&w.year!==year)throw Error('Năm học trong cấu hình không khớp.');if(w.errors.length)throw Error(w.errors.join('; '));let plans=[];
 if(include){let saved=m==='exportSavedWeek'?await invoke('weeklyExisting',week,grade):a[4];for(let l of w.lessons){let found=saved?.[l.key],id=typeof found==='string'?found:found?.id;if(!id)throw Error('Thiếu giáo án '+l.topic);plans.push(await invoke('loadPlan',id))}}
 return exports2.make('LBG_KHBD_'+w.year+'_Tuan_'+week+'_Khoi_'+grade,fmt,w,plans)
}
'''
s=s.replace('// Máy chủ được kiểm tra trong yêu cầu xác thực, không gửi ping cạnh tranh.',extras+'\n// Máy chủ được kiểm tra trong yêu cầu xác thực.')
s=s.replace('BẢN CHUYỂN TIẾP CLOUDFlARE · Hosting mới, vẫn sử dụng máy chủ Apps Script cũ. Chưa chuyển dữ liệu hay AI.','BẢN THỬ NGHIỆM WORKER · Không gọi Apps Script. Kho mới riêng biệt, chưa nhập dữ liệu cũ; AI và đọc PDF Drive chưa được kiểm chứng.')
s=s.replace('Project Settings → Script properties','Cloudflare Workers → Settings → Variables and secrets')
s=s.replace('Đã nhận tệp '+"'+fmt.toUpperCase()+'"+' từ Drive.','Đã tạo tệp trong trình duyệt.')
s=s.replace('Lưu Drive','Lưu kho')
s=s.replace('Đã lưu dữ liệu chuyên môn trên Drive.','Đã lưu dữ liệu chuyên môn trong Firestore.')
s=s.replace('Đã lưu tài liệu trên Drive.','Đã đăng ký tài liệu.')
s=s.replace('Mở đúng thư mục Drive, tải tài liệu rồi quay lại bấm Đồng bộ nguồn. Giáo viên tải vào kho riêng; Admin quản lý kho chung. Không lưu thêm bản trùng.','Bản Worker: dùng mục Đăng ký đường dẫn Drive ở bên dưới; đọc nội dung PDF riêng tư và đồng bộ tự động chưa triển khai. Dán đoạn SGK đúng bài vào ghi chú để soạn AI.')
s=s.replace('Tệp lớn hơn 20 MB','Tệp lớn hơn 20 MB')
# Replace automatic upload controls with instructions instead of misleading actions.
s=s.replace('PDF tối đa 8 MB/lần gửi Gemini. SGK lớn cần tách đúng phần bài học.','Bản Worker chưa gửi PDF Drive trực tiếp sang AI. Dùng ghi chú đã trích từ đúng bài.')
s=s.replace('Đã có cấu hình và xác nhận Free','Đã có cấu hình và xác nhận Free')
s=s.replace('a.download=f.name;document.body.append(a);a.click();','a.download=f.name;document.body.append(a);a.click();if(f.print)notify("Đã tải bản in HTML. Mở tệp rồi chọn In / Lưu thành PDF.");')
s=s.replace("a.download=f.name;a.textContent='Tải lại '+f.name;a.hidden=false;a.click()","a.download=f.name;a.textContent=f.print?'Tải bản in HTML (mở để lưu PDF)':'Tải lại '+f.name;a.hidden=false;a.click()")
# Disable source features not ported, after initialization; add imports using normal authenticated API.
migration='''
<script>
window.addEventListener('DOMContentLoaded',()=>{
const section=document.querySelector('#professional');
if(!section)return;
const panel=document.createElement('div');panel.className='panel';panel.innerHTML='<h2>Nhập dữ liệu cũ hoặc đăng ký Drive</h2><div class="body"><p class="muted">Kho Worker là kho mới. Nhập tệp JSON chuyên môn hoặc tối đa 30 giáo án JSON từ kho cũ; không ghi đè dữ liệu đang có. Đường dẫn Drive chỉ lưu tham chiếu, không tự đọc nội dung.</p><label>Tệp dữ liệu JSON<input id="migrateFiles" type="file" accept=".json,application/json" multiple></label><button class="btn primary" id="migrateBtn">Nhập vào kho mới</button><hr><label>Loại nguồn<select id="linkType"><option>SGK</option><option>SGV</option><option>PPCT</option><option>TKB</option><option>PhanCong</option><option>KeHoachNam</option><option>NangLucSo</option><option>MauWord</option><option>HocLieu</option></select></label><label>Khối<select id="linkGrade"><option value="">Dùng chung</option><option>3</option><option>4</option><option>5</option></select></label><label>Tên tài liệu<input id="linkName"></label><label>Đường dẫn Drive<input id="linkURL" type="url"></label><button class="btn outline" id="registerLink">Đăng ký đường dẫn</button><p class="muted">Xuất Word dùng mẫu chuẩn tạm thời. Nút PDF tải bản in HTML, mở tệp và chọn In / Lưu thành PDF.</p></div>';
section.prepend(panel);
$('registerLink').onclick=()=>run(async()=>{await call('registerDriveLink',{type:v('linkType'),grade:v('linkGrade'),name:v('linkName'),url:v('linkURL')});await proLoad();await refresh();notify('Đã đăng ký đường dẫn. Chưa đọc nội dung nguồn.')});
$('migrateBtn').onclick=()=>run(async()=>{let files=[...$('migrateFiles').files],bundle={plans:[]};if(!files.length)throw Error('Chọn tệp JSON.');for(let f of files){if(f.size>800000)throw Error('Tệp quá lớn: '+f.name);let d=JSON.parse(await f.text());if(d.meta&&d.plan)bundle.plans.push(d);else if(d.config||d.year&&'curriculum'in d){if(bundle.config)throw Error('Chỉ chọn một cấu hình.');bundle.config=d.config||d}else if(Array.isArray(d.plans)){bundle.plans.push(...d.plans);if(d.config)bundle.config=d.config}else throw Error('Không nhận diện được '+f.name)}if(!confirm('Nhập bản sao vào kho Worker của tài khoản hiện tại? Tệp gốc giữ nguyên.'))return;let r=await call('migrateJson',bundle);await Promise.all([proLoad(),refresh()]);notify('Đã nhập '+r.plans+' giáo án'+(r.config?' và cấu hình':'')+(r.errors.length?' · Lỗi: '+r.errors.join('; '):''))});
for(const id of ['upload','proUpload','proRegister','defaultTemplate','validateTemplate']){let b=$(id);if(b)b.onclick=()=>notify('Chức năng này chưa kết nối trên Worker. Dùng đăng ký Drive và nhập dữ liệu JSON.')}
});
</script>'''
s=s.replace('</body>',migration+'</body>')
assert 'script.google.com/macros' not in s
Path('cloudflare-backend/frontend/worker-preview.html').write_text(s)
