const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// The recorder launches a local desktop app from a user-selected folder. On
// Windows, Chromium can reject that folder's inherited AppContainer ACL before
// Electron creates the window. Apply the switch during bootstrap so it takes
// effect before renderer processes are initialized.
const isJabutiAutomation = process.argv.some((argument) => argument.startsWith('--jabuti-recording-session-id=') || argument.startsWith('--jabuti-replay-file=') || argument.startsWith('--jabuti-replay-session-id='));
if (process.platform === 'win32' && isJabutiAutomation) app.commandLine.appendSwitch('no-sandbox');
// Keep the same software rendering for normal Windows launches and automation.
if (process.platform === 'win32') {
  // The Stock Lab executable is also used on machines where the GPU process
  // crashes before Electron reaches app.whenReady(). Disable it at bootstrap,
  // and call Electron's API as well so the setting is not dependent on the
  // launcher that started the executable.
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.disableHardwareAcceleration();
}

const apiPort = Number(process.env.STOCK_LAB_API_PORT ?? 8787);
const argumentValue = (name) => process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3) ?? '';
const recordingSessionId = process.env.JABUTI_RECORDING_SESSION_ID || argumentValue('jabuti-recording-session-id');
const recordingCallbackUrl = process.env.JABUTI_RECORDING_CALLBACK_URL || argumentValue('jabuti-recording-callback-url');
const replayFile = process.env.JABUTI_REPLAY_FILE || argumentValue('jabuti-replay-file');
const replaySessionId = process.env.JABUTI_REPLAY_SESSION_ID || argumentValue('jabuti-replay-session-id');
const replayCallbackUrl = process.env.JABUTI_REPLAY_CALLBACK_URL || argumentValue('jabuti-replay-callback-url');
if (replaySessionId) {
  const appDataDirectory = process.env.APPDATA || process.env.LOCALAPPDATA || process.cwd();
  app.setPath('userData', path.join(appDataDirectory, 'jabutiqa-stock-lab-replay'));
}
let replaySteps = [];
if (replayFile) {
  try {
    const payload = JSON.parse(fs.readFileSync(replayFile, 'utf8'));
    replaySteps = Array.isArray(payload?.steps) ? payload.steps : [];
  } catch (error) {
    console.error(`[stock-lab] replay-file-read-failed ${error.message}`);
  }
}
const bootLogPath = path.join(process.env.APPDATA ?? process.env.LOCALAPPDATA ?? process.cwd(), 'Stock Lab', 'logs', 'stock-lab.log');

function log(event, data = {}) {
  const entry = { timestamp: new Date().toISOString(), event, data };
  const line = `${JSON.stringify(entry)}\n`;
  console.log(`[stock-lab] ${line.trim()}`);
  try {
    fs.mkdirSync(path.dirname(bootLogPath), { recursive: true });
    fs.appendFileSync(bootLogPath, line, 'utf8');
  } catch (error) {
    console.error(`[stock-lab] log-write-failed ${error.message}`);
  }
}

log('process.start', { pid: process.pid, execPath: process.execPath, argv: process.argv.slice(1), packaged: app.isPackaged, recordingSessionId: recordingSessionId || null, hasRecordingCallback: Boolean(recordingCallbackUrl), replayFile: replayFile || null, replaySessionId: replaySessionId || null, hasReplayCallback: Boolean(replayCallbackUrl) });

process.on('uncaughtException', error => log('process.uncaught_exception', { name: error.name, message: error.message, stack: error.stack }));
process.on('unhandledRejection', reason => log('process.unhandled_rejection', { message: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack : undefined }));

async function startLocalApi() {
  if (!app.isPackaged && process.env.STOCK_LAB_START_API !== '1') { log('api.skip_dev'); return Promise.resolve(); }

  if (await apiIsReady()) {
    log('api.reuse_existing', { apiPort });
    return;
  }

  const serverPath = path.join(app.getAppPath(), 'server', 'index.mjs');
  const databasePath = path.join(app.getPath('userData'), 'stock-lab.sqlite');
  log('api.start.requested', { serverPath, databasePath, apiPort });
  process.env.PORT = String(apiPort);
  process.env.STOCK_LAB_DB_PATH = databasePath;
  try {
    await import(pathToFileURL(serverPath).href);
    log('api.loaded_in_process', { apiPort });
  } catch (error) {
    if (error?.code === 'EADDRINUSE' || String(error?.message ?? '').includes('EADDRINUSE')) {
      log('api.port_in_use', { apiPort, message: error.message });
      return waitForApi();
    }
    log('api.error', { message: error.message, stack: error.stack });
    throw error;
  }

  return waitForApi();
}

function apiIsReady() {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port: apiPort });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function waitForApi(attempt = 0) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: apiPort });
    socket.once('connect', () => { socket.destroy(); log('api.ready', { apiPort, attempt }); resolve(); });
    socket.once('error', () => {
      socket.destroy();
      if (attempt >= 50) { log('api.timeout', { apiPort, attempt }); reject(new Error(`A API local não iniciou na porta ${apiPort}.`)); }
      else setTimeout(() => void waitForApi(attempt + 1).then(resolve, reject), 100);
    });
  });
}

function createWindow() {
  const additionalArguments = [
    recordingSessionId ? `--jabuti-recording-session-id=${recordingSessionId}` : '',
    recordingCallbackUrl ? `--jabuti-recording-callback-url=${recordingCallbackUrl}` : '',
    replayFile ? `--jabuti-replay-file=${replayFile}` : '',
    replaySessionId ? `--jabuti-replay-session-id=${replaySessionId}` : '',
    replayCallbackUrl ? `--jabuti-replay-callback-url=${replayCallbackUrl}` : '',
    replaySteps.length > 0 ? `--jabuti-replay-steps=${encodeURIComponent(JSON.stringify(replaySteps))}` : '',
  ].filter(Boolean);
  const window = new BrowserWindow({ width: 1280, height: 820, minWidth: 900, minHeight: 640, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, additionalArguments } });
  window.once('ready-to-show', () => { window.show(); window.focus(); if (process.platform === 'win32') app.focus({ steal: true }); log('window.focused', { windowId: window.id }); });
  window.webContents.on('did-finish-load', () => log('window.loaded', { url: window.webContents.getURL(), windowId: window.id }));
  window.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => log('window.load_failed', { errorCode, errorDescription, validatedURL, windowId: window.id }));
  window.webContents.on('console-message', (_event, level, message, line, sourceId) => log('renderer.console', { level, message, line, sourceId, windowId: window.id }));
  window.webContents.on('render-process-gone', (_event, details) => log('window.render_process_gone', { details, windowId: window.id }));
  window.on('unresponsive', () => log('window.unresponsive', { windowId: window.id }));
  window.on('responsive', () => log('window.responsive', { windowId: window.id }));
  if (app.isPackaged) { const file = path.join(app.getAppPath(), 'dist', 'index.html'); log('window.load_file', { file }); void window.loadFile(file); }
  else { const url = process.env.STOCK_LAB_URL ?? 'http://localhost:5174'; log('window.load_url', { url }); void window.loadURL(url); }
  return window;
}

app.whenReady().then(async () => {
  log('app.ready', { version: app.getVersion(), appPath: app.getAppPath(), userData: app.getPath('userData') });
  await startLocalApi();
  createWindow();
  log('app.window_created');
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch((error) => { log('app.start_failed', { name: error.name, message: error.message, stack: error.stack }); app.quit(); });
app.on('before-quit', () => { log('app.before_quit'); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
