let exportData=null, exportFull=null, exportRequest=0, exportMetadata=null, pdfLibraries, exportExcluded=new Set();
const exportEl=id=>document.getElementById('export-'+id);
// Oy tanlansa, sinf ro'yxatida faqat shu oydagi sinflar qoladi
function fillExportClasses(){
 const sel=exportEl('class'),prev=sel.value||'*',m=exportEl('month').value;
 const list=m==='*'?exportMetadata.classes:(exportMetadata.classesByMonth[m]||[]);
 sel.replaceChildren(new Option('Barcha sinflar','*'));for(const c of list)sel.appendChild(new Option(c,c));
 sel.value=list.includes(prev)?prev:'*';
}
async function loadExport(){
 if(exportMetadata){return refreshExport();}
 exportEl('message').textContent='Yuklanmoqda…';
 try{
  const res=await apiFetch('/users/export?metadata=1');const data=await res.json();if(!res.ok)throw Error(data.error);
  exportMetadata={classes:data.classes||[],classesByMonth:data.classesByMonth||{}};
  const monthSel=exportEl('month');monthSel.replaceChildren(new Option('Barcha oylar','*'));
  for(const m of (data.months||[]))monthSel.appendChild(new Option(typeof formatMonthLabel==='function'?`${formatMonthLabel(m)} (${m})`:m,m));
  if(data.months?.length)monthSel.value=data.months[0];
  fillExportClasses();await refreshExport();
 }catch(e){exportEl('message').textContent=e.message||'Yuklashda xato';}
}
// Fan belgilari: server shu oy+sinf uchun topgan testlar, hammasi belgilangan
function renderExportSubjects(subjects){
 const box=exportEl('subjects');box.replaceChildren();
 if(!subjects.length){box.textContent='Bu tanlovda test topilmadi.';}
 for(const s of subjects){const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=s._id;input.checked=!exportExcluded.has(String(s._id));
  input.onchange=()=>{input.checked?exportExcluded.delete(String(s._id)):exportExcluded.add(String(s._id));applyExportSelection();};
  label.append(input,document.createTextNode(s.name));box.appendChild(label);}
}
function applyExportSelection(){
 const full=exportFull;if(!full)return;
 const subjects=full.subjects.filter(s=>!exportExcluded.has(String(s._id)));
 const n=subjects.length,all=exportEl('all');all.checked=n===full.subjects.length&&n>0;all.indeterminate=n>0&&n<full.subjects.length;
 exportEl('preview').replaceChildren();
 if(!n){exportData=null;exportEl('download').disabled=true;exportEl('message').textContent=full.subjects.length?'Kamida bitta fan tanlang.':'Bu tanlovda natija yoki test yo‘q.';return;}
 exportData={...full,subjects};const rows=ExamExport.rows(exportData);
 exportEl('message').textContent=rows.length?rows.length+' nafar talaba · '+n+' ta fan':'Bu tanlovda talabalar yo‘q.';
 exportEl('download').disabled=!rows.length;renderExportPreview(exportData,rows);
}
async function refreshExport(resetSubjects=false){
 const request=++exportRequest;exportData=null;exportFull=null;exportEl('download').disabled=true;exportEl('preview').replaceChildren();
 if(resetSubjects)exportExcluded.clear();
 exportEl('message').textContent='Yuklanmoqda…';
 try{
  const params=new URLSearchParams();if(exportEl('class').value!=='*')params.set('className',exportEl('class').value);if(exportEl('month').value!=='*')params.set('month',exportEl('month').value);
  const res=await apiFetch('/users/export?'+params);const data=await res.json();if(!res.ok)throw Error(data.error);if(request!==exportRequest)return;
  exportFull=data;renderExportSubjects(data.subjects);applyExportSelection();
 }catch(e){if(request===exportRequest)exportEl('message').textContent=e.message||'Yuklashda xato';}
}
function renderExportPreview(data,rows){
 const table=document.createElement('table');table.className='export-table';const head=table.createTHead(),r=head.insertRow(),sub=head.insertRow();
 const th=(row,text,span=1,rs=1)=>{const c=document.createElement('th');c.textContent=text;c.colSpan=span;c.rowSpan=rs;row.appendChild(c);};
 th(r,'№',1,2);th(r,'FISh / Sinf',1,2);for(const s of data.subjects){th(r,s.name,3);['Jami','To‘g‘ri','Natija %'].forEach(t=>th(sub,t));}
 const body=table.createTBody();rows.slice(0,100).forEach((row,i)=>{const tr=body.insertRow();tr.insertCell().textContent=i+1;tr.insertCell().textContent=row.name+' / '+row.className;for(const c of row.cells){tr.insertCell().textContent=c.total;tr.insertCell().textContent=c.correct??'—';const pct=tr.insertCell();pct.textContent=c.pct===null?'Bo‘sh':c.pct+'%';pct.style.backgroundColor=ExamExport.color(c.pct);pct.style.fontWeight='700';}});
 exportEl('preview').appendChild(table);if(rows.length>100){const p=document.createElement('p');p.textContent='Dastlabki 100 talaba · PDFda barchasi';exportEl('preview').appendChild(p);}
}
function loadPdfLibraries(){
 if(!pdfLibraries)pdfLibraries=(async()=>{for(const src of ['vendor/pdfmake.min.js','vendor/vfs_fonts.js'])await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;script.onload=resolve;script.onerror=()=>reject(Error('PDF kutubxonasini yuklab bo‘lmadi'));document.head.appendChild(script);});})().catch(e=>{pdfLibraries=null;throw e;});return pdfLibraries;
}
exportEl('download').onclick=async()=>{
 const data=exportData;if(!data?.students.length)return;const btn=exportEl('download');btn.disabled=true;btn.textContent='PDF tayyorlanmoqda…';
 try{await loadPdfLibraries();const doc=ExamExport.documentDefinition(data);await new Promise((resolve,reject)=>{try{pdfMake.createPdf(doc).getBlob(blob=>{const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=['Imtihon-natijalari',exportEl('class').value!=='*'?exportEl('class').value:'',exportEl('month').value!=='*'?exportEl('month').value:new Date().toISOString().slice(0,10)].filter(Boolean).join('-').replace(/[^\w\-]+/g,'_')+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);resolve();});}catch(e){reject(e);}});}catch(e){exportEl('message').textContent=e.message;}finally{btn.textContent='PDF yuklab olish';btn.disabled=!exportData?.students.length;}
};
exportEl('class').onchange=()=>refreshExport(true);
exportEl('month').onchange=()=>{fillExportClasses();refreshExport(true);};
exportEl('all').onchange=()=>{const on=exportEl('all').checked;exportExcluded=new Set(on?[]:(exportFull?.subjects||[]).map(s=>String(s._id)));document.querySelectorAll('#export-subjects input').forEach(el=>el.checked=on);applyExportSelection();};
exportEl('refresh').onclick=()=>{exportMetadata=null;loadExport();};
