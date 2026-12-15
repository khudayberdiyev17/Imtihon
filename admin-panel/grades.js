// ── Fanlar va sinf testlari: umumiy yordamchilar ────────────────────────
// Fan (Discipline) ichida har bir sinf darajasi uchun alohida test (Subject).
// Bu fayl kartochka, foydalanuvchi, stack va fanlar oynalarida ishlatiladi.

let allDisciplines = [];
const GRADE_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

function gradeLabelUi(grades) {
    const list = Array.isArray(grades) ? [...grades].sort((a, b) => a - b) : [];
    if (!list.length) return 'Umumiy';
    const parts = [];
    let start = list[0], prev = list[0];
    for (let i = 1; i <= list.length; i++) {
        const cur = list[i];
        if (cur === prev + 1) { prev = cur; continue; }
        parts.push(start === prev ? String(start) : `${start}-${prev}`);
        start = cur; prev = cur;
    }
    return `${parts.join(', ')}-sinf`;
}

function testDisplayNameUi(subject) {
    if (!subject) return '';
    return (subject.grades || []).length ? `${subject.name} · ${gradeLabelUi(subject.grades)}` : subject.name;
}

function gradeFromClassNameUi(className) {
    const m = String(className || '').trim().match(/^(\d{1,2})(?!\d)/);
    if (!m) return null;
    const n = Number(m[1]);
    return n >= 1 && n <= 11 ? n : null;
}

function pickTestForGradeUi(tests, grade) {
    const list = tests || [];
    if (grade) {
        const exact = list.find(t => (t.grades || []).includes(grade));
        if (exact) return exact;
    }
    return list.find(t => !(t.grades || []).length) || null;
}

async function loadDisciplines() {
    const res = await apiFetch('/disciplines');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fanlar yuklanmadi');
    allDisciplines = data;
    return data;
}

// Test ID -> "Fan · 7-sinf"
function testNameById(id) {
    for (const d of allDisciplines) {
        const t = (d.tests || []).find(x => String(x._id) === String(id));
        if (t) return t.grades.length ? `${d.name} · ${t.gradeLabel}` : d.name;
    }
    return null;
}

/**
 * "Fan -> qaysi sinf testi" jadvali. Har bir fan uchun bitta select.
 *  selected  — oldindan tanlangan test ID lari
 *  grade     — sinf darajasi (avtomatik tanlash uchun)
 *  autoPick  — tanlanmagan fanlarda sinf darajasiga mos testni tanlash
 */
function renderTestMatrix(container, { selected = [], grade = null, autoPick = false } = {}) {
    const chosen = new Set((selected || []).map(String));
    const withTests = allDisciplines.filter(d => (d.tests || []).length);
    if (!withTests.length) {
        container.innerHTML = '<div class="px-3 py-3 text-sm text-slate-400">Hali sinf testi kiritilmagan. Avval «Fanlar» bo‘limida test yarating.</div>';
        return;
    }
    container.innerHTML = withTests.map(d => {
        const preset = d.tests.find(t => chosen.has(String(t._id)))
            || (autoPick ? pickTestForGradeUi(d.tests, grade) : null);
        const missing = autoPick && grade && !preset;
        const options = [`<option value="">— Ishlamaydi</option>`].concat(d.tests.map(t =>
            `<option value="${escHtml(t._id)}" ${preset && String(preset._id) === String(t._id) ? 'selected' : ''}>
                ${escHtml(t.gradeLabel)} · ${t.questionCount} savol${t.isActive ? '' : ' (nofaol)'}
             </option>`)).join('');
        return `
        <div class="test-matrix-row flex items-center gap-3 px-3 py-2" data-discipline="${escHtml(d._id)}">
            <span class="flex-1 min-w-0 text-sm font-medium text-slate-700 truncate">${escHtml(d.name)}</span>
            ${missing ? `<span class="text-[11px] text-amber-600 font-semibold whitespace-nowrap" title="Bu fanda ${grade}-sinf uchun test yo‘q">mos test yo‘q</span>` : ''}
            <select class="test-matrix-select w-44 px-2 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500" data-name="${escHtml(d.name)}">
                ${options}
            </select>
        </div>`;
    }).join('');
}

function readTestMatrix(container) {
    return [...container.querySelectorAll('.test-matrix-select')].map(s => s.value).filter(Boolean);
}

// Tasdiqlash uchun: ["Kiberxavfsizlik — 7-sinf", ...]
function testMatrixSummary(container) {
    return [...container.querySelectorAll('.test-matrix-select')]
        .filter(s => s.value)
        .map(s => `${s.dataset.name} — ${s.options[s.selectedIndex].textContent.split('·')[0].trim()}`);
}

// ── Kichik dialog yordamchisi ────────────────────────────────────────────
function gradesDialog(id, title, bodyHtml) {
    let dialog = document.getElementById(id);
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = id;
        dialog.className = 'rounded-2xl p-0 w-full max-w-lg shadow-xl m-auto max-h-[90vh] overflow-hidden';
        document.body.appendChild(dialog);
    }
    dialog.innerHTML = `
        <div class="flex items-center justify-between px-6 py-4 border-b border-slate-100">
            <h2 class="text-lg font-bold text-slate-800">${escHtml(title)}</h2>
            <button type="button" data-close class="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-500" aria-label="Yopish">
                <i class="fas fa-times"></i>
            </button>
        </div>
        <div class="p-6 overflow-y-auto max-h-[70vh]">${bodyHtml}</div>`;
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    return dialog;
}

// ── Fan yaratish / nomini o'zgartirish ───────────────────────────────────
function openDisciplineModal(id = null) {
    const d = id ? allDisciplines.find(x => x._id === id) : null;
    const dialog = gradesDialog('discipline-dialog', d ? 'Fanni tahrirlash' : 'Yangi fan', `
        <form id="discipline-form" class="space-y-4">
            <label class="block text-sm font-semibold text-slate-700">Fan nomi *
                <input id="discipline-name" required maxlength="80" placeholder="Masalan: Kiberxavfsizlik"
                    class="mt-1.5 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-normal focus:outline-none focus:ring-2 focus:ring-blue-500">
            </label>
            <label class="block text-sm font-semibold text-slate-700">Tavsif
                <textarea id="discipline-description" rows="2" placeholder="Ixtiyoriy..."
                    class="mt-1.5 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-normal resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"></textarea>
            </label>
            <p class="text-xs text-slate-500">Fan yaratilgach, uning ichiga har bir sinf uchun alohida test qo‘shasiz (1–11-sinf).</p>
            <p id="discipline-error" class="text-xs text-red-500 hidden"></p>
            <div class="flex justify-end gap-3">
                <button type="button" data-cancel class="px-4 py-2 text-sm text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium">Bekor</button>
                <button type="submit" class="px-4 py-2 text-sm text-white bg-blue-600 hover:bg-blue-700 rounded-lg font-semibold">Saqlash</button>
            </div>
        </form>`);
    dialog.querySelector('#discipline-name').value = d?.name || '';
    dialog.querySelector('#discipline-description').value = d?.description || '';
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('#discipline-form').onsubmit = async (e) => {
        e.preventDefault();
        const errEl = dialog.querySelector('#discipline-error');
        errEl.classList.add('hidden');
        try {
            const res = await apiFetch(d ? `/disciplines/${d._id}` : '/disciplines', {
                method: d ? 'PUT' : 'POST',
                body: JSON.stringify({
                    name: dialog.querySelector('#discipline-name').value,
                    description: dialog.querySelector('#discipline-description').value
                })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Saqlashda xato');
            dialog.close();
            showToast(d ? 'Fan yangilandi' : 'Fan yaratildi. Endi sinf testlarini qo‘shing.', 'success');
            setSubjectsTab('subjects');
            loadSubjects();
        } catch (err) {
            if (err.message === 'Unauthorized') return;
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
        }
    };
    dialog.showModal();
}

function deleteDiscipline(id, name) {
    showConfirm(`"${name}" fanini o'chirasizmi?`, async () => {
        try {
            const res = await apiFetch(`/disciplines/${id}`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'O‘chirishda xato');
            showToast('Fan o‘chirildi', 'success');
            loadSubjects();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

// ── Butun sinf testlarini almashtirish ───────────────────────────────────
async function openClassTestsModal() {
    try { await loadDisciplines(); } catch (err) { if (err.message !== 'Unauthorized') showToast(err.message, 'error'); return; }
    const classes = [...new Set(allUsers.map(u => (u.className || '').trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
    if (!classes.length) { showToast('Sinf akkauntlari topilmadi', 'warning'); return; }
    const dialog = gradesDialog('class-tests-dialog', 'Sinf testlarini o‘zgartirish', `
        <form id="class-tests-form" class="space-y-4">
            <label class="block text-sm font-semibold text-slate-700">Sinf
                <select id="class-tests-class" class="mt-1.5 w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-normal">
                    ${classes.map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('')}
                </select>
            </label>
            <div>
                <p class="text-sm font-semibold text-slate-700 mb-1.5">Bu sinf qaysi fandan qaysi testni ishlaydi</p>
                <div id="class-tests-matrix" class="border border-slate-300 rounded-lg max-h-72 overflow-y-auto divide-y divide-slate-100"></div>
            </div>
            <p class="text-xs text-slate-500">Sinfdagi barcha akkauntlarga qo‘llanadi. Kartochkalar (ID va parol) o‘zgarmaydi.</p>
            <p id="class-tests-error" class="text-xs text-red-500 hidden"></p>
            <div class="flex justify-end gap-3">
                <button type="button" data-cancel class="px-4 py-2 text-sm text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium">Bekor</button>
                <button type="submit" class="px-4 py-2 text-sm text-white bg-blue-600 hover:bg-blue-700 rounded-lg font-semibold">Qo‘llash</button>
            </div>
        </form>`);
    const classEl = dialog.querySelector('#class-tests-class');
    const matrix = dialog.querySelector('#class-tests-matrix');
    const refresh = () => {
        // Sinfdagi birinchi akkauntning hozirgi testlari bilan boshlaymiz
        const sample = allUsers.find(u => (u.className || '').trim() === classEl.value);
        renderTestMatrix(matrix, { selected: sample?.tests || [], grade: gradeFromClassNameUi(classEl.value), autoPick: !(sample?.tests || []).length });
    };
    classEl.onchange = refresh;
    refresh();
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('#class-tests-form').onsubmit = async (e) => {
        e.preventDefault();
        const errEl = dialog.querySelector('#class-tests-error');
        errEl.classList.add('hidden');
        const tests = readTestMatrix(matrix);
        if (!tests.length) { errEl.textContent = 'Kamida bitta fan testini tanlang.'; errEl.classList.remove('hidden'); return; }
        try {
            const res = await apiFetch('/users/class-tests', { method: 'PUT', body: JSON.stringify({ className: classEl.value, tests }) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Saqlashda xato');
            dialog.close();
            showToast(`${classEl.value}: ${data.matched} ta akkaunt yangilandi`, 'success');
            loadUsers();
        } catch (err) {
            if (err.message === 'Unauthorized') return;
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
        }
    };
    dialog.showModal();
}

// ── Oy yakuni: arxivlash ─────────────────────────────────────────────────
let usersShowArchived = false;

function toggleArchivedUsers() {
    usersShowArchived = !usersShowArchived;
    const btn = document.getElementById('btn-toggle-archived');
    if (btn) btn.innerHTML = usersShowArchived
        ? '<i class="fas fa-users mr-1.5"></i>Faol akkauntlar'
        : '<i class="fas fa-box-archive mr-1.5"></i>Arxiv';
    document.getElementById('archived-actions')?.classList.toggle('hidden', !usersShowArchived);
    document.getElementById('active-user-actions')?.classList.toggle('hidden', usersShowArchived);
    loadUsers();
}

function archiveMonthAccounts() {
    showConfirm('Oy yakunlansinmi? Barcha faol o‘quvchi kartochkalari arxivga o‘tadi va ular bilan kirib bo‘lmaydi. Natijalar saqlanadi. Keyingi oy uchun yangi kartochkalar yaratasiz.', async () => {
        try {
            const res = await apiFetch('/users/archive', { method: 'POST', body: JSON.stringify({}) });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Arxivlashda xato');
            showToast(`${data.archived} ta akkaunt arxivlandi`, 'success');
            loadUsers();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

function restoreArchivedUser(id, name) {
    showConfirm(`${name} akkauntini arxivdan qaytarasizmi?`, async () => {
        try {
            const res = await apiFetch(`/users/${id}/restore`, { method: 'PUT' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Xato');
            showToast('Akkaunt qaytarildi', 'success');
            loadUsers();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

function purgeArchivedAccounts() {
    showConfirm('Arxivdagi barcha akkauntlar butunlay o‘chirilsinmi? Bu amalni qaytarib bo‘lmaydi. Test natijalari o‘quvchi ismi bilan hisobotlarda qoladi.', async () => {
        try {
            const res = await apiFetch('/users/archived', { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'O‘chirishda xato');
            showToast(`${data.deleted} ta arxiv akkaunt o‘chirildi`, 'success');
            loadUsers();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}
