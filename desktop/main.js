// NEXUS desktop app: the NEXUS website in its own window. Everything NEXUS saves for offline use
// (library, Wikipedia knowledge, local AI model, answers, voice recordings) is kept in the app's
// own storage, so it keeps working without internet after the first online start.
const { app, BrowserWindow, shell, session, Menu } = require('electron');
const path = require('path');

const NEXUS_URL = 'https://nexus-search-six.vercel.app/';
const NEXUS_ORIGIN = new URL(NEXUS_URL).origin;

// The AI that runs on this computer needs WebGPU.
app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.commandLine.appendSwitch('enable-features', 'Vulkan,WebGPU');

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 600,
    title: 'NEXUS',
    backgroundColor: '#05070b',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });

  // Offline at the very first start (nothing saved yet): a friendly page instead of an error.
  win.webContents.on('did-fail-load', (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 /* aborted */) win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: url || NEXUS_URL } });
  });

  // Links to other websites open in the normal browser; NEXUS stays in this window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(NEXUS_ORIGIN)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(NEXUS_ORIGIN) && !url.startsWith('file:')) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });

  void win.loadURL(NEXUS_URL);
  win.on('closed', () => (win = null));
}

// One NEXUS window at a time.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    // Microphone for voice search; nothing else is granted.
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
      const fromNexus = (details.requestingUrl || '').startsWith(NEXUS_ORIGIN);
      callback(fromNexus && (permission === 'media' || permission === 'clipboard-sanitized-write'));
    });
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          { role: 'appMenu' },
          { role: 'editMenu' },
          { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }, { role: 'togglefullscreen' }] },
          { role: 'windowMenu' },
        ]),
      );
    }
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
