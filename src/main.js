// Solokito de escritorio: abre la web en su propia ventana, se queda en la bandeja
// para que lleguen los avisos y las llamadas, y pide permiso solo para Solokito.
const { app, BrowserWindow, Menu, Tray, shell, session, desktopCapturer, dialog } = require("electron");
const path = require("node:path");

const APP_URL = process.env.SOLOKITO_URL || "https://solokito.lovable.app";
const APP_ORIGIN = new URL(APP_URL).origin;
// Páginas por las que pasa el inicio de sesión con Google; lo demás se abre en el navegador.
const LOGIN_HOSTS = [/^accounts\.google\.[a-z.]+$/, /^accounts\.youtube\.com$/, /(^|\.)lovable\.(app|dev)$/, /\.supabase\.co$/];

let win = null;
let tray = null;
let quitting = false;

// Google no deja iniciar sesión si el navegador se presenta como Electron.
app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|Solokito|solokito)\/\S+/g, "") + " SolokitoDesktop/" + app.getVersion();
// El tono de llamada tiene que sonar sin haber hecho clic antes.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
if (process.platform === "win32") app.setAppUserModelId("es.solokito.app");

function originOf(url) {
  try { return new URL(url).origin; } catch { return ""; }
}
function allowedInWindow(url) {
  try {
    const u = new URL(url);
    if (u.origin === APP_ORIGIN) return true;
    return u.protocol === "https:" && LOGIN_HOSTS.some((h) => h.test(u.hostname));
  } catch { return false; }
}
function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
}

function show() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow(hidden = false) {
  win = new BrowserWindow({
    width: 1200, height: 780, minWidth: 380, minHeight: 500,
    show: !hidden,
    backgroundColor: "#0b1a14",
    autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.png"),
    // Sin frenar en segundo plano: los avisos y las llamadas tienen que llegar al momento.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on("closed", () => { win = null; });
  void win.loadURL(APP_URL);
}

// Vale para la ventana principal y para cualquier ventana emergente.
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (originOf(url) === APP_ORIGIN || /^https:\/\/(accounts\.google\.|oauth\.lovable\.)/.test(url)) return { action: "allow" };
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (url.startsWith("file:") || allowedInWindow(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  contents.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    if (isMainFrame && code !== -3 && originOf(url) === APP_ORIGIN) void contents.loadFile(path.join(__dirname, "offline.html"), { query: { url: APP_URL } });
  });
});

async function pickScreen(_request, callback) {
  try {
    const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
    if (!sources.length) return callback({});
    let index = 0;
    if (sources.length > 1) {
      const names = sources.slice(0, 12).map((s) => s.name.slice(0, 60));
      const { response } = await dialog.showMessageBox(win, {
        type: "question", title: "Compartir pantalla", message: "¿Qué quieres compartir?",
        buttons: [...names, "Cancelar"], cancelId: names.length, noLink: true,
      });
      if (response >= names.length) return callback({});
      index = response;
    }
    callback({ video: sources[index] });
  } catch {
    try { callback({}); } catch { /* cancelado */ }
  }
}

function setUpPermissions() {
  const ALLOWED = ["media", "notifications", "fullscreen", "clipboard-sanitized-write", "speaker-selection"];
  const ours = (permission, origin) => permission === "fullscreen" || (ALLOWED.includes(permission) && originOf(origin) === APP_ORIGIN);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(ours(permission, details.requestingUrl || contents.getURL())));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => ours(permission, origin));
  session.defaultSession.setDisplayMediaRequestHandler(pickScreen, { useSystemPicker: true });
}

function setUpTray() {
  tray = new Tray(path.join(__dirname, "tray.png"));
  tray.setToolTip("Solokito");
  const autostart = process.platform !== "linux"
    ? [{
        label: "Abrir al encender el equipo", type: "checkbox",
        checked: app.getLoginItemSettings({ args: ["--oculto"] }).openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--oculto"] }),
      }]
    : [];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir Solokito", click: show },
    { label: "Recargar", click: () => { show(); void win.loadURL(APP_URL); } },
    ...autostart,
    { type: "separator" },
    { label: "Salir", click: () => app.quit() },
  ]));
  tray.on("click", show);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", show);
  app.on("before-quit", () => { quitting = true; });
  app.on("activate", show);
  app.on("window-all-closed", () => {});
  void app.whenReady().then(() => {
    setUpPermissions();
    createWindow(process.argv.includes("--oculto") || app.getLoginItemSettings().wasOpenedAtLogin);
    setUpTray();
  });
}
