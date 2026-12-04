/* ═══════════════════════════════════════════════════════════════════════════
   EXAM CLIENT — Renderer process logic
   Screens: login → profile → subjects → test → results
═══════════════════════════════════════════════════════════════════════════ */

/* ── Global state ─────────────────────────────────────────────────────────── */
const S = {
  cfg:   { serverUrl: 'http://localhost:3000/api', wsUrl: 'ws://localhost:3000' },
  token: null,
  user:  null,

  subjects: [],

  test: {
    sessionId:     null,
    subjectId:     null,
    subjectName:   null,
    questions:     [],
    answers:       {},   // { questionIndex: selectedOptionIndex }
    currentIndex:  0,
    totalSeconds:  0,
    remainSeconds: 0,
    timerHandle:   null,
    heartbeatHandle: null,
  },

  ws: null,
};

/* ══════════════════════════════════════════════════════════════════════════
   UTILS
══════════════════════════════════════════════════════════════════════════ */
const $ = id => document.getElementById(id);

const SCREENS_WITH_TOGGLE = ['subjects', 'test', 'results'];

function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const el = $(`screen-${name}`);
  if (el) el.classList.add('active');

  // Show theme toggle only on dark screens
  const toggle = $('theme-toggle');
  if (toggle) {
    toggle.classList.toggle('hidden', !SCREENS_WITH_TOGGLE.includes(name));
  }
}

function setLoading(btn, loading) {
  const text   = btn.querySelector('.btn-text');
  const icon   = btn.querySelector('.btn-icon');
  const loader = btn.querySelector('.btn-loader');
  btn.disabled = loading;
  if (text)   text.classList.toggle('hidden', loading);
  if (icon)   icon.classList.toggle('hidden', loading);
  if (loader) loader.classList.toggle('hidden', !loading);
}

function showError(elId, msg) {
  const el = $(elId);
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
}
function hideError(elId) {
  const el = $(elId);
  if (el) el.classList.add('hidden');
}

function toast(msg, type = 'info') {
  const wrap = $('toast-wrap');
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  t.textContent = msg;
  wrap.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

function fmtTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

/* ══════════════════════════════════════════════════════════════════════════
   HTTP API helpers
══════════════════════════════════════════════════════════════════════════ */
async function api(method, path, body, token) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (body)  opts.body = JSON.stringify(body);

  const res  = await fetch(S.cfg.serverUrl + path, opts);
  const data = await res.json().catch(() => ({}));

  // Bloklangan foydalanuvchi → maxsus ishlov
  if (res.status === 403 && data.blockReason) {
    handleBlocked(data.blockReason, data.message);
    throw Object.assign(new Error('blocked'), { blocked: true, data });
  }

  if (!res.ok) throw Object.assign(new Error(data.message || data.error || 'Xato'), { data });
  return data;
}

const GET  = (path, token)       => api('GET',  path, null, token);
const POST = (path, body, token) => api('POST', path, body, token);
const PUT  = (path, body, token) => api('PUT',  path, body, token);

/* ══════════════════════════════════════════════════════════════════════════
   WEBSOCKET
══════════════════════════════════════════════════════════════════════════ */
function connectWS(userId) {
  if (S.ws) { try { S.ws.close(); } catch(_){} }

  try {
    S.ws = new WebSocket(S.cfg.wsUrl);
  } catch(e) {
    console.warn('[WS] connect error', e);
    return;
  }

  S.ws.addEventListener('open', () => {
    console.log('[WS] connected');
    S.ws.send(JSON.stringify({ type: 'auth', userId, token: S.token }));
  });

  S.ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'blocked') {
        handleBlocked(msg.reason, msg.message);
      }
    } catch(_) {}
  });

  S.ws.addEventListener('close', () => console.log('[WS] closed'));
  S.ws.addEventListener('error', e => console.warn('[WS] error', e));
}

function wsSend(obj) {
  if (S.ws && S.ws.readyState === WebSocket.OPEN) {
    S.ws.send(JSON.stringify(obj));
  }
}

const BLOCK_TITLES = {
  excessive_keys:    'Klaviatura cheating aniqlandi!',
  internet_lost:     'Internet uzildi',
  test_interrupted:  'Test to\'xtatildi',
  admin_blocked:     'Admin tomonidan bloklandi',
  websocket_lost:    'Aloqa uzildi',
};
const BLOCK_ICONS = {
  excessive_keys:    '⌨️',
  internet_lost:     '📡',
  test_interrupted:  '🛑',
  admin_blocked:     '🔒',
};

function handleBlocked(reason, message) {
  if (S.blocked) return;
  S.blocked = true;
  window.electronAPI?.setTestActive(false);
  clearTest();
  // Show full-screen blocked overlay
  const overlay    = $('blocked-overlay');
  const titleEl    = $('blocked-title');
  const msgEl      = $('blocked-msg');
  const iconEl     = $('blocked-icon');
  const countdownEl= $('blocked-countdown');

  if (overlay) {
    titleEl.textContent = BLOCK_TITLES[reason] || 'Bloklangiz';
    iconEl.textContent  = BLOCK_ICONS[reason]  || '🚫';
    msgEl.textContent   = message || 'Adminga murojaat qiling.';
    overlay.classList.remove('hidden');

    // Countdown 5 → 0
    let sec = 5;
    if (countdownEl) countdownEl.textContent = sec;
    const iv = setInterval(() => {
      sec--;
      if (countdownEl) countdownEl.textContent = Math.max(0, sec);
      if (sec <= 0) {
        clearInterval(iv);
        overlay.classList.add('hidden');
        S.token = null; S.user = null;
        showScreen('login');
      }
    }, 1000);
  } else {
    // Fallback
    toast(message || 'Siz bloklandingiz.', 'error');
    setTimeout(() => { S.token = null; S.user = null; showScreen('login'); }, 4000);
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   LOGIN SCREEN
══════════════════════════════════════════════════════════════════════════ */
function initLogin() {
  const btn = $('btn-login');
  const inp = $('inp-password');

  const doLogin = async () => {
    const username = $('inp-username').value.trim();
    const password = inp.value;
    if (!username || !password) {
      return showError('login-err', 'Login va parolni kiriting.');
    }
    hideError('login-err');
    setLoading(btn, true);

    try {
      const data = await POST('/auth/login', { username, password });

      if (data.blockReason) {
        showError('login-err', data.message || 'Siz bloklandingiz.');
        return;
      }

      S.blocked = false;
      S.token = data.token;
      S.user  = data.user;

      connectWS(S.user._id || S.user.id || username);

      const firstName = (S.user.firstName || '').trim();
      const lastName  = (S.user.lastName  || '').trim();

      if (!firstName || !lastName) {
        goToProfile();
      } else {
        goToSubjects();
      }
    } catch(e) {
      if (e.data && e.data.blockReason) {
        showError('login-err', e.data.message || 'Bloklandingiz.');
      } else {
        showError('login-err', e.message || 'Login yoki parol xato.');
      }
    } finally {
      setLoading(btn, false);
    }
  };

  btn.addEventListener('click', doLogin);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
  $('inp-username').addEventListener('keydown', e => { if (e.key === 'Enter') inp.focus(); });
}

/* ══════════════════════════════════════════════════════════════════════════
   PROFILE SCREEN
══════════════════════════════════════════════════════════════════════════ */
function goToProfile() {
  const display = $('profile-username-display');
  if (display && S.user) {
    display.textContent = S.user.username || '';
    display.classList.remove('hidden');
  }
  // Clear fields
  $('inp-firstname').value = S.user.firstName || '';
  $('inp-lastname').value  = S.user.lastName  || '';
  $('inp-class').value     = S.user.className || '';
  $('inp-class').readOnly = S.user.classLocked === true;
  $('inp-class').title = S.user.classLocked ? 'Sinf administrator tomonidan belgilangan' : '';
  hideError('profile-err');
  showScreen('profile');
}

function initProfile() {
  const btn = $('btn-profile-save');

  btn.addEventListener('click', async () => {
    const firstName = $('inp-firstname').value.trim();
    const lastName  = $('inp-lastname').value.trim();
    const className = $('inp-class').value.trim();

    if (!firstName || !lastName) {
      return showError('profile-err', 'Ism va familiyani kiriting.');
    }
    hideError('profile-err');
    setLoading(btn, true);

    try {
      const data = await PUT('/auth/profile', { firstName, lastName, className }, S.token);
      S.user = { ...S.user, ...data.user };
      goToSubjects();
    } catch(e) {
      showError('profile-err', e.message || 'Saqlashda xato yuz berdi.');
    } finally {
      setLoading(btn, false);
    }
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   SUBJECTS SCREEN
══════════════════════════════════════════════════════════════════════════ */
async function goToSubjects() {
  showScreen('subjects');

  // User chip
  if (S.user) {
    const fn   = S.user.firstName || '';
    const ln   = S.user.lastName  || '';
    const name = [fn, ln].filter(Boolean).join(' ') || S.user.username || '';
    $('user-chip-name').textContent = name;
  }

  // Clear grid
  const grid = $('subjects-grid');
  grid.innerHTML = `
    <div class="subjects-loading" id="subjects-loading">
      <div class="spinner"></div>
      <p>Fanlar yuklanmoqda...</p>
    </div>`;

  try {
    const subjects = await GET('/subjects', S.token);
    S.subjects = subjects;
    renderSubjects(subjects);
  } catch(e) {
    grid.innerHTML = `<div class="subjects-loading"><p style="color:var(--red)">
      Fanlarni yuklashda xato: ${e.message}
    </p></div>`;
  }
}

const ICON_COLORS = [
  { bg: 'rgba(59,130,246,0.22)',  fg: 'rgba(59,130,246,0.90)',  border: 'rgba(59,130,246,0.35)'  },
  { bg: 'rgba(139,92,246,0.22)', fg: 'rgba(139,92,246,0.90)',  border: 'rgba(139,92,246,0.35)'  },
  { bg: 'rgba(16,185,129,0.22)', fg: 'rgba(16,185,129,0.90)',  border: 'rgba(16,185,129,0.35)'  },
  { bg: 'rgba(245,158,11,0.22)', fg: 'rgba(245,158,11,0.90)',  border: 'rgba(245,158,11,0.35)'  },
  { bg: 'rgba(239,68,68,0.22)',  fg: 'rgba(239,68,68,0.90)',   border: 'rgba(239,68,68,0.35)'   },
  { bg: 'rgba(6,182,212,0.22)',  fg: 'rgba(6,182,212,0.90)',   border: 'rgba(6,182,212,0.35)'   },
  { bg: 'rgba(236,72,153,0.22)', fg: 'rgba(236,72,153,0.90)',  border: 'rgba(236,72,153,0.35)'  },
  { bg: 'rgba(234,88,12,0.22)',  fg: 'rgba(234,88,12,0.90)',   border: 'rgba(234,88,12,0.35)'   },
];

function colorForName(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = h * 31 + name.charCodeAt(i);
  return ICON_COLORS[Math.abs(h) % ICON_COLORS.length];
}

function renderSubjects(subjects) {
  const grid = $('subjects-grid');
  grid.innerHTML = '';

  if (!subjects.length) {
    grid.innerHTML = `<div class="subjects-loading">
      <p style="color:var(--text-2)">Sizga biriktirilgan fanlar topilmadi.</p>
    </div>`;
    return;
  }

  // Subtitle
  const completed = subjects.filter(s => s.isCompleted).length;
  const ended     = subjects.filter(s => !s.isCompleted && s.examStatus === 'ended').length;
  const remaining = subjects.length - completed - ended;
  let sub = '';
  const fn = (S.user.firstName || '').trim();
  if (fn) sub = `${fn}   ·   `;
  sub += remaining > 0
    ? `${subjects.length} ta fan  ·  ${completed} ta bajarildi${ended ? `  ·  ${ended} ta tugagan` : ''}`
    : `Barcha ${subjects.length} ta fan yakunlandi 🎉`;
  $('subjects-subtitle').textContent = sub;

  // "Finish exam" button — visible when no open uncompleted subjects remain
  const finishBtn = $('btn-finish-exam');
  if (finishBtn) {
    const allDone = subjects.length > 0 && remaining === 0;
    finishBtn.classList.toggle('hidden', !allDone);
  }

  subjects.forEach(subj => {
    const c       = colorForName(subj.name);
    const initial = subj.name.charAt(0).toUpperCase();
    const done    = subj.isCompleted;
    const isEnded = !done && subj.examStatus === 'ended';
    const score   = done && subj.completedData ? subj.completedData.score : null;
    const deadlineText = subj.examDeadline
      ? (() => {
          const d = new Date(subj.examDeadline);
          if (Number.isNaN(d.getTime())) return null;
          const date = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
          const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          return `${date} ${time}`;
        })()
      : null;

    const card = document.createElement('div');
    card.className = `subject-card${done ? ' completed' : isEnded ? ' ended' : ''}`;
    card.style.setProperty('--card-color', c.fg);

    const badge = done
      ? `<span class="card-badge badge-done">${score != null ? `✓  ${score}%` : '✓ Topshirildi'}</span>`
      : isEnded
        ? `<span class="card-badge badge-ended">⌛ Tugagan</span>`
        : `<span class="badge-arrow">›</span>`;

    const qCount = subj.questionCount > 0
      ? `<span class="card-stat">📋 ${subj.questionCount} savol</span>` : '';
    const deadlineChip = !done && deadlineText
      ? `<span class="card-stat">${isEnded ? `⌛ ${deadlineText}` : `📅 ${deadlineText} gacha`}</span>` : '';

    card.innerHTML = `
      <div class="card-top">
        <div class="card-icon"
             style="background:${c.bg};color:${c.fg};border:1.5px solid ${c.border};">
          ${initial}
        </div>
        <span class="card-name">${subj.name}</span>
        ${badge}
      </div>
      <div class="card-sep"></div>
      <div class="card-stats">
        ${qCount}
        <span class="card-stat">⏱ ${subj.totalTimeLimit} daqiqa</span>
        ${deadlineChip}
        ${done ? '<span class="card-done-hint" style="margin-left:auto">Topshirilgan</span>' : ''}
        ${isEnded ? '<span class="card-ended-hint" style="margin-left:auto">Muddati tugagan</span>' : ''}
      </div>`;

    if (!done && !isEnded) {
      card.addEventListener('click', () =>
        startTest(subj.id, subj.name, subj.totalTimeLimit, subj.stackId));
    } else if (isEnded) {
      card.addEventListener('click', () =>
        toast('Bu fan bo\'yicha imtihon muddati tugagan.', 'error'));
    }

    // Threshold chip
    const thr = subj.passingThreshold;
    if (thr && !done && !isEnded) {
      const thrEl   = document.createElement('span');
      thrEl.className = 'card-stat card-stat--pass';
      thrEl.textContent = thr.thresholdType === 'count'
        ? `✓ min ${thr.thresholdValue} ta`
        : `✓ min ${thr.thresholdValue}%`;
      card.querySelector('.card-stats')?.appendChild(thrEl);
    }

    grid.appendChild(card);
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   TEST SCREEN
══════════════════════════════════════════════════════════════════════════ */
async function startTest(subjectId, subjectName, timeLimitMin, stackId = null) {
  S.blocked = false;
  S.violationPending = false;
  showScreen('test');
  $('test-subject-name').textContent = subjectName;
  $('timer-value').textContent = fmtTime(timeLimitMin * 60);
  $('timer-value').className   = 'timer-value';
  $('options-list').innerHTML  = '';
  $('q-dots').innerHTML        = '';
  $('test-progress-fill').style.width = '0%';

  try {
    await window.electronAPI?.prepareGuard();
    const stackParam = stackId ? `&stackId=${encodeURIComponent(stackId)}` : '';
    const data = await GET(`/test/questions?subjectId=${subjectId}${stackParam}`, S.token);

    S.test.sessionId        = data.sessionId;
    S.test.subjectId        = subjectId;
    S.test.subjectName      = subjectName;
    S.test.questions        = data.questions || [];
    S.test.answers          = Object.fromEntries((data.answers || []).map(a => [
      a.questionIndex,
      a.textAnswer !== undefined && a.textAnswer !== null ? a.textAnswer : a.selectedOption
    ]));
    S.test.currentIndex     = 0;
    S.test.totalSeconds     = (data.totalTimeLimit || timeLimitMin) * 60;
    S.test.remainSeconds    = Math.max(0, Math.floor((data.remainingTime ?? (data.totalTimeLimit * 60000 - (Date.now()-data.startTime))) / 1000));
    S.test.deadline = Date.now() + S.test.remainSeconds * 1000;
    S.test.passingThreshold = data.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 };
    S.test.cheatingCount    = data.keyboardAttemptCount || 0;
    updateCheatingBadge(S.test.cheatingCount);

    if (!S.test.questions.length) {
      toast('Bu fanda savollar topilmadi.', 'error');
      goToSubjects();
      return;
    }

    window.electronAPI?.setTestActive(true);
    buildDots();
    renderQuestion(0);
    startTimer();
    startHeartbeat();

    // Track keypresses in test mode
    document.addEventListener('keydown', onTestKeyDown);

  } catch(e) {
    toast(e.message || 'Testni boshlashda xato.', 'error');
    showScreen('subjects');
  }
}

/* ── Question rendering ───────────────────────────────────────────────────── */
function renderQuestion(index) {
  closeImageViewer();
  const q   = S.test.questions[index];
  if (!q) return;
  S.test.currentIndex = index;

  const total = S.test.questions.length;

  // Labels
  $('question-num').textContent  = `${index + 1}-savol`;
  $('question-text').textContent = q.text || '';
  $('test-q-label').textContent  = `Savol ${index + 1} / ${total}`;
  $('test-progress-fill').style.width = `${((index + 1) / total) * 100}%`;

  // Image
  const imgWrap = $('question-img-wrap');
  const img     = $('question-img');
  if (q.imageBase64) {
    img.src = q.imageBase64.startsWith('data:') ? q.imageBase64 : `data:image/png;base64,${q.imageBase64}`;
    imgWrap.classList.remove('hidden');
  } else {
    imgWrap.classList.add('hidden');
    img.src = '';
  }

  // Options or Open Math Input
  const opts = $('options-list');
  opts.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];
  const isOpenQuestion = q.type === 'open';

  if (isOpenQuestion) {
    const savedVal = typeof S.test.answers[index] === 'string' ? S.test.answers[index] : '';
    const card = document.createElement('div');
    card.className = 'open-answer-card';
    card.innerHTML = `
      <div class="open-answer-head">
        <span class="open-answer-label">Javobingizni kiriting</span>
        <span class="open-answer-badge">Yopiq test</span>
      </div>
      <input type="text" id="open-answer-input" class="open-answer-input"
             placeholder="Masalan: 42, 1/2, 2x+4, √2..." autocomplete="off" spellcheck="false">
      <div class="open-answer-preview">
        <span>Kiritilgan: <strong id="open-answer-preview-text">—</strong></span>
        <span>Klaviatura yoki pastdagi kalkulyatordan foydalaning</span>
      </div>`;
    opts.appendChild(card);

    const inp = $('open-answer-input');
    inp.value = savedVal;
    updateOpenAnswerPreview(savedVal);
    inp.addEventListener('input', () => setOpenAnswer(index, inp.value));
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const totalQ = S.test.questions.length;
        if (S.test.currentIndex < totalQ - 1) renderQuestion(S.test.currentIndex + 1);
      }
    });
    setTimeout(() => inp.focus(), 40);
    setMathKeypadVisible(true, true);
  } else {
    setMathKeypadVisible(false, false);
    (q.options || []).forEach((text, i) => {
      const btn = document.createElement('button');
      btn.className = 'option-btn';
      btn.style.animationDelay = `${i * 55}ms`;
      if (S.test.answers[index] === i) btn.classList.add('selected');

      btn.innerHTML = `
        <span class="opt-letter">${letters[i]}</span>
        <span class="opt-text"></span>`;

      btn.querySelector('.opt-text').textContent = text;
      btn.addEventListener('click', () => selectAnswer(index, i));
      opts.appendChild(btn);
    });
  }

  // Nav buttons
  $('btn-prev').disabled = index === 0;
  $('btn-next').disabled = index === total - 1;

  // Update dots
  updateDots(index);
}

function formatOpenPreview(val) {
  if (!val || !val.trim()) return '—';
  return val
    .replace(/\^2\b/g, '²')
    .replace(/\^3\b/g, '³')
    .replace(/\*/g, '×')
    .replace(/pi\b/gi, 'π')
    .replace(/sqrt\(/gi, '√(');
}

function updateOpenAnswerPreview(val) {
  const el = $('open-answer-preview-text');
  if (el) el.textContent = formatOpenPreview(val);
}

function setOpenAnswer(qIndex, val) {
  const str = String(val ?? '');
  if (str.trim() === '') delete S.test.answers[qIndex];
  else S.test.answers[qIndex] = str;
  updateOpenAnswerPreview(str);
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 300);
  updateDots(S.test.currentIndex);
}

function setMathKeypadVisible(show, openDrawer = true) {
  const wrap = $('math-keypad-wrap');
  const drawer = $('math-keypad-drawer');
  const caret = $('math-keypad-caret');
  const toggle = $('math-keypad-toggle');
  if (!wrap) return;
  wrap.classList.toggle('hidden', !show);
  if (!show) {
    $('math-functions-popover')?.classList.add('hidden');
    return;
  }
  if (drawer) drawer.classList.toggle('collapsed', !openDrawer);
  if (caret) caret.textContent = openDrawer ? '▾' : '▴';
  if (toggle) toggle.setAttribute('aria-expanded', String(openDrawer));
}

function insertIntoOpenInput(text) {
  const inp = $('open-answer-input');
  if (!inp) return;
  const start = inp.selectionStart ?? inp.value.length;
  const end   = inp.selectionEnd ?? inp.value.length;
  inp.value = inp.value.slice(0, start) + text + inp.value.slice(end);
  const nextPos = start + text.length;
  inp.focus();
  inp.setSelectionRange(nextPos, nextPos);
  setOpenAnswer(S.test.currentIndex, inp.value);
}

function handleKeypadAction(action) {
  const inp = $('open-answer-input');
  if (!inp) return;
  const start = inp.selectionStart ?? inp.value.length;
  const end   = inp.selectionEnd ?? inp.value.length;
  if (action === 'left') {
    const pos = Math.max(0, start - 1);
    inp.focus(); inp.setSelectionRange(pos, pos);
  } else if (action === 'right') {
    const pos = Math.min(inp.value.length, end + 1);
    inp.focus(); inp.setSelectionRange(pos, pos);
  } else if (action === 'backspace') {
    if (start !== end) {
      inp.value = inp.value.slice(0, start) + inp.value.slice(end);
      inp.focus(); inp.setSelectionRange(start, start);
    } else if (start > 0) {
      inp.value = inp.value.slice(0, start - 1) + inp.value.slice(start);
      inp.focus(); inp.setSelectionRange(start - 1, start - 1);
    }
    setOpenAnswer(S.test.currentIndex, inp.value);
  } else if (action === 'enter') {
    const totalQ = S.test.questions.length;
    if (S.test.currentIndex < totalQ - 1) renderQuestion(S.test.currentIndex + 1);
    else setMathKeypadVisible(true, false);
  }
}

function initMathKeypad() {
  const wrap = $('math-keypad-wrap');
  if (!wrap) return;

  $('math-keypad-toggle')?.addEventListener('click', () => {
    const drawer = $('math-keypad-drawer');
    const isCollapsed = drawer?.classList.contains('collapsed');
    setMathKeypadVisible(true, isCollapsed);
    if (isCollapsed) $('open-answer-input')?.focus();
  });

  $('mk-fn-toggle')?.addEventListener('click', () => {
    $('math-functions-popover')?.classList.toggle('hidden');
  });

  $('mk-abc-btn')?.addEventListener('click', () => {
    $('math-keypad-main')?.classList.add('hidden');
    $('math-alpha-grid')?.classList.remove('hidden');
    $('math-functions-popover')?.classList.add('hidden');
  });

  $('mk-123-btn')?.addEventListener('click', () => {
    $('math-alpha-grid')?.classList.add('hidden');
    $('math-keypad-main')?.classList.remove('hidden');
  });

  wrap.addEventListener('mousedown', e => {
    if (e.target.closest('.mk-btn')) e.preventDefault();
  });

  wrap.addEventListener('click', e => {
    const btn = e.target.closest('.mk-btn');
    if (!btn) return;
    if (btn.dataset.insert !== undefined) {
      insertIntoOpenInput(btn.dataset.insert);
      $('math-functions-popover')?.classList.add('hidden');
    } else if (btn.dataset.action) {
      handleKeypadAction(btn.dataset.action);
    }
  });
}

function selectAnswer(qIndex, optIndex) {
  S.test.answers[qIndex] = optIndex;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 300);

  // Reflect visually
  document.querySelectorAll('.option-btn').forEach((btn, i) => {
    btn.classList.toggle('selected', i === optIndex);
    const letter = btn.querySelector('.opt-letter');
    if (letter) {
      letter.style.background    = i === optIndex ? '' : '';
    }
  });

  updateDots(S.test.currentIndex);

}

/* Numbered question navigation */
function buildDots() {
  const wrap = $('q-dots');
  wrap.replaceChildren();
  S.test.questions.forEach((_, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'question-step';
    button.dataset.idx = i;
    button.textContent = i + 1;
    button.addEventListener('click', () => renderQuestion(i));
    wrap.appendChild(button);
  });
}

function isQuestionAnswered(idx) {
  const val = S.test.answers[idx];
  const q = S.test.questions[idx];
  if (q?.type === 'open') return typeof val === 'string' && val.trim().length > 0;
  return val != null;
}

function updateDots(currentIndex) {
  let answered = 0;
  document.querySelectorAll('.question-step').forEach(button => {
    const i = Number(button.dataset.idx);
    const done = isQuestionAnswered(i);
    if (done) answered++;
    button.classList.toggle('answered', done);
    button.classList.toggle('current', i === currentIndex);
    button.setAttribute('aria-label', `${i + 1}-savol, ${done ? 'javob berilgan' : 'javob berilmagan'}`);
    if (i === currentIndex) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  $('question-summary').textContent = `Javob berildi: ${answered} / ${S.test.questions.length} · Qoldi: ${S.test.questions.length - answered}`;
  const current = $('q-dots').querySelector('.current');
  if (current) current.scrollIntoView({block: 'nearest', inline: 'nearest'});
}

/* ── Timer ────────────────────────────────────────────────────────────────── */
function startTimer() {
  clearInterval(S.test.timerHandle);
  const timerEl = $('timer-value');
  timerEl.className = 'timer-value';

  S.test.timerHandle = setInterval(() => {
    S.test.remainSeconds = Math.max(0, Math.ceil((S.test.deadline-Date.now())/1000));

    timerEl.textContent = fmtTime(Math.max(0, S.test.remainSeconds));

    if (S.test.remainSeconds <= 300 && S.test.remainSeconds > 60) {
      timerEl.className = 'timer-value warning';
    } else if (S.test.remainSeconds <= 60) {
      timerEl.className = 'timer-value danger';
    }

    if (S.test.remainSeconds <= 0) {
      clearInterval(S.test.timerHandle);
      submitTest('timeout');
    }
  }, 1000);
}

/* ── Heartbeat ────────────────────────────────────────────────────────────── */
let draftBusy = false;
let draftTimer;
let savedDraft = '';
function buildAnswersPayload() {
  return Object.entries(S.test.answers).reduce((list, [qIdx, val]) => {
    const idx = Number(qIdx);
    const q = S.test.questions[idx];
    if (!q) return list;
    if (q.type === 'open') {
      const text = String(val ?? '').trim();
      if (text) list.push({ questionIndex: idx, textAnswer: text });
    } else if (Number.isInteger(val)) {
      list.push({ questionIndex: idx, selectedOption: val });
    }
    return list;
  }, []);
}

async function saveDraft() {
  const answers = buildAnswersPayload();
  const serialized = JSON.stringify(answers);
  if (draftBusy || serialized === savedDraft) return;
  draftBusy = true;
  try { await POST('/test/answers', {sessionId:S.test.sessionId, answers}, S.token); savedDraft = serialized; }
  catch (_) { /* Keep answers and retry next tick. */ }
  finally { draftBusy = false; }
}
function startHeartbeat() {
  clearInterval(S.test.heartbeatHandle);
  savedDraft = '';
  S.test.heartbeatHandle = setInterval(() => {
    wsSend({type:'heartbeat'});
    saveDraft();
  }, 5000);
}
function onTestKeyDown(e) {
  if (!e.repeat && (e.altKey || e.metaKey || (e.ctrlKey && !['a','c','v','x','z'].includes(e.key.toLowerCase())))) wsSend({type:'keypress'});
}

/* ── Cleanup ──────────────────────────────────────────────────────────────── */
function clearTest() {
  closeImageViewer();
  setMathKeypadVisible(false, false);
  clearInterval(S.test.timerHandle);
  clearInterval(S.test.heartbeatHandle);
  document.removeEventListener('keydown', onTestKeyDown);
}

/* ── Submit ───────────────────────────────────────────────────────────────── */
function trySubmitTest() {
  const answered  = buildAnswersPayload().length;
  const total     = S.test.questions.length;
  const remaining = total - answered;

  if (remaining > 0) {
    $('confirm-modal-body').textContent =
      `${remaining} ta savolga javob berilmadi. Shunga qaramasdan topshirmoqchimisiz?`;
    $('confirm-modal').classList.remove('hidden');
  } else {
    submitTest('manual');
  }
}

async function submitTest(reason = 'manual') {
  if (S.test.submitting || S.violationPending || S.blocked) return;
  S.test.submitting = true;
  clearTest();

  const answers = buildAnswersPayload();

  try {
    const data = await POST('/test/submit',
      { sessionId: S.test.sessionId, answers }, S.token);
    showResults(data);
  } catch(e) {
    toast(e.message || 'Topshirishda xato.', 'error');
    toast('Natija tasdiqlanmadi. Javoblar saqlanib turibdi; qayta topshiring.', 'error');
    if (!S.blocked && !S.violationPending) {startTimer();startHeartbeat();}
  } finally {
    S.test.submitting = false;
  }
}

/* ── Nav buttons ──────────────────────────────────────────────────────────── */
function initTestNav() {
  $('btn-prev').addEventListener('click', () => {
    if (S.test.currentIndex > 0) renderQuestion(S.test.currentIndex - 1);
  });
  $('btn-next').addEventListener('click', () => {
    const total = S.test.questions.length;
    if (S.test.currentIndex < total - 1) renderQuestion(S.test.currentIndex + 1);
  });
  $('btn-submit-test').addEventListener('click', trySubmitTest);

  // Confirm modal
  $('btn-confirm-cancel').addEventListener('click', () =>
    $('confirm-modal').classList.add('hidden'));
  $('btn-confirm-ok').addEventListener('click', () => {
    $('confirm-modal').classList.add('hidden');
    submitTest('manual');
  });

  // Cheating warning modal
  $('btn-cheating-ok')?.addEventListener('click', () =>
    $('cheating-modal')?.classList.add('hidden'));
}

/* ══════════════════════════════════════════════════════════════════════════
   RESULTS SCREEN
══════════════════════════════════════════════════════════════════════════ */
function showResults(data) {
  const completed = S.subjects.find(s => s.id === S.test.subjectId);
  if (completed) completed.isCompleted = true;
  window.electronAPI?.setTestActive(false);
  showScreen('results');

  const score   = data.score         || 0;
  const correct = data.correctAnswers || 0;
  const wrong   = data.wrongAnswers   || 0;
  const timeSec = data.timeUsed       || 0;

  $('score-pct').textContent    = `${score}%`;
  $('stat-correct').textContent = correct;
  $('stat-wrong').textContent   = wrong;
  $('stat-time').textContent    = Math.round(timeSec / 60);

  // Use threshold from server response (or fall back to test session threshold)
  const thr    = data.passingThreshold || S.test?.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 };
  const passed = data.passed !== undefined
    ? data.passed
    : (thr.thresholdType === 'count'
        ? correct >= thr.thresholdValue
        : score   >= thr.thresholdValue);

  // Threshold label shown under result
  const thrLabel = thr.thresholdType === 'count'
    ? `O'tish uchun: ${thr.thresholdValue} ta to'g'ri javob`
    : `O'tish uchun: ${thr.thresholdValue}% dan yuqori ball`;

  $('results-title').textContent = passed ? 'Muvaffaqiyatli! 🎉' : 'O\'tilmadi';
  $('results-sub').textContent   = passed
    ? `${score}% ball to'pladingiz — zo'r natija!`
    : `${score}% — ${thrLabel}.`;

  // Animate ring
  const circumference = 326.73;
  const fill = $('ring-fill');
  fill.style.strokeDashoffset = circumference; // reset
  fill.style.stroke = passed ? '#10B981' : '#EF4444';

  requestAnimationFrame(() => {
    setTimeout(() => {
      fill.style.strokeDashoffset = circumference * (1 - score / 100);
    }, 100);
  });
}

function initResults() {
  $('btn-next-subject').addEventListener('click', goToSubjects);
}

function initFinishExam() {
  const btn = $('btn-finish-exam');
  if (!btn) return;
  btn.addEventListener('click', () => {
    // Logout student — clear state, go to login
    if (S.ws) { try { S.ws.close(); } catch(_) {} S.ws = null; }
    S.token = null;
    S.user  = null;
    S.subjects = [];
    showScreen('login');
    // Clear inputs
    const u = $('inp-username'); if (u) u.value = '';
    const p = $('inp-password'); if (p) p.value = '';
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   THEME (kun/tun rejimi)
══════════════════════════════════════════════════════════════════════════ */
function initTheme() {
  const saved  = localStorage.getItem('examTheme') || 'dark';
  if (saved === 'light') document.body.classList.add('light-mode');

  const btn = $('theme-toggle');
  if (btn) {
    btn.addEventListener('click', () => {
      const isLight = document.body.classList.toggle('light-mode');
      localStorage.setItem('examTheme', isLight ? 'light' : 'dark');
    });
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   BOOT
══════════════════════════════════════════════════════════════════════════ */
async function boot() {
  // Load config from Electron (or defaults)
  if (window.electronAPI) {
    try {
      const cfg = await window.electronAPI.getConfig();
      if (cfg) Object.assign(S.cfg, cfg);
    } catch(_) {}
  }

  // Init theme toggle
  initTheme();

  // Init all screens
  initLogin();
  initProfile();
  initTestNav();
  initMathKeypad();
  initImageViewer();
  initResults();
  initFinishExam();

  // Show login
  showScreen('login');
}

document.addEventListener('DOMContentLoaded', boot);

let imageZoom = 1, imageFitWidth = 0;
function closeImageViewer() {
  const dialog = $('image-viewer');
  if (dialog?.open) dialog.close();
}
function updateImageZoom() {
  $('image-viewer-image').style.width = Math.round(imageFitWidth * imageZoom) + 'px';
  $('image-zoom-reset').textContent = Math.round(imageZoom * 100) + '%';
  $('image-zoom-out').disabled = imageZoom <= 1;
  $('image-zoom-in').disabled = imageZoom >= 4;
}
function initImageViewer() {
  const dialog = $('image-viewer'), image = $('image-viewer-image'), stage = $('image-viewer-stage');
  function fitImage() {
    const source = $('question-img');
    if (!dialog.open || !source.naturalWidth) return;
    imageFitWidth = Math.min(stage.clientWidth - 36, (stage.clientHeight - 36) * source.naturalWidth / source.naturalHeight, source.naturalWidth);
    imageZoom = 1; updateImageZoom();stage.scrollTop = 0;stage.scrollLeft = 0;
  }
  $('open-question-image').addEventListener('click', () => {
    const source = $('question-img');
    if (!source.getAttribute('src') || !source.naturalWidth) return;
    image.src = source.src; dialog.showModal(); fitImage();$('image-viewer-close').focus();
  });
  $('image-zoom-in').onclick = () => {imageZoom = Math.min(4, imageZoom + .5);updateImageZoom();};
  $('image-zoom-out').onclick = () => {imageZoom = Math.max(1, imageZoom - .5);updateImageZoom();};
  $('image-zoom-reset').onclick = fitImage;
  $('image-viewer-close').onclick = closeImageViewer;
  dialog.addEventListener('click', e => {if(e.target === dialog)closeImageViewer();});
  dialog.addEventListener('close', () => image.removeAttribute('src'));
  window.addEventListener('resize', fitImage);
}


function genViolationEventId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

function updateCheatingBadge(count) {
  const badge = $('cheating-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = `⚠️ Cheating ${count}/3`;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function showCheatingWarningModal(count) {
  updateCheatingBadge(count);
  const modal = $('cheating-modal');
  const pill  = $('cheating-modal-pill');
  const title = $('cheating-modal-title');
  const body  = $('cheating-modal-body');
  if (pill)  pill.textContent  = `Cheating ${count}/3`;
  if (title) title.textContent = `Cheating ${count}/3 — Ogohlantirish!`;
  if (body) {
    body.textContent = count === 1
      ? 'Siz 1-chi klaviatura cheating oldingiz. 3 marta takrorlansa imtihondan bloklanasiz!'
      : `Siz ${count}-chi klaviatura cheating oldingiz. Yana 1 marta takrorlansa imtihondan bloklanasiz!`;
  }
  if (modal) modal.classList.remove('hidden');
}

// Report violation to server; warn 1/3 and 2/3 via pop-up, block on 3/3 (or fatal guard_stopped).
window.electronAPI?.onViolation(async reason => {
  if (S.violationPending || S.blocked || !S.test.sessionId || !S.token) return;
  S.violationPending = true;
  const token = S.token, sessionId = S.test.sessionId, eventId = genViolationEventId();
  try {
    const res = await POST('/test/violation', {sessionId, reason, eventId}, token);
    if (S.token !== token) return;
    if (res && res.blocked === false && (res.count || 0) < 3) {
      S.test.cheatingCount = res.count;
      showCheatingWarningModal(res.count);
      return;
    }
    $('cheating-modal')?.classList.add('hidden');
    handleBlocked('excessive_keys', '3 marta klaviatura cheating qilganingiz uchun bloklandingiz. Adminga murojaat qiling.');
  } catch (error) {
    if (error.blocked) return;
    if (error.data?.blocked) {
      $('cheating-modal')?.classList.add('hidden');
      handleBlocked('excessive_keys', error.message || 'Bloklandingiz.');
    } else {
      toast(error.message || 'Qoidabuzarlikni yuborishda aloqa xatosi.', 'error');
    }
  } finally {
    S.violationPending = false;
  }
});
