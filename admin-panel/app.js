// ── Config ───────────────────────────────────────────────
const _host = window.location.hostname || 'localhost';
const API_BASE_URL = window.location.protocol === 'file:' ? 'http://localhost:3000/api' : `${window.location.origin}/api`;

let authToken = localStorage.getItem('adminToken');
let currentUser = null;
let allUsers = [];
let allBlocked = [];
let allResults = [];
let allSubjects = [];
let allStacks = [];
let activeSubjectsTab = 'stacks';
let selectedDashboardMonth = 'all';
let adminWs = null;

const UZ_MONTHS = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];

function formatMonthLabel(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '—';
    const [y, m] = ym.split('-');
    const idx = parseInt(m, 10) - 1;
    return `${UZ_MONTHS[idx] || m} ${y}`;
}

function getCurrentYearMonth() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function toDateInputValue(dateLike) {
    if (!dateLike) return '';
    const d = new Date(dateLike);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function toTimeInputValue(dateLike) {
    if (!dateLike) return '23:59';
    const d = new Date(dateLike);
    if (Number.isNaN(d.getTime())) return '23:59';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDeadlineBadge(deadlineLike) {
    if (!deadlineLike) return '';
    const d = new Date(deadlineLike);
    if (Number.isNaN(d.getTime())) return '';
    const datePart = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
    const timePart = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${datePart} · ${timePart}`;
}

function getDeadlineCountdownText(deadlineLike) {
    if (!deadlineLike) return 'Muddatsiz';
    const d = new Date(deadlineLike);
    if (Number.isNaN(d.getTime())) return '';
    const diffMs = d.getTime() - Date.now();
    if (diffMs <= 0) return 'Muddati tugagan';
    const totalMins = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMins / (60 * 24));
    const hours = Math.floor((totalMins % (60 * 24)) / 60);
    const mins = totalMins % 60;
    if (days > 0) return hours > 0 ? `${days} kun ${hours} soat qoldi` : `${days} kun qoldi`;
    if (hours > 0) return mins > 0 ? `${hours} soat ${mins} daq qoldi` : `${hours} soat qoldi`;
    return `${Math.max(1, mins)} daqiqa qoldi`;
}

function syncMonthSelects(months = []) {
    ['dashboardMonthFilter', 'resultsMonthFilter', 'reportsMonthFilter'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const prev = el.value || 'all';
        el.innerHTML = '<option value="all">Barcha oylar</option>' +
            months.map(m => `<option value="${escHtml(m)}">${escHtml(formatMonthLabel(m))} (${escHtml(m)})</option>`).join('');
        el.value = months.includes(prev) ? prev : 'all';
    });
}

// ── Init ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    authToken ? validateToken() : showLogin();
});

// ── Toast notifications ──────────────────────────────────
function showToast(message, type = 'info') {
    const colors = {
        success: 'bg-emerald-600',
        error:   'bg-red-600',
        warning: 'bg-amber-500',
        info:    'bg-blue-600',
    };
    const icons = {
        success: 'fa-circle-check',
        error:   'fa-circle-xmark',
        warning: 'fa-triangle-exclamation',
        info:    'fa-circle-info',
    };

    const toast = document.createElement('div');
    toast.className = `toast pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl text-white text-sm font-medium shadow-lg ${colors[type] || colors.info}`;
    toast.innerHTML = `<i class="fas ${icons[type] || icons.info} text-base"></i><span>${message}</span>`;

    const container = document.getElementById('toastContainer');
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('hide');
        setTimeout(() => toast.remove(), 300);
    }, 3500);
}

// ── Confirm dialog ───────────────────────────────────────
function showConfirm(message, onConfirm) {
    const overlay = document.getElementById('confirmOverlay');
    document.getElementById('confirmMessage').textContent = message;
    overlay.classList.remove('hidden');

    const yesBtn = document.getElementById('confirmYes');
    const noBtn  = document.getElementById('confirmNo');
    const close  = () => overlay.classList.add('hidden');

    const yesHandler = () => { close(); onConfirm(); cleanup(); };
    const noHandler  = () => { close(); cleanup(); };
    const cleanup    = () => {
        yesBtn.removeEventListener('click', yesHandler);
        noBtn.removeEventListener('click', noHandler);
    };

    yesBtn.addEventListener('click', yesHandler);
    noBtn.addEventListener('click', noHandler);
}

// ── Auth ─────────────────────────────────────────────────
document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;
    const btn      = document.getElementById('loginBtn');
    const errEl    = document.getElementById('loginError');
    const errText  = document.getElementById('loginErrorText');

    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>Kirish...</span>';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || data.message || 'Login muvaffaqiyatsiz');

        authToken = data.token;
        currentUser = data.user;
        localStorage.setItem('adminToken', authToken);
        showDashboard();
    } catch (err) {
        errText.textContent = err.message;
        errEl.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<span>Kirish</span><i class="fas fa-arrow-right"></i>';
    }
});

async function validateToken() {
    try {
        const res = await fetch(`${API_BASE_URL}/users`, {
            headers: { 'Authorization': `Bearer ${authToken}` }
        });
        if (res.ok) {
            showDashboard();
        } else {
            throw new Error('Token yaroqsiz');
        }
    } catch {
        localStorage.removeItem('adminToken');
        authToken = null;
        showLogin();
    }
}

function showLogin() {
    document.getElementById('loginPage').classList.remove('hidden');
    document.getElementById('dashboardPage').classList.add('hidden');
}

function showDashboard() {
    document.getElementById('loginPage').classList.add('hidden');
    document.getElementById('dashboardPage').classList.remove('hidden');
    if (currentUser) {
        const name = `${currentUser.firstName || ''} ${currentUser.lastName || ''}`.trim() || 'Admin';
        document.getElementById('adminName').textContent = name;
        document.getElementById('sidebarAdminName').textContent = name;
    }
    loadDashboardData();
    connectAdminWS();
}

// ── Admin WebSocket (real-time test results) ─────────────
function connectAdminWS() {
    if (adminWs && adminWs.readyState === WebSocket.OPEN) return;

    const wsHost = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || !window.location.hostname)
        ? 'localhost'
        : window.location.hostname;
    const wsUrl = window.location.protocol === 'file:' ? 'ws://localhost:3000' : `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`;

    try {
        adminWs = new WebSocket(wsUrl);

        adminWs.onopen = () => {
            adminWs.send(JSON.stringify({ type: 'auth', role: 'admin', token: authToken }));
        };

        adminWs.onmessage = (event) => {
            try {
                const msg = JSON.parse(event.data);
                if (msg.type === 'test_completed') {
                    handleRealtimeResult(msg);
                }
            } catch {}
        };

        adminWs.onclose = () => {
            // Reconnect after 5s
            setTimeout(() => { if (authToken) connectAdminWS(); }, 5000);
        };

        adminWs.onerror = () => {};
    } catch {}
}

function handleRealtimeResult(msg) {
    const student = msg.student || {};
    const name    = [student.firstName, student.lastName].filter(Boolean).join(' ') || student.username || '?';
    const passed  = msg.passed;
    const score   = msg.score ?? '?';

    showToast(
        `${name}: ${score}% — ${passed ? "O'tdi ✓" : "O'tmadi ✗"}`,
        passed ? 'success' : 'warning'
    );

    // Update results badge
    const badge = document.getElementById('resultsBadge');
    if (badge) {
        const cur = parseInt(badge.textContent) || 0;
        badge.textContent = cur + 1;
        badge.classList.remove('hidden');
    }

    // If results section is open, prepend row
    const section = document.getElementById('section-results');
    if (section && !section.classList.contains('hidden')) {
        loadExamResults();
    }

    // Update dashboard testsCompleted counter
    const el = document.getElementById('testsCompleted');
    if (el && el.textContent !== '—') {
        el.textContent = (parseInt(el.textContent) || 0) + 1;
    }
}

// ── Admin profil / parol o'zgartirish ───────────────────────────────────
function openProfileModal() {
    document.getElementById('profileForm').reset();
    document.getElementById('profileFormError').classList.add('hidden');
    document.getElementById('profileSubmitBtn').disabled = false;
    document.getElementById('profileSubmitBtn').textContent = 'Saqlash';
    document.getElementById('profileModal').classList.remove('hidden');
}

function closeProfileModal() {
    document.getElementById('profileModal').classList.add('hidden');
}

function togglePwd(inputId) {
    const inp = document.getElementById(inputId);
    inp.type = inp.type === 'password' ? 'text' : 'password';
}

async function submitProfileForm(e) {
    e.preventDefault();
    const errEl     = document.getElementById('profileFormError');
    const submitBtn = document.getElementById('profileSubmitBtn');
    errEl.classList.add('hidden');

    const currentPassword = document.getElementById('currentPassword').value;
    const newPassword     = document.getElementById('newPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;

    if (newPassword.length < 6) {
        errEl.textContent = 'Yangi parol kamida 6 ta belgidan iborat bo\'lsin';
        errEl.classList.remove('hidden'); return;
    }
    if (newPassword !== confirmPassword) {
        errEl.textContent = 'Yangi parollar mos kelmaydi';
        errEl.classList.remove('hidden'); return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Saqlanmoqda...';

    try {
        const res = await apiFetch('/admin/profile', {
            method: 'PUT',
            body: JSON.stringify({ currentPassword, newPassword })
        });
        const data = await res.json();
        if (!res.ok) {
            errEl.textContent = data.error || 'Xato yuz berdi';
            errEl.classList.remove('hidden');
            return;
        }
        closeProfileModal();
        showToast('Parol muvaffaqiyatli o\'zgartirildi', 'success');
    } catch (err) {
        errEl.textContent = err.message || 'Xato yuz berdi';
        errEl.classList.remove('hidden');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Saqlash';
    }
}

function logout() {
    showConfirm('Tizimdan chiqmoqchimisiz?', () => {
        if (adminWs) { try { adminWs.close(); } catch(_) {} adminWs = null; }
        localStorage.removeItem('adminToken');
        authToken = null;
        currentUser = null;
        showLogin();
    });
}

// ── API helper ───────────────────────────────────────────
async function apiFetch(path, options = {}) {
    const res = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: {
            'Authorization': `Bearer ${authToken}`,
            'Content-Type': 'application/json',
            ...options.headers
        }
    });
    if (res.status === 401) {
        showToast('Sessiya tugadi. Qayta kiring.', 'warning');
        logout();
        throw new Error('Unauthorized');
    }
    return res;
}

// ── Navigation ───────────────────────────────────────────
function showSection(section) {
    ['dashboard', 'subjects', 'users', 'blocked', 'results', 'reports', 'export'].forEach(s => {
        document.getElementById(`section-${s}`)?.classList.add('hidden');
        document.getElementById(`nav-${s}`)?.classList.remove('active');
    });
    if (section !== 'subjects') document.getElementById('nav-monthly-stack')?.classList.remove('active');
    document.getElementById(`section-${section}`)?.classList.remove('hidden');
    document.getElementById(`nav-${section}`)?.classList.add('active');

    const titles = {
        dashboard: 'Dashboard',
        subjects:  'Fanlar',
        users:     'Foydalanuvchilar',
        blocked:   'Bloklangan foydalanuvchilar',
        results:   'Imtihon natijalari',
        reports:   'Hisobotlar',
        export: 'Export'
    };
    document.getElementById('pageTitle').textContent = titles[section] || section;

    closeSidebar();

    switch (section) {
        case 'dashboard': loadDashboardData(); break;
        case 'subjects':  loadSubjects(); break;
        case 'users':     loadUsers(); break;
        case 'blocked':   loadBlockedUsers(); break;
        case 'results':   loadExamResults(); break;
        case 'reports':   loadReports(); break;
        case 'export': loadExport(); break;
    }
}

// ── Sidebar (mobile) ─────────────────────────────────────
function toggleSidebar() {
    const sidebar  = document.getElementById('sidebar');
    const overlay  = document.getElementById('sidebarOverlay');
    const isHidden = sidebar.classList.contains('-translate-x-full');
    sidebar.classList.toggle('-translate-x-full', !isHidden);
    overlay.classList.toggle('hidden', !isHidden);
}
function closeSidebar() {
    document.getElementById('sidebar').classList.add('-translate-x-full');
    document.getElementById('sidebarOverlay').classList.add('hidden');
}

// ── Password toggle ──────────────────────────────────────
function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    const icon  = btn.querySelector('i');
    if (input.type === 'password') {
        input.type = 'text';
        icon.classList.replace('fa-eye', 'fa-eye-slash');
    } else {
        input.type = 'password';
        icon.classList.replace('fa-eye-slash', 'fa-eye');
    }
}

// ── Dashboard ────────────────────────────────────────────
function onDashboardMonthChange(month) {
    selectedDashboardMonth = month || 'all';
    loadDashboardData(selectedDashboardMonth);
}

async function loadDashboardData(month = selectedDashboardMonth) {
    selectedDashboardMonth = month || 'all';
    try {
        const qs = selectedDashboardMonth && selectedDashboardMonth !== 'all'
            ? `?month=${encodeURIComponent(selectedDashboardMonth)}`
            : '';
        const [statsRes, blockedRes] = await Promise.all([
            apiFetch(`/users/dashboard-stats${qs}`),
            apiFetch('/users/blocked')
        ]);
        const stats   = await statsRes.json();
        const blocked = blockedRes.ok ? await blockedRes.json() : [];

        syncMonthSelects(stats.availableMonths || []);
        const dashFilter = document.getElementById('dashboardMonthFilter');
        if (dashFilter) dashFilter.value = stats.selectedMonth || 'all';

        const ov = stats.overview || {};
        animateCount('totalStudents', ov.totalStudents || 0);
        animateCount('totalSubjects', ov.totalSubjects || 0);
        animateCount('blockedCount', ov.blockedCount || 0);
        animateCount('testsCompleted', ov.totalSessions || 0);

        const openMeta = document.getElementById('openSubjectsMeta');
        if (openMeta) {
            openMeta.textContent = ov.totalStacks
                ? `${ov.openStacksCount || 0} ochiq stack · ${ov.endedStacksCount || 0} tugagan`
                : `${ov.openSubjectsCount || 0} ochiq · ${ov.endedSubjectsCount || 0} tugagan`;
        }
        const avgMeta = document.getElementById('dashboardAvgMeta');
        if (avgMeta) {
            avgMeta.textContent = ov.totalSessions
                ? `O'rtacha: ${ov.avgScore || 0}% · ${ov.passRate || 0}% o'tdi`
                : 'Hali natijalar yo\'q';
        }
        const scopeDesc = document.getElementById('dashboardScopeDesc');
        if (scopeDesc) {
            scopeDesc.textContent = stats.selectedMonth && stats.selectedMonth !== 'all'
                ? `${formatMonthLabel(stats.selectedMonth)} oyi statistikasi (${ov.uniqueStudents || 0} nafar o'quvchi, ${ov.totalSessions || 0} ta topshirish)`
                : `Barcha oylar kesimidagi umumiy statistika (${(stats.availableMonths || []).length} ta oy stacki)`;
        }

        const badge = document.getElementById('blockedBadge');
        if (blocked.length > 0) {
            badge.textContent = blocked.length;
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }

        renderDashboardNominations(stats);
        renderClassRankings(stats.classRankings || []);
        renderTopStudents(stats.topStudents || []);
        renderMonthlyStackTable(stats.monthsStack || [], stats.selectedMonth || 'all');

        const activity = document.getElementById('recentActivity');
        if (blocked.length > 0) {
            activity.innerHTML = blocked.slice(0, 5).map(u => {
                const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;
                return `
                <div class="flex items-center justify-between px-4 py-3 bg-red-50 border border-red-100 rounded-xl">
                    <div class="flex items-center gap-3">
                        <div class="w-8 h-8 bg-red-200 rounded-full flex items-center justify-center text-red-700 text-xs font-bold flex-shrink-0">
                            ${escHtml(name[0] || '?').toUpperCase()}
                        </div>
                        <div>
                            <p class="text-sm font-semibold text-slate-800">${escHtml(name)}</p>
                            <p class="text-xs text-slate-500 font-mono">${escHtml(u.username)}${u.className ? ' · ' + escHtml(u.className) : ''}</p>
                        </div>
                    </div>
                    <span class="text-xs text-slate-400 flex-shrink-0 ml-2">
                        ${u.blockedAt ? new Date(u.blockedAt).toLocaleDateString('uz-UZ') : ''}
                    </span>
                </div>`;
            }).join('');
        } else {
            activity.innerHTML = '<p class="text-slate-400 text-sm text-center py-4">Hozircha bloklangan foydalanuvchilar yo\'q</p>';
        }
    } catch (err) {
        if (err.message !== 'Unauthorized') {
            showToast('Dashboard ma\'lumotlarini yuklashda xato', 'error');
        }
    }
}

function renderDashboardNominations(stats) {
    const container = document.getElementById('dashboardNominations');
    if (!container) return;
    const nom = stats.nominations || {};
    const scopeLabel = stats.selectedMonth && stats.selectedMonth !== 'all'
        ? formatMonthLabel(stats.selectedMonth)
        : 'Barcha oylar';

    const card = ({ icon, iconBg, iconColor, border, bg, title, main, sub, badge }) => `
        <div class="rounded-2xl border ${border} ${bg} p-4 flex flex-col justify-between gap-2">
            <div class="flex items-start justify-between gap-2">
                <div class="flex items-center gap-2.5">
                    <div class="w-9 h-9 rounded-xl ${iconBg} ${iconColor} flex items-center justify-center flex-shrink-0">
                        <i class="fas ${icon} text-sm"></i>
                    </div>
                    <div>
                        <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-500">${escHtml(title)}</p>
                        <p class="text-base font-bold text-slate-800 leading-tight mt-0.5">${escHtml(main)}</p>
                    </div>
                </div>
                ${badge ? `<span class="text-xs font-bold px-2 py-0.5 rounded-full bg-white/80 text-slate-700 border border-slate-200 flex-shrink-0">${escHtml(badge)}</span>` : ''}
            </div>
            <p class="text-xs text-slate-600">${escHtml(sub)}</p>
        </div>`;

    const cards = [
        nom.bestMonth
            ? card({
                icon: 'fa-calendar-check', iconBg: 'bg-indigo-100', iconColor: 'text-indigo-600',
                border: 'border-indigo-100', bg: 'bg-indigo-50/60',
                title: 'Eng yaxshi oy',
                main: formatMonthLabel(nom.bestMonth.month),
                badge: `${nom.bestMonth.avgScore}%`,
                sub: `O'tish: ${nom.bestMonth.passRate}% · ${nom.bestMonth.totalSessions} ta imtihon · ${nom.bestMonth.uniqueStudents} o'quvchi`
            })
            : card({
                icon: 'fa-calendar-check', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: 'Eng yaxshi oy', main: 'Ma\'lumot yo\'q',
                sub: 'Imtihon natijalari yig\'ilganda ko\'rinadi'
            }),

        nom.bestClass
            ? card({
                icon: 'fa-trophy', iconBg: 'bg-emerald-100', iconColor: 'text-emerald-600',
                border: 'border-emerald-100', bg: 'bg-emerald-50/60',
                title: `Eng yaxshi sinf (${scopeLabel})`,
                main: nom.bestClass.className,
                badge: `${nom.bestClass.avgScore}%`,
                sub: `O'tish darajasi: ${nom.bestClass.passRate}% · ${nom.bestClass.studentCount} nafar o'quvchi`
            })
            : card({
                icon: 'fa-trophy', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: `Eng yaxshi sinf (${scopeLabel})`, main: 'Ma\'lumot yo\'q',
                sub: 'Sinflar bo\'yicha natija hali yo\'q'
            }),

        nom.worstClass
            ? card({
                icon: 'fa-triangle-exclamation', iconBg: 'bg-rose-100', iconColor: 'text-rose-600',
                border: 'border-rose-100', bg: 'bg-rose-50/60',
                title: `Eng past natijali sinf (${scopeLabel})`,
                main: nom.worstClass.className,
                badge: `${nom.worstClass.avgScore}%`,
                sub: `O'tish darajasi: ${nom.worstClass.passRate}% · ${nom.worstClass.studentCount} nafar o'quvchi`
            })
            : card({
                icon: 'fa-triangle-exclamation', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: `Eng past natijali sinf (${scopeLabel})`,
                main: nom.bestClass ? 'Taqqoslash uchun 2+ sinf kerak' : 'Ma\'lumot yo\'q',
                sub: 'Kamida 2 ta sinf natija topshirganda aniqlanadi'
            }),

        nom.topStudent
            ? card({
                icon: 'fa-star', iconBg: 'bg-amber-100', iconColor: 'text-amber-600',
                border: 'border-amber-100', bg: 'bg-amber-50/60',
                title: `Eng yaxshi o'quvchi (${scopeLabel})`,
                main: nom.topStudent.name,
                badge: `${nom.topStudent.avgScore}%`,
                sub: `${nom.topStudent.className} · ${nom.topStudent.passedCount}/${nom.topStudent.sessionsCount} ta fandan o'tdi`
            })
            : card({
                icon: 'fa-star', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: `Eng yaxshi o'quvchi (${scopeLabel})`, main: 'Ma\'lumot yo\'q',
                sub: 'O\'quvchilar natijalari hali yo\'q'
            }),

        nom.mostActiveClass
            ? card({
                icon: 'fa-fire', iconBg: 'bg-blue-100', iconColor: 'text-blue-600',
                border: 'border-blue-100', bg: 'bg-blue-50/60',
                title: `Eng faol sinf (${scopeLabel})`,
                main: nom.mostActiveClass.className,
                badge: `${nom.mostActiveClass.sessionsCount} ta test`,
                sub: `${nom.mostActiveClass.studentCount} o'quvchi qatnashgan · O'rtacha ${nom.mostActiveClass.avgScore}%`
            })
            : card({
                icon: 'fa-fire', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: `Eng faol sinf (${scopeLabel})`, main: 'Ma\'lumot yo\'q',
                sub: 'Topshirilgan testlar yo\'q'
            }),

        nom.bestSubject
            ? card({
                icon: 'fa-book-open', iconBg: 'bg-violet-100', iconColor: 'text-violet-600',
                border: 'border-violet-100', bg: 'bg-violet-50/60',
                title: `Fanlar reytingi (${scopeLabel})`,
                main: `${nom.bestSubject.name} (${nom.bestSubject.avgScore}%)`,
                badge: `${nom.bestSubject.sessionsCount} ta`,
                sub: nom.hardestSubject
                    ? `Eng qiyin fan: ${nom.hardestSubject.name} (${nom.hardestSubject.avgScore}%)`
                    : `O'tish ko'rsatkichi: ${nom.bestSubject.passRate}%`
            })
            : card({
                icon: 'fa-book-open', iconBg: 'bg-slate-100', iconColor: 'text-slate-400',
                border: 'border-slate-200', bg: 'bg-slate-50',
                title: `Fanlar reytingi (${scopeLabel})`, main: 'Ma\'lumot yo\'q',
                sub: 'Fanlar bo\'yicha tahlil hali yo\'q'
            })
    ];

    container.innerHTML = cards.join('');
}

function renderClassRankings(classes) {
    const el = document.getElementById('dashboardClassRankings');
    if (!el) return;
    if (!classes.length) {
        el.innerHTML = '<p class="text-slate-400 text-sm text-center py-6">Sinflar bo\'yicha ma\'lumot yo\'q</p>';
        return;
    }
    el.innerHTML = classes.map((c, idx) => {
        const isFirst = idx === 0;
        const isLast = classes.length >= 2 && idx === classes.length - 1;
        const barColor = isFirst ? 'bg-emerald-500' : isLast ? 'bg-rose-400' : 'bg-blue-500';
        return `
        <div class="bg-white rounded-xl p-3 border border-slate-100">
            <div class="flex items-center justify-between text-xs mb-1.5">
                <div class="flex items-center gap-2">
                    <span class="w-5 h-5 rounded-md ${isFirst ? 'bg-emerald-100 text-emerald-700' : isLast ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-600'} font-bold flex items-center justify-center text-[11px]">${idx + 1}</span>
                    <span class="font-bold text-slate-800">${escHtml(c.className)}</span>
                    <span class="text-slate-400">${c.studentCount} o'quvchi · ${c.sessionsCount} test</span>
                </div>
                <div class="flex items-center gap-2">
                    <span class="text-slate-500">O'tish: ${c.passRate}%</span>
                    <span class="font-bold ${c.avgScore >= 60 ? 'text-emerald-600' : 'text-rose-600'}">${c.avgScore}%</span>
                </div>
            </div>
            <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full ${barColor} rounded-full transition-all" style="width:${Math.min(100, c.avgScore)}%"></div>
            </div>
        </div>`;
    }).join('');
}

function renderTopStudents(students) {
    const el = document.getElementById('dashboardTopStudents');
    if (!el) return;
    if (!students.length) {
        el.innerHTML = '<p class="text-slate-400 text-sm text-center py-6">O\'quvchilar natijalari hali yo\'q</p>';
        return;
    }
    el.innerHTML = students.slice(0, 5).map((st, idx) => {
        const medalColors = ['bg-amber-100 text-amber-700', 'bg-slate-200 text-slate-700', 'bg-orange-100 text-orange-700'];
        const badgeCls = medalColors[idx] || 'bg-blue-50 text-blue-600';
        return `
        <div class="bg-white rounded-xl px-3.5 py-2.5 border border-slate-100 flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
                <span class="w-6 h-6 rounded-full ${badgeCls} font-bold text-xs flex items-center justify-center flex-shrink-0">${idx + 1}</span>
                <div class="min-w-0">
                    <p class="text-sm font-semibold text-slate-800 truncate">${escHtml(st.name)}</p>
                    <p class="text-xs text-slate-400">${escHtml(st.className)} · ${st.passedCount}/${st.sessionsCount} o'tdi</p>
                </div>
            </div>
            <div class="text-right flex-shrink-0">
                <p class="text-sm font-bold text-emerald-600">${st.avgScore}%</p>
                <p class="text-[11px] text-slate-400">${st.totalCorrect}/${st.totalQuestions}</p>
            </div>
        </div>`;
    }).join('');
}

function renderMonthlyStackTable(monthsStack, selectedMonth) {
    const tbody = document.getElementById('dashboardMonthlyStack');
    if (!tbody) return;
    if (!monthsStack.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="px-5 py-8 text-center text-slate-400 text-sm">
            Hali oylik imtihon natijalari yig'ilmagan</td></tr>`;
        return;
    }
    tbody.innerHTML = monthsStack.map(m => {
        const active = selectedMonth === m.month;
        return `
        <tr onclick="onDashboardMonthChange('${escHtml(m.month)}')"
            class="cursor-pointer transition ${active ? 'bg-blue-50/80' : 'hover:bg-slate-50'}">
            <td class="px-5 py-3.5">
                <div class="flex items-center gap-2">
                    <span class="font-semibold text-sm ${active ? 'text-blue-700' : 'text-slate-800'}">${escHtml(formatMonthLabel(m.month))}</span>
                    <span class="text-xs font-mono text-slate-400">${escHtml(m.month)}</span>
                </div>
            </td>
            <td class="px-5 py-3.5 text-center text-sm text-slate-600">
                <span class="font-semibold">${m.totalSessions}</span>
                <span class="text-xs text-slate-400 block">${m.uniqueStudents} o'quvchi</span>
            </td>
            <td class="px-5 py-3.5 text-center">
                <span class="text-sm font-bold ${m.avgScore >= 60 ? 'text-emerald-600' : 'text-rose-600'}">${m.avgScore}%</span>
            </td>
            <td class="px-5 py-3.5 text-center">
                <span class="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold ${m.passRate >= 60 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}">
                    ${m.passRate}%
                </span>
            </td>
            <td class="px-5 py-3.5 text-sm">
                ${m.bestClass
                    ? `<span class="font-semibold text-emerald-700">${escHtml(m.bestClass.className)}</span> <span class="text-xs text-slate-400">(${m.bestClass.avgScore}%)</span>`
                    : '<span class="text-slate-400">—</span>'}
            </td>
            <td class="px-5 py-3.5 text-sm">
                ${m.worstClass
                    ? `<span class="font-semibold text-rose-600">${escHtml(m.worstClass.className)}</span> <span class="text-xs text-slate-400">(${m.worstClass.avgScore}%)</span>`
                    : '<span class="text-slate-400">—</span>'}
            </td>
            <td class="px-5 py-3.5 text-sm">
                ${m.topStudent
                    ? `<span class="font-semibold text-slate-800">${escHtml(stTruncate(m.topStudent.name, 22))}</span> <span class="text-xs text-amber-600 font-semibold">(${m.topStudent.avgScore}%)</span>`
                    : '<span class="text-slate-400">—</span>'}
            </td>
        </tr>`;
    }).join('');
}

function stTruncate(str, max) {
    return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function animateCount(id, target) {
    const el = document.getElementById(id);
    if (!el) return;
    let current = 0;
    const step = Math.ceil(target / 20) || 1;
    const interval = setInterval(() => {
        current = Math.min(current + step, target);
        el.textContent = current;
        if (current >= target) clearInterval(interval);
    }, 40);
}

// ── Subjects & Monthly Stacks ────────────────────────────
function setSubjectsTab(tab) {
    activeSubjectsTab = tab === 'subjects' ? 'subjects' : 'stacks';
    const stacksEl = document.getElementById('stacksList');
    const subjEl   = document.getElementById('subjectsList');
    const btnStacks = document.getElementById('tab-btn-stacks');
    const btnSubj   = document.getElementById('tab-btn-subjects');
    const navSub    = document.getElementById('nav-monthly-stack');

    const activeCls   = 'bg-white text-[#2b2d33] shadow-sm';
    const inactiveCls = 'text-[#6b6b76] hover:text-[#2b2d33]';

    if (activeSubjectsTab === 'stacks') {
        stacksEl?.classList.remove('hidden');
        subjEl?.classList.add('hidden');
        if (btnStacks) btnStacks.className = `px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition ${activeCls}`;
        if (btnSubj)   btnSubj.className   = `px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition ${inactiveCls}`;
        navSub?.classList.add('active');
    } else {
        stacksEl?.classList.add('hidden');
        subjEl?.classList.remove('hidden');
        if (btnSubj)   btnSubj.className   = `px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition ${activeCls}`;
        if (btnStacks) btnStacks.className = `px-3.5 py-1.5 rounded-[8px] text-xs font-semibold transition ${inactiveCls}`;
        navSub?.classList.remove('active');
    }
}

async function loadSubjects() {
    const stacksContainer = document.getElementById('stacksList');
    const subjContainer   = document.getElementById('subjectsList');
    if (stacksContainer) stacksContainer.innerHTML = `<div class="skeleton h-40 w-full rounded-2xl"></div>`;
    if (subjContainer) subjContainer.innerHTML = [1,2,3].map(() => `<div class="skeleton h-40 w-full rounded-2xl"></div>`).join('');

    setSubjectsTab(activeSubjectsTab);

    try {
        const [stacksRes, subjRes] = await Promise.all([
            apiFetch('/stacks'),
            apiFetch('/subjects/admin'),
            loadDisciplines()
        ]);
        const stacks   = stacksRes.ok ? await stacksRes.json() : [];
        const subjects = await subjRes.json();
        allStacks   = stacks;
        allSubjects = subjects;

        const countEl = document.getElementById('subjectsCount');
        if (countEl) countEl.textContent = `${stacks.length} ta stack · ${allDisciplines.length} ta fan · ${subjects.length} ta sinf testi`;

        renderStacksList(stacks);
        renderSubjectsBank(subjects);
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Fanlar va oylik stacklarni yuklashda xato', 'error');
    }
}

function renderStacksList(stacks) {
    const container = document.getElementById('stacksList');
    if (!container) return;

    if (!stacks.length) {
        container.innerHTML = `
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] p-10 text-center">
            <div class="w-12 h-12 rounded-2xl bg-[#e8edfd] text-[#2447d6] flex items-center justify-center mx-auto mb-3">
                <i class="fas fa-layer-group text-lg"></i>
            </div>
            <h3 class="font-bold text-[#2b2d33] text-base mb-1">Hali oylik stack yaratilmagan</h3>
            <p class="text-xs text-[#6b6b76] max-w-md mx-auto mb-4">
                Har oy uchun oylik stack yarating: oy, tugash sanasi va soatini belgilang, so'ngra ichiga imtihon fanlarini qo'shing.
            </p>
            <button type="button" onclick="openStackModal()"
                class="bg-[#2447d6] hover:bg-[#1f3cb6] text-white px-4 py-2 rounded-[10px] text-sm font-semibold inline-flex items-center gap-2 transition">
                <i class="fas fa-plus text-xs"></i>Oylik stack yaratish
            </button>
        </div>`;
        return;
    }

    container.innerHTML = stacks.map(stk => {
        const isEnded = stk.status === 'ended';
        const countdown = getDeadlineCountdownText(stk.deadlineAt);
        const deadlineStr = formatDeadlineBadge(stk.deadlineAt);
        const monthLabel = formatMonthLabel(stk.month);
        const subjs = stk.subjects || [];

        const statusBadge = isEnded
            ? `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#fef2f2] text-[#dc2626] border border-red-200/70">
                   <i class="fas fa-flag-checkered text-[10px]"></i>Tugagan
               </span>`
            : `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#ecfdf3] text-[#15803d] border border-emerald-200/70">
                   <i class="fas fa-circle-dot text-[9px]"></i>Ochiq · ${escHtml(countdown)}
               </span>`;

        const subjectCards = subjs.length
            ? `<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                ${subjs.map(s => `
                    <div class="rounded-[12px] border border-[#e7e7ea] bg-[#f7f7f8]/70 p-4 flex flex-col gap-2.5 hover:bg-white transition">
                        <div class="flex items-start justify-between gap-2">
                            <div class="min-w-0">
                                <h4 class="font-bold text-sm text-[#2b2d33] truncate">${escHtml(s.name)}</h4>
                                <span class="inline-block mt-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#e8edfd] text-[#2447d6]">${escHtml(s.gradeLabel || gradeLabelUi(s.grades))}</span>
                            </div>
                            <span class="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-white border border-[#e7e7ea] text-[#6b6b76] flex-shrink-0">
                                ${s.completedCount || 0} ta
                            </span>
                        </div>
                        <div class="flex flex-wrap gap-3 text-xs text-[#6b6b76]">
                            <span class="flex items-center gap-1"><i class="fas fa-clock text-[#a1a1aa]"></i>${s.totalTimeLimit} daq</span>
                            <span class="flex items-center gap-1"><i class="fas fa-question-circle text-[#a1a1aa]"></i>${s.questionCount ?? 0} savol</span>
                            <span class="flex items-center gap-1 text-[#15803d] font-medium">
                                <i class="fas fa-check-circle text-emerald-500"></i>${
                                    s.passingThreshold?.thresholdType === 'count'
                                        ? `${s.passingThreshold.thresholdValue} ta to'g'ri`
                                        : `${s.passingThreshold?.thresholdValue ?? 60}%`
                                }
                            </span>
                        </div>
                        <div class="flex gap-2 pt-2 border-t border-[#e7e7ea]">
                            <button type="button" onclick="editSubject('${s._id}')"
                                class="flex-1 text-xs font-semibold text-[#2447d6] bg-[#e8edfd] hover:bg-blue-100 py-1.5 rounded-[8px] transition flex items-center justify-center gap-1">
                                <i class="fas fa-pen-to-square"></i>Tahrirlash
                            </button>
                            <button type="button" onclick="removeSubjectFromStack('${stk._id}', '${s._id}', '${escHtml(testDisplayNameUi(s))}')" title="Stackdan olib tashlash"
                                class="px-2.5 text-xs font-semibold text-[#dc2626] bg-[#fef2f2] hover:bg-red-100 py-1.5 rounded-[8px] transition flex items-center justify-center">
                                <i class="fas fa-xmark"></i>
                            </button>
                        </div>
                    </div>`).join('')}
               </div>`
            : `<div class="rounded-[12px] border border-dashed border-[#d4d4d8] bg-[#f7f7f8] p-6 text-center text-xs text-[#6b6b76]">
                   Bu oylik stackda hali sinf testlari yo'q. «Yangi test» yoki «Mavjud test» tugmasi orqali qo'shing.
               </div>`;

        return `
        <div class="bg-white rounded-[14px] border ${isEnded ? 'border-red-200/80' : 'border-[#e7e7ea]'} shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
            <div class="px-5 py-4 border-b border-[#e7e7ea] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2.5">
                        <h3 class="font-bold text-base text-[#2b2d33]">${escHtml(monthLabel)}</h3>
                        <span class="text-xs font-mono px-2 py-0.5 rounded-md bg-[#f7f7f8] border border-[#e7e7ea] text-[#6b6b76]">${escHtml(stk.month)}</span>
                        ${stk.title ? `<span class="text-xs text-[#6b6b76]">· ${escHtml(stk.title)}</span>` : ''}
                        ${statusBadge}
                    </div>
                    <div class="flex flex-wrap items-center gap-3 text-xs text-[#6b6b76]">
                        <span class="font-mono flex items-center gap-1.5 ${isEnded ? 'text-[#dc2626] font-semibold' : ''}">
                            <i class="fas fa-hourglass-end"></i>Tugash vaqti: ${escHtml(deadlineStr)}
                        </span>
                        <span>·</span>
                        <span>${subjs.length} ta sinf testi</span>
                        <span>·</span>
                        <span>${stk.completedCount || 0} ta topshirish</span>
                    </div>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <button type="button" onclick="openSubjectModal('${stk._id}')"
                        class="text-xs font-semibold text-white bg-[#2447d6] hover:bg-[#1f3cb6] px-3 py-1.5 rounded-[8px] transition flex items-center gap-1.5">
                        <i class="fas fa-plus text-[10px]"></i>Yangi test
                    </button>
                    <button type="button" onclick="openStackSubjectsModal('${stk._id}')"
                        class="text-xs font-semibold text-[#2b2d33] bg-[#f4f4f5] hover:bg-[#e7e7ea] border border-[#d4d4d8] px-3 py-1.5 rounded-[8px] transition flex items-center gap-1.5">
                        <i class="fas fa-list-check text-[10px]"></i>Mavjud test
                    </button>
                    <button type="button" onclick="editStackModal('${stk._id}')"
                        class="text-xs font-semibold text-[#15803d] bg-[#ecfdf3] hover:bg-emerald-100 border border-emerald-200/70 px-3 py-1.5 rounded-[8px] transition flex items-center gap-1.5">
                        <i class="fas fa-clock text-[10px]"></i>${isEnded ? 'Qayta ochish' : 'Muddat'}
                    </button>
                    ${!isEnded ? `
                    <button type="button" onclick="closeStackExam('${stk._id}', '${escHtml(monthLabel)}')" title="Stackni hozir yopish"
                        class="text-xs font-semibold text-[#b45309] bg-[#fffbeb] hover:bg-amber-100 border border-amber-200/70 px-2.5 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-lock text-[11px]"></i>
                    </button>` : ''}
                    <button type="button" onclick="deleteStack('${stk._id}', '${escHtml(monthLabel)}')" title="Stackni o'chirish"
                        class="text-xs font-semibold text-[#dc2626] bg-[#fef2f2] hover:bg-red-100 border border-red-200/70 px-2.5 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-trash text-[11px]"></i>
                    </button>
                </div>
            </div>
            ${isEnded ? `
            <div class="px-5 py-2 bg-[#fef2f2] border-b border-red-100 text-xs text-[#dc2626] flex items-center gap-2">
                <i class="fas fa-circle-info"></i>
                <span>Muddat tugagan — ushbu stackdagi barcha fanlar uchun imtihon topshirish yopilgan.</span>
            </div>` : ''}
            <div class="p-5">
                ${subjectCards}
            </div>
        </div>`;
    }).join('');
}

function renderSubjectsBank(subjects) {
    const container = document.getElementById('subjectsList');
    if (!container) return;

    if (!allDisciplines.length) {
        container.innerHTML = `
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] p-10 text-center">
            <div class="w-12 h-12 rounded-2xl bg-[#e8edfd] text-[#2447d6] flex items-center justify-center mx-auto mb-3">
                <i class="fas fa-book text-lg"></i>
            </div>
            <h3 class="font-bold text-[#2b2d33] text-base mb-1">Hali fan qo'shilmagan</h3>
            <p class="text-xs text-[#6b6b76] max-w-md mx-auto mb-4">Fan yarating (masalan, Kiberxavfsizlik), so'ng uning ichiga har bir sinf uchun alohida test qo'shing.</p>
            <button type="button" onclick="openDisciplineModal()"
                class="bg-[#2447d6] hover:bg-[#1f3cb6] text-white px-4 py-2 rounded-[10px] text-sm font-semibold inline-flex items-center gap-2 transition">
                <i class="fas fa-plus text-xs"></i>Fan yaratish
            </button>
        </div>`;
        return;
    }

    const byId = new Map(subjects.map(s => [String(s._id), s]));
    const thresholdText = s => s.passingThreshold?.thresholdType === 'count'
        ? `${s.passingThreshold.thresholdValue} ta to'g'ri`
        : `${s.passingThreshold?.thresholdValue ?? 60}%`;

    container.innerHTML = allDisciplines.map(d => {
        const tests = (d.tests || []).map(t => byId.get(String(t._id))).filter(Boolean);
        const covered = new Set(tests.flatMap(t => t.grades || []));
        const missingGrades = GRADE_NUMBERS.filter(g => !covered.has(g));
        const rows = tests.length ? tests.map(s => {
            const stackTags = (s.stacks || []).slice(0, 2).map(st =>
                `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium ${st.status === 'ended' ? 'bg-[#fef2f2] text-[#dc2626]' : 'bg-[#ecfdf3] text-[#15803d]'}">${escHtml(formatMonthLabel(st.month))}</span>`
            ).join(' ');
            return `
            <div class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3 ${s.isActive === false ? 'opacity-60' : ''}">
                <span class="w-28 flex-shrink-0 text-xs font-bold px-2.5 py-1 rounded-md bg-[#e8edfd] text-[#2447d6] text-center">${escHtml(s.gradeLabel || gradeLabelUi(s.grades))}</span>
                <div class="flex flex-wrap items-center gap-3 text-xs text-[#6b6b76] flex-1">
                    <span><i class="fas fa-question-circle text-[#a1a1aa] mr-1"></i>${(s.questions || []).length} savol</span>
                    <span><i class="fas fa-clock text-[#a1a1aa] mr-1"></i>${s.totalTimeLimit} daq</span>
                    <span class="text-[#15803d] font-medium"><i class="fas fa-check-circle text-emerald-500 mr-1"></i>${thresholdText(s)}</span>
                    <span><i class="fas fa-users text-[#a1a1aa] mr-1"></i>${s.completedTotal || 0} ta topshirgan</span>
                    ${stackTags}
                </div>
                <div class="flex gap-2 flex-shrink-0">
                    <button onclick="editSubject('${s._id}')" class="text-xs font-semibold text-[#2447d6] bg-[#e8edfd] hover:bg-blue-100 px-3 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-pen-to-square mr-1"></i>Tahrirlash
                    </button>
                    <button onclick="deleteSubject('${s._id}', '${escHtml(testDisplayNameUi(s))}')" title="Testni o'chirish"
                        class="text-xs font-semibold text-[#dc2626] bg-[#fef2f2] hover:bg-red-100 px-2.5 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </div>`;
        }).join('') : `<div class="px-4 py-5 text-center text-xs text-[#6b6b76]">Bu fanda hali sinf testi yo'q.</div>`;

        return `
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
            <div class="px-5 py-4 border-b border-[#e7e7ea] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div class="min-w-0">
                    <h3 class="font-bold text-base text-[#2b2d33]">${escHtml(d.name)}</h3>
                    <p class="text-xs text-[#6b6b76] mt-0.5">
                        ${tests.length} ta sinf testi${missingGrades.length && missingGrades.length < 11 ? ` · test yo'q: ${escHtml(gradeLabelUi(missingGrades))}` : ''}
                    </p>
                </div>
                <div class="flex flex-wrap gap-2">
                    <button type="button" onclick="openSubjectModal(null, '${d._id}')"
                        class="text-xs font-semibold text-white bg-[#2447d6] hover:bg-[#1f3cb6] px-3 py-1.5 rounded-[8px] transition flex items-center gap-1.5">
                        <i class="fas fa-plus text-[10px]"></i>Sinf testi
                    </button>
                    <button type="button" onclick="openDisciplineModal('${d._id}')" title="Fan nomini o'zgartirish"
                        class="text-xs font-semibold text-[#2b2d33] bg-[#f4f4f5] hover:bg-[#e7e7ea] border border-[#d4d4d8] px-2.5 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-pen"></i>
                    </button>
                    ${tests.length ? '' : `
                    <button type="button" onclick="deleteDiscipline('${d._id}', '${escHtml(d.name)}')" title="Fanni o'chirish"
                        class="text-xs font-semibold text-[#dc2626] bg-[#fef2f2] hover:bg-red-100 border border-red-200/70 px-2.5 py-1.5 rounded-[8px] transition">
                        <i class="fas fa-trash"></i>
                    </button>`}
                </div>
            </div>
            <div class="divide-y divide-[#e7e7ea]">${rows}</div>
        </div>`;
    }).join('');
}

// Sinf testi oynasida fan tanlovi va sinf darajalari
function renderSubjectGradePicker(disciplineId = '', grades = [], lockDiscipline = false) {
    const sel = document.getElementById('subjectDiscipline');
    sel.innerHTML = `<option value="">— Fanni tanlang</option>` + allDisciplines.map(d =>
        `<option value="${escHtml(d._id)}" ${String(d._id) === String(disciplineId) ? 'selected' : ''}>${escHtml(d.name)}</option>`).join('');
    sel.disabled = lockDiscipline;
    const chosen = new Set(grades || []);
    document.getElementById('subjectGrades').innerHTML = GRADE_NUMBERS.map(g => `
        <label class="grade-chip cursor-pointer select-none">
            <input type="checkbox" name="subjectGrade" value="${g}" ${chosen.has(g) ? 'checked' : ''} class="peer sr-only">
            <span class="inline-flex items-center justify-center w-10 h-9 rounded-lg border border-slate-300 text-sm font-semibold text-slate-600
                peer-checked:bg-blue-600 peer-checked:border-blue-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 transition">${g}</span>
        </label>`).join('');
    updateGradeHint();
}

function updateGradeHint() {
    const hint = document.getElementById('subjectGradeHint');
    if (!hint) return;
    const grades = readSubjectGrades();
    const discipline = allDisciplines.find(d => d._id === document.getElementById('subjectDiscipline').value);
    const currentId = document.getElementById('subjectId').value;
    const taken = new Set((discipline?.tests || []).filter(t => t._id !== currentId).flatMap(t => t.grades));
    const clash = grades.filter(g => taken.has(g));
    if (clash.length) {
        hint.className = 'text-xs mt-1.5 font-medium text-red-500';
        hint.textContent = `Bu fanda ${gradeLabelUi(clash)} uchun test allaqachon bor.`;
    } else {
        hint.className = 'text-xs mt-1.5 font-medium text-slate-500';
        hint.textContent = grades.length
            ? `Test ${gradeLabelUi(grades)} o'quvchilari uchun.`
            : 'Kamida bitta sinfni belgilang. Bir nechta sinf bitta testni ishlashi mumkin (masalan, 10-11).';
    }
}

function readSubjectGrades() {
    return Array.from(document.querySelectorAll('input[name="subjectGrade"]:checked')).map(el => Number(el.value));
}

async function openSubjectModal(stackId = null, disciplineId = null) {
    if (!allDisciplines.length) {
        try { await loadDisciplines(); } catch (_) {}
    }
    if (!allDisciplines.length) {
        showToast('Avval fan yarating', 'warning');
        openDisciplineModal();
        return;
    }
    document.getElementById('subjectForm').reset();
    document.getElementById('subjectId').value = '';
    document.getElementById('subjectStackId').value = stackId || '';
    document.getElementById('subjectModalTitle').textContent = 'Sinf testi qo\'shish';
    renderSubjectGradePicker(disciplineId || '', [], Boolean(disciplineId));
    document.getElementById('questionsContainer').innerHTML = '';

    const banner = document.getElementById('subjectStackBanner');
    const bannerText = document.getElementById('subjectStackBannerText');
    if (stackId && banner && bannerText) {
        const stk = allStacks.find(x => x._id === stackId);
        bannerText.textContent = stk
            ? `Bu test «${formatMonthLabel(stk.month)}» oylik stackiga qo'shiladi`
            : 'Bu test tanlangan oylik stackga qo\'shiladi';
        banner.classList.remove('hidden');
    } else if (banner) {
        banner.classList.add('hidden');
    }

    const typeEl = document.getElementById('subjectThresholdType');
    const valEl  = document.getElementById('subjectThresholdValue');
    if (typeEl) typeEl.value = 'percent';
    if (valEl)  valEl.value  = '60';
    updateThresholdHint();
    const docxInput = document.getElementById('docxImportInput');
    if (docxInput) docxInput.value = '';
    document.getElementById('subjectModal').classList.remove('hidden');
}

function updateThresholdHint() {
    const typeEl = document.getElementById('subjectThresholdType');
    const valEl  = document.getElementById('subjectThresholdValue');
    const hint   = document.getElementById('thresholdHint');
    if (!typeEl || !valEl || !hint) return;

    const type = typeEl.value;
    const val  = parseInt(valEl.value) || 0;
    const qCount = document.getElementById('questionsContainer')?.children.length || 0;

    if (val <= 0) { hint.textContent = ''; return; }

    if (type === 'percent') {
        const needed = qCount > 0 ? Math.ceil(qCount * val / 100) : null;
        hint.textContent = needed !== null
            ? `${val}% → ${qCount} ta savoldan kamida ${needed} ta to'g'ri javob berilsa o'tadi`
            : `${val}% dan yuqori ball to'plasa o'tadi`;
    } else {
        const pct = qCount > 0 ? Math.round(val * 100 / qCount) : null;
        hint.textContent = pct !== null
            ? `${val} ta to'g'ri javob → ${qCount} savoldan (≈${pct}%) to'plasa o'tadi`
            : `${val} ta to'g'ri javob berilsa o'tadi`;
    }
}

function closeSubjectModal() {
    document.getElementById('subjectModal').classList.add('hidden');
}

// ── Question field with image upload & Yopiq test toggle ─
function toggleQuestionOpenMode(checkbox) {
    const card = checkbox.closest('.question-card');
    if (!card) return;
    const isOpen = checkbox.checked;
    const mcqWrap  = card.querySelector('.question-mcq-wrap');
    const openWrap = card.querySelector('.question-open-wrap');
    mcqWrap?.classList.toggle('hidden', isOpen);
    openWrap?.classList.toggle('hidden', !isOpen);

    card.querySelectorAll('.mcq-option-input').forEach(inp => {
        inp.required = !isOpen;
    });
    const openInput = card.querySelector('input[name="openCorrectAnswer[]"]');
    if (openInput) openInput.required = isOpen;
}

function addQuestionField(q = null) {
    const container = document.getElementById('questionsContainer');
    const idx       = container.children.length;
    const imgData   = q?.imageBase64 || null;
    const isOpen    = q?.type === 'open';

    const div = document.createElement('div');
    div.className = 'question-card border border-slate-200 rounded-xl p-4 bg-slate-50 relative';

    const imgPreview = imgData
        ? `<img src="${imgData}" class="mt-2 max-h-32 rounded-lg object-contain border border-slate-200">`
        : '';

    div.innerHTML = `
        <button type="button" onclick="this.closest('.question-card').remove(); updateThresholdHint();"
            class="absolute top-3 right-3 text-xs text-red-400 hover:text-red-600">
            <i class="fas fa-times"></i>
        </button>
        <div class="flex items-center justify-between gap-2 pr-6 mb-2.5">
            <p class="text-xs font-bold text-slate-500 uppercase">Savol ${idx + 1}</p>
            <label class="inline-flex items-center gap-2 cursor-pointer select-none px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-300 transition">
                <input type="checkbox" class="question-open-toggle w-3.5 h-3.5 text-[#2447d6] rounded border-slate-300 focus:ring-[#2447d6]"
                    ${isOpen ? 'checked' : ''} onchange="toggleQuestionOpenMode(this)">
                <span class="text-xs font-semibold text-slate-700">Yopiq test</span>
            </label>
        </div>
        <div class="mb-3">
            <input type="text" name="questionText[]" required placeholder="Savol matni"
                value="${escHtml(q?.text || '')}"
                class="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
        </div>
        <!-- Image upload -->
        <div class="mb-3">
            <label class="text-xs font-semibold text-slate-500 mb-1 block">Rasm (ixtiyoriy)</label>
            <div class="flex items-center gap-2">
                <label class="cursor-pointer text-xs text-blue-600 hover:text-blue-700 border border-blue-200 hover:border-blue-400 px-3 py-1.5 rounded-lg transition flex items-center gap-1">
                    <i class="fas fa-image"></i>Rasm tanlash
                    <input type="file" accept="image/*" class="hidden question-image-input" onchange="previewQuestionImage(this)">
                </label>
                <button type="button" onclick="clearQuestionImage(this)" class="text-xs text-slate-400 hover:text-red-500 transition hidden clear-img-btn">
                    <i class="fas fa-times-circle"></i> O'chirish
                </button>
            </div>
            <div class="question-image-preview mt-2">${imgPreview}</div>
            <input type="hidden" name="imageBase64[]" value="${imgData ? escHtml(imgData) : ''}">
        </div>
        <div class="question-mcq-wrap ${isOpen ? 'hidden' : ''}">
            <div class="grid grid-cols-2 gap-2 mb-3">
                ${['A','B','C','D'].map((letter, li) => `
                    <div>
                        <label class="text-xs font-semibold text-slate-500 mb-0.5 block">Variant ${letter}</label>
                        <input type="text" name="option${letter}[]" ${isOpen ? '' : 'required'} placeholder="${letter}"
                            value="${escHtml(q?.options?.[li] || '')}"
                            class="mcq-option-input w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                    </div>
                `).join('')}
            </div>
            <div>
                <label class="text-xs font-semibold text-slate-500 mb-0.5 block">To'g'ri javob</label>
                <select name="correctIndex[]"
                    class="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                    ${['A','B','C','D'].map((l, li) =>
                        `<option value="${li}" ${q?.correctIndex === li ? 'selected' : ''}>${l}</option>`
                    ).join('')}
                </select>
            </div>
        </div>
        <div class="question-open-wrap ${isOpen ? '' : 'hidden'} space-y-2.5 bg-white border border-blue-100 rounded-xl p-3">
            <div>
                <label class="text-xs font-semibold text-slate-700 mb-1 block">To'g'ri javob *</label>
                <input type="text" name="openCorrectAnswer[]" ${isOpen ? 'required' : ''}
                    placeholder="Masalan: 42  yoki  1/2; 0.5  yoki  2x+4"
                    value="${escHtml(q?.correctAnswer || '')}"
                    class="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
                <p class="text-[11px] text-slate-500 mt-1">Son, kasr (1/2), ildiz (sqrt(2)), pi va algebraik ifodalar avtomatik ekvivalent tekshiriladi. Bir nechta javob bo'lsa <code>;</code> bilan ajrating.</p>
            </div>
            <div>
                <label class="text-xs font-semibold text-slate-600 mb-1 block">Xatolik chegarasi (±, ixtiyoriy)</label>
                <input type="number" name="openTolerance[]" step="any" min="0" placeholder="0"
                    value="${q?.answerTolerance ? escHtml(String(q.answerTolerance)) : ''}"
                    class="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500">
            </div>
        </div>
    `;
    container.appendChild(div);
    updateThresholdHint();

    // Show clear button if image exists
    if (imgData) {
        div.querySelector('.clear-img-btn').classList.remove('hidden');
    }
}

function previewQuestionImage(input) {
    if (!input.files || !input.files[0]) return;
    const file   = input.files[0];
    const wrapper  = input.closest('.mb-3');
    const preview  = wrapper.querySelector('.question-image-preview');
    const hidden   = wrapper.querySelector('input[name="imageBase64[]"]');
    const clearBtn = wrapper.querySelector('.clear-img-btn');

    // Rasmni o'qib, canvas orqali siqamiz (maks 900px, JPEG 80%)
    const reader = new FileReader();
    reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
            const MAX = 900;
            let w = img.width, h = img.height;
            if (w > MAX || h > MAX) {
                if (w >= h) { h = Math.round(h * MAX / w); w = MAX; }
                else        { w = Math.round(w * MAX / h); h = MAX; }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            const compressed = canvas.toDataURL('image/jpeg', 0.80);

            preview.innerHTML = `<img src="${compressed}" class="mt-2 max-h-32 rounded-lg object-contain border border-slate-200">`;
            hidden.value = compressed;
            clearBtn.classList.remove('hidden');
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function clearQuestionImage(btn) {
    const wrapper  = btn.closest('.mb-3');
    const preview  = wrapper.querySelector('.question-image-preview');
    const hidden   = wrapper.querySelector('input[name="imageBase64[]"]');
    const fileInput = wrapper.querySelector('.question-image-input');
    preview.innerHTML = '';
    hidden.value = '';
    if (fileInput) fileInput.value = '';
    btn.classList.add('hidden');
}

// ── DOCX import ──────────────────────────────────────────
async function importFromDocx(input) {
    if (!input.files || !input.files[0]) return;

    const progress = document.getElementById('docxProgress');
    progress.classList.remove('hidden');

    try {
        const arrayBuffer = await input.files[0].arrayBuffer();
        const result      = await mammoth.extractRawText({ arrayBuffer });
        const text        = result.value;

        const { questions, noMarkCount } = parseDocxQuestions(text);
        if (questions.length === 0) {
            showToast('Savollar topilmadi. Shablondan foydalaning: har bir variant alohida qatorda, to‘g‘ri javob esa *D) 15 shaklida yoziladi.', 'warning');
            return;
        }

        questions.forEach(q => addQuestionField(q));

        if (noMarkCount > 0) {
            showToast(
                `${questions.length} ta savol import qilindi` +
                ` (${noMarkCount} tasida to\'g\'ri javob * bilan belgilanmagan — 1-variant default qilib qo\'yildi)`,
                'warning'
            );
        } else {
            showToast(`${questions.length} ta savol import qilindi`, 'success');
        }
    } catch (err) {
        showToast('DOCX o\'qishda xato: ' + err.message, 'error');
    } finally {
        progress.classList.add('hidden');
        input.value = '';
    }
}

// ── DOCX / plain-text question parser (lenient mode) ─────────────────────
//
// Qo'llab-quvvatlangan formatlar:
//   Raqam:    1.  1)  1-  1:  1   (istalgan ajratgich yoki bo'sh joy)
//   Variant:  A)  A.  a)  a.  (katta/kichik harf, ) yoki .)
//   To'g'ri:  variant matnidan KEYIN yoki OLDIN *  (1.opA* B) yoki *A) opt)
//   Inline:   1.Savol A)opt B)opt C)opt D)opt  (bo'sh joysiz ham ishlaydi)
//   Ko'p qator: savol bir qatorda, variantlar keyingi qatorlarda
//   Raqamsiz: Savol A) ... D) ...  (raqam yo'q bo'lsa ham import qilinadi)
//   * yo'q:   to'g'ri javob belgilanmagan bo'lsa — 1-variant default

// Inline parser: A) B) C) D) ni pozitsiya bo'yicha topadi
function parseInlineQuestion(raw) {
    const content = raw.replace(/^\*/, '').trim(); // boshi * bo'lsa olib tash
    const positions = [];
    let from = 0;
    for (const l of ['A', 'B', 'C', 'D']) {
        const re = new RegExp(l + '[).]', 'i');   // A) va A. ikkalasini topadi
        const idx = content.slice(from).search(re);
        if (idx < 0) return null;
        positions.push(from + idx);
        from = from + idx + 2;
    }
    const [a, b, c, d] = positions;

    // Savol matni = A) dan oldingi qism, raqam prefiksini olib tashlash
    const qText = content.slice(0, a).replace(/^\d+[\W]+\s*/, '').trim();
    if (!qText) return null;

    const rawOpts = [
        content.slice(a + 2, b).trim(),
        content.slice(b + 2, c).trim(),
        content.slice(c + 2, d).trim(),
        content.slice(d + 2).trim(),
    ];

    let correctIndex = -1;
    const cleanOpts = rawOpts.map((o, i) => {
        let s = o.replace(/\s+/g, ' ').trim();
        if (s.endsWith('*'))    { correctIndex = i; s = s.slice(0, -1).trim(); }
        else if (s.startsWith('*')) { correctIndex = i; s = s.slice(1).trim(); }
        return s;
    });

    if (cleanOpts.some(o => !o)) return null;
    return {
        text: qText,
        options: cleanOpts,
        correctIndex: correctIndex < 0 ? 0 : correctIndex,
        noMark: correctIndex < 0,   // to'g'ri javob belgilanmagan
        imageBase64: null
    };
}

function parseDocxQuestions(text) {
    const questions = [];
    const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean);
    let current = null;
    let noMarkCount = 0;

    const pushCurrent = () => {
        if (!current || !current.text) { current = null; return; }
        if (current.type === 'open' && current.correctAnswer) {
            questions.push(current);
        } else if (current.options.filter(Boolean).length === 4) {
            questions.push(current);
        }
        current = null;
    };

    for (const line of lines) {
        // Raqamli savol: 1. yoki 1) yoki 1- yoki 1: yoki "1 " (bo'sh joy ham)
        const qMatch = line.match(/^(\d+)[.):\-\s]\s*(.+)/);

        if (!qMatch) {
            // Raqamsiz satr: agar A)...D) bo'lsa inline sifatida sinab ko'r
            const inlineParsed = parseInlineQuestion(line);
            if (inlineParsed && !current) {
                if (inlineParsed.noMark) noMarkCount++;
                questions.push(inlineParsed);
                continue;
            }

            // Ko'p qatorli format: variant qatori yoki yopiq test javob qatori
            if (current) {
                const ansMatch = line.match(/^(?:Javob|Answer|To['‘’`]?g['‘’`]?ri javob)\s*:\s*(.+)/i);
                if (ansMatch) {
                    current.type = 'open';
                    current.correctAnswer = ansMatch[1].trim();
                    continue;
                }
                // *A) yoki A) yoki A. (yulduzcha oldin ham bo'lishi mumkin)
                const m = line.match(/^(\*?)([A-Da-d])[).]\s*(.*)/);
                if (m) {
                    const letter    = m[2].toUpperCase();
                    const starBefore = m[1] === '*';
                    let   value     = m[3].trim();
                    const starAfter = value.endsWith('*');
                    if (starAfter) value = value.slice(0, -1).trim();
                    const idx = 'ABCD'.indexOf(letter);
                    if (idx >= 0) {
                        current.options[idx] = value;
                        if (starBefore || starAfter) current.correctIndex = idx;
                    }
                }
            }
            continue;
        }

        pushCurrent();
        const content = qMatch[2].trim();

        // Avval inline ko'rinishni sinab ko'r
        const inlineParsed = parseInlineQuestion(content);
        if (inlineParsed) {
            if (inlineParsed.noMark) noMarkCount++;
            questions.push(inlineParsed);
            current = null;
            continue;
        }

        // Ko'p qatorli format
        current = { type: 'mcq', text: content, options: ['', '', '', ''], correctIndex: 0, imageBase64: null };
    }

    pushCurrent();

    const valid = questions.filter(q =>
        q.text && (q.type === 'open' ? Boolean(q.correctAnswer) : q.options.filter(Boolean).length === 4)
    );
    return { questions: valid, noMarkCount };
}

document.getElementById('subjectForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const subjectId      = document.getElementById('subjectId').value;
    const stackId        = document.getElementById('subjectStackId')?.value || '';
    const disciplineId   = document.getElementById('subjectDiscipline').value;
    const grades         = readSubjectGrades();
    const description    = document.getElementById('subjectDescription').value;
    const timeLimit      = parseInt(document.getElementById('subjectTimeLimit').value);
    const thresholdType  = document.getElementById('subjectThresholdType')?.value  || 'percent';
    const thresholdValue = parseInt(document.getElementById('subjectThresholdValue')?.value) || 60;

    if (!subjectId && !disciplineId) {
        showToast('Fanni tanlang', 'warning');
        return;
    }
    if (!grades.length) {
        showToast('Test qaysi sinf(lar) uchunligini belgilang', 'warning');
        return;
    }

    const cards = document.querySelectorAll('#questionsContainer .question-card');
    const questions = [];
    for (const card of cards) {
        const text = card.querySelector('input[name="questionText[]"]')?.value || '';
        const imageBase64 = card.querySelector('input[name="imageBase64[]"]')?.value || null;
        const isOpen = card.querySelector('.question-open-toggle')?.checked === true;
        if (isOpen) {
            const correctAnswer = (card.querySelector('input[name="openCorrectAnswer[]"]')?.value || '').trim();
            const tol = parseFloat(card.querySelector('input[name="openTolerance[]"]')?.value || '0') || 0;
            if (!text.trim() || !correctAnswer) {
                showToast('Yopiq test savol matni va to\'g\'ri javobini kiriting', 'warning');
                return;
            }
            questions.push({
                type: 'open',
                text,
                options: [],
                correctIndex: 0,
                correctAnswer,
                answerTolerance: Math.max(0, tol),
                timeLimit: 60,
                imageBase64
            });
        } else {
            const options = [
                card.querySelector('input[name="optionA[]"]')?.value || '',
                card.querySelector('input[name="optionB[]"]')?.value || '',
                card.querySelector('input[name="optionC[]"]')?.value || '',
                card.querySelector('input[name="optionD[]"]')?.value || ''
            ];
            if (!text.trim() || options.some(o => !o.trim())) {
                showToast('Barcha savol va variantlarni to\'ldiring', 'warning');
                return;
            }
            questions.push({
                type: 'mcq',
                text,
                options,
                correctIndex: parseInt(card.querySelector('select[name="correctIndex[]"]')?.value || '0'),
                timeLimit: 60,
                imageBase64
            });
        }
    }

    try {
        const url    = subjectId ? `/subjects/${subjectId}` : '/subjects';
        const method = subjectId ? 'PUT' : 'POST';
        const res    = await apiFetch(url, { method, body: JSON.stringify({
            disciplineId: subjectId ? undefined : disciplineId, grades,
            description, totalTimeLimit: timeLimit,
            stackId: !subjectId && stackId ? stackId : undefined,
            passingThreshold: { thresholdType, thresholdValue },
            questions
        }) });

        if (!res.ok) {
            const d = await res.json();
            throw new Error(d.error || 'Xato yuz berdi');
        }
        closeSubjectModal();
        loadSubjects();
        showToast(subjectId ? 'Sinf testi yangilandi' : 'Sinf testi qo\'shildi', 'success');
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast(err.message, 'error');
    }
});

async function editSubject(id) {
    try {
        const [res]    = await Promise.all([apiFetch('/subjects/admin'), loadDisciplines()]);
        const subjects = await res.json();
        allSubjects    = subjects;
        const s        = subjects.find(x => x._id === id);
        if (!s) return;

        document.getElementById('subjectId').value          = s._id;
        document.getElementById('subjectStackId').value     = '';
        document.getElementById('subjectStackBanner')?.classList.add('hidden');
        renderSubjectGradePicker(s.disciplineId || '', s.grades || [], true);
        document.getElementById('subjectDescription').value = s.description || '';
        document.getElementById('subjectTimeLimit').value   = s.totalTimeLimit;
        document.getElementById('subjectModalTitle').textContent = `${testDisplayNameUi(s)} — tahrirlash`;

        // Threshold
        const typeEl = document.getElementById('subjectThresholdType');
        const valEl  = document.getElementById('subjectThresholdValue');
        if (typeEl) typeEl.value = s.passingThreshold?.thresholdType  || 'percent';
        if (valEl)  valEl.value  = s.passingThreshold?.thresholdValue ?? 60;
        updateThresholdHint();

        const container = document.getElementById('questionsContainer');
        container.innerHTML = '';
        (s.questions || []).forEach(q => addQuestionField(q));

        document.getElementById('subjectModal').classList.remove('hidden');
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Fanni yuklashda xato', 'error');
    }
}

async function deleteSubject(id, name) {
    showConfirm(`"${name}" testini o'chirishni xohlaysizmi? Savollar o'chadi, topshirilgan natijalar saqlanadi.`, async () => {
        try {
            const res = await apiFetch(`/subjects/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error('O\'chirishda xato');
            loadSubjects();
            showToast('Sinf testi o\'chirildi', 'success');
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

// Stack oynalari uchun: fan bo'yicha guruhlangan sinf testlari ro'yxati
function renderGroupedTestCheckboxes(subjects, inputName) {
    const groups = new Map();
    for (const s of subjects) {
        if (!groups.has(s.name)) groups.set(s.name, []);
        groups.get(s.name).push(s);
    }
    const minGrade = s => (s.grades || []).length ? s.grades[0] : 99;
    return [...groups].sort(([a], [b]) => a.localeCompare(b, 'uz')).map(([name, items]) => `
        <div class="px-3 py-2">
            <label class="flex items-center gap-2 text-sm font-semibold text-[#2b2d33] cursor-pointer">
                <input type="checkbox" class="w-4 h-4 rounded border-[#d4d4d8]" onchange="this.closest('div').querySelectorAll('input[name=${inputName}]').forEach(cb => cb.checked = this.checked)">
                ${escHtml(name)}
            </label>
            <div class="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 pl-6">
                ${items.sort((a, b) => minGrade(a) - minGrade(b)).map(s => `
                <label class="flex items-center gap-1.5 text-xs text-[#2b2d33] cursor-pointer">
                    <input type="checkbox" name="${inputName}" value="${escHtml(s._id)}" class="w-3.5 h-3.5 rounded border-[#d4d4d8]">
                    ${escHtml(s.gradeLabel || gradeLabelUi(s.grades))}
                    <span class="text-[#a1a1aa]">(${(s.questions || []).length} savol)</span>
                </label>`).join('')}
            </div>
        </div>`).join('');
}

// ── Monthly Stack Modals & Actions ───────────────────────
async function openStackModal() {
    if (!allSubjects.length) {
        try {
            const r = await apiFetch('/subjects/admin');
            if (r.ok) allSubjects = await r.json();
        } catch (_) {}
    }

    document.getElementById('stackForm').reset();
    document.getElementById('stackId').value = '';
    document.getElementById('stackModalTitle').innerHTML = '<i class="fas fa-layer-group text-[#2447d6]"></i>Yangi oylik stack';
    document.getElementById('stackMonth').value = getCurrentYearMonth();

    const nextDate = new Date(Date.now() + 7 * 86400000);
    document.getElementById('stackDeadlineDate').value = toDateInputValue(nextDate);
    document.getElementById('stackDeadlineTime').value = '23:59';

    const wrap = document.getElementById('stackInitialSubjectsWrap');
    const list = document.getElementById('stackInitialSubjectsList');
    if (wrap && list) {
        if (allSubjects.length) {
            wrap.classList.remove('hidden');
            list.innerHTML = renderGroupedTestCheckboxes(allSubjects, 'stackInitSubject');
        } else {
            wrap.classList.add('hidden');
            list.innerHTML = '';
        }
    }

    document.getElementById('stackModal').classList.remove('hidden');
}

function editStackModal(id) {
    const stk = allStacks.find(x => x._id === id);
    if (!stk) return;
    document.getElementById('stackId').value = stk._id;
    document.getElementById('stackModalTitle').innerHTML = '<i class="fas fa-clock text-[#2447d6]"></i>Stack muddatini tahrirlash / Qayta ochish';
    document.getElementById('stackMonth').value = stk.month || getCurrentYearMonth();
    document.getElementById('stackDeadlineDate').value = toDateInputValue(stk.deadlineAt);
    document.getElementById('stackDeadlineTime').value = toTimeInputValue(stk.deadlineAt);
    document.getElementById('stackTitle').value = stk.title || '';
    document.getElementById('stackInitialSubjectsWrap')?.classList.add('hidden');
    document.getElementById('stackModal').classList.remove('hidden');
}

function closeStackModal() {
    document.getElementById('stackModal').classList.add('hidden');
}

document.getElementById('stackForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('stackId').value;
    const month = document.getElementById('stackMonth').value;
    const deadlineDate = document.getElementById('stackDeadlineDate').value;
    const deadlineTime = document.getElementById('stackDeadlineTime').value || '23:59';
    const title = document.getElementById('stackTitle').value.trim();
    const btn = document.getElementById('stackSubmitBtn');

    if (!month || !deadlineDate || !deadlineTime) {
        showToast('Oy, tugash sanasi va soatini kiriting', 'warning');
        return;
    }

    const payload = { month, title, deadlineDate, deadlineTime };
    if (!id) {
        payload.subjectIds = Array.from(document.querySelectorAll('input[name="stackInitSubject"]:checked')).map(el => el.value);
    }

    btn.disabled = true;
    try {
        const res = await apiFetch(id ? `/stacks/${id}/reopen` : '/stacks', {
            method: 'POST',
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Saqlashda xato');
        closeStackModal();
        setSubjectsTab('stacks');
        loadSubjects();
        showToast(id ? 'Oylik stack muddati yangilandi' : 'Yangi oylik stack yaratildi', 'success');
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast(err.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

async function openStackSubjectsModal(stackId) {
    const stk = allStacks.find(x => x._id === stackId);
    if (!stk) return;
    if (!allSubjects.length) {
        try {
            const r = await apiFetch('/subjects/admin');
            if (r.ok) allSubjects = await r.json();
        } catch (_) {}
    }

    const existingIds = new Set((stk.subjects || []).map(s => String(s._id || s)));
    const available = allSubjects.filter(s => !existingIds.has(String(s._id)));

    document.getElementById('stackSubjectsTargetId').value = stk._id;
    document.getElementById('stackSubjectsTargetLabel').textContent =
        `«${formatMonthLabel(stk.month)}» oylik stackiga qo'shish uchun sinf testlarini tanlang (fan nomini belgilasangiz — barcha sinflari):`;

    const list = document.getElementById('stackAvailableSubjectsList');
    const saveBtn = document.getElementById('stackSubjectsSaveBtn');
    if (!available.length) {
        list.innerHTML = '<div class="px-4 py-6 text-center text-xs text-[#6b6b76]">Barcha sinf testlari allaqachon bu stackga qo\'shilgan. «Yangi test» tugmasi bilan yangisini yarating.</div>';
        if (saveBtn) saveBtn.disabled = true;
    } else {
        if (saveBtn) saveBtn.disabled = false;
        list.innerHTML = renderGroupedTestCheckboxes(available, 'stackAddSubject');
    }

    document.getElementById('stackSubjectsModal').classList.remove('hidden');
}

function closeStackSubjectsModal() {
    document.getElementById('stackSubjectsModal').classList.add('hidden');
}

document.getElementById('stackSubjectsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const stackId = document.getElementById('stackSubjectsTargetId').value;
    const subjectIds = Array.from(document.querySelectorAll('input[name="stackAddSubject"]:checked')).map(el => el.value);
    if (!subjectIds.length) {
        showToast('Kamida bitta sinf testini tanlang', 'warning');
        return;
    }

    const btn = document.getElementById('stackSubjectsSaveBtn');
    btn.disabled = true;
    try {
        const res = await apiFetch(`/stacks/${stackId}/subjects`, {
            method: 'POST',
            body: JSON.stringify({ subjectIds })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Qo\'shishda xato');
        closeStackSubjectsModal();
        loadSubjects();
        showToast(`${subjectIds.length} ta sinf testi stackga qo'shildi`, 'success');
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast(err.message, 'error');
    } finally {
        btn.disabled = false;
    }
});

async function removeSubjectFromStack(stackId, subjectId, subjectName) {
    showConfirm(`"${subjectName}" testini ushbu oylik stackdan olib tashlaysizmi? (Oldingi natijalar saqlanib qoladi)`, async () => {
        try {
            const res = await apiFetch(`/stacks/${stackId}/subjects/${subjectId}`, { method: 'DELETE' });
            if (!res.ok) throw new Error('Olib tashlashda xato');
            loadSubjects();
            showToast('Fan stackdan olib tashlandi', 'success');
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

async function closeStackExam(id, label) {
    showConfirm(`"${label}" oylik stackini hozir yopasizmi? Ichidagi barcha fanlar uchun imtihon topshirish to'xtatiladi.`, async () => {
        try {
            const res = await apiFetch(`/stacks/${id}/close`, { method: 'POST' });
            if (!res.ok) throw new Error('Yopishda xato');
            loadSubjects();
            showToast(`"${label}" stacki yopildi`, 'warning');
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

async function deleteStack(id, label) {
    showConfirm(`"${label}" oylik stackini o'chirishni xohlaysizmi? (Fanlar va o'quvchilarning tarixiy natijalari saqlanib qoladi)`, async () => {
        try {
            const res = await apiFetch(`/stacks/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error('O\'chirishda xato');
            loadSubjects();
            showToast('Oylik stack o\'chirildi', 'success');
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

// ── Users ────────────────────────────────────────────────
async function loadUsers() {
    const tbody = document.getElementById('usersTableBody');
    tbody.innerHTML = `<tr><td colspan="4" class="px-5 py-8 text-center text-slate-400 text-sm">
        <i class="fas fa-spinner fa-spin mr-2"></i>Yuklanmoqda...</td></tr>`;

    try {
        const [res] = await Promise.all([
            apiFetch(usersShowArchived ? '/users?archived=1' : '/users'),
            loadDisciplines().catch(() => [])
        ]);
        allUsers  = await res.json();
        document.getElementById('userSearch').value ? filterUsers() : renderUsers(allUsers);
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Foydalanuvchilarni yuklashda xato', 'error');
    }
}

const expandedUserClasses = new Set();
function renderUsers(users) {
    const container = document.getElementById('usersTableBody');
    container.replaceChildren();
    if (!users.length) {container.textContent = usersShowArchived ? 'Arxivda akkaunt yo‘q' : 'Foydalanuvchilar topilmadi';return;}
    const groups = new Map();
    for (const user of users) {
        const name = (user.className || '').trim() || 'Sinf belgilanmagan';
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(user);
    }
    const searching = Boolean(document.getElementById('userSearch').value.trim());
    for (const [name, members] of [...groups].sort(([a],[b])=>a.localeCompare(b, 'uz', {numeric:true}))) {
        const details = document.createElement('details');
        details.className = 'user-class-group bg-white border border-slate-200 rounded-xl overflow-hidden';
        details.open = searching || expandedUserClasses.has(name);
        const summary = document.createElement('summary');
        summary.className = 'cursor-pointer px-5 py-4 font-semibold text-slate-800';
        summary.textContent = `${name} · ${members.length} o‘quvchi`;
        details.appendChild(summary);
        const body = document.createElement('div');body.className = 'overflow-x-auto';
        body.innerHTML = `<table class="min-w-full"><thead><tr class="bg-slate-50 border-y border-slate-100">
          <th class="px-5 py-3 text-left text-xs text-slate-500">ISM / ID</th>
          <th class="px-5 py-3 text-left text-xs text-slate-500 hidden md:table-cell">FANLAR</th>
          <th class="px-5 py-3 text-left text-xs text-slate-500">HOLAT</th>
          <th class="px-5 py-3 text-right text-xs text-slate-500">AMALLAR</th>
        </tr></thead><tbody class="divide-y divide-slate-100">${renderUserRows(members)}</tbody></table>`;
        details.appendChild(body);container.appendChild(details);
        details.addEventListener('toggle', () => {
            if (!searching) {if (details.open) expandedUserClasses.add(name);else expandedUserClasses.delete(name);}
        });
    }
}
function renderUserRows(users) {
    return users.map(u => {
        const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ');
        const subjects = userTestNames(u).join(', ') || '—';
        return `
        <tr class="hover:bg-slate-50 transition">
            <td class="px-5 py-3.5">
                ${fullName
                    ? `<p class="text-sm font-medium text-slate-800">${escHtml(fullName)}</p>
                       <p class="text-xs font-mono text-slate-400">${escHtml(u.username)}</p>`
                    : `<p class="text-sm font-mono text-slate-700">${escHtml(u.username)}</p>`
                }
                <p class="text-xs text-slate-500 mt-1">${escHtml(u.className || "")}</p>
            </td>
            <td class="px-5 py-3.5 text-sm text-slate-600 hidden md:table-cell">${escHtml(subjects)}</td>
            <td class="px-5 py-3.5">
                ${u.archivedAt ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
                    <i class="fas fa-box-archive text-[10px]"></i>Arxiv</span>` : `
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold
                    ${u.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-red-100 text-red-700'}">
                    <i class="fas ${u.status === 'active' ? 'fa-circle-check' : 'fa-ban'} text-[10px]"></i>
                    ${u.status === 'active' ? 'Faol' : 'Bloklangan'}
                </span>`}
            </td>
            <td class="px-5 py-3.5 text-right">
                <div class="flex items-center justify-end gap-2">
                    <button onclick="viewUserHistory('${u._id}')" title="Tarix"
                        class="w-7 h-7 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-clock-rotate-left"></i>
                    </button>
                    ${u.archivedAt ? `<button onclick="restoreArchivedUser('${u._id}', '${escHtml(fullName || u.username)}')" title="Arxivdan qaytarish"
                        class="w-7 h-7 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-rotate-left"></i></button>` : ''}
                    <button onclick="editUser('${u._id}')" title="Tahrirlash"
                        class="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-pen"></i>
                    </button>
                    ${u.status === 'active'
                        ? `<button onclick="blockUser('${u._id}', '${escHtml(fullName || u.username)}')" title="Bloklash"
                               class="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center text-xs transition">
                               <i class="fas fa-ban"></i></button>`
                        : `<button onclick="unblockUser('${u._id}', '${escHtml(fullName || u.username)}')" title="Blokdan chiqarish"
                               class="w-7 h-7 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 flex items-center justify-center text-xs transition">
                               <i class="fas fa-check"></i></button>`
                    }
                    <button onclick="deleteUserConfirm('${u._id}', '${escHtml(fullName || u.username)}')" title="O'chirish"
                        class="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </td>
        </tr>`;
    }).join('');
}

function filterUsers() {
    const q = document.getElementById('userSearch').value.toLowerCase();
    renderUsers(allUsers.filter(u =>
        `${u.firstName || ''} ${u.lastName || ''} ${u.username} ${u.className || ''} ${userTestNames(u).join(' ')}`
            .toLowerCase().includes(q)
    ));
}

// ── "Fan -> sinf testi" tanlovi foydalanuvchi oynasida ───
function userTestNames(u) {
    const names = (u.tests || []).map(testNameById).filter(Boolean);
    return names.length ? names : (u.subjects || []);
}

async function populateSubjectsCheckboxes(selectedTests = [], className = '') {
    const container = document.getElementById('subjectsCheckboxList');
    container.innerHTML = '<div class="px-3 py-3 text-sm text-slate-400">Yuklanmoqda...</div>';
    try {
        await loadDisciplines();
        renderTestMatrix(container, { selected: selectedTests, grade: gradeFromClassNameUi(className) });
    } catch (err) {
        container.innerHTML = '<div class="px-3 py-3 text-sm text-red-400">Fanlar yuklanmadi</div>';
    }
}

function getCheckedSubjects() {
    return readTestMatrix(document.getElementById('subjectsCheckboxList'));
}

// ── Auto-generate login / password ────────────────────────
function autoGenLogin() {
    const digits = Math.floor(10000000 + Math.random() * 90000000).toString();
    document.getElementById('userUsername').value = `nis@${digits}`;
}

function autoGenPassword() {
    const letters = 'abcdefghjkmnpqrstuvwxyz';
    const digits = '23456789';
    const all = letters + digits;
    const chars = [
        letters[Math.floor(Math.random() * letters.length)],
        digits[Math.floor(Math.random() * digits.length)]
    ];
    for (let i = chars.length; i < 8; i++) {
        chars.push(all[Math.floor(Math.random() * all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    const pwd = chars.join('');
    document.getElementById('userPassword').value = pwd;
    const hint = document.getElementById('generatedPasswordHint');
    hint.textContent = `Yaratilgan parol: ${pwd}`;
    hint.classList.remove('hidden');
}

function openUserModal() {
    document.getElementById('userForm').reset();
    document.getElementById('userId').value = '';
    document.getElementById('userModalTitle').textContent = 'Talaba qo\'shish';
    document.getElementById('userFormError').classList.add('hidden');
    document.getElementById('generatedPasswordHint').classList.add('hidden');
    document.getElementById('userModal').classList.remove('hidden');
    populateSubjectsCheckboxes([]);
}

function closeUserModal() {
    document.getElementById('userModal').classList.add('hidden');
}

async function editUser(id) {
    const u = allUsers.find(x => x._id === id);
    if (!u) return;

    document.getElementById('userId').value       = u._id;
    document.getElementById('userUsername').value = u.username;
    document.getElementById('userPassword').value = '';
    document.getElementById('userModalTitle').textContent = 'Foydalanuvchini tahrirlash';
    document.getElementById('userFormError').classList.add('hidden');
    document.getElementById('generatedPasswordHint').classList.add('hidden');
    document.getElementById('userModal').classList.remove('hidden');
    await populateSubjectsCheckboxes(u.tests || [], u.className || '');
}

document.getElementById('userForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId  = document.getElementById('userId').value;
    const errEl   = document.getElementById('userFormError');
    const saveBtn = document.getElementById('userSaveBtn');

    errEl.classList.add('hidden');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saqlanmoqda...';

    const username = document.getElementById('userUsername').value.trim();
    const tests    = getCheckedSubjects();
    const pwd      = document.getElementById('userPassword').value;

    const userData = { tests, username };
    if (pwd) userData.password = pwd;

    try {
        const url    = userId ? `/users/${userId}` : '/users';
        const method = userId ? 'PUT' : 'POST';
        const res    = await apiFetch(url, { method, body: JSON.stringify(userData) });
        const data   = await res.json();

        if (!res.ok) throw new Error(data.error || 'Saqlashda xato');

        if (!userId && data.generatedPassword) {
            showToast(`Yaratildi! Login: ${data.user.username} | Parol: ${data.generatedPassword}`, 'success');
        } else {
            showToast(userId ? 'Foydalanuvchi yangilandi' : 'Foydalanuvchi qo\'shildi', 'success');
        }

        closeUserModal();
        loadUsers();
    } catch (err) {
        if (err.message !== 'Unauthorized') {
            errEl.textContent = err.message;
            errEl.classList.remove('hidden');
        }
    } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Saqlash';
    }
});

async function blockUser(id, name) {
    showConfirm(`${name}ni bloklashni xohlaysizmi?`, async () => {
        try {
            const res = await apiFetch(`/users/${id}/block`, {
                method: 'PUT',
                body: JSON.stringify({ reason: 'admin_blocked', description: 'Admin tomonidan bloklandi' })
            });
            if (!res.ok) throw new Error('Bloklashda xato');
            showToast('Foydalanuvchi bloklandi', 'warning');
            loadUsers();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

async function unblockUser(id, name) {
    showConfirm(`${name}ni blokdan chiqarishni xohlaysizmi?`, async () => {
        try {
            const res = await apiFetch(`/users/${id}/unblock`, { method: 'PUT' });
            if (!res.ok) throw new Error('Blokdan chiqarishda xato');
            showToast('Foydalanuvchi blokdan chiqarildi', 'success');
            loadUsers();
            loadBlockedUsers();
        } catch (err) {
            if (err.message !== 'Unauthorized') showToast(err.message, 'error');
        }
    });
}

async function deleteUserConfirm(id, name) {
    showConfirm(
        `"${name}" foydalanuvchisini o'chirishni xohlaysizmi? Barcha test natijalari va blok tarixi ham o'chib ketadi.`,
        async () => {
            try {
                const res  = await apiFetch(`/users/${id}`, { method: 'DELETE' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'O\'chirishda xato');

                const info = data.deleted
                    ? ` (${data.deleted.sessions} natija, ${data.deleted.logs} log o'chirildi)`
                    : '';
                showToast(`Foydalanuvchi o'chirildi${info}`, 'success');

                loadUsers();

                // Agar natijalar bo'limi ochiq bo'lsa yangilash
                const sec = document.getElementById('section-results');
                if (sec && !sec.classList.contains('hidden')) loadExamResults();
            } catch (err) {
                if (err.message !== 'Unauthorized') showToast(err.message, 'error');
            }
        }
    );
}

// ── Blocked Users ────────────────────────────────────────
async function loadBlockedUsers() {
    const tbody = document.getElementById('blockedTableBody');
    tbody.innerHTML = `<tr><td colspan="5" class="px-5 py-8 text-center text-slate-400 text-sm">
        <i class="fas fa-spinner fa-spin mr-2"></i>Yuklanmoqda...</td></tr>`;

    try {
        const res = await apiFetch('/users/blocked');
        allBlocked = await res.json();
        renderBlocked(allBlocked);
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Bloklangan foydalanuvchilarni yuklashda xato', 'error');
    }
}

const BLOCK_REASON_LABELS = {
    excessive_keys:   'Klaviatura — cheating',
    internet_lost:    'Internet uzildi',
    test_interrupted: 'Test to\'xtatildi',
    admin_blocked:    'Admin blokladi',
    websocket_lost:   'Aloqa uzildi',
    rate_limit_exceeded: 'Ko\'p so\'rov'
};

function renderBlocked(users) {
    const tbody = document.getElementById('blockedTableBody');
    if (users.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="px-5 py-8 text-center text-slate-400 text-sm">
            Bloklangan foydalanuvchilar yo'q</td></tr>`;
        return;
    }
    tbody.innerHTML = users.map(u => {
        const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ');
        const displayName = fullName || u.username;
        const reasonLabel = BLOCK_REASON_LABELS[u.blockReason] || escHtml(u.blockReason || 'Noma\'lum');
        const subjects = (u.completedSubjects || []);
        const subjectsHtml = subjects.length
            ? subjects.map(s => `<span class="inline-block px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-medium">${escHtml(s)}</span>`).join(' ')
            : '<span class="text-slate-400 text-xs">—</span>';

        return `
        <tr class="hover:bg-slate-50 transition">
            <td class="px-5 py-3.5">
                ${fullName
                    ? `<p class="text-sm font-semibold text-slate-800">${escHtml(fullName)}</p>
                       <p class="text-xs font-mono text-slate-400">${escHtml(u.username)}</p>`
                    : `<p class="text-sm font-mono text-slate-700">${escHtml(u.username)}</p>`
                }
            </td>
            <td class="px-5 py-3.5 text-sm text-slate-600 hidden sm:table-cell">
                ${escHtml(u.className || '—')}
            </td>
            <td class="px-5 py-3.5 hidden md:table-cell">
                <div class="flex flex-wrap gap-1">${subjectsHtml}</div>
            </td>
            <td class="px-5 py-3.5">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 bg-red-100 text-red-700 rounded-full text-xs font-semibold whitespace-nowrap">
                    <i class="fas fa-ban text-[9px]"></i>${reasonLabel}
                </span>
                ${u.blockDescription ? `<p class="text-xs text-slate-400 mt-0.5 max-w-[180px] truncate" title="${escHtml(u.blockDescription)}">${escHtml(u.blockDescription)}</p>` : ''}
            </td>
            <td class="px-5 py-3.5 text-xs text-slate-400 hidden lg:table-cell whitespace-nowrap">
                ${u.blockedAt ? new Date(u.blockedAt).toLocaleString('uz-UZ') : '—'}
            </td>
            <td class="px-5 py-3.5 text-right">
                <button onclick="unblockUser('${u._id}', '${escHtml(displayName)}')"
                    class="text-xs font-semibold text-emerald-700 bg-emerald-100 hover:bg-emerald-200 px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ml-auto whitespace-nowrap">
                    <i class="fas fa-unlock text-[10px]"></i>Blokdan chiqar
                </button>
            </td>
        </tr>`;
    }).join('');
}

function filterBlocked() {
    const q = document.getElementById('blockedSearch').value.toLowerCase();
    renderBlocked(allBlocked.filter(u =>
        `${u.firstName || ''} ${u.lastName || ''} ${u.username} ${u.blockReason || ''} ${u.className || ''} ${(u.completedSubjects || []).join(' ')}`
            .toLowerCase().includes(q)
    ));
}

// ── Reports ──────────────────────────────────────────────
let allReportRows = [];

async function loadReports() {
    const container = document.getElementById('reportsList');
    container.innerHTML = `<div class="bg-white rounded-[14px] border border-[#e7e7ea] text-center py-10">
        <i class="fas fa-spinner fa-spin text-[#2447d6] text-2xl"></i>
        <p class="text-[#6b6b76] text-sm mt-2">Yuklanmoqda...</p>
    </div>`;

    try {
        const res = await apiFetch('/users/results');
        if (!res.ok) throw new Error('Yuklab bo\'lmadi');
        allReportRows = await res.json();

        populateReportFilterOptions(allReportRows);
        renderFilteredReports();
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Hisobotlarni yuklashda xato', 'error');
        container.innerHTML = `<div class="bg-white rounded-[14px] border border-[#e7e7ea] text-center py-10 text-[#dc2626] text-sm">
            <i class="fas fa-exclamation-circle text-2xl mb-2 block"></i>
            Hisobotlarni yuklab bo'lmadi
        </div>`;
    }
}

const reportClassOf = r => (r.student?.className || '').trim() || 'Sinfsiz';

// Filtrlar zanjir bo'lib ishlaydi: oy -> shu oydagi sinflar -> shu sinfdagi fanlar
function populateReportFilterOptions(rows) {
    const monthEl   = document.getElementById('reportsMonthFilter');
    const classEl   = document.getElementById('reportsClassFilter');
    const subjectEl = document.getElementById('reportsSubjectFilter');

    const months = [...new Set(rows.map(r => r.examMonth).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    if (monthEl) {
        const prev = monthEl.value || 'all';
        monthEl.innerHTML = '<option value="all">Barcha oylar</option>' +
            months.map(m => `<option value="${escHtml(m)}">${escHtml(formatMonthLabel(m))} (${escHtml(m)})</option>`).join('');
        monthEl.value = months.includes(prev) ? prev : 'all';
    }
    const monthVal = monthEl?.value || 'all';
    const inMonth  = rows.filter(r => monthVal === 'all' || r.examMonth === monthVal);

    const classes = [...new Set(inMonth.map(reportClassOf))].sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
    if (classEl) {
        const prev = classEl.value || 'all';
        classEl.innerHTML = '<option value="all">Barcha sinflar</option>' +
            classes.map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('');
        classEl.value = classes.includes(prev) ? prev : 'all';
    }
    const classVal = classEl?.value || 'all';
    const inClass  = inMonth.filter(r => classVal === 'all' || reportClassOf(r) === classVal);

    const subjects = [...new Set(inClass.map(r => r.subject).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
    if (subjectEl) {
        const prev = subjectEl.value || 'all';
        subjectEl.innerHTML = '<option value="all">Barcha fanlar</option>' +
            subjects.map(x => `<option value="${escHtml(x)}">${escHtml(x)}</option>`).join('');
        subjectEl.value = subjects.includes(prev) ? prev : 'all';
    }
}

// Tanlangan sinf uchun o'quvchi x fan jadvali
function renderClassReportMatrix(className, monthVal, rows) {
    const subjects = [...new Set(rows.map(r => r.subject || '—'))].sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
    const students = new Map();
    for (const r of rows) {
        const uid = String(r.student?._id || r.student?.id || '__unknown__');
        if (!students.has(uid)) students.set(uid, { student: r.student || {}, bySubject: new Map() });
        const subj = r.subject || '—';
        // rows yangi natijadan eskisiga tartiblangan: birinchisi eng oxirgi urinish
        if (!students.get(uid).bySubject.has(subj)) students.get(uid).bySubject.set(subj, r);
    }
    const list = [...students.values()].map(g => {
        const results = [...g.bySubject.values()];
        const avg = Math.round(results.reduce((a, r) => a + (r.score || 0), 0) / results.length);
        const fullName = [g.student.lastName, g.student.firstName].filter(Boolean).join(' ') || g.student.username || '—';
        return { ...g, fullName, avg, passed: results.filter(r => r.passed).length, count: results.length };
    }).sort((a, b) => a.fullName.localeCompare(b.fullName, 'uz'));

    const subjAvg = subjects.map(sj => {
        const vals = list.map(g => g.bySubject.get(sj)).filter(Boolean);
        return vals.length ? Math.round(vals.reduce((a, r) => a + (r.score || 0), 0) / vals.length) : null;
    });
    const cell = r => r
        ? `<button type="button" data-sid="${escHtml(String(r.id || ''))}" onclick="viewSessionReport(this.dataset.sid)" title="${r.correctAnswers ?? 0}/${r.totalQuestions ?? 0} to'g'ri"
              class="inline-flex min-w-[52px] justify-center px-2 py-0.5 rounded-full text-xs font-mono font-bold ${r.passed ? 'bg-[#ecfdf3] text-[#15803d]' : 'bg-[#fef2f2] text-[#dc2626]'} hover:ring-2 hover:ring-[#2447d6]/30">${r.score ?? 0}%</button>`
        : '<span class="text-[#a1a1aa]">—</span>';
    const monthText = monthVal === 'all' ? 'Barcha oylar' : formatMonthLabel(monthVal);

    return `
    <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div class="px-5 py-3.5 border-b border-[#e7e7ea] flex items-center justify-between gap-3 flex-wrap">
            <h3 class="font-bold text-sm text-[#2b2d33] flex items-center gap-2">
                <i class="fas fa-table text-[#2447d6]"></i>${escHtml(className)} sinf hisoboti · ${escHtml(monthText)}
            </h3>
            <span class="text-xs text-[#6b6b76]">${list.length} nafar o'quvchi · ${subjects.length} ta fan · Ballni bosing — javoblar ochiladi</span>
        </div>
        <div class="overflow-x-auto">
            <table class="min-w-full">
                <thead>
                    <tr class="bg-[#f7f7f8] border-b border-[#e7e7ea]">
                        <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase w-10">№</th>
                        <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">O'quvchi</th>
                        ${subjects.map(sj => `<th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] whitespace-nowrap">${escHtml(sj)}</th>`).join('')}
                        <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'rtacha</th>
                        <th class="px-4 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'tdi</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-[#e7e7ea]">
                    ${list.map((g, i) => `
                    <tr class="hover:bg-[#f7f7f8]/70">
                        <td class="px-4 py-2.5 text-xs font-mono text-[#6b6b76]">${i + 1}</td>
                        <td class="px-4 py-2.5">
                            <p class="text-sm font-semibold text-[#2b2d33]">${escHtml(g.fullName)}</p>
                            <p class="text-[11px] font-mono text-[#6b6b76]">${escHtml(g.student.username || '')}</p>
                        </td>
                        ${subjects.map(sj => `<td class="px-3 py-2.5 text-center">${cell(g.bySubject.get(sj))}</td>`).join('')}
                        <td class="px-3 py-2.5 text-center text-sm font-mono font-bold ${g.avg >= 60 ? 'text-[#15803d]' : 'text-[#dc2626]'}">${g.avg}%</td>
                        <td class="px-4 py-2.5 text-center text-xs font-mono text-[#2b2d33]">${g.passed}/${g.count}</td>
                    </tr>`).join('')}
                </tbody>
                <tfoot>
                    <tr class="bg-[#f7f7f8] border-t border-[#e7e7ea]">
                        <td></td>
                        <td class="px-4 py-2.5 text-xs font-semibold text-[#2b2d33]">Fan bo'yicha o'rtacha</td>
                        ${subjAvg.map(v => `<td class="px-3 py-2.5 text-center text-xs font-mono font-bold ${v == null ? 'text-[#a1a1aa]' : v >= 60 ? 'text-[#15803d]' : 'text-[#dc2626]'}">${v == null ? '—' : v + '%'}</td>`).join('')}
                        <td colspan="2"></td>
                    </tr>
                </tfoot>
            </table>
        </div>
    </div>`;
}

function clearReportsFilters() {
    const m = document.getElementById('reportsMonthFilter');
    const c = document.getElementById('reportsClassFilter');
    const s = document.getElementById('reportsSubjectFilter');
    const q = document.getElementById('reportsSearch');
    if (m) m.value = 'all';
    if (c) c.value = 'all';
    if (s) s.value = 'all';
    if (q) q.value = '';
    renderFilteredReports();
}

function renderFilteredReports() {
    const container = document.getElementById('reportsList');
    if (!container) return;
    populateReportFilterOptions(allReportRows);

    const monthVal   = document.getElementById('reportsMonthFilter')?.value || 'all';
    const classVal   = document.getElementById('reportsClassFilter')?.value || 'all';
    const subjectVal = document.getElementById('reportsSubjectFilter')?.value || 'all';
    const searchVal  = (document.getElementById('reportsSearch')?.value || '').trim().toLowerCase();

    const rows = allReportRows.filter(r => {
        if (monthVal !== 'all' && r.examMonth !== monthVal) return false;
        const cls = (r.student?.className || '').trim() || 'Sinfsiz';
        if (classVal !== 'all' && cls !== classVal) return false;
        if (subjectVal !== 'all' && r.subject !== subjectVal) return false;
        if (searchVal) {
            const hay = `${r.student?.firstName || ''} ${r.student?.lastName || ''} ${r.student?.username || ''} ${cls} ${r.subject || ''}`.toLowerCase();
            if (!hay.includes(searchVal)) return false;
        }
        return true;
    });

    if (!rows.length) {
        container.innerHTML = `<div class="bg-white rounded-[14px] border border-[#e7e7ea] text-center py-14 text-[#6b6b76]">
            <i class="fas fa-chart-bar text-3xl mb-3 text-[#a1a1aa] block"></i>
            <p class="text-sm font-medium">Tanlangan filtr bo'yicha hisobotlar topilmadi</p>
        </div>`;
        return;
    }

    const total    = rows.length;
    const passedN  = rows.filter(r => r.passed).length;
    const failedN  = total - passedN;
    const passRate = Math.round((passedN / total) * 100);
    const avgScore = Math.round(rows.reduce((a, r) => a + (r.score || 0), 0) / total);
    const uniqueStudents = new Set(rows.map(r => String(r.student?._id || r.student?.id || ''))).size;

    // Per-subject breakdown
    const subjectMap = new Map();
    for (const r of rows) {
        const name = r.subject || '—';
        if (!subjectMap.has(name)) subjectMap.set(name, { name, total: 0, passed: 0, totalScore: 0 });
        const item = subjectMap.get(name);
        item.total++;
        if (r.passed) item.passed++;
        item.totalScore += r.score || 0;
    }
    const subjectRows = [...subjectMap.values()].map(s => ({
        ...s,
        failed: s.total - s.passed,
        avgScore: Math.round(s.totalScore / s.total),
        passRate: Math.round((s.passed / s.total) * 100)
    })).sort((a, b) => b.avgScore - a.avgScore || b.total - a.total);

    // Per-class breakdown
    const classMap = new Map();
    for (const r of rows) {
        const cls = (r.student?.className || '').trim() || 'Sinfsiz';
        const uid = String(r.student?._id || r.student?.id || '');
        if (!classMap.has(cls)) classMap.set(cls, { cls, total: 0, passed: 0, totalScore: 0, students: new Set() });
        const item = classMap.get(cls);
        item.total++;
        if (r.passed) item.passed++;
        item.totalScore += r.score || 0;
        if (uid) item.students.add(uid);
    }
    const classRows = [...classMap.values()].map(c => ({
        cls: c.cls,
        studentCount: c.students.size,
        total: c.total,
        passed: c.passed,
        avgScore: Math.round(c.totalScore / c.total),
        passRate: Math.round((c.passed / c.total) * 100)
    })).sort((a, b) => b.avgScore - a.avgScore || b.total - a.total);

    // Group by student
    const studentMap = new Map();
    for (const r of rows) {
        const uid = String(r.student?._id || r.student?.id || '__unknown__');
        if (!studentMap.has(uid)) studentMap.set(uid, { student: r.student || {}, sessions: [] });
        studentMap.get(uid).sessions.push(r);
    }
    const studentGroups = [...studentMap.entries()].map(([uid, g]) => {
        const fullName = [g.student.firstName, g.student.lastName].filter(Boolean).join(' ') || g.student.username || '—';
        const passedCount = g.sessions.filter(s => s.passed).length;
        const avg = Math.round(g.sessions.reduce((a, s) => a + (s.score || 0), 0) / g.sessions.length);
        return {
            uid,
            safeUid: 'rpt_' + uid.replace(/[^a-zA-Z0-9]/g, '_'),
            student: g.student,
            fullName,
            className: (g.student.className || '').trim() || 'Sinfsiz',
            sessions: g.sessions,
            passedCount,
            avgScore: avg
        };
    }).sort((a, b) => b.avgScore - a.avgScore || a.fullName.localeCompare(b.fullName, 'uz'));

    container.innerHTML = `
    <!-- KPI summary strip -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] p-4 flex items-center justify-between">
            <div>
                <p class="text-xs font-semibold text-[#6b6b76]">Jami topshirishlar</p>
                <p class="text-2xl font-bold text-[#2b2d33] mt-1 font-mono">${total}</p>
                <p class="text-[11px] text-[#6b6b76] mt-0.5">${uniqueStudents} nafar o'quvchi</p>
            </div>
            <div class="w-10 h-10 rounded-xl bg-[#e8edfd] text-[#2447d6] flex items-center justify-center"><i class="fas fa-file-lines"></i></div>
        </div>
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] p-4 flex items-center justify-between">
            <div>
                <p class="text-xs font-semibold text-[#6b6b76]">O'tganlar</p>
                <p class="text-2xl font-bold text-[#15803d] mt-1 font-mono">${passedN}</p>
                <p class="text-[11px] text-[#15803d] mt-0.5">${passRate}% muvaffaqiyat</p>
            </div>
            <div class="w-10 h-10 rounded-xl bg-[#ecfdf3] text-[#15803d] flex items-center justify-center"><i class="fas fa-circle-check"></i></div>
        </div>
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] p-4 flex items-center justify-between">
            <div>
                <p class="text-xs font-semibold text-[#6b6b76]">O'tmaganlar</p>
                <p class="text-2xl font-bold text-[#dc2626] mt-1 font-mono">${failedN}</p>
                <p class="text-[11px] text-[#6b6b76] mt-0.5">${100 - passRate}% ulush</p>
            </div>
            <div class="w-10 h-10 rounded-xl bg-[#fef2f2] text-[#dc2626] flex items-center justify-center"><i class="fas fa-circle-xmark"></i></div>
        </div>
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] p-4 flex items-center justify-between">
            <div>
                <p class="text-xs font-semibold text-[#6b6b76]">O'rtacha ball</p>
                <p class="text-2xl font-bold text-[#2b2d33] mt-1 font-mono">${avgScore}%</p>
                <p class="text-[11px] text-[#6b6b76] mt-0.5">${subjectRows.length} ta fan kesimida</p>
            </div>
            <div class="w-10 h-10 rounded-xl bg-[#f4f4f5] text-[#2b2d33] flex items-center justify-center"><i class="fas fa-chart-line"></i></div>
        </div>
    </div>

    ${classVal !== 'all' ? renderClassReportMatrix(classVal, monthVal, rows) : ''}

    <!-- Subject & Class side-by-side analytics -->
    <div class="grid grid-cols-1 ${classVal === 'all' ? 'xl:grid-cols-2' : ''} gap-5">
        <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
            <div class="px-5 py-3.5 border-b border-[#e7e7ea] flex items-center justify-between">
                <h3 class="font-bold text-sm text-[#2b2d33] flex items-center gap-2">
                    <i class="fas fa-book text-[#2447d6]"></i>Fanlar bo'yicha tahlil
                </h3>
                <span class="text-xs text-[#6b6b76]">${subjectRows.length} ta fan</span>
            </div>
            <div class="overflow-x-auto">
                <table class="min-w-full">
                    <thead>
                        <tr class="bg-[#f7f7f8] border-b border-[#e7e7ea]">
                            <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">Fan</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">Soni</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'tdi / Yiqildi</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'rtacha</th>
                            <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">O'tish %</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-[#e7e7ea]">
                        ${subjectRows.map(s => `
                        <tr class="hover:bg-[#f7f7f8]/70">
                            <td class="px-4 py-3 text-sm font-semibold text-[#2b2d33]">${escHtml(s.name)}</td>
                            <td class="px-3 py-3 text-center text-sm font-mono text-[#6b6b76]">${s.total}</td>
                            <td class="px-3 py-3 text-center text-xs font-mono">
                                <span class="text-[#15803d] font-bold">${s.passed}</span>
                                <span class="text-[#a1a1aa] mx-0.5">/</span>
                                <span class="text-[#dc2626] font-bold">${s.failed}</span>
                            </td>
                            <td class="px-3 py-3 text-center text-sm font-mono font-bold ${s.avgScore >= 60 ? 'text-[#15803d]' : 'text-[#dc2626]'}">${s.avgScore}%</td>
                            <td class="px-4 py-3">
                                <div class="flex items-center gap-2">
                                    <div class="flex-1 h-1.5 bg-[#e7e7ea] rounded-full overflow-hidden min-w-[60px]">
                                        <div class="h-full rounded-full ${s.passRate >= 60 ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${s.passRate}%"></div>
                                    </div>
                                    <span class="text-xs font-mono text-[#6b6b76] w-9 text-right">${s.passRate}%</span>
                                </div>
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </div>

        <div class="${classVal !== "all" ? "hidden " : ""}bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
            <div class="px-5 py-3.5 border-b border-[#e7e7ea] flex items-center justify-between">
                <h3 class="font-bold text-sm text-[#2b2d33] flex items-center gap-2">
                    <i class="fas fa-school text-[#2447d6]"></i>Sinflar bo'yicha tahlil
                </h3>
                <span class="text-xs text-[#6b6b76]">${classRows.length} ta sinf</span>
            </div>
            <div class="overflow-x-auto">
                <table class="min-w-full">
                    <thead>
                        <tr class="bg-[#f7f7f8] border-b border-[#e7e7ea]">
                            <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">Sinf</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'quvchi</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'tdi</th>
                            <th class="px-3 py-2.5 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'rtacha</th>
                            <th class="px-4 py-2.5 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">O'tish %</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-[#e7e7ea]">
                        ${classRows.map(c => `
                        <tr class="hover:bg-[#f7f7f8]/70">
                            <td class="px-4 py-3 text-sm font-semibold text-[#2b2d33]">${escHtml(c.cls)}</td>
                            <td class="px-3 py-3 text-center text-sm font-mono text-[#6b6b76]">${c.studentCount}</td>
                            <td class="px-3 py-3 text-center text-xs font-mono font-semibold text-[#2b2d33]">${c.passed}/${c.total}</td>
                            <td class="px-3 py-3 text-center text-sm font-mono font-bold ${c.avgScore >= 60 ? 'text-[#15803d]' : 'text-[#dc2626]'}">${c.avgScore}%</td>
                            <td class="px-4 py-3">
                                <div class="flex items-center gap-2">
                                    <div class="flex-1 h-1.5 bg-[#e7e7ea] rounded-full overflow-hidden min-w-[60px]">
                                        <div class="h-full rounded-full ${c.passRate >= 60 ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${c.passRate}%"></div>
                                    </div>
                                    <span class="text-xs font-mono text-[#6b6b76] w-9 text-right">${c.passRate}%</span>
                                </div>
                            </td>
                        </tr>`).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    </div>

    <!-- Students detailed report table with matching columns -->
    <div class="bg-white rounded-[14px] border border-[#e7e7ea] shadow-[0_1px_2px_rgba(24,24,27,0.04)] overflow-hidden">
        <div class="px-5 py-3.5 border-b border-[#e7e7ea] flex items-center justify-between">
            <h3 class="font-bold text-sm text-[#2b2d33] flex items-center gap-2">
                <i class="fas fa-user-graduate text-[#2447d6]"></i>O'quvchilar bo'yicha hisobot
            </h3>
            <span class="text-xs text-[#6b6b76]">${studentGroups.length} nafar o'quvchi · Fanlarni ochish uchun qatorni bosing</span>
        </div>
        <div class="overflow-x-auto">
            <table class="min-w-full">
                <thead>
                    <tr class="bg-[#f7f7f8] border-b border-[#e7e7ea]">
                        <th class="px-5 py-3 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">O'quvchi</th>
                        <th class="px-4 py-3 text-left text-[11px] font-semibold text-[#6b6b76] uppercase">Sinf</th>
                        <th class="px-4 py-3 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">Fanlar</th>
                        <th class="px-4 py-3 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">O'rtacha ball</th>
                        <th class="px-4 py-3 text-center text-[11px] font-semibold text-[#6b6b76] uppercase">Holat</th>
                        <th class="px-5 py-3 text-right text-[11px] font-semibold text-[#6b6b76] uppercase">Batafsil</th>
                    </tr>
                </thead>
                <tbody class="divide-y divide-[#e7e7ea]">
                    ${studentGroups.map(g => {
                        const allPassed = g.passedCount === g.sessions.length;
                        return `
                        <tr onclick="toggleReportDetails('${g.safeUid}')" class="hover:bg-[#f7f7f8] transition cursor-pointer select-none">
                            <td class="px-5 py-3.5">
                                <div class="flex items-center gap-2.5">
                                    <i id="rpt-chev-${g.safeUid}" class="fas fa-chevron-right text-[11px] text-[#a1a1aa] transition-transform duration-150"></i>
                                    <div>
                                        <p class="text-sm font-semibold text-[#2b2d33]">${escHtml(g.fullName)}</p>
                                        <p class="text-xs font-mono text-[#6b6b76]">${escHtml(g.student.username || '')}</p>
                                    </div>
                                </div>
                            </td>
                            <td class="px-4 py-3.5 text-sm text-[#6b6b76]">${escHtml(g.className)}</td>
                            <td class="px-4 py-3.5 text-center text-sm font-mono text-[#2b2d33]">${g.sessions.length} ta</td>
                            <td class="px-4 py-3.5 text-center">
                                <span class="text-sm font-mono font-bold ${g.avgScore >= 60 ? 'text-[#15803d]' : 'text-[#dc2626]'}">${g.avgScore}%</span>
                            </td>
                            <td class="px-4 py-3.5 text-center">
                                <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${allPassed ? 'bg-[#ecfdf3] text-[#15803d]' : 'bg-[#fffbeb] text-[#b45309]'}">
                                    ${g.passedCount}/${g.sessions.length} o'tdi
                                </span>
                            </td>
                            <td class="px-5 py-3.5 text-right">
                                <span class="text-xs font-semibold text-[#2447d6]">Ochish</span>
                            </td>
                        </tr>
                        <tr id="rpt-panel-${g.safeUid}" class="hidden bg-[#f7f7f8]">
                            <td colspan="6" class="px-6 py-3">
                                <div class="bg-white rounded-[10px] border border-[#e7e7ea] overflow-hidden">
                                    <table class="min-w-full">
                                        <thead>
                                            <tr class="bg-[#f7f7f8] border-b border-[#e7e7ea] text-[10px] font-semibold text-[#6b6b76] uppercase">
                                                <th class="px-4 py-2 text-left">Fan</th>
                                                <th class="px-3 py-2 text-left">Oy</th>
                                                <th class="px-3 py-2 text-center">Ball</th>
                                                <th class="px-3 py-2 text-center">To'g'ri</th>
                                                <th class="px-3 py-2 text-center">Natija</th>
                                                <th class="px-3 py-2 text-left hidden md:table-cell">Sana</th>
                                                <th class="px-4 py-2 text-right">Savollar</th>
                                            </tr>
                                        </thead>
                                        <tbody class="divide-y divide-[#e7e7ea]">
                                            ${g.sessions.map(s => {
                                                const dt = s.completedAt ? new Date(s.completedAt).toLocaleString('uz-UZ') : '—';
                                                return `
                                                <tr class="hover:bg-[#f7f7f8]/70">
                                                    <td class="px-4 py-2.5 text-xs font-semibold text-[#2b2d33]">${escHtml(s.subject || '—')}</td>
                                                    <td class="px-3 py-2.5 text-xs text-[#6b6b76]">${escHtml(s.examMonth ? formatMonthLabel(s.examMonth) : '—')}</td>
                                                    <td class="px-3 py-2.5 text-center text-xs font-mono font-bold ${s.passed ? 'text-[#15803d]' : 'text-[#dc2626]'}">${s.score ?? 0}%</td>
                                                    <td class="px-3 py-2.5 text-center text-xs font-mono text-[#6b6b76]">${s.correctAnswers ?? 0}/${s.totalQuestions ?? 0}</td>
                                                    <td class="px-3 py-2.5 text-center">
                                                        <span class="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${s.passed ? 'bg-[#ecfdf3] text-[#15803d]' : 'bg-[#fef2f2] text-[#dc2626]'}">
                                                            ${s.passed ? "O'tdi" : "O'tmadi"}
                                                        </span>
                                                    </td>
                                                    <td class="px-3 py-2.5 text-xs text-[#6b6b76] hidden md:table-cell">${escHtml(dt)}</td>
                                                    <td class="px-4 py-2.5 text-right">
                                                        <button type="button" data-sid="${escHtml(String(s.id || ''))}"
                                                            onclick="event.stopPropagation(); viewSessionReport(this.dataset.sid)"
                                                            class="text-xs font-semibold text-[#2447d6] bg-[#e8edfd] hover:bg-blue-100 px-2.5 py-1 rounded-[6px] transition">
                                                            Ko'rish
                                                        </button>
                                                    </td>
                                                </tr>`;
                                            }).join('')}
                                        </tbody>
                                    </table>
                                </div>
                            </td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        </div>
    </div>`;
}

function toggleReportDetails(safeUid) {
    const panel = document.getElementById(`rpt-panel-${safeUid}`);
    const chev  = document.getElementById(`rpt-chev-${safeUid}`);
    if (!panel) return;
    const isHidden = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !isHidden);
    if (chev) chev.style.transform = isHidden ? 'rotate(90deg)' : '';
}

async function viewUserHistory(userId) {
    try {
        const res      = await apiFetch(`/users/${userId}/history`);
        const sessions = await res.json();

        if (!sessions.length) {
            showToast('Bu foydalanuvchida test tarixi yo\'q', 'info');
            return;
        }

        const latest = sessions[0];
        const repRes = await apiFetch(`/users/reports/${latest._id}`);
        const report = await repRes.json();
        showReport(report);
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Test tarixini yuklashda xato', 'error');
    }
}

let currentReportData = null;

function showReport(report, onlyWrong = false) {
    currentReportData = report;
    const session = report.session;
    const pct     = session.score || 0;
    const passed  = typeof session.passed === 'boolean' ? session.passed : pct >= 60;
    const studentName = [session.student?.firstName, session.student?.lastName].filter(Boolean).join(' ') || session.student?.username || '—';
    const timeMin = session.timeUsed ? `${Math.floor(session.timeUsed / 60)} daq ${session.timeUsed % 60} son` : '—';
    const items = (report.detailedResults || []).map((r, i) => ({ ...r, num: i + 1 }));
    const visibleItems = onlyWrong ? items.filter(r => !r.isCorrect) : items;

    document.getElementById('reportContent').innerHTML = `
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
            <div class="bg-[#f7f7f8] border border-[#e7e7ea] rounded-[12px] p-3">
                <p class="text-[11px] font-semibold text-[#6b6b76] uppercase mb-1">Talaba</p>
                <p class="text-sm font-semibold text-[#2b2d33] truncate">${escHtml(studentName)}</p>
                <p class="text-xs text-[#6b6b76] font-mono">${escHtml(session.student?.className || '')} ${session.student?.username ? '· ' + escHtml(session.student.username) : ''}</p>
            </div>
            <div class="bg-[#f7f7f8] border border-[#e7e7ea] rounded-[12px] p-3">
                <p class="text-[11px] font-semibold text-[#6b6b76] uppercase mb-1">Fan</p>
                <p class="text-sm font-semibold text-[#2b2d33]">${escHtml(session.subject || '—')}</p>
                <p class="text-xs text-[#6b6b76] mt-0.5">Sarflangan: ${escHtml(timeMin)}</p>
            </div>
            <div class="border rounded-[12px] p-3 ${passed ? 'bg-[#ecfdf3] border-emerald-200/70' : 'bg-[#fef2f2] border-red-200/70'}">
                <p class="text-[11px] font-semibold text-[#6b6b76] uppercase mb-1">Ball</p>
                <p class="text-2xl font-bold font-mono ${passed ? 'text-[#15803d]' : 'text-[#dc2626]'}">${pct}%</p>
            </div>
            <div class="bg-[#f7f7f8] border border-[#e7e7ea] rounded-[12px] p-3">
                <p class="text-[11px] font-semibold text-[#6b6b76] uppercase mb-1">Natija</p>
                <p class="text-sm font-semibold text-[#15803d]">${session.correctAnswers || 0} to'g'ri</p>
                <p class="text-sm font-semibold text-[#dc2626]">${session.wrongAnswers || 0} noto'g'ri</p>
            </div>
        </div>
        <div class="flex items-center justify-between gap-2 mb-3">
            <h3 class="font-bold text-sm text-[#2b2d33]">Savollar bo'yicha tahlil (${visibleItems.length}/${items.length})</h3>
            <div class="inline-flex bg-[#f7f7f8] p-0.5 rounded-[8px] border border-[#e7e7ea]">
                <button type="button" onclick="showReport(currentReportData, false)"
                    class="px-2.5 py-1 rounded-[6px] text-xs font-semibold ${!onlyWrong ? 'bg-white text-[#2b2d33] shadow-sm' : 'text-[#6b6b76]'}">
                    Barchasi
                </button>
                <button type="button" onclick="showReport(currentReportData, true)"
                    class="px-2.5 py-1 rounded-[6px] text-xs font-semibold ${onlyWrong ? 'bg-white text-[#dc2626] shadow-sm' : 'text-[#6b6b76]'}">
                    Faqat xatolar
                </button>
            </div>
        </div>
        <div class="space-y-2.5">
            ${visibleItems.length ? visibleItems.map(r => `
                <div class="flex items-start gap-3 p-3.5 rounded-[12px] border ${r.isCorrect ? 'border-emerald-200/80 bg-[#ecfdf3]/50' : 'border-red-200/80 bg-[#fef2f2]/60'}">
                    <div class="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5
                        ${r.isCorrect ? 'bg-emerald-200 text-[#15803d]' : 'bg-red-200 text-[#dc2626]'}">
                        <i class="fas ${r.isCorrect ? 'fa-check' : 'fa-xmark'} text-xs"></i>
                    </div>
                    <div class="flex-1 min-w-0">
                        <p class="text-sm font-semibold text-[#2b2d33] mb-1">${r.num}-savol: ${escHtml(r.questionText || '')}</p>
                        <p class="text-xs ${r.isCorrect ? 'text-[#15803d]' : 'text-[#dc2626]'}">
                            Tanlangan javob: <span class="font-semibold">${escHtml(r.selectedOptionText || 'Javob berilmagan')}</span>
                        </p>
                        ${!r.isCorrect ? `<p class="text-xs text-[#15803d] mt-0.5">To'g'ri javob: <span class="font-semibold">${escHtml(r.correctOptionText || '')}</span></p>` : ''}
                    </div>
                </div>
            `).join('') : '<p class="text-center text-xs text-[#6b6b76] py-6">Xato javoblar yo\'q 🎉</p>'}
        </div>
    `;
    document.getElementById('reportModal').classList.remove('hidden');
}

function closeReportModal() {
    document.getElementById('reportModal').classList.add('hidden');
}

// ── Exam Results ─────────────────────────────────────────
async function loadExamResults(className, status, month) {
    const tbody = document.getElementById('resultsTableBody');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5" class="px-5 py-8 text-center text-slate-400 text-sm">
        <i class="fas fa-spinner fa-spin mr-2"></i>Yuklanmoqda...</td></tr>`;

    const cls = className ?? document.getElementById('resultsClassFilter')?.value.trim() ?? '';
    const st  = status  ?? document.getElementById('resultsStatusFilter')?.value ?? '';
    const mEl = document.getElementById('resultsMonthFilter');
    const mVal = month ?? mEl?.value ?? 'all';

    const params = new URLSearchParams();
    if (cls) params.set('className', cls);
    if (st)  params.set('status', st);
    if (mVal && mVal !== 'all') params.set('month', mVal);

    try {
        const res  = await apiFetch(`/users/results${params.toString() ? '?' + params : ''}`);
        allResults = await res.json();
        if (mEl && mEl.options.length <= 1 && (!mVal || mVal === 'all')) {
            const months = [...new Set(allResults.map(r => r.examMonth).filter(Boolean))].sort((a, b) => b.localeCompare(a));
            if (months.length) syncMonthSelects(months);
        }
        renderResults(allResults);

        // Clear badge once viewed
        const badge = document.getElementById('resultsBadge');
        if (badge) badge.classList.add('hidden');
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast('Natijalarni yuklashda xato', 'error');
    }
}

function applyResultsFilter() {
    const cls = document.getElementById('resultsClassFilter')?.value.trim();
    const st  = document.getElementById('resultsStatusFilter')?.value;
    const m   = document.getElementById('resultsMonthFilter')?.value || 'all';

    // Show active filter label
    const labelEl = document.getElementById('resultsFilterLabel');
    if (labelEl) {
        const parts = [];
        if (m && m !== 'all') parts.push(`Oy: ${formatMonthLabel(m)}`);
        if (cls) parts.push(`Sinf: "${cls}"`);
        if (st === 'passed') parts.push("O'tganlar");
        if (st === 'failed') parts.push("O'tmaganlar");
        if (parts.length) {
            labelEl.textContent = 'Filtr: ' + parts.join(', ');
            labelEl.classList.remove('hidden');
        } else {
            labelEl.classList.add('hidden');
        }
    }

    loadExamResults(cls, st, m);
}

function clearResultsFilter() {
    const clsEl = document.getElementById('resultsClassFilter');
    const stEl  = document.getElementById('resultsStatusFilter');
    const mEl   = document.getElementById('resultsMonthFilter');
    const labelEl = document.getElementById('resultsFilterLabel');
    if (clsEl)   clsEl.value = '';
    if (stEl)    stEl.value  = '';
    if (mEl)     mEl.value   = 'all';
    if (labelEl) labelEl.classList.add('hidden');
    loadExamResults('', '', 'all');
}

function renderResults(rows) {
    const tbody = document.getElementById('resultsTableBody');
    if (!tbody) return;

    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="px-5 py-8 text-center text-slate-400 text-sm">
            <i class="fas fa-inbox text-2xl mb-2 block text-slate-300"></i>Natijalar topilmadi</td></tr>`;
        return;
    }

    // ── Group by student ─────────────────────────────────────
    const grouped = new Map();
    rows.forEach(r => {
        const uid = r.student?._id || r.student?.id || '__unknown__';
        if (!grouped.has(uid)) grouped.set(uid, { student: r.student, sessions: [] });
        grouped.get(uid).sessions.push(r);
    });

    let html = '';
    grouped.forEach((g, uid) => {
        const student  = g.student || {};
        const sessions = g.sessions;
        const fullName = [student.firstName, student.lastName].filter(Boolean).join(' ') || student.username || '—';
        const passedN  = sessions.filter(s => s.passed).length;
        const totalN   = sessions.length;
        const avgScore = Math.round(sessions.reduce((a, s) => a + (s.score || 0), 0) / totalN);
        const latestDate = sessions[0]?.completedAt
            ? new Date(sessions[0].completedAt).toLocaleDateString('uz-UZ')
            : '—';
        const allPassed = passedN === totalN;
        const safeUid   = escHtml(uid);

        // ── Summary row ──────────────────────────────────────
        html += `
        <tr class="hover:bg-slate-50 transition cursor-pointer select-none"
            onclick="toggleStudentRows('${safeUid}')">
            <td class="px-5 py-3.5" colspan="5">
                <div class="flex items-center gap-3 flex-wrap">
                    <i id="chevron-${safeUid}"
                       class="fas fa-chevron-right text-xs text-slate-400 flex-shrink-0 transition-transform duration-150"></i>
                    <div class="flex-1 min-w-0">
                        <p class="text-sm font-semibold text-slate-800">${escHtml(fullName)}</p>
                        <p class="text-xs font-mono text-slate-400">${escHtml(student.username || '')}</p>
                    </div>
                    <span class="text-xs text-slate-500 hidden sm:block">${escHtml(student.className || '—')}</span>
                    <div class="flex items-center gap-3 ml-auto flex-shrink-0 text-xs">
                        <span class="text-slate-500">${totalN} ta fan</span>
                        <span class="font-semibold ${allPassed ? 'text-emerald-600' : 'text-amber-600'}">${passedN}/${totalN} o'tdi</span>
                        <span class="font-bold ${avgScore>=60 ? 'text-emerald-600' : 'text-red-500'}">~${avgScore}%</span>
                        <span class="text-slate-400 hidden lg:block">${latestDate}</span>
                    </div>
                </div>
            </td>
        </tr>`;

        // ── Per-subject detail rows (hidden by default) ──────
        sessions.forEach(s => {
            const date   = s.completedAt ? new Date(s.completedAt).toLocaleString('uz-UZ') : '—';
            const passed = s.passed;
            const score  = s.score ?? '?';
            const sid    = String(s.id || '');

            html += `
        <tr class="student-detail hidden bg-slate-50/60 border-t border-slate-100"
            id="detail-row-${safeUid}">
            <td class="pl-14 pr-5 py-2.5">
                <span class="text-sm font-medium text-blue-700">${escHtml(s.subject || '—')}</span>
                ${s.examMonth ? `<span class="ml-2 inline-block px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600 text-[10px] font-medium">${escHtml(formatMonthLabel(s.examMonth))} · #${s.examCycle || 1}</span>` : ''}
            </td>
            <td class="px-5 py-2.5 text-center">
                <span class="text-sm font-bold ${passed ? 'text-emerald-600' : 'text-red-500'}">${score}%</span>
                <span class="text-xs text-slate-400 block">${s.correctAnswers ?? 0}/${s.totalQuestions ?? 0}</span>
            </td>
            <td class="px-5 py-2.5 text-center">
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold
                    ${passed ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600'}">
                    <i class="fas ${passed ? 'fa-circle-check' : 'fa-circle-xmark'} text-[9px]"></i>
                    ${passed ? "O'tdi" : "O'tmadi"}
                </span>
            </td>
            <td class="px-5 py-2.5 text-xs text-slate-400 hidden lg:table-cell whitespace-nowrap">${escHtml(date)}</td>
            <td class="px-5 py-2.5 text-right">
                <div class="flex items-center justify-end gap-1.5">
                    <button data-sid="${sid}"
                        onclick="viewSessionReport(this.dataset.sid)" title="Batafsil"
                        class="w-7 h-7 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-magnifying-glass"></i>
                    </button>
                    <button data-sid="${sid}" data-name="${escHtml(fullName)}"
                        onclick="deleteResult(this.dataset.sid, this.dataset.name)" title="O'chirish"
                        class="w-7 h-7 rounded-lg bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center text-xs transition">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </td>
        </tr>`;
        });
    });

    tbody.innerHTML = html;
}

function toggleStudentRows(uid) {
    const rows    = document.querySelectorAll(`#detail-row-${uid}`);
    const chevron = document.getElementById(`chevron-${uid}`);
    if (!rows.length) return;
    const isHidden = rows[0].classList.contains('hidden');
    rows.forEach(r => r.classList.toggle('hidden', !isHidden));
    if (chevron) chevron.style.transform = isHidden ? 'rotate(90deg)' : '';
}

async function deleteResult(sessionId, studentName) {
    showConfirm(
        `${studentName} natijasini o'chirishni xohlaysizmi? O'chirilgandan so'ng talaba bu fandan qayta imtihon topshira oladi.`,
        async () => {
            try {
                const res = await apiFetch(`/users/results/${sessionId}`, { method: 'DELETE' });
                if (!res.ok) {
                    let msg = "O'chirishda xato";
                    try { const d = await res.json(); msg = d.error || msg; } catch (_) {}
                    throw new Error(msg);
                }
                showToast('Natija o\'chirildi. Talaba qayta topshira oladi.', 'success');
                loadExamResults();
                if (!document.getElementById('section-reports').classList.contains('hidden')) loadReports();
                if (typeof exportData !== 'undefined') exportData = null;
            } catch (err) {
                if (err.message !== 'Unauthorized') showToast(err.message, 'error');
            }
        }
    );
}

async function viewSessionReport(sessionId) {
    try {
        const res    = await apiFetch(`/users/reports/${sessionId}`);
        if (!res.ok) throw new Error('Hisobotni yuklab bo\'lmadi');
        const report = await res.json();
        showReport(report);
    } catch (err) {
        if (err.message !== 'Unauthorized') showToast(err.message || 'Xato', 'error');
    }
}

// ── Helpers ──────────────────────────────────────────────
function escHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function closeAdminProfile() {
    document.getElementById('admin-profile-menu').hidden = true;
    document.getElementById('admin-profile-toggle').setAttribute('aria-expanded', 'false');
}
document.getElementById('admin-profile-toggle').addEventListener('click', () => {
    const menu = document.getElementById('admin-profile-menu');
    menu.hidden = !menu.hidden;
    document.getElementById('admin-profile-toggle').setAttribute('aria-expanded', String(!menu.hidden));
});
document.addEventListener('click', e => {if (!e.target.closest('.admin-profile-area')) closeAdminProfile();});
document.addEventListener('keydown', e => {if(e.key==='Escape'){const wasOpen=!document.getElementById('admin-profile-menu').hidden;closeAdminProfile();if(wasOpen)document.getElementById('admin-profile-toggle').focus();}});
