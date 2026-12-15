let classCards = [], classCardsDownloaded = false, classAccountsBusy = false, classTestsTouched = false;
const classAccountEl = id => document.getElementById('class-accounts-' + id);

async function openClassAccounts() {
  if (!classAccountEl('dialog')) {
    const dialog = document.createElement('dialog');
    dialog.id = 'class-accounts-dialog';
    dialog.className = 'rounded-2xl p-6 w-full max-w-xl shadow-xl m-auto max-h-[90vh] overflow-y-auto';
    dialog.innerHTML = `
      <div class="flex justify-between items-center mb-4"><h2 class="text-lg font-bold">Sinf uchun ID yaratish</h2><button type="button" id="class-accounts-close" aria-label="Yopish">✕</button></div>
      <form id="class-accounts-form">
        <div class="grid grid-cols-2 gap-3 mb-4">
          <label class="text-sm">Sinf<input id="class-accounts-class" required maxlength="40" placeholder="7-A" class="block w-full border rounded-lg px-3 py-2 mt-1"></label>
          <label class="text-sm">O‘quvchilar soni<input id="class-accounts-count" required type="number" min="1" max="50" value="30" class="block w-full border rounded-lg px-3 py-2 mt-1"></label>
        </div>
        <p class="text-sm font-semibold mb-1">Bu sinf qaysi fandan qaysi testni ishlaydi</p>
        <p class="text-xs text-slate-500 mb-2">Sinf nomini yozsangiz (masalan, 7-A), mos sinf testlari avtomatik tanlanadi. Kerak bo‘lsa o‘zgartiring.</p>
        <div id="class-accounts-subjects" class="border rounded-lg max-h-72 overflow-auto divide-y divide-slate-100"></div>
        <p class="text-xs text-slate-500 my-3">Har bir ID — bitta o‘quvchi uchun. Ism-familiyani o‘quvchi kiritadi. Parolli kartochkalarni PDF qilib saqlang.</p>
        <button id="class-accounts-create" class="bg-blue-600 text-white rounded-lg px-4 py-2 font-semibold" type="submit">ID yaratish</button>
      </form>
      <p id="class-accounts-status" role="status" class="text-sm my-3"></p>
      <button type="button" id="class-accounts-download" class="hidden bg-emerald-600 text-white rounded-lg px-4 py-2 font-semibold">Kartochkalarni PDF yuklab olish</button>`;
    document.body.appendChild(dialog);
    classAccountEl('close').onclick = closeClassAccounts;
    dialog.addEventListener('cancel', event => {event.preventDefault();closeClassAccounts();});
    classAccountEl('form').onsubmit = createClassAccounts;
    classAccountEl('download').onclick = downloadClassCards;
    classAccountEl('class').addEventListener('input', () => {if (!classTestsTouched) renderClassAccountTests();});
    classAccountEl('subjects').addEventListener('change', () => {classTestsTouched = true;});
  }
  classAccountEl('dialog').showModal();
  if (classCards.length) return;
  classAccountEl('create').disabled = true;
  classAccountEl('status').textContent = 'Fanlar yuklanmoqda…';
  try {
    await loadDisciplines();
    classTestsTouched = false;
    renderClassAccountTests();
    const hasTests = allDisciplines.some(d => (d.tests || []).length);
    classAccountEl('status').textContent = hasTests ? '' : 'Avval «Fanlar» bo‘limida sinf testlarini yarating.';
    classAccountEl('create').disabled = !hasTests;
  } catch (e) {classAccountEl('status').textContent = e.message;}
}

function renderClassAccountTests() {
  const grade = gradeFromClassNameUi(classAccountEl('class').value);
  renderTestMatrix(classAccountEl('subjects'), {grade, autoPick: Boolean(grade)});
}

function closeClassAccounts() {
  if (classAccountsBusy) return;
  if (classCards.length && !classCardsDownloaded && !confirm('Kartochkalar PDF qilib yuklanmagan. Parollar bu oynani yopgach qayta ko‘rsatilmaydi. Yopilsinmi?')) return;
  classAccountEl('dialog').close();
  classCards = [];classCardsDownloaded = false;
  classAccountEl('form').reset();classAccountEl('form').classList.remove('hidden');classTestsTouched = false;
  classAccountEl('download').classList.add('hidden');
}

async function createClassAccounts(event) {
  event.preventDefault();if (classAccountsBusy) return;
  const tests = readTestMatrix(classAccountEl('subjects'));
  if (!tests.length) {classAccountEl('status').textContent = 'Kamida bitta fan testini tanlang.';return;}
  const className = classAccountEl('class').value.trim(), count = Number(classAccountEl('count').value);
  const summary = testMatrixSummary(classAccountEl('subjects')).map(line => '  • ' + line).join('\n');
  if (!confirm(`${className} sinfi uchun ${count} ta akkaunt yaratiladi.\n\nO‘quvchilar quyidagi testlarni ishlaydi:\n${summary}\n\nTo‘g‘rimi?`)) return;
  classAccountsBusy = true;classAccountEl('create').disabled = true;
  classAccountEl('status').textContent = 'Akkauntlar yaratilmoqda. Oynani yopmang…';
  try {
    const res = await apiFetch('/users/class-accounts', {method:'POST', body:JSON.stringify({
      className, count, tests
    })});
    const data = await res.json();if (!res.ok) throw Error(data.error);
    classCards = data.cards;classCardsDownloaded = false;
    classAccountEl('form').classList.add('hidden');classAccountEl('download').classList.remove('hidden');
    classAccountEl('status').textContent = `${classCards.length} ta akkaunt yaratildi. ` + (data.error || 'Kartochkalarni yuklab oling.');
    loadUsers();
  } catch (e) {
    classAccountEl('status').textContent = (e.message || 'Aloqa xatosi.') + ' Qayta yaratishdan oldin foydalanuvchilar ro‘yxatini tekshiring.';
  } finally {classAccountsBusy = false;classAccountEl('create').disabled = false;}
}

function formatClassCardLabel(className) {
  const cls = String(className || '').trim();
  if (!cls) return 'Sinf';
  return /sinf/i.test(cls) ? cls : `${cls}-sinf`;
}

function classCardsDocument(cards) {
  const content = [];
  for (let offset = 0; offset < cards.length; offset += 8) {
    const body = [];
    for (let i = offset; i < Math.min(offset + 8, cards.length); i += 2) {
      body.push([cards[i],cards[i+1]].map((card, col) => card ? {margin:[14,12,14,12],stack:[
        {text:'IMTIHON TIZIMI',fontSize:10,color:'#2447d6',bold:true},
        {text:`${formatClassCardLabel(card.className)}. Kartochka №${i + col + 1}`,fontSize:12,bold:true,color:'#2b2d33',margin:[0,5,0,10]},
        {text:'ID: ' + card.username,fontSize:18,bold:true,color:'#2b2d33',margin:[0,0,0,6]},
        {text:'Parol: ' + card.password,fontSize:14,color:'#2b2d33'},
        {text:'Kirgach ism va familiyangizni kiriting.',fontSize:9,color:'#6b6b76',margin:[0,12,0,0]}
      ]} : {text:''}));
    }
    content.push({pageBreak:offset ? 'before' : undefined,table:{widths:['*','*'],heights:155,dontBreakRows:true,body},layout:{hLineColor:()=> '#e7e7ea',vLineColor:()=> '#e7e7ea'}});
  }
  return {pageSize:'A4',pageMargins:[28,28,28,28],defaultStyle:{font:'Roboto'},content};
}

async function downloadClassCards() {
  const button = classAccountEl('download');button.disabled = true;
  try {
    await loadPdfLibraries();
    await new Promise((resolve,reject) => {
      try {pdfMake.createPdf(classCardsDocument(classCards)).getBlob(blob => {
        const url = URL.createObjectURL(blob), link = document.createElement('a');
        link.href = url;link.download = 'Imtihon-kartochkalari.pdf';link.click();
        setTimeout(()=>URL.revokeObjectURL(url),60000);classCardsDownloaded = true;resolve();
      });} catch (e) {reject(e);}
    });
  } catch (e) {classAccountEl('status').textContent = 'PDF yaratilmadi: ' + e.message;}
  finally {button.disabled = false;}
}
window.addEventListener('beforeunload', event => {
  if (classAccountsBusy || (classCards.length && !classCardsDownloaded)) {event.preventDefault();event.returnValue = '';}
});
