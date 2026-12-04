const { app, BrowserWindow, globalShortcut, ipcMain } = require('electron');
const path = require('path');
const fs   = require('fs');
const { spawn } = require('child_process');
const readline = require('readline');
let guardProcess, guardReady, lastViolationAt = 0;
const VIOLATION_COOLDOWN_MS = 1000;

function reportViolation(reason) {
  if (!testActive || allowQuit) return;
  const now = Date.now();
  if (reason !== 'guard_stopped' && now - lastViolationAt < VIOLATION_COOLDOWN_MS) return;
  lastViolationAt = now;
  mainWindow?.webContents.send('exam-violation', reason);
}

function prepareGuard() {
  if (process.platform !== 'win32') return Promise.reject(new Error('Imtihon uchun Windows klientdan foydalaning.'));
  if (guardReady) return guardReady;
  guardReady = new Promise((resolve, reject) => {
    const script = IS_PROD ? path.join(process.resourcesPath, 'keyboard-guard.ps1') : path.join(__dirname, 'keyboard-guard.ps1');
    guardProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {windowsHide:true, stdio:['pipe','pipe','pipe']});
    const timer = setTimeout(() => { guardProcess?.kill(); reject(new Error('Klaviatura nazorati ishga tushmadi. Klientni qayta oching.')); }, 15000);
    readline.createInterface({input:guardProcess.stdout}).on('line', line => {
      if (line.trim() === 'ready') {clearTimeout(timer);resolve(true);}
      else if (['windows_key','forbidden_shortcut'].includes(line.trim())) reportViolation(line.trim());
    });
    guardProcess.stderr.on('data', () => {});
    guardProcess.on('error', () => {clearTimeout(timer);reject(new Error('Klaviatura nazoratini ishga tushirib bo‘lmadi.'));});
    guardProcess.on('exit', () => {clearTimeout(timer);guardReady=null;reportViolation('guard_stopped');reject(new Error('Klaviatura nazorati to‘xtadi.'));});
  });
  return guardReady;
}

let mainWindow = null;
let allowQuit  = false;
let testActive = false;

// ── Production flag ───────────────────────────────────────────────────────────
const IS_PROD = app.isPackaged;

// ── Config ────────────────────────────────────────────────────────────────────
// Packaged holatda config.json resources/ papkasidan o'qiladi (user tahrirlashi mumkin)
// Development holatda loyiha papkasidan o'qiladi
function readConfig() {
  const locations = IS_PROD
    ? [
        path.join(path.dirname(process.execPath), 'config.json'),
        path.join(process.resourcesPath, 'config.json')
      ]
    : [process.env.EXAM_CONFIG_PATH, path.join(__dirname, 'config.json')].filter(Boolean);

  for (const loc of locations) {
    try {
      const raw = fs.readFileSync(loc, 'utf8');
      return JSON.parse(raw);
    } catch (_) { /* keyingisini sinab ko'ramiz */ }
  }
  return { serverUrl: 'http://localhost:3000/api', wsUrl: 'ws://localhost:3000' };
}

// ── Window ────────────────────────────────────────────────────────────────────
function createWindow() {
  mainWindow = new BrowserWindow({
    fullscreen:      true,
    frame:           false,
    resizable:       false,
    skipTaskbar:     false,
    backgroundColor: '#070E1B',
    show:            false,
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      devTools:         !IS_PROD,   // production da DevTools o'chirilgan
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Show only when ready (prevents white flash)
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
    mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    mainWindow.setVisibleOnAllWorkspaces(true);
  });

  // ── Keyboard blocking (renderer level) ───────────────────────────────────
  mainWindow.webContents.on('before-input-event', (event, input) => {
    const { key, alt, control, meta, shift } = input;
    if (input.type === 'keyDown' && (meta || ['Meta','Super','OS'].includes(key) ||
        (alt && ['Tab','Escape','F4'].includes(key)) ||
        (control && (key === 'Escape' || (shift && ['i','j','c','o'].includes(key.toLowerCase())))) ||
        ['F12','F5','F11','PrintScreen'].includes(key))) reportViolation('forbidden_shortcut');

    if (meta)                            return event.preventDefault(); // Win key
    if (alt  && key === 'F4')            return event.preventDefault();
    if (alt  && key === 'Tab')           return event.preventDefault();
    if (alt  && key === 'Escape')        return event.preventDefault();
    if (control && key === 'Escape')     return event.preventDefault();
    if (key  === 'F12')                  return event.preventDefault();
    if (key  === 'F5')                   return event.preventDefault(); // Refresh
    if (key  === 'F11')                  return event.preventDefault(); // Fullscreen toggle

    // Block dangerous Ctrl combos
    if (control) {
      const blocked = ['d','D','w','W','t','T','n','N','r','R','l','L',
                       'p','P','u','U','s','S','h','H','j','J','k','K'];
      if (blocked.includes(key)) {reportViolation('forbidden_shortcut');return event.preventDefault();}
    }

    // Allow Ctrl+Shift+O (emergency) → handled by globalShortcut
    // Allow Ctrl+A/C/V/X/Z for input fields
  });

  // ── Prevent minimize (touchpad 3-finger swipe, Win+D, etc.) ─────────────
  mainWindow.on('minimize', () => {
    reportViolation('window_minimized');
    if (!allowQuit) {
      mainWindow.restore();
      mainWindow.focus();
    }
  });

  // ── Refocus on blur ───────────────────────────────────────────────────────
  mainWindow.on('blur', () => {
    reportViolation('focus_lost');
    if (!allowQuit && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.restore();
          mainWindow.focus();
        }
      }, 120);
    }
  });

  // ── Block close unless allowed ────────────────────────────────────────────
  mainWindow.on('close', (e) => {
    if (!allowQuit) {reportViolation('window_closed');e.preventDefault();}
  });
}

// ── App ready ─────────────────────────────────────────────────────────────────
app.whenReady().then(() => {
  // Emergency exit — MUST register before window creation
  const registered = globalShortcut.register('Control+Shift+O', () => {
    if (testActive) return;
    allowQuit = true;
    if (mainWindow) mainWindow.destroy();
    app.quit();
  });
  if (!registered) console.warn('[main] Could not register emergency shortcut');

  createWindow();
});

// ── App events ────────────────────────────────────────────────────────────────
app.on('will-quit', () => {globalShortcut.unregisterAll();guardProcess?.kill();});

app.on('window-all-closed', () => app.quit());

// ── IPC handlers ─────────────────────────────────────────────────────────────
ipcMain.handle('get-config', () => readConfig());

ipcMain.handle('prepare-guard', () => prepareGuard());
ipcMain.on('test-active', (_event, active) => {
  if (_event.sender !== mainWindow?.webContents) return;
  testActive = active === true;
  if (testActive) {lastViolationAt = 0;if (!mainWindow.isFocused()) reportViolation('focus_lost');}
});
ipcMain.on('force-quit', () => {
  if (testActive) return;
  allowQuit = true;
  app.quit();
});
