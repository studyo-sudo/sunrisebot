const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

loadEnv(path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT || 4173);
const OPENAI_API_KEY = String(process.env.OPENAI_API_KEY || '').trim();
const OPENAI_MODEL = String(process.env.OPENAI_MODEL || 'gpt-4.1').trim();
const TWITCH_CLIENT_ID = String(process.env.TWITCH_CLIENT_ID || '').trim();
const TWITCH_CLIENT_SECRET = String(process.env.TWITCH_CLIENT_SECRET || '').trim();
const TWITCH_REDIRECT_URI = String(process.env.TWITCH_REDIRECT_URI || '').trim();
const PANEL_ALLOWED_TWITCH_LOGINS = parseCsvEnv(process.env.PANEL_ALLOWED_TWITCH_LOGINS);
const TWITCH_AUTH_FILE = path.join(DATA_DIR, 'twitch-auth.json');
const TWITCH_BOT_AUTH_FILE = path.join(DATA_DIR, 'twitch-bot-auth.json');
const HTTPS_CERT_DIR = path.join(ROOT, 'certs');
const HTTPS_CERT_FILE = path.join(HTTPS_CERT_DIR, 'sunrisebot-localhost.pfx');
const HTTPS_CERT_PUBLIC_FILE = path.join(HTTPS_CERT_DIR, 'sunrisebot-localhost.cer');
const HTTPS_CERT_PASSPHRASE = 'sunrisebot-dev';
const TWITCH_SUBSCRIPTION_SCOPES = ['channel:read:subscriptions'];
const TWITCH_CHAT_SCOPES = ['channel:bot', 'user:bot', 'user:read:chat', 'user:write:chat', ...TWITCH_SUBSCRIPTION_SCOPES];
const TWITCH_BOT_CHAT_SCOPES = ['user:bot', 'user:read:chat', 'user:write:chat'];
const TWITCH_BOT_MODERATION_SCOPES = [
  'moderator:manage:chat_messages',
  'moderator:manage:banned_users',
];
const TWITCH_BOT_REQUESTED_SCOPES = [
  'user:bot',
  'user:read:chat',
  'user:write:chat',
  'moderator:manage:chat_messages',
  'moderator:manage:banned_users',
];
const TWITCH_PANEL_SCOPES = [];
const TWITCH_STATE_TTL_MS = 10 * 60 * 1000;
const PANEL_SESSION_COOKIE = 'sunrise_panel_session';
const PANEL_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TWITCH_EVENTSUB_WS_URL = 'wss://eventsub.wss.twitch.tv/ws';
const TWITCH_EVENTSUB_CHAT_MESSAGE_SUBSCRIPTION = 'channel.chat.message';
const TWITCH_EVENTSUB_SUBSCRIBE_SUBSCRIPTION = 'channel.subscribe';
const TWITCH_EVENTSUB_SUBSCRIPTION_GIFT = 'channel.subscription.gift';
const TWITCH_SUB_GOAL_EVENTSUB_TYPES = [
  TWITCH_EVENTSUB_SUBSCRIBE_SUBSCRIPTION,
  TWITCH_EVENTSUB_SUBSCRIPTION_GIFT,
];
const TWITCH_BOT_SUPERVISOR_INTERVAL_MS = 60 * 1000;
const TWITCH_BOT_KEEPALIVE_GRACE_MS = 5 * 1000;
const pendingTwitchStates = new Map();
const panelSessions = new Map();
const twitchBotRuntime = {
  ws: null,
  connectionId: 0,
  currentAuth: null,
  currentAuthKey: '',
  currentSessionId: '',
  currentReconnectUrl: '',
  lastMessageType: '',
  lastNotificationAt: '',
  lastError: '',
  lastClose: '',
  keepaliveTimer: null,
  keepaliveTimeoutSeconds: 0,
  supervisorTimer: null,
  seenMessageIds: new Set(),
  cooldowns: new Map(),
  timerLoop: null,
  timersInFlight: false,
};
let twitchBotSyncInFlight = null;

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

const COMMAND_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    trigger: { type: 'string' },
    goal: { type: 'string' },
    sourceType: { type: 'string', enum: ['channel-db', 'static-text', 'external-api'] },
    actionType: { type: 'string', enum: ['none', 'roulette', 'daily-points', 'ranking'] },
    template: { type: 'string' },
    fallback: { type: 'string' },
    cooldownSeconds: { type: 'integer', minimum: 5, maximum: 3600 },
    requiredData: {
      type: 'array',
      items: { type: 'string' },
    },
    notes: { type: 'string' },
  },
  required: ['title', 'trigger', 'goal', 'sourceType', 'actionType', 'template', 'fallback', 'cooldownSeconds', 'requiredData', 'notes'],
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

async function main() {
  await ensureStateFile();
  startTimerLoop();

  const requestHandler = async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/widgets/bingo/')) {
        await handleBingoOverlay(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/widgets/goal/')) {
        await handleGoalOverlay(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/widgets/telestrator-state/')) {
        await handleTelestratorOverlayState(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/widgets/telestrator/')) {
        await handleTelestratorOverlay(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname.startsWith('/telestrator/')) {
        await handleTelestratorControl(req, res, url);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/auth/twitch/start') {
        const role = normalizeTwitchAuthRole(url.searchParams.get('role'));
        if (!isTwitchSetupReady()) {
          sendHtml(
            res,
            200,
            renderAuthResultPage({
              title: 'SunriseBOT | Twitch OAuth',
              headline: 'Falta terminar la configuracion de Twitch',
              message: 'El login real ya esta preparado, pero Twitch necesita HTTPS y las credenciales finales antes de poder autorizar el canal.',
              tone: isHttpsMode() ? 'warning' : 'error',
              details: [
                ['Client ID', TWITCH_CLIENT_ID || 'sin configurar'],
                ['Client Secret', TWITCH_CLIENT_SECRET ? 'configurado' : 'sin configurar'],
                ['Redirect URI', TWITCH_REDIRECT_URI || 'sin configurar'],
              ],
              returnHref: '/panel.html',
            })
          );
          return;
        }

        const stateToken = createTwitchStateToken();
        registerPendingTwitchState(stateToken, role);
        const authorizeUrl = buildTwitchAuthorizeUrl(stateToken, role);
        res.writeHead(302, {
          Location: authorizeUrl,
          'Cache-Control': 'no-store',
        });
        res.end();
        return;
      }

      if (req.method === 'GET' && url.pathname === '/auth/twitch/callback') {
        const error = String(url.searchParams.get('error') || '').trim();
        const errorDescription = String(url.searchParams.get('error_description') || '').trim();
        const code = String(url.searchParams.get('code') || '').trim();
        const stateValue = String(url.searchParams.get('state') || '').trim();

        if (error) {
          sendHtml(
            res,
            400,
            renderAuthResultPage({
              title: 'Twitch rechazo la autorizacion',
              headline: 'No se pudo completar el login',
              message: errorDescription || error,
              tone: 'error',
              details: [
                ['Error', error],
                ['Descripcion', errorDescription || 'Sin descripcion'],
              ],
              returnHref: '/panel.html?twitch=error',
            })
          );
          return;
        }

        if (!code || !stateValue) {
          sendHtml(
            res,
            400,
            renderAuthResultPage({
              title: 'Callback de Twitch incompleto',
              headline: 'Faltan datos en el callback',
              message: 'Twitch no devolvio code y state correctamente.',
              tone: 'warning',
              details: [
                ['Code', code || 'sin code'],
                ['State', stateValue || 'sin state'],
              ],
              returnHref: '/panel.html?twitch=error',
            })
          );
          return;
        }

        const pendingState = consumePendingTwitchState(stateValue);
        if (!pendingState) {
          sendHtml(
            res,
            400,
            renderAuthResultPage({
              title: 'Estado invalido',
              headline: 'La sesion de Twitch no coincide',
              message: 'Por seguridad, el callback fue rechazado porque el estado no coincide con una solicitud pendiente.',
              tone: 'error',
              details: [['State', stateValue]],
              returnHref: '/panel.html?twitch=error',
            })
          );
          return;
        }

        try {
          const tokenPayload = await exchangeTwitchCodeForToken(code);
          const validation = await validateTwitchAccessToken(tokenPayload.access_token);
          const profile = await getTwitchUserProfile(tokenPayload.access_token);
          const user = profile.user || {};
          const authRole = normalizeTwitchAuthRole(pendingState.role);

          const authRecord = normalizeTwitchAuthShape({
            accessToken: tokenPayload.access_token,
            refreshToken: tokenPayload.refresh_token,
            tokenType: tokenPayload.token_type || 'bearer',
            scopes: tokenPayload.scope || validation.scopes || [],
            expiresAt: new Date(Date.now() + Number(tokenPayload.expires_in || validation.expires_in || 0) * 1000).toISOString(),
            connectedAt: nowIso(),
            validatedAt: nowIso(),
            clientId: TWITCH_CLIENT_ID,
            userId: validation.user_id || user.id || '',
            login: validation.login || user.login || '',
            displayName: user.display_name || validation.login || user.login || '',
          });

          const state = await loadState();
          if (authRole === 'bot') {
            await saveTwitchAuth(authRecord, authRole);
            maybeUpdateBotAuthStateFromRecord(state, authRecord);
            state.streamer.bot.online = true;
            state.streamer.bot.status = `Bot SunriseBOT autorizado como @${authRecord.login || 'canal'}`;
          } else if (authRole === 'broadcaster') {
            await saveTwitchAuth(authRecord, authRole);
            maybeUpdateAuthStateFromRecord(state, authRecord);
            state.streamer.bot.online = true;
            state.streamer.bot.status = `Autorizado con Twitch como @${authRecord.login || 'canal'}`;
          }
          state.streamer.bot.lastHeartbeat = nowIso();

          const currentChannel = getStateChannelIdentity(state);
          const panelActor = authRole === 'panel'
            ? resolvePanelActorFromAuth(state, authRecord, currentChannel)
            : resolvePanelActorFromAuth(state, authRecord, currentChannel) || getFallbackOwnerActor(state, currentChannel);

          if (authRole === 'panel' && !panelActor) {
            sendHtml(
              res,
              403,
              renderAuthResultPage({
                title: 'Acceso al panel denegado',
                headline: 'Este usuario no tiene permisos web',
                message: isPanelAccessRestricted()
                  ? `@${authRecord.login || 'usuario'} no esta en PANEL_ALLOWED_TWITCH_LOGINS. Agregalo en las variables de Railway para permitir el acceso.`
                  : `@${authRecord.login || 'usuario'} no esta agregado en Equipo para este canal. El streamer debe agregarlo primero.`,
                tone: 'error',
                details: [
                  ['Usuario', `@${authRecord.login || 'usuario'}`],
                  ['Canal', `@${currentChannel.login || 'canal'}`],
                ],
                returnHref: '/panel.html?team=denied',
              })
            );
            return;
          }

          const panelSession = panelActor ? createPanelSession(panelActor) : null;
          appendLog(
            state,
            'success',
            authRole === 'bot'
              ? `Bot SunriseBOT autorizado para @${authRecord.login || 'canal'}`
              : authRole === 'panel'
                ? `Acceso web autorizado para @${authRecord.login || 'canal'}`
                : `Twitch autorizado para @${authRecord.login || 'canal'}`
          );
          await saveState(state);
          void syncTwitchBot('auth callback');

          sendHtml(
            res,
            200,
            renderAuthResultPage({
              title: authRole === 'bot' ? 'Bot conectado' : authRole === 'panel' ? 'Panel conectado' : 'Twitch conectado',
              headline: authRole === 'bot'
                ? 'SunriseBOT bot ya quedo autorizado'
                : authRole === 'panel'
                  ? 'Acceso al panel autorizado'
                  : 'SunriseBOT ya quedo autorizado',
              message:
                authRole === 'bot'
                  ? `Se conecto correctamente la cuenta bot @${authRecord.login || 'canal'}. Volviendo al panel...`
                  : authRole === 'panel'
                    ? `@${authRecord.login || 'usuario'} ya puede usar el panel segun sus permisos. Volviendo al panel...`
                    : `Se conecto correctamente la cuenta @${authRecord.login || 'canal'}. Volviendo al panel...`,
              tone: 'success',
              details: [
                ['Rol', authRole === 'bot' ? 'Bot SunriseBOT' : panelActor?.roleLabel || 'Streamer / panel'],
                ['Usuario', `@${authRecord.login || 'canal'}`],
                ['Display', authRecord.displayName || authRecord.login || 'Sin nombre'],
                ['Scopes', (authRecord.scopes || []).join(', ') || 'Sin scopes'],
              ],
              returnHref: authRole === 'bot'
                ? '/panel.html?twitch=bot-connected'
                : authRole === 'panel'
                  ? '/panel.html?twitch=panel-connected'
                  : '/panel.html?twitch=connected',
              autoRedirectMs: 1800,
            }),
            panelSession ? { 'Set-Cookie': buildPanelSessionCookie(panelSession.id) } : {}
          );
        } catch (callbackError) {
          const message = callbackError instanceof Error ? callbackError.message : 'No se pudo completar el login de Twitch.';
          const normalizedMessage = message.toLowerCase();
          const extraDetails = [
            ['Code', code],
            ['State', stateValue],
          ];

          if (normalizedMessage.includes('redirect_uri')) {
            extraDetails.push(['Que revisar', 'La URL del callback debe coincidir exacta en Twitch y en .env']);
          }

          sendHtml(
            res,
            400,
            renderAuthResultPage({
              title: 'Login de Twitch fallido',
              headline: 'No se pudieron intercambiar los tokens',
              message,
              tone: 'error',
              details: extraDetails,
              returnHref: '/panel.html?twitch=error',
            })
          );
        }
        return;
      }

      await serveStatic(url.pathname, res);
    } catch (error) {
      sendJson(res, 500, {
        error: 'server_error',
        message: error instanceof Error ? error.message : 'Error inesperado',
      });
    }
  };

  const server = await createAppServer(requestHandler);
  const host = String(process.env.HOST || '0.0.0.0').trim() || '0.0.0.0';
  server.listen(PORT, host, () => {
    console.log(`SunriseBOT listo en ${isHttpsMode() ? 'https' : 'http'}://localhost:${PORT}`);
  });
  void startTwitchBotSupervisor();
}

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return;

  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const equalsIndex = trimmed.indexOf('=');
    if (equalsIndex === -1) continue;

    const key = trimmed.slice(0, equalsIndex).trim();
    let value = trimmed.slice(equalsIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

function parseCsvEnv(value) {
  return String(value || '')
    .split(',')
    .map((item) => normalizeUserName(item))
    .filter(Boolean);
}

function getTwitchRedirectInfo() {
  if (!TWITCH_REDIRECT_URI) return null;

  try {
    return new URL(TWITCH_REDIRECT_URI);
  } catch {
    return null;
  }
}

function isHttpsMode() {
  const redirect = getTwitchRedirectInfo();
  return Boolean(redirect && redirect.protocol === 'https:');
}

function shouldUseLocalHttpsServer() {
  return isHttpsMode() && !isHostedRuntime();
}

function isHostedRuntime() {
  return Boolean(
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.RAILWAY_ENVIRONMENT_NAME ||
    process.env.RAILWAY_PROJECT_ID ||
    process.env.RENDER ||
    process.env.FLY_APP_NAME ||
    process.env.FORCE_HTTP_SERVER === '1'
  );
}

function isTwitchSetupReady() {
  return Boolean(TWITCH_CLIENT_ID && TWITCH_CLIENT_SECRET && TWITCH_REDIRECT_URI && isHttpsMode());
}

async function createAppServer(requestHandler) {
  if (!shouldUseLocalHttpsServer()) {
    return http.createServer(requestHandler);
  }

  const secureContext = await ensureLocalHttpsMaterial();
  return https.createServer(secureContext, requestHandler);
}

async function ensureLocalHttpsMaterial() {
  await fsp.mkdir(HTTPS_CERT_DIR, { recursive: true });

  if (!fs.existsSync(HTTPS_CERT_FILE) || !fs.existsSync(HTTPS_CERT_PUBLIC_FILE)) {
    await generateLocalHttpsCertificate();
  }

  const pfx = await fsp.readFile(HTTPS_CERT_FILE);
  return {
    pfx,
    passphrase: HTTPS_CERT_PASSPHRASE,
  };
}

async function generateLocalHttpsCertificate() {
  const script = [
    '$ErrorActionPreference = "Stop"',
    `$certDir = ${psLiteral(HTTPS_CERT_DIR)}`,
    `$pfxPath = ${psLiteral(HTTPS_CERT_FILE)}`,
    `$cerPath = ${psLiteral(HTTPS_CERT_PUBLIC_FILE)}`,
    '$friendlyName = "SunriseBOT Dev HTTPS"',
    '$password = ConvertTo-SecureString -String "sunrisebot-dev" -Force -AsPlainText',
    'New-Item -ItemType Directory -Force -Path $certDir | Out-Null',
    '$cert = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.FriendlyName -eq $friendlyName -and $_.Subject -like "*CN=localhost*" } | Select-Object -First 1',
    'if (-not $cert) {',
    '  $cert = New-SelfSignedCertificate -DnsName "localhost" -CertStoreLocation "Cert:\\CurrentUser\\My" -FriendlyName $friendlyName -NotAfter (Get-Date).AddYears(2)',
    '}',
    'Export-Certificate -Cert $cert -FilePath $cerPath -Force | Out-Null',
    'Import-Certificate -FilePath $cerPath -CertStoreLocation "Cert:\\CurrentUser\\Root" | Out-Null',
    'Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $password -Force | Out-Null',
  ].join('; ');

  const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    throw new Error(
      `No se pudo generar el certificado HTTPS local.\n${result.stderr || result.stdout || 'Sin detalles adicionales.'}`
    );
  }
}

function psLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function normalizeTwitchAuthRole(role) {
  if (role === 'bot') return 'bot';
  if (role === 'panel') return 'panel';
  return 'broadcaster';
}

function getTwitchAuthFilePath(role = 'broadcaster') {
  return normalizeTwitchAuthRole(role) === 'bot' ? TWITCH_BOT_AUTH_FILE : TWITCH_AUTH_FILE;
}

function getTwitchAuthScopes(role = 'broadcaster') {
  const normalizedRole = normalizeTwitchAuthRole(role);
  if (normalizedRole === 'bot') return [...TWITCH_BOT_REQUESTED_SCOPES];
  if (normalizedRole === 'panel') return [...TWITCH_PANEL_SCOPES];
  return [...TWITCH_CHAT_SCOPES];
}

function getMissingScopes(scopes, requiredScopes) {
  const granted = new Set((Array.isArray(scopes) ? scopes : []).map((scope) => String(scope).trim()).filter(Boolean));
  return requiredScopes.filter((scope) => !granted.has(scope));
}

function getMissingBotChatScopes(scopes) {
  return getMissingScopes(scopes, TWITCH_BOT_CHAT_SCOPES);
}

function getMissingBotModerationScopes(scopes) {
  return getMissingScopes(scopes, TWITCH_BOT_MODERATION_SCOPES);
}

function getMissingStreamerSubscriptionScopes(scopes) {
  return getMissingScopes(scopes, TWITCH_SUBSCRIPTION_SCOPES);
}

function createTwitchStateToken() {
  return crypto.randomBytes(24).toString('hex');
}

async function loadTwitchAuth(role = 'broadcaster') {
  const filePath = getTwitchAuthFilePath(role);
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return normalizeTwitchAuthShape(parsed);
  } catch {
    return null;
  }
}

async function saveTwitchAuth(auth, role = 'broadcaster') {
  const filePath = getTwitchAuthFilePath(role);
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const normalized = normalizeTwitchAuthShape(auth);
  await fsp.writeFile(filePath, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

async function clearTwitchAuth(role = 'broadcaster') {
  const filePath = getTwitchAuthFilePath(role);
  if (fs.existsSync(filePath)) {
    await fsp.unlink(filePath);
  }
}

function normalizeTwitchAuthShape(auth) {
  if (!auth || typeof auth !== 'object') return null;

  const normalized = {
    accessToken: String(auth.accessToken || '').trim(),
    refreshToken: String(auth.refreshToken || '').trim(),
    tokenType: String(auth.tokenType || 'bearer').trim() || 'bearer',
    scopes: Array.isArray(auth.scopes) ? auth.scopes.map((scope) => String(scope).trim()).filter(Boolean) : [],
    expiresAt: String(auth.expiresAt || '').trim(),
    connectedAt: String(auth.connectedAt || '').trim(),
    validatedAt: String(auth.validatedAt || '').trim(),
    clientId: String(auth.clientId || TWITCH_CLIENT_ID || '').trim(),
    userId: String(auth.userId || '').trim(),
    login: String(auth.login || '').trim(),
    displayName: String(auth.displayName || '').trim(),
  };

  if (!normalized.accessToken || !normalized.refreshToken) return null;
  return normalized;
}

async function refreshTwitchAuthIfNeeded(auth, role = 'broadcaster') {
  if (!auth || !auth.expiresAt || !auth.refreshToken) return auth;

  const expiresAt = Date.parse(auth.expiresAt);
  if (!Number.isFinite(expiresAt)) return auth;

  const remainingMs = expiresAt - Date.now();
  if (remainingMs > 5 * 60 * 1000) return auth;

  const refreshed = await refreshTwitchAccessToken(auth.refreshToken);
  const validation = await validateTwitchAccessToken(refreshed.access_token);
  const profile = await getTwitchUserProfile(refreshed.access_token);
  const user = profile.user || {};

  const nextAuth = normalizeTwitchAuthShape({
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token || auth.refreshToken,
    tokenType: refreshed.token_type || auth.tokenType || 'bearer',
    scopes: refreshed.scope || validation.scopes || auth.scopes || [],
    expiresAt: new Date(Date.now() + Number(refreshed.expires_in || validation.expires_in || 0) * 1000).toISOString(),
    connectedAt: auth.connectedAt || nowIso(),
    validatedAt: nowIso(),
    clientId: auth.clientId || TWITCH_CLIENT_ID,
    userId: validation.user_id || user.id || auth.userId || '',
    login: validation.login || user.login || auth.login || '',
    displayName: user.display_name || validation.login || user.login || auth.displayName || '',
  });

  await saveTwitchAuth(nextAuth, role);
  return nextAuth;
}

function summarizeTwitchAuth(auth) {
  if (!auth) {
    return {
      connected: false,
      authenticated: false,
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      expiresAt: '',
      connectedAt: '',
      validatedAt: '',
      callbackUrl: TWITCH_REDIRECT_URI || '',
    };
  }

  return {
    connected: true,
    authenticated: true,
    login: auth.login || '',
    displayName: auth.displayName || auth.login || '',
    userId: auth.userId || '',
    scopes: auth.scopes || [],
    expiresAt: auth.expiresAt || '',
    connectedAt: auth.connectedAt || '',
    validatedAt: auth.validatedAt || '',
    callbackUrl: TWITCH_REDIRECT_URI || '',
  };
}

function summarizeTwitchBotAuth(auth) {
  if (!auth) {
    return {
      connected: false,
      authenticated: false,
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      expiresAt: '',
      connectedAt: '',
      validatedAt: '',
      callbackUrl: TWITCH_REDIRECT_URI || '',
    };
  }

  return {
    connected: true,
    authenticated: true,
    login: auth.login || '',
    displayName: auth.displayName || auth.login || '',
    userId: auth.userId || '',
    scopes: auth.scopes || [],
    expiresAt: auth.expiresAt || '',
    connectedAt: auth.connectedAt || '',
    validatedAt: auth.validatedAt || '',
    callbackUrl: TWITCH_REDIRECT_URI || '',
  };
}

function applyTwitchAuthSummaryToState(state, auth) {
  const summary = summarizeTwitchAuth(auth);
  state.streamer = state.streamer && typeof state.streamer === 'object' ? state.streamer : {};
  state.streamer.twitch = state.streamer.twitch && typeof state.streamer.twitch === 'object' ? state.streamer.twitch : {};
  state.streamer.twitch = {
    ...state.streamer.twitch,
    ...summary,
    channelName: summary.login || state.streamer.twitch.channelName || 'sunrisebot_demo',
    userName: summary.login || state.streamer.twitch.userName || 'sunrisebot',
  };
  return state;
}

function normalizeTwitchBotStateShape(bot) {
  const safe = bot && typeof bot === 'object' ? bot : {};
  return {
    connected: Boolean(safe.connected),
    authenticated: Boolean(safe.authenticated),
    login: String(safe.login || '').trim(),
    displayName: String(safe.displayName || '').trim(),
    userId: String(safe.userId || '').trim(),
    scopes: Array.isArray(safe.scopes) ? safe.scopes.map((scope) => String(scope).trim()).filter(Boolean) : [],
    connectedAt: safe.connectedAt || null,
    expiresAt: safe.expiresAt || null,
    validatedAt: safe.validatedAt || null,
    callbackUrl: String(safe.callbackUrl || '').trim(),
  };
}

function maybeUpdateBotAuthStateFromRecord(state, auth) {
  if (!auth) return state;
  state.streamer = state.streamer && typeof state.streamer === 'object' ? state.streamer : {};
  state.streamer.twitchBot = normalizeTwitchBotStateShape({
    ...(state.streamer.twitchBot || {}),
    ...summarizeTwitchBotAuth(auth),
    connected: true,
    authenticated: true,
    connectedAt: state.streamer.twitchBot?.connectedAt || auth.connectedAt || nowIso(),
    callbackUrl: TWITCH_REDIRECT_URI || state.streamer.twitchBot?.callbackUrl || '',
  });
  return state;
}

function normalizeTwitchStateShape(twitch) {
  const safe = twitch && typeof twitch === 'object' ? twitch : {};
  return {
    connected: Boolean(safe.connected),
    channelName: String(safe.channelName || '').trim() || 'sunrisebot_demo',
    userName: String(safe.userName || '').trim() || 'sunrisebot',
    authenticated: Boolean(safe.authenticated),
    connectedAt: safe.connectedAt || null,
    callbackUrl: String(safe.callbackUrl || '').trim(),
    login: String(safe.login || '').trim(),
    displayName: String(safe.displayName || '').trim(),
    userId: String(safe.userId || '').trim(),
    scopes: Array.isArray(safe.scopes) ? safe.scopes.map((scope) => String(scope).trim()).filter(Boolean) : [],
    expiresAt: safe.expiresAt || null,
    validatedAt: safe.validatedAt || null,
  };
}

function maybeUpdateAuthStateFromRecord(state, auth) {
  if (!auth) return state;
  state.streamer = state.streamer && typeof state.streamer === 'object' ? state.streamer : {};
  state.streamer.twitch = normalizeTwitchStateShape({
    ...(state.streamer.twitch || {}),
    ...summarizeTwitchAuth(auth),
    connected: true,
    authenticated: true,
    connectedAt: state.streamer.twitch?.connectedAt || auth.connectedAt || nowIso(),
    callbackUrl: TWITCH_REDIRECT_URI || state.streamer.twitch?.callbackUrl || '',
    channelName: auth.login || state.streamer.twitch?.channelName || 'sunrisebot_demo',
    userName: auth.login || state.streamer.twitch?.userName || 'sunrisebot',
  });
  return state;
}

async function ensureTwitchAuthState(state) {
  let broadcasterAuth = await loadTwitchAuth('broadcaster');
  if (broadcasterAuth) {
    try {
      broadcasterAuth = await refreshTwitchAuthIfNeeded(broadcasterAuth, 'broadcaster');
      await saveTwitchAuth(broadcasterAuth, 'broadcaster');
    } catch {
      // Si Twitch no deja refrescar el token, conservamos el estado actual.
    }
    maybeUpdateAuthStateFromRecord(state, broadcasterAuth);
  } else {
    state.streamer.twitch = normalizeTwitchStateShape({
      connected: false,
      authenticated: false,
      channelName: state.streamer.twitch?.channelName || 'sunrisebot_demo',
      userName: state.streamer.twitch?.userName || 'sunrisebot',
      connectedAt: null,
      callbackUrl: TWITCH_REDIRECT_URI || '',
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      expiresAt: null,
      validatedAt: null,
    });
  }

  let botAuth = await loadTwitchAuth('bot');
  if (botAuth) {
    try {
      botAuth = await refreshTwitchAuthIfNeeded(botAuth, 'bot');
      await saveTwitchAuth(botAuth, 'bot');
    } catch {
      // Si Twitch no deja refrescar el token, conservamos el estado actual.
    }
    maybeUpdateBotAuthStateFromRecord(state, botAuth);
  } else {
    state.streamer.twitchBot = normalizeTwitchBotStateShape({
      connected: false,
      authenticated: false,
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      connectedAt: null,
      expiresAt: null,
      validatedAt: null,
      callbackUrl: TWITCH_REDIRECT_URI || '',
    });
  }

  return state;
}

function makeTwitchAuthKey(auth) {
  if (!auth) return '';

  return [
    auth.clientId || TWITCH_CLIENT_ID || '',
    auth.userId || '',
    auth.login || '',
    auth.accessToken || '',
    auth.refreshToken || '',
    auth.expiresAt || '',
  ].join('|');
}

function getTwitchBotChannelLogin(auth) {
  return normalizeUserName(auth?.login || auth?.displayName || '');
}

function getTwitchCommandCooldownKey(command) {
  return String(command?.id || command?.trigger || '');
}

function getTwitchCommandCooldownRemaining(command) {
  const key = getTwitchCommandCooldownKey(command);
  if (!key) return 0;

  const cooldownSeconds = Number(command?.cooldownSeconds || 0);
  if (!Number.isFinite(cooldownSeconds) || cooldownSeconds <= 0) return 0;

  const lastUsed = twitchBotRuntime.cooldowns.get(key) || 0;
  const elapsed = Date.now() - lastUsed;
  const cooldownMs = cooldownSeconds * 1000;
  return elapsed < cooldownMs ? cooldownMs - elapsed : 0;
}

function markTwitchCommandCooldown(command) {
  const key = getTwitchCommandCooldownKey(command);
  if (!key) return;

  twitchBotRuntime.cooldowns.set(key, Date.now());
  if (twitchBotRuntime.cooldowns.size > 100) {
    const entries = [...twitchBotRuntime.cooldowns.entries()].sort((a, b) => a[1] - b[1]);
    twitchBotRuntime.cooldowns = new Map(entries.slice(-60));
  }
}

function rememberTwitchMessageId(messageId) {
  const idValue = String(messageId || '').trim();
  if (!idValue) return false;
  if (twitchBotRuntime.seenMessageIds.has(idValue)) return false;

  twitchBotRuntime.seenMessageIds.add(idValue);
  if (twitchBotRuntime.seenMessageIds.size > 500) {
    const kept = [...twitchBotRuntime.seenMessageIds].slice(-250);
    twitchBotRuntime.seenMessageIds = new Set(kept);
  }

  return true;
}

async function startTwitchBotSupervisor() {
  if (twitchBotRuntime.supervisorTimer) return;

  twitchBotRuntime.supervisorTimer = setInterval(() => {
    void syncTwitchBot('supervisor');
  }, TWITCH_BOT_SUPERVISOR_INTERVAL_MS);
  twitchBotRuntime.supervisorTimer.unref?.();

  await syncTwitchBot('startup');
}

async function syncTwitchBot(reason = 'sync', options = {}) {
  if (twitchBotSyncInFlight) return twitchBotSyncInFlight;

  twitchBotSyncInFlight = (async () => {
    if (!isTwitchSetupReady()) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus('Twitch aun no esta configurado', false, null, null);
      return;
    }

    let broadcasterAuth = await loadTwitchAuth('broadcaster');
    let botAuth = await loadTwitchAuth('bot');

    if (!broadcasterAuth || !broadcasterAuth.userId) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus('Falta conectar la cuenta streamer de Twitch', false, null, null);
      return;
    }

    if (!botAuth) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus('Falta conectar la cuenta bot SunriseBOT', false, null, broadcasterAuth);
      return;
    }

    try {
      broadcasterAuth = await refreshTwitchAuthIfNeeded(broadcasterAuth, 'broadcaster');
      await saveTwitchAuth(broadcasterAuth, 'broadcaster');
    } catch (error) {
      console.warn(`No se pudo refrescar el token del streamer (${reason}):`, error);
    }

    const missingBotScopes = getMissingBotChatScopes(botAuth.scopes);
    if (missingBotScopes.length) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus(
        `Falta reautorizar la cuenta bot con permisos: ${missingBotScopes.join(', ')}`,
        false,
        botAuth,
        broadcasterAuth
      );
      return;
    }

    try {
      botAuth = await refreshTwitchAuthIfNeeded(botAuth, 'bot');
      await saveTwitchAuth(botAuth, 'bot');
    } catch (error) {
      console.warn(`No se pudo refrescar el token de Twitch (${reason}):`, error);
    }

    if (!botAuth) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus('Autorizacion de Twitch invalida', false, null, null);
      return;
    }

    const missingRefreshedScopes = getMissingBotChatScopes(botAuth.scopes);
    if (missingRefreshedScopes.length) {
      await shutdownTwitchBotSocket();
      await persistTwitchBotStatus(
        `Falta reautorizar la cuenta bot con permisos: ${missingRefreshedScopes.join(', ')}`,
        false,
        botAuth,
        broadcasterAuth
      );
      return;
    }

    const nextAuthKey = makeTwitchAuthKey(botAuth);
    const activeSocket = twitchBotRuntime.ws;
    const socketActive = Boolean(
      activeSocket &&
      (activeSocket.readyState === WebSocket.OPEN || activeSocket.readyState === WebSocket.CONNECTING)
    );

    if (!options.force && socketActive && twitchBotRuntime.currentAuthKey === nextAuthKey) {
      twitchBotRuntime.currentAuth = botAuth;
      return;
    }

    await openTwitchBotSocket(botAuth, broadcasterAuth, {
      url: TWITCH_EVENTSUB_WS_URL,
      subscribeOnWelcome: true,
      reason,
    });
  })().catch((error) => {
    console.error('No se pudo sincronizar el bot de Twitch:', error);
  }).finally(() => {
    twitchBotSyncInFlight = null;
  });

  return twitchBotSyncInFlight;
}

async function shutdownTwitchBotSocket() {
  const ws = twitchBotRuntime.ws;
  twitchBotRuntime.connectionId += 1;
  twitchBotRuntime.ws = null;
  twitchBotRuntime.currentSessionId = '';
  twitchBotRuntime.currentReconnectUrl = '';
  clearTimeout(twitchBotRuntime.keepaliveTimer);
  twitchBotRuntime.keepaliveTimer = null;

  if (ws) {
    try {
      ws.close(1000, 'SunriseBOT restart');
    } catch {
      // Nada por hacer.
    }
  }
}

async function openTwitchBotSocket(botAuth, broadcasterAuth, { url, subscribeOnWelcome, reason }) {
  await shutdownTwitchBotSocket();

  const socketUrl = String(url || TWITCH_EVENTSUB_WS_URL).trim() || TWITCH_EVENTSUB_WS_URL;
  const connectionId = twitchBotRuntime.connectionId + 1;
  twitchBotRuntime.connectionId = connectionId;
  twitchBotRuntime.currentAuth = botAuth;
  twitchBotRuntime.currentAuthKey = makeTwitchAuthKey(botAuth);
  twitchBotRuntime.currentReconnectUrl = '';

  const ws = new WebSocket(socketUrl);
  twitchBotRuntime.ws = ws;
  twitchBotRuntime.lastError = '';
  twitchBotRuntime.lastClose = '';

  ws.addEventListener('open', () => {
    if (twitchBotRuntime.connectionId !== connectionId) return;
    console.log(`Twitch EventSub conectado (${reason})`);
  });

  ws.addEventListener('message', (event) => {
    void handleTwitchBotWebSocketMessage(connectionId, botAuth, broadcasterAuth, subscribeOnWelcome, event.data).catch((error) => {
      console.error('Error procesando mensaje de EventSub:', error);
    });
  });

  ws.addEventListener('error', (event) => {
    if (twitchBotRuntime.connectionId !== connectionId) return;
    twitchBotRuntime.lastError = String(event.error?.message || event.message || event.type || 'Error de WebSocket');
    console.error('Error en la conexion de Twitch EventSub:', event.error || event);
  });

  ws.addEventListener('close', (event) => {
    if (twitchBotRuntime.connectionId !== connectionId) return;
    twitchBotRuntime.lastClose = `Cierre WebSocket ${event.code || ''} ${event.reason || ''}`.trim();
    twitchBotRuntime.ws = null;
    clearTimeout(twitchBotRuntime.keepaliveTimer);
    twitchBotRuntime.keepaliveTimer = null;
    twitchBotRuntime.currentSessionId = '';

    if (botAuth && botAuth.login) {
      void persistTwitchBotStatus('Reintentando conexion con el bot de Twitch...', true, botAuth, broadcasterAuth);
      setTimeout(() => {
        void syncTwitchBot('ws close');
      }, 5000).unref?.();
    }
  });

  return ws;
}

async function handleTwitchBotWebSocketMessage(connectionId, botAuth, broadcasterAuth, subscribeOnWelcome, rawData) {
  if (twitchBotRuntime.connectionId !== connectionId) return;

  const text = await toTwitchWebSocketText(rawData);
  if (!text) return;

  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    console.warn('Twitch EventSub envio un mensaje no JSON:', error);
    return;
  }

  const messageType = String(payload?.metadata?.message_type || '').trim();
  if (!messageType) return;
  twitchBotRuntime.lastMessageType = messageType;

  if (messageType === 'session_welcome') {
    const sessionId = String(payload?.payload?.session?.id || '').trim();
    const keepaliveTimeoutSeconds = Number(payload?.payload?.session?.keepalive_timeout_seconds || 0);
    twitchBotRuntime.currentSessionId = sessionId;
    twitchBotRuntime.currentReconnectUrl = '';
    resetTwitchKeepaliveTimer(connectionId, keepaliveTimeoutSeconds);

    if (subscribeOnWelcome) {
      await subscribeToTwitchChatMessages(botAuth, broadcasterAuth, sessionId);
      await subscribeToOptionalTwitchSubscriptionEvents(broadcasterAuth, sessionId);
    } else {
      await persistTwitchBotStatus(
        `Twitch chat reconectado como @${getTwitchBotChannelLogin(botAuth) || 'canal'}`,
        true,
        botAuth,
        broadcasterAuth
      );
    }
    return;
  }

  if (messageType === 'session_keepalive') {
    const keepaliveTimeoutSeconds = twitchBotRuntime.keepaliveTimeoutSeconds || 0;
    resetTwitchKeepaliveTimer(connectionId, keepaliveTimeoutSeconds);
    return;
  }

  if (messageType === 'session_reconnect') {
    const reconnectUrl = String(payload?.payload?.session?.reconnect_url || '').trim();
    if (!reconnectUrl) {
      await syncTwitchBot('reconnect sin url');
      return;
    }

    twitchBotRuntime.currentReconnectUrl = reconnectUrl;
    await openTwitchBotSocket(botAuth, broadcasterAuth, {
      url: reconnectUrl,
      subscribeOnWelcome: false,
      reason: 'session_reconnect',
    });
    return;
  }

  if (messageType !== 'notification') return;

  twitchBotRuntime.lastNotificationAt = nowIso();
  const subscriptionType = String(payload?.metadata?.subscription_type || payload?.payload?.subscription?.type || payload?.subscription?.type || '').trim();
  const event = payload?.payload?.event || payload?.event || {};

  if (subscriptionType === TWITCH_EVENTSUB_CHAT_MESSAGE_SUBSCRIPTION) {
    await processTwitchChatMessage(botAuth, broadcasterAuth, event);
    return;
  }

  if (TWITCH_SUB_GOAL_EVENTSUB_TYPES.includes(subscriptionType)) {
    await processTwitchSubscriptionGoalEvent(broadcasterAuth, subscriptionType, event);
  }
}

function resetTwitchKeepaliveTimer(connectionId, keepaliveTimeoutSeconds) {
  if (twitchBotRuntime.connectionId !== connectionId) return;

  clearTimeout(twitchBotRuntime.keepaliveTimer);
  twitchBotRuntime.keepaliveTimer = null;
  twitchBotRuntime.keepaliveTimeoutSeconds = Number(keepaliveTimeoutSeconds || 0);

  if (!Number.isFinite(twitchBotRuntime.keepaliveTimeoutSeconds) || twitchBotRuntime.keepaliveTimeoutSeconds <= 0) {
    return;
  }

  const timeoutMs = (twitchBotRuntime.keepaliveTimeoutSeconds * 1000) + TWITCH_BOT_KEEPALIVE_GRACE_MS;
  twitchBotRuntime.keepaliveTimer = setTimeout(() => {
    void syncTwitchBot('keepalive timeout');
  }, timeoutMs);
  twitchBotRuntime.keepaliveTimer.unref?.();
}

async function subscribeToTwitchChatMessages(botAuth, broadcasterAuth, sessionId) {
  if (!sessionId) {
    throw new Error('No llego el session_id de EventSub.');
  }

  const broadcasterId = String(broadcasterAuth?.userId || '').trim();
  const botUserId = String(botAuth?.userId || '').trim();
  if (!broadcasterId) {
    throw new Error('No se encontro el user_id del canal.');
  }

  if (!botUserId) {
    throw new Error('No se encontro el user_id del bot.');
  }

  const response = await fetch('https://api.twitch.tv/helix/eventsub/subscriptions', {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${botAuth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: TWITCH_EVENTSUB_CHAT_MESSAGE_SUBSCRIPTION,
      version: '1',
      condition: {
        broadcaster_user_id: broadcasterId,
        user_id: botUserId,
      },
      transport: {
        method: 'websocket',
        session_id: sessionId,
      },
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || payload?.error_description || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }

  const subscription = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!subscription || subscription.status !== 'enabled') {
    throw new Error('Twitch no habilito la suscripcion al chat.');
  }

  const channelLogin = getTwitchBotChannelLogin(broadcasterAuth) || 'canal';
  const botLogin = getTwitchBotChannelLogin(botAuth) || 'bot';
  await persistTwitchBotStatus(
    `Chat de Twitch activo: bot @${botLogin} vigilando @${channelLogin}`,
    true,
    botAuth,
    broadcasterAuth
  );
  console.log(`Suscripcion al chat lista para bot @${botLogin} en @${channelLogin}`);
}

async function subscribeToOptionalTwitchSubscriptionEvents(broadcasterAuth, sessionId) {
  if (!sessionId || !broadcasterAuth?.accessToken || !broadcasterAuth?.userId) return;

  const missingScopes = getMissingStreamerSubscriptionScopes(broadcasterAuth.scopes);
  if (missingScopes.length) {
    const state = await loadState();
    appendLog(state, 'warning', `Falta reautorizar Twitch para goals de subs: ${missingScopes.join(', ')}.`);
    await saveState(state);
    console.warn(`No se activaron eventos de subs. Faltan scopes: ${missingScopes.join(', ')}`);
    return;
  }

  for (const subscriptionType of TWITCH_SUB_GOAL_EVENTSUB_TYPES) {
    await subscribeToTwitchBroadcasterEvent(broadcasterAuth, sessionId, subscriptionType);
  }

  await syncSubscriptionGoalsFromTwitch(broadcasterAuth, { reason: 'eventsub' });
}

async function subscribeToTwitchBroadcasterEvent(broadcasterAuth, sessionId, subscriptionType) {
  const broadcasterId = String(broadcasterAuth?.userId || '').trim();
  if (!broadcasterId) return;

  const response = await fetch('https://api.twitch.tv/helix/eventsub/subscriptions', {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${broadcasterAuth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: subscriptionType,
      version: '1',
      condition: {
        broadcaster_user_id: broadcasterId,
      },
      transport: {
        method: 'websocket',
        session_id: sessionId,
      },
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || payload?.error_description || `Twitch respondio con estado ${response.status}`;
    throw new Error(`No se pudo activar ${subscriptionType}: ${message}`);
  }

  const subscription = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!subscription || subscription.status !== 'enabled') {
    throw new Error(`Twitch no habilito ${subscriptionType}.`);
  }

  console.log(`Evento ${subscriptionType} listo para @${getTwitchBotChannelLogin(broadcasterAuth) || broadcasterId}`);
}

async function fetchTwitchSubscriberTotal(broadcasterAuth) {
  if (!broadcasterAuth?.accessToken || !broadcasterAuth?.userId) return null;
  const missingScopes = getMissingStreamerSubscriptionScopes(broadcasterAuth.scopes);
  if (missingScopes.length) return null;

  const url = new URL('https://api.twitch.tv/helix/subscriptions');
  url.searchParams.set('broadcaster_id', broadcasterAuth.userId);
  url.searchParams.set('first', '1');

  const response = await fetch(url, {
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${broadcasterAuth.accessToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || payload?.error_description || `Twitch respondio con estado ${response.status}`;
    throw new Error(`No se pudo leer el total de subs: ${message}`);
  }

  const total = Number(payload?.total);
  return Number.isFinite(total) ? Math.max(0, Math.round(total)) : null;
}

async function syncSubscriptionGoalsFromTwitch(broadcasterAuth, { reason = 'sync' } = {}) {
  const total = await fetchTwitchSubscriberTotal(broadcasterAuth).catch((error) => {
    console.warn(`No se pudo sincronizar sub goals (${reason}):`, error);
    return null;
  });
  if (total === null) return false;

  const state = await loadState();
  const channel = {
    id: String(broadcasterAuth.userId || '').trim(),
    login: normalizeUserName(broadcasterAuth.login || broadcasterAuth.displayName || '').toLowerCase(),
  };
  const changedGoals = syncSubscriptionGoalsInState(state, channel, total);
  if (!changedGoals.length) return false;

  appendLog(state, 'success', `Sub goals sincronizados con Twitch: ${total} subs activos.`);
  await saveState(state);
  return true;
}

function syncSubscriptionGoalsInState(state, channel, total) {
  const widgets = Array.isArray(state.widgets) ? state.widgets : [];
  const now = nowIso();
  const changedGoals = [];

  for (const widget of widgets) {
    if (widget?.type !== 'goal' || widget.goalType !== 'subs') continue;
    if (!widgetBelongsToChannel(widget, channel)) continue;

    const nextCurrent = Math.max(0, Math.round(Number(total || 0)));
    if (Number(widget.current || 0) === nextCurrent) continue;

    widget.current = nextCurrent;
    widget.updatedAt = now;
    changedGoals.push(widget);
  }

  return changedGoals;
}

async function processTwitchSubscriptionGoalEvent(broadcasterAuth, subscriptionType, event) {
  const state = await loadState();
  const channel = getEventChannelIdentity(event, broadcasterAuth);
  const total = await fetchTwitchSubscriberTotal(broadcasterAuth).catch((error) => {
    console.warn(`No se pudo refrescar sub goal con evento ${subscriptionType}:`, error);
    return null;
  });

  const fallbackIncrement = subscriptionType === TWITCH_EVENTSUB_SUBSCRIPTION_GIFT
    ? Math.max(1, Math.round(Number(event?.total || 1)))
    : event?.is_gift
      ? 0
      : 1;

  const widgets = Array.isArray(state.widgets) ? state.widgets : [];
  const now = nowIso();
  let changed = false;

  for (const widget of widgets) {
    if (widget?.type !== 'goal' || widget.goalType !== 'subs') continue;
    if (!widgetBelongsToChannel(widget, channel)) continue;

    widget.current = total === null
      ? Math.max(0, Math.round(Number(widget.current || 0) + fallbackIncrement))
      : Math.max(0, Math.round(Number(total || 0)));
    widget.updatedAt = now;
    changed = true;
  }

  if (!changed) return;

  appendLog(state, 'success', `Sub goal actualizado por ${subscriptionType} en @${channel.login}.`);
  await saveState(state);
}

async function processTwitchChatMessage(botAuth, broadcasterAuth, event) {
  const broadcasterId = String(event?.broadcaster_user_id || '').trim();
  const chatterId = String(event?.chatter_user_id || '').trim();
  const messageId = String(event?.message_id || '').trim();
  const chatterLogin = normalizeUserName(event?.chatter_user_login || event?.chatter_user_name || 'usuario');
  const messageText = String(event?.message?.text || '').trim();

  if (!broadcasterId || !messageId || !messageText) return;
  if (!rememberTwitchMessageId(messageId)) return;

  const state = await loadState();
  await ensureTwitchAuthState(state);
  const channel = getEventChannelIdentity(event, broadcasterAuth);

  const bingoUpdate = markBingoCellFromChat(state, messageText, chatterLogin, channel);
  if (bingoUpdate) {
    if (bingoUpdate.marked) {
      appendLog(state, 'success', `Bingo "${bingoUpdate.bingo.title}": @${chatterLogin} marco ${bingoUpdate.coordinate.toUpperCase()} en @${channel.login}.`);
      await saveState(state);
    }
    return;
  }

  if (chatterId && chatterId === botAuth.userId) return;

  const regularUpdate = incrementRegularMessageCount(state, chatterLogin, channel);
  appendChatMessage(state, event, messageText, chatterLogin, channel);
  const giveawayUpdate = tryRegisterGiveawayParticipant(state, event, messageText, chatterLogin, channel);
  if (giveawayUpdate?.added) {
    appendLog(state, 'success', `@${chatterLogin} entro al sorteo "${giveawayUpdate.giveaway.keyword}" en @${channel.login}.`);
  }
  const moderationHit = evaluateModerationMessage(state, event, messageText, chatterLogin, channel);
  if (moderationHit) {
    appendLog(state, 'warning', `Moderacion (${moderationHit.setting.title}) detecto ${moderationHit.reason} de @${chatterLogin} en @${channel.login}.`);
    const liveBotAuth = (await loadTwitchAuth('bot')) || botAuth;
    const liveBroadcasterAuth = broadcasterAuth?.userId ? broadcasterAuth : (await loadTwitchAuth('broadcaster'));
    const channelId = String(liveBroadcasterAuth?.userId || broadcasterId || '').trim();
    const applied = channelId && liveBotAuth.userId
      ? await applyModerationAction({
        state,
        auth: liveBotAuth,
        broadcasterId: channelId,
        chatterId,
        messageId,
        userLogin: chatterLogin,
        hit: moderationHit,
      })
      : false;
    await saveState(state);
    if (channelId && liveBotAuth.userId) {
      const action = moderationHit.rule?.action || moderationHit.setting.action || 'warn';
      if (!applied || action === 'warn') {
        await sendTwitchChatMessage(liveBotAuth, channelId, `@${chatterLogin}, tu mensaje fue marcado por moderacion: ${moderationHit.reason}.`, messageId);
      }
    }
    return;
  }

  const firstToken = messageText.split(/\s+/)[0].toLowerCase();
  if (firstToken === '!sr') {
    const songUrl = messageText.split(/\s+/).slice(1).join(' ').trim();
    const responseText = isValidSongRequestUrl(songUrl)
      ? `@${chatterLogin}, agregue tu cancion a la cola.`
      : `@${chatterLogin}, usa !sr con un link de YouTube.`;
    if (isValidSongRequestUrl(songUrl)) {
      await addSongRequest(state, { user: chatterLogin, url: songUrl, channel });
      appendLog(state, 'success', `Song request agregado por @${chatterLogin}.`);
    }

    await saveState(state);
    const liveBotAuth = (await loadTwitchAuth('bot')) || botAuth;
    const liveBroadcasterAuth = broadcasterAuth?.userId ? broadcasterAuth : (await loadTwitchAuth('broadcaster'));
    const channelId = String(liveBroadcasterAuth?.userId || broadcasterId || '').trim();
    if (channelId && liveBotAuth.userId) {
      await sendTwitchChatMessage(liveBotAuth, channelId, responseText, messageId);
    }
    return;
  }

  const matchedCommand = findMatchingCommand(getChannelCommands(state, channel), messageText);
  let streamInfo = null;
  if (matchedCommand && commandHasCategoryCondition(matchedCommand)) {
    const liveBroadcasterAuth = broadcasterAuth?.userId ? broadcasterAuth : (await loadTwitchAuth('broadcaster'));
    const channelId = String(liveBroadcasterAuth?.userId || broadcasterId || '').trim();
    streamInfo = await fetchTwitchStreamInfo(liveBroadcasterAuth, channelId).catch((error) => {
      appendLog(state, 'warning', `No se pudo verificar la categoria para ${matchedCommand.trigger}: ${error.message}`);
      return null;
    });
  }

  const simulation = simulateCommand(state, {
    user: chatterLogin,
    message: messageText,
    channel,
    event,
    streamInfo,
    enforceContext: true,
  });

  if (!simulation.matched || !simulation.command) {
    if (messageText.startsWith('!')) {
      appendLog(state, 'info', `Se leyo ${messageText} de @${chatterLogin} en @${channel.login}, pero no coincide con ningun comando.`);
    }
    if (regularUpdate || giveawayUpdate || messageText.startsWith('!')) await saveState(state);
    return;
  }

  if (simulation.permissionDenied) {
    appendLog(state, 'warning', `@${chatterLogin} intento usar ${simulation.command.trigger} sin permisos suficientes en @${channel.login}.`);
    await saveState(state);
    return;
  }

  if (simulation.contextBlocked) {
    appendLog(state, 'info', `${simulation.command.trigger} no se ejecuto en @${channel.login}: ${simulation.contextBlockReason}.`);
    await saveState(state);
    return;
  }

  const cooldownRemaining = isDailyPointsCommand(simulation.command) ? 0 : getTwitchCommandCooldownRemaining(simulation.command);
  if (cooldownRemaining > 0) {
    if (regularUpdate || giveawayUpdate) await saveState(state);
    return;
  }

  appendLog(state, 'info', `Se detecto ${simulation.command.trigger} de @${chatterLogin} en @${channel.login}`);

  const responseText = String(simulation.responseText || '').trim().slice(0, 500);
  if (!responseText) {
    if (regularUpdate || giveawayUpdate) await saveState(state);
    return;
  }

  const liveBotAuth = (await loadTwitchAuth('bot')) || botAuth;
  const liveBroadcasterAuth = broadcasterAuth?.userId ? broadcasterAuth : (await loadTwitchAuth('broadcaster'));
  const channelId = String(liveBroadcasterAuth?.userId || broadcasterId || '').trim();
  if (!channelId || !liveBotAuth.userId) return;

  try {
    const result = await sendTwitchChatMessage(liveBotAuth, channelId, responseText, messageId);
    if (!result?.is_sent) {
      throw new Error('Twitch no envio el mensaje.');
    }

    if (!isDailyPointsCommand(simulation.command)) {
      markTwitchCommandCooldown(simulation.command);
    }
    state.streamer.bot.online = true;
    state.streamer.bot.status = `Bot SunriseBOT respondiendo en @${getTwitchBotChannelLogin(liveBroadcasterAuth) || channelId}`;
    state.streamer.bot.lastHeartbeat = nowIso();
    appendLog(
      state,
      simulation.usedFallback ? 'warning' : 'success',
      `Respondio ${simulation.command.trigger} a @${chatterLogin} en @${channel.login}${simulation.usedFallback ? ' usando fallback' : ''}`
    );
    await saveState(state);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo enviar la respuesta.';
    state.streamer.bot.online = false;
    state.streamer.bot.status = `Error enviando respuesta: ${message}`;
    state.streamer.bot.lastHeartbeat = nowIso();
    appendLog(state, 'error', `Fallo ${simulation.command.trigger}: ${message}`);
    await saveState(state);
    throw error;
  }
}

async function sendTwitchChatMessage(auth, broadcasterId, message, replyParentMessageId = '') {
  const response = await fetch('https://api.twitch.tv/helix/chat/messages', {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      broadcaster_id: broadcasterId,
      sender_id: auth.userId,
      message: String(message || '').slice(0, 500),
      ...(replyParentMessageId ? { reply_parent_message_id: replyParentMessageId } : {}),
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const messageText = payload?.message || payload?.error || payload?.error_description || `Twitch respondio con estado ${response.status}`;
    throw new Error(messageText);
  }

  const result = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!result) {
    throw new Error('Twitch no devolvio el resultado del envio.');
  }

  if (!result.is_sent) {
    const dropReason = result.drop_reason ? JSON.stringify(result.drop_reason) : 'Twitch rechazo el mensaje.';
    throw new Error(dropReason);
  }

  return result;
}

function timeStringToMinutes(value) {
  const [hours, minutes] = String(value || '00:00').split(':').map((part) => Number(part));
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return 0;
  return (hours * 60) + minutes;
}

function getTimeInTimezoneMinutes(timezone, date = new Date()) {
  const safeTimezone = normalizeTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: safeTimezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value || 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value || 0);
  return (hour * 60) + minute;
}

function isMinuteInsideWindow(currentMinute, startMinute, endMinute) {
  if (startMinute === endMinute) return true;
  if (startMinute < endMinute) return currentMinute >= startMinute && currentMinute < endMinute;
  return currentMinute >= startMinute || currentMinute < endMinute;
}

function commandHasScheduleCondition(command) {
  return Boolean(command?.conditions?.schedule?.enabled);
}

function commandHasCategoryCondition(command) {
  return Boolean(command?.conditions?.categories?.enabled && command.conditions.categories.names?.length);
}

function getScheduleBlockReason(command, date = new Date()) {
  if (!commandHasScheduleCondition(command)) return '';
  const schedule = command.conditions.schedule;
  const currentMinute = getTimeInTimezoneMinutes(schedule.timezone, date);
  const startMinute = timeStringToMinutes(schedule.start);
  const endMinute = timeStringToMinutes(schedule.end);
  return isMinuteInsideWindow(currentMinute, startMinute, endMinute)
    ? ''
    : `fuera del horario permitido ${schedule.start}-${schedule.end} (${schedule.timezone})`;
}

function getCategoryBlockReason(command, streamInfo = null) {
  if (!commandHasCategoryCondition(command)) return '';
  const normalizeCategoryForCompare = (value) => {
    const category = normalizeText(value);
    return category === 'irl' ? 'just chatting' : category;
  };
  const currentCategory = normalizeCategoryForCompare(streamInfo?.gameName || streamInfo?.game_name || '');
  if (!currentCategory) return 'no se pudo confirmar la categoria actual del stream';
  const allowed = command.conditions.categories.names.some((name) => normalizeCategoryForCompare(name) === currentCategory);
  return allowed ? '' : `categoria actual "${streamInfo.gameName}" no permitida`;
}

function getCommandContextBlockReason(command, streamInfo = null, date = new Date()) {
  return getScheduleBlockReason(command, date) || getCategoryBlockReason(command, streamInfo);
}

async function fetchTwitchStreamInfo(broadcasterAuth, broadcasterId) {
  const userId = String(broadcasterId || broadcasterAuth?.userId || '').trim();
  if (!broadcasterAuth?.accessToken || !userId) return null;

  const url = new URL('https://api.twitch.tv/helix/streams');
  url.searchParams.set('user_id', userId);

  const response = await fetch(url, {
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${broadcasterAuth.accessToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }

  const stream = Array.isArray(payload?.data) ? payload.data[0] : null;
  if (!stream) return null;
  return {
    gameId: String(stream.game_id || '').trim(),
    gameName: String(stream.game_name || '').trim(),
    title: String(stream.title || '').trim(),
    type: String(stream.type || '').trim(),
  };
}

async function getCachedTwitchStreamInfo(broadcasterAuth, broadcasterId, cache) {
  const cacheKey = String(broadcasterId || broadcasterAuth?.userId || '').trim();
  if (!cacheKey) return null;
  if (cache?.has(cacheKey)) return cache.get(cacheKey);
  const streamInfo = await fetchTwitchStreamInfo(broadcasterAuth, cacheKey);
  if (cache) cache.set(cacheKey, streamInfo);
  return streamInfo;
}

async function deleteTwitchChatMessage(auth, broadcasterId, messageId) {
  const url = new URL('https://api.twitch.tv/helix/moderation/chat');
  url.searchParams.set('broadcaster_id', broadcasterId);
  url.searchParams.set('moderator_id', auth.userId);
  url.searchParams.set('message_id', messageId);

  const response = await fetch(url, {
    method: 'DELETE',
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${auth.accessToken}`,
    },
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const message = payload?.message || payload?.error || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }
}

async function moderateTwitchUser(auth, broadcasterId, userId, { action = 'timeout', durationSeconds = 300, reason = 'SunriseBOT moderation' } = {}) {
  const url = new URL('https://api.twitch.tv/helix/moderation/bans');
  url.searchParams.set('broadcaster_id', broadcasterId);
  url.searchParams.set('moderator_id', auth.userId);

  const data = {
    user_id: userId,
    reason: String(reason || 'SunriseBOT moderation').slice(0, 500),
  };
  if (action === 'timeout') {
    data.duration = Math.max(1, Math.min(1209600, Math.round(Number(durationSeconds || 300))));
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ data }),
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const message = payload?.message || payload?.error || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }
}

async function applyModerationAction({ state, auth, broadcasterId, chatterId, messageId, userLogin, hit }) {
  const ruleAction = hit?.rule?.action || hit?.setting?.action || 'warn';
  const timeoutMinutes = Math.max(1, Math.min(20160, Math.round(Number(
    hit?.rule?.timeoutMinutes || (Number(hit?.setting?.timeoutSeconds || 60) / 60)
  ))));
  const reason = `SunriseBOT: ${hit?.reason || 'moderacion'}`;
  const settingTitle = hit?.setting?.title || 'moderacion';

  try {
    if (ruleAction === 'delete') {
      await deleteTwitchChatMessage(auth, broadcasterId, messageId);
      appendLog(state, 'success', `Se borro un mensaje de @${userLogin} por ${settingTitle}.`);
      return true;
    }

    if (ruleAction === 'timeout' && chatterId) {
      await moderateTwitchUser(auth, broadcasterId, chatterId, {
        action: 'timeout',
        durationSeconds: timeoutMinutes * 60,
        reason,
      });
      appendLog(state, 'success', `Timeout de ${timeoutMinutes} min aplicado a @${userLogin} por ${settingTitle}.`);
      return true;
    }

    if (ruleAction === 'ban' && chatterId) {
      await moderateTwitchUser(auth, broadcasterId, chatterId, {
        action: 'ban',
        reason,
      });
      appendLog(state, 'success', `Ban aplicado a @${userLogin} por ${settingTitle}.`);
      return true;
    }
  } catch (error) {
    appendLog(state, 'error', `No se pudo aplicar sancion de moderacion a @${userLogin}: ${error.message}`);
  }

  return false;
}

function startTimerLoop() {
  if (twitchBotRuntime.timerLoop) return;
  twitchBotRuntime.timerLoop = setInterval(() => {
    void processIntervalCommands();
  }, 60 * 1000);
}

async function processIntervalCommands() {
  if (twitchBotRuntime.timersInFlight) return;
  twitchBotRuntime.timersInFlight = true;

  try {
    const state = await loadState();
    await ensureTwitchAuthState(state);
    const botAuth = await loadTwitchAuth('bot');
    const broadcasterAuth = await loadTwitchAuth('broadcaster');
    const channel = getStateChannelIdentity(state);
    const channelId = String(broadcasterAuth?.userId || state.streamer?.twitch?.userId || '').trim();
    if (!botAuth?.userId || !channelId) return;

    let changed = false;
    const streamInfoCache = new Map();
    for (const command of getChannelCommands(state, channel)) {
      if (!command.isInterval || command.enabled === false) continue;
      const intervalMs = Math.max(1, Number(command.intervalMinutes || 5)) * 60 * 1000;
      const lastSent = new Date(command.lastIntervalAt || 0).getTime();
      if (Number.isFinite(lastSent) && lastSent && Date.now() - lastSent < intervalMs) continue;

      let streamInfo = null;
      if (commandHasCategoryCondition(command)) {
        streamInfo = await getCachedTwitchStreamInfo(broadcasterAuth, channelId, streamInfoCache).catch((error) => {
          appendLog(state, 'warning', `No se pudo verificar la categoria para ${command.title || 'timer'}: ${error.message}`);
          return null;
        });
      }

      const blockReason = getCommandContextBlockReason(command, streamInfo);
      if (blockReason) continue;

      const responseText = renderTemplate(command.template || command.goal || '', {
        user: '',
        channel: channel.login,
        trigger: command.trigger || '',
      }).trim().slice(0, 500);
      if (!responseText) continue;

      await sendTwitchChatMessage(botAuth, channelId, responseText);
      command.lastIntervalAt = nowIso();
      changed = true;
      appendLog(state, 'success', `Timer enviado: ${command.title || command.trigger || 'mensaje automatico'}`);
    }

    if (changed) await saveState(state);
  } catch (error) {
    console.error('No se pudieron procesar timers:', error.message);
  } finally {
    twitchBotRuntime.timersInFlight = false;
  }
}

async function persistTwitchBotStatus(status, online = true, botAuth = null, broadcasterAuth = null) {
  const state = await loadState();
  if (broadcasterAuth === null) {
    state.streamer.twitch = normalizeTwitchStateShape({
      connected: false,
      authenticated: false,
      channelName: state.streamer.twitch?.channelName || 'sunrisebot_demo',
      userName: state.streamer.twitch?.userName || 'sunrisebot',
      connectedAt: null,
      callbackUrl: TWITCH_REDIRECT_URI || '',
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      expiresAt: null,
      validatedAt: null,
    });
  } else if (broadcasterAuth) {
    maybeUpdateAuthStateFromRecord(state, broadcasterAuth);
  }
  if (botAuth === null) {
    state.streamer.twitchBot = normalizeTwitchBotStateShape({
      connected: false,
      authenticated: false,
      login: '',
      displayName: '',
      userId: '',
      scopes: [],
      connectedAt: null,
      expiresAt: null,
      validatedAt: null,
      callbackUrl: TWITCH_REDIRECT_URI || '',
    });
  } else if (botAuth) {
    maybeUpdateBotAuthStateFromRecord(state, botAuth);
  }

  state.streamer.bot = state.streamer.bot && typeof state.streamer.bot === 'object' ? state.streamer.bot : {};
  state.streamer.bot.online = Boolean(online);
  state.streamer.bot.status = String(status || '').trim() || (online ? 'Twitch chat activo' : 'Bot desconectado');
  state.streamer.bot.lastHeartbeat = nowIso();
  await saveState(state);
  return state;
}

async function toTwitchWebSocketText(data) {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8');
  if (typeof Blob !== 'undefined' && data instanceof Blob) return data.text();
  return String(data || '');
}

function buildTwitchAuthorizeUrl(stateToken, role = 'broadcaster') {
  const authorizeUrl = new URL('https://id.twitch.tv/oauth2/authorize');
  const scopes = getTwitchAuthScopes(role);
  authorizeUrl.searchParams.set('response_type', 'code');
  authorizeUrl.searchParams.set('client_id', TWITCH_CLIENT_ID);
  authorizeUrl.searchParams.set('redirect_uri', TWITCH_REDIRECT_URI);
  if (scopes.length) {
    authorizeUrl.searchParams.set('scope', scopes.join(' '));
  }
  authorizeUrl.searchParams.set('state', stateToken);
  authorizeUrl.searchParams.set('force_verify', 'true');
  return authorizeUrl.toString();
}

async function exchangeTwitchCodeForToken(code) {
  const response = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: TWITCH_CLIENT_ID,
      client_secret: TWITCH_CLIENT_SECRET,
      code,
      grant_type: 'authorization_code',
      redirect_uri: TWITCH_REDIRECT_URI,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error_description || payload?.error || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }

  return payload;
}

async function refreshTwitchAccessToken(refreshToken) {
  const response = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: TWITCH_CLIENT_ID,
      client_secret: TWITCH_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error_description || payload?.error || `Twitch respondio con estado ${response.status}`;
    throw new Error(message);
  }

  return payload;
}

async function validateTwitchAccessToken(accessToken) {
  const response = await fetch('https://id.twitch.tv/oauth2/validate', {
    headers: {
      Authorization: `OAuth ${accessToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error_description || payload?.error || `Token invalido (${response.status})`;
    throw new Error(message);
  }

  return payload;
}

async function getTwitchUserProfile(accessToken) {
  const validation = await validateTwitchAccessToken(accessToken);
  const response = await fetch(`https://api.twitch.tv/helix/users?id=${encodeURIComponent(validation.user_id)}`, {
    headers: {
      'Client-Id': TWITCH_CLIENT_ID,
      Authorization: `Bearer ${accessToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || `No se pudo leer el perfil de Twitch (${response.status})`;
    throw new Error(message);
  }

  const user = Array.isArray(payload?.data) ? payload.data[0] : null;
  return {
    validation,
    user,
  };
}

function renderAuthResultPage({ title, headline, message, tone, details = [], returnHref = '/panel.html', autoRedirectMs = 0 }) {
  const toneLabel = tone || 'info';
  const detailsMarkup = details
    .map(([label, value]) => {
      return `
        <li>
          <strong>${escapeHtml(label)}</strong>
          <span>${escapeHtml(value)}</span>
        </li>
      `;
    })
    .join('');

  const redirectMarkup = autoRedirectMs > 0
    ? `<script>setTimeout(function(){window.location.href=${JSON.stringify(returnHref)};}, ${Number(autoRedirectMs)});</script>`
    : '';

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title || 'SunriseBOT | Twitch')}</title>
    <style>
      body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#081018;color:#f4efe8;margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}
      .card{max-width:760px;width:100%;background:rgba(17,26,38,.95);border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:28px;box-shadow:0 24px 70px rgba(0,0,0,.38)}
      h1{margin:0 0 12px;font-size:2rem}
      p,li{color:#b9c0ca;line-height:1.7}
      code{background:rgba(255,255,255,.06);padding:2px 6px;border-radius:8px}
      a{color:#ffb15d}
      .pill{display:inline-flex;padding:6px 10px;border-radius:999px;background:${toneLabel === 'success' ? 'rgba(61,203,126,.12)' : toneLabel === 'warning' ? 'rgba(255,177,93,.12)' : 'rgba(255,107,107,.12)'};color:${toneLabel === 'success' ? '#83f0ad' : toneLabel === 'warning' ? '#ffcc95' : '#ffacac'};margin-bottom:14px}
      ul{list-style:none;padding:0;margin:18px 0 0;display:grid;gap:12px}
      li{display:flex;justify-content:space-between;gap:16px;padding:14px 16px;border-radius:16px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.05)}
      li strong{color:#fff}
    </style>
    ${redirectMarkup}
  </head>
  <body>
    <main class="card">
      <div class="pill">${escapeHtml(toneLabel)}</div>
      <h1>${escapeHtml(headline || 'Estado de Twitch')}</h1>
      <p>${escapeHtml(message || '')}</p>
      ${detailsMarkup ? `<ul>${detailsMarkup}</ul>` : ''}
      <p style="margin-top:20px"><a href="${escapeHtml(returnHref)}">Volver</a></p>
    </main>
  </body>
</html>`;
}

function registerPendingTwitchState(stateToken, role = 'broadcaster') {
  cleanupPendingTwitchStates();
  pendingTwitchStates.set(stateToken, {
    createdAt: Date.now(),
    role: normalizeTwitchAuthRole(role),
  });
}

function consumePendingTwitchState(stateToken) {
  cleanupPendingTwitchStates();
  const record = pendingTwitchStates.get(stateToken) || null;
  if (record) {
    pendingTwitchStates.delete(stateToken);
  }
  return record;
}

function cleanupPendingTwitchStates() {
  const now = Date.now();
  for (const [token, record] of pendingTwitchStates.entries()) {
    if (!record || now - record.createdAt > TWITCH_STATE_TTL_MS) {
      pendingTwitchStates.delete(token);
    }
  }
}

function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  return header.split(';').reduce((cookies, part) => {
    const [rawName, ...rawValue] = part.trim().split('=');
    if (!rawName) return cookies;
    cookies[rawName] = decodeURIComponent(rawValue.join('=') || '');
    return cookies;
  }, {});
}

function buildPanelSessionCookie(sessionId) {
  const secure = isHttpsMode() ? ' Secure;' : '';
  return `${PANEL_SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(PANEL_SESSION_TTL_MS / 1000)};${secure}`;
}

function buildPanelSessionClearCookie() {
  const secure = isHttpsMode() ? ' Secure;' : '';
  return `${PANEL_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0;${secure}`;
}

function cleanupPanelSessions() {
  const now = Date.now();
  for (const [sessionId, session] of panelSessions.entries()) {
    if (!session || Number(session.expiresAtMs || 0) <= now) {
      panelSessions.delete(sessionId);
    }
  }
}

function isPanelAccessRestricted() {
  return PANEL_ALLOWED_TWITCH_LOGINS.length > 0;
}

function isPanelLoginAllowed(login) {
  if (!isPanelAccessRestricted()) return true;
  const loginKey = normalizeUserName(login).toLowerCase();
  return Boolean(loginKey && PANEL_ALLOWED_TWITCH_LOGINS.some((allowedLogin) => allowedLogin.toLowerCase() === loginKey));
}

function resolvePanelActorFromAuth(state, authRecord, currentChannel) {
  const login = normalizeUserName(authRecord.login || authRecord.displayName || '');
  const loginKey = login.toLowerCase();
  if (!isPanelLoginAllowed(loginKey)) return null;
  const broadcasterLogin = normalizeUserName(
    state.streamer?.twitch?.login || state.streamer?.twitch?.channelName || currentChannel.login || ''
  ).toLowerCase();
  const broadcasterUserId = String(state.streamer?.twitch?.userId || currentChannel.id || '');

  if ((broadcasterUserId && String(authRecord.userId || '') === broadcasterUserId) || (loginKey && loginKey === broadcasterLogin)) {
    return {
      authenticated: true,
      isOwner: true,
      role: 'owner',
      roleLabel: 'Streamer',
      login,
      displayName: authRecord.displayName || login,
      permissions: getValidTeamPermissionIds(TEAM_PERMISSION_DEFINITIONS.map((permission) => permission.id)),
      memberId: '',
      channelId: currentChannel.id,
      channelLogin: currentChannel.login,
    };
  }

  const member = getChannelTeamMembers(state, currentChannel)
    .find((item) => item.enabled && item.twitchLogin.toLowerCase() === loginKey);

  if (!member) return null;

  return {
    authenticated: true,
    isOwner: false,
    role: member.role || 'moderator',
    roleLabel: getTeamRoleLabel(member.role || 'moderator'),
    login: member.twitchLogin,
    displayName: member.displayName || authRecord.displayName || member.twitchLogin,
    permissions: getValidTeamPermissionIds(member.permissions),
    memberId: member.id,
    channelId: currentChannel.id,
    channelLogin: currentChannel.login,
  };
}

function createPanelSession(actor) {
  cleanupPanelSessions();
  const sessionId = id('session');
  const session = {
    ...actor,
    id: sessionId,
    createdAt: nowIso(),
    expiresAtMs: Date.now() + PANEL_SESSION_TTL_MS,
  };
  panelSessions.set(sessionId, session);
  return session;
}

function getFallbackOwnerActor(state, currentChannel) {
  if (isPanelAccessRestricted()) return null;
  if (!state.streamer?.twitch?.authenticated) return null;
  const login = normalizeUserName(state.streamer?.twitch?.login || state.streamer?.twitch?.channelName || currentChannel.login || '');
  return {
    authenticated: true,
    isOwner: true,
    role: 'owner',
    roleLabel: 'Streamer',
    login,
    displayName: state.streamer?.twitch?.displayName || login,
    permissions: getValidTeamPermissionIds(TEAM_PERMISSION_DEFINITIONS.map((permission) => permission.id)),
    memberId: '',
    channelId: currentChannel.id,
    channelLogin: currentChannel.login,
    source: 'local-owner',
  };
}

function getPanelActor(req, state, currentChannel) {
  cleanupPanelSessions();
  const cookies = parseCookies(req);
  const sessionId = cookies[PANEL_SESSION_COOKIE];
  const session = sessionId ? panelSessions.get(sessionId) : null;
  if (session && (session.channelId === currentChannel.id || session.channelLogin === currentChannel.login)) {
    return session;
  }
  return getFallbackOwnerActor(state, currentChannel) || {
    authenticated: false,
    isOwner: false,
    role: 'guest',
    roleLabel: 'Invitado',
    login: '',
    displayName: '',
    permissions: [],
    memberId: '',
    channelId: currentChannel.id,
    channelLogin: currentChannel.login,
  };
}

function getPanelSessionPayload(actor, currentChannel) {
  return {
    authenticated: Boolean(actor?.authenticated),
    user: actor?.login || '',
    displayName: actor?.displayName || actor?.login || '',
    role: actor?.role || 'guest',
    roleLabel: actor?.roleLabel || 'Invitado',
    isOwner: Boolean(actor?.isOwner),
    permissions: getValidTeamPermissionIds(actor?.permissions || []),
    memberId: actor?.memberId || '',
    activeStreamerId: currentChannel.id,
    activeStreamerLogin: currentChannel.login,
  };
}

function getApiPermissionRequirement(method, pathname) {
  if (method === 'GET' && ['/api/state', '/api/session', '/api/health', '/api/twitch-bot/status'].includes(pathname)) return null;
  if (method === 'POST' && pathname === '/api/logout') return null;
  if (pathname === '/api/team-members' || pathname.startsWith('/api/team-members/')) return { ownerOnly: true };
  if (pathname === '/api/connect-twitch' || pathname === '/api/twitch-bot/reconnect') return { ownerOnly: true };
  if (pathname === '/api/commands/generate' || pathname === '/api/commands' || pathname.startsWith('/api/commands/') || pathname === '/api/simulate') {
    return { permission: 'commands.manage' };
  }
  if (pathname === '/api/databases' || pathname.startsWith('/api/databases/') || pathname === '/api/records' || pathname.startsWith('/api/records/')) {
    return { permission: 'points.manage' };
  }
  if (pathname === '/api/song-requests' || pathname.startsWith('/api/song-requests/')) return { permission: 'songs.manage' };
  if (pathname === '/api/giveaways' || pathname.startsWith('/api/giveaways/')) return { permission: 'giveaways.manage' };
  if (pathname.startsWith('/api/widgets/')) return { permission: 'widgets.manage' };
  if (pathname.startsWith('/api/integrations/')) return { permission: 'integrations.manage' };
  if (pathname.startsWith('/api/moderation/')) return { permission: 'moderation.manage' };
  return null;
}

function panelActorHasRequirement(actor, requirement) {
  if (!requirement) return true;
  if (!actor?.authenticated) return false;
  if (actor.isOwner) return true;
  if (requirement.ownerOnly) return false;
  return Boolean(requirement.permission && getValidTeamPermissionIds(actor.permissions).includes(requirement.permission));
}

function getPermissionDeniedMessage(requirement) {
  if (requirement?.ownerOnly) {
    return 'Solo el streamer puede hacer esta accion.';
  }
  const label = TEAM_PERMISSION_DEFINITIONS.find((permission) => permission.id === requirement?.permission)?.label || 'esta seccion';
  return `Tu usuario no tiene permiso para gestionar ${label}.`;
}

function nowIso() {
  return new Date().toISOString();
}

function id(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function normalizeText(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function titleCase(value) {
  return String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function slugify(value) {
  const slug = normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);

  return slug || 'comando';
}

function stripCommandTrigger(value) {
  const text = normalizeText(value);
  const match = text.match(/![a-z0-9_-]+/i);
  return match ? match[0] : '';
}

function normalizeCommandTrigger(value, fallback = '!comando') {
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  return raw.startsWith('!') ? raw : `!${slugify(raw)}`;
}

function normalizeUserName(value) {
  return String(value || '')
    .trim()
    .replace(/^@/, '');
}

function getDefaultChannelIdentity() {
  return {
    id: 'demo-channel',
    login: 'sunrisebot_demo',
  };
}

function getStateChannelIdentity(state) {
  const twitch = state?.streamer?.twitch || {};
  const fallback = getDefaultChannelIdentity();
  const login = normalizeUserName(twitch.login || twitch.channelName || fallback.login).toLowerCase();
  return {
    id: String(twitch.userId || login || fallback.id).trim(),
    login: login || fallback.login,
  };
}

function getEventChannelIdentity(event, broadcasterAuth = null) {
  const fallback = getDefaultChannelIdentity();
  const login = normalizeUserName(event?.broadcaster_user_login || event?.broadcaster_user_name || broadcasterAuth?.login || fallback.login).toLowerCase();
  return {
    id: String(event?.broadcaster_user_id || broadcasterAuth?.userId || login || fallback.id).trim(),
    login: login || fallback.login,
  };
}

function commandBelongsToChannel(command, channel) {
  if (!command) return false;
  const commandChannelId = String(command.channelId || '').trim();
  const commandChannelLogin = normalizeUserName(command.channelLogin || '').toLowerCase();
  return commandChannelId
    ? commandChannelId === channel.id
    : commandChannelLogin
      ? commandChannelLogin === channel.login
      : true;
}

function recordBelongsToChannel(record, channel) {
  if (!record) return false;
  const recordChannelId = String(record.channelId || '').trim();
  const recordChannelLogin = normalizeUserName(record.channelLogin || '').toLowerCase();
  return recordChannelId
    ? recordChannelId === channel.id
    : recordChannelLogin
      ? recordChannelLogin === channel.login
      : true;
}

function databaseBelongsToChannel(database, channel) {
  if (!database) return false;
  const databaseChannelId = String(database.channelId || '').trim();
  const databaseChannelLogin = normalizeUserName(database.channelLogin || '').toLowerCase();
  return databaseChannelId
    ? databaseChannelId === channel.id
    : databaseChannelLogin
      ? databaseChannelLogin === channel.login
      : true;
}

function getChannelCommands(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.commands) ? state.commands : []).filter((command) => commandBelongsToChannel(command, channel));
}

function getChannelRecords(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.records) ? state.records : []).filter((record) => recordBelongsToChannel(record, channel));
}

function getChannelDatabases(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.databases) ? state.databases : []).filter((database) => databaseBelongsToChannel(database, channel));
}

function logBelongsToChannel(log, channel) {
  if (!log) return false;
  const logChannelId = String(log.channelId || '').trim();
  const logChannelLogin = normalizeUserName(log.channelLogin || '').toLowerCase();
  return logChannelId
    ? logChannelId === channel.id
    : logChannelLogin
      ? logChannelLogin === channel.login
      : true;
}

function getChannelLogs(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.logs) ? state.logs : []).filter((log) => logBelongsToChannel(log, channel));
}

function regularBelongsToChannel(regular, channel) {
  if (!regular) return false;
  const regularChannelId = String(regular.channelId || '').trim();
  const regularChannelLogin = normalizeUserName(regular.channelLogin || '').toLowerCase();
  return regularChannelId
    ? regularChannelId === channel.id
    : regularChannelLogin
      ? regularChannelLogin === channel.login
      : true;
}

function getChannelRegulars(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.regulars) ? state.regulars : [])
    .filter((regular) => regularBelongsToChannel(regular, channel))
    .sort((left, right) => Number(right.messageCount || 0) - Number(left.messageCount || 0));
}

function songRequestBelongsToChannel(request, channel) {
  if (!request) return false;
  const requestChannelId = String(request.channelId || '').trim();
  const requestChannelLogin = normalizeUserName(request.channelLogin || '').toLowerCase();
  return requestChannelId
    ? requestChannelId === channel.id
    : requestChannelLogin
      ? requestChannelLogin === channel.login
      : true;
}

function getChannelSongRequests(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.songRequests) ? state.songRequests : [])
    .filter((request) => songRequestBelongsToChannel(request, channel));
}

function giveawayBelongsToChannel(giveaway, channel) {
  if (!giveaway) return false;
  const giveawayChannelId = String(giveaway.channelId || '').trim();
  const giveawayChannelLogin = normalizeUserName(giveaway.channelLogin || '').toLowerCase();
  return giveawayChannelId
    ? giveawayChannelId === channel.id
    : giveawayChannelLogin
      ? giveawayChannelLogin === channel.login
      : true;
}

function getChannelGiveaways(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.giveaways) ? state.giveaways : [])
    .filter((giveaway) => giveawayBelongsToChannel(giveaway, channel))
    .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
}

function chatMessageBelongsToChannel(message, channel) {
  if (!message) return false;
  const messageChannelId = String(message.channelId || '').trim();
  const messageChannelLogin = normalizeUserName(message.channelLogin || '').toLowerCase();
  return messageChannelId
    ? messageChannelId === channel.id
    : messageChannelLogin
      ? messageChannelLogin === channel.login
      : true;
}

function getChannelChatMessages(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.chatMessages) ? state.chatMessages : [])
    .filter((message) => chatMessageBelongsToChannel(message, channel))
    .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
}

function apiIntegrationBelongsToChannel(api, channel) {
  if (!api) return false;
  const apiChannelId = String(api.channelId || '').trim();
  const apiChannelLogin = normalizeUserName(api.channelLogin || '').toLowerCase();
  return apiChannelId
    ? apiChannelId === channel.id
    : apiChannelLogin
      ? apiChannelLogin === channel.login
      : true;
}

function getChannelApiIntegrations(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.apiIntegrations) ? state.apiIntegrations : [])
    .filter((api) => apiIntegrationBelongsToChannel(api, channel))
    .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
}

function widgetBelongsToChannel(widget, channel) {
  if (!widget) return false;
  const widgetChannelId = String(widget.channelId || '').trim();
  const widgetChannelLogin = normalizeUserName(widget.channelLogin || '').toLowerCase();
  return widgetChannelId
    ? widgetChannelId === channel.id
    : widgetChannelLogin
      ? widgetChannelLogin === channel.login
      : true;
}

function getChannelWidgets(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.widgets) ? state.widgets : [])
    .filter((widget) => widgetBelongsToChannel(widget, channel))
    .sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
}

const TEAM_PERMISSION_DEFINITIONS = [
  { id: 'commands.manage', label: 'Comandos' },
  { id: 'songs.manage', label: 'Song Requests' },
  { id: 'giveaways.manage', label: 'Giveaways' },
  { id: 'moderation.manage', label: 'Moderacion' },
  { id: 'points.manage', label: 'Puntos y datos' },
  { id: 'widgets.manage', label: 'OBS Widgets' },
  { id: 'integrations.manage', label: 'Integraciones' },
  { id: 'logs.view', label: 'Ver logs' },
];

function getValidTeamPermissionIds(permissions = null) {
  const validIds = TEAM_PERMISSION_DEFINITIONS.map((permission) => permission.id);
  if (!Array.isArray(permissions)) return validIds;
  const validSet = new Set(validIds);
  return permissions.map((permission) => String(permission || '').trim()).filter((permission) => validSet.has(permission));
}

function getTeamRoleLabel(role) {
  if (role === 'owner') return 'Streamer';
  if (role === 'manager') return 'Manager';
  if (role === 'viewer') return 'Solo lectura';
  return 'Moderador';
}

function teamMemberBelongsToChannel(member, channel) {
  if (!member) return false;
  const memberChannelId = String(member.channelId || '').trim();
  const memberChannelLogin = normalizeUserName(member.channelLogin || '').toLowerCase();
  return memberChannelId
    ? memberChannelId === channel.id
    : memberChannelLogin
      ? memberChannelLogin === channel.login
      : true;
}

function normalizeTeamMember(member, channel) {
  const safe = member && typeof member === 'object' ? member : {};
  const validPermissions = new Set(getValidTeamPermissionIds());
  const permissions = Array.isArray(safe.permissions)
    ? safe.permissions.map((permission) => String(permission || '').trim()).filter((permission) => validPermissions.has(permission))
    : [];
  const now = nowIso();

  return attachChannelToItem({
    id: String(safe.id || id('team')).trim(),
    twitchLogin: normalizeUserName(safe.twitchLogin || safe.login || safe.user || '').toLowerCase(),
    displayName: String(safe.displayName || safe.twitchLogin || safe.login || '').trim(),
    role: ['owner', 'manager', 'moderator', 'viewer'].includes(safe.role) ? safe.role : 'moderator',
    permissions,
    notes: String(safe.notes || '').trim(),
    enabled: safe.enabled === undefined ? true : Boolean(safe.enabled),
    createdAt: safe.createdAt || now,
    updatedAt: safe.updatedAt || now,
  }, channel);
}

function getTeamMemberPayload(body, existing = null) {
  const safe = body && typeof body === 'object' ? body : {};
  const validPermissions = new Set(getValidTeamPermissionIds());
  const permissions = Array.isArray(safe.permissions)
    ? safe.permissions.map((permission) => String(permission || '').trim()).filter((permission) => validPermissions.has(permission))
    : existing?.permissions || [];

  return {
    twitchLogin: normalizeUserName(safe.twitchLogin || safe.login || existing?.twitchLogin || '').toLowerCase(),
    displayName: String(safe.displayName || existing?.displayName || safe.twitchLogin || '').trim(),
    role: ['manager', 'moderator', 'viewer'].includes(safe.role) ? safe.role : existing?.role || 'moderator',
    permissions,
    notes: String(safe.notes || existing?.notes || '').trim(),
    enabled: safe.enabled === undefined ? existing?.enabled ?? true : Boolean(safe.enabled),
  };
}

function getChannelTeamMembers(state, channel = getStateChannelIdentity(state)) {
  return (Array.isArray(state?.teamMembers) ? state.teamMembers : [])
    .filter((member) => teamMemberBelongsToChannel(member, channel))
    .map((member) => normalizeTeamMember(member, channel))
    .sort((left, right) => String(left.twitchLogin || '').localeCompare(String(right.twitchLogin || ''), 'es', { sensitivity: 'base' }));
}

function normalizeApiIntegration(api, channel) {
  const safe = api && typeof api === 'object' ? api : {};
  return attachChannelToItem({
    id: String(safe.id || id('api')).trim(),
    name: String(safe.name || 'API externa').trim(),
    provider: String(safe.provider || '').trim(),
    baseUrl: String(safe.baseUrl || '').trim(),
    authHeader: String(safe.authHeader || '').trim(),
    secret: String(safe.secret || '').trim(),
    hasSecret: Boolean(safe.secret || safe.hasSecret),
    notes: String(safe.notes || '').trim(),
    createdAt: safe.createdAt || nowIso(),
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getApiIntegrationPayload(body = {}) {
  return {
    name: String(body.name || '').trim(),
    provider: String(body.provider || '').trim(),
    baseUrl: String(body.baseUrl || '').trim(),
    authHeader: String(body.authHeader || '').trim(),
    secret: String(body.secret || '').trim(),
    notes: String(body.notes || '').trim(),
  };
}

function getBingoCoordinate(index, size) {
  const row = Math.floor(index / size);
  const col = index % size;
  return `${String.fromCharCode(65 + row)}${col + 1}`;
}

function normalizeBingoWidget(widget, channel) {
  const safe = widget && typeof widget === 'object' ? widget : {};
  const size = Math.max(3, Math.min(8, Math.round(Number(safe.size || 5))));
  const totalCells = size * size;
  const sourceCells = Array.isArray(safe.cells) ? safe.cells : [];
  const sourceItems = Array.isArray(safe.items) ? safe.items : [];
  const cells = Array.from({ length: totalCells }, (_, index) => {
    const current = sourceCells[index] || {};
    const label = String(current.label || sourceItems[index] || `Casilla ${getBingoCoordinate(index, size)}`).trim();
    return {
      id: String(current.id || `cell_${index}`).trim(),
      coordinate: getBingoCoordinate(index, size).toLowerCase(),
      label,
      marked: Boolean(current.marked),
      markedBy: normalizeUserName(current.markedBy || ''),
      markedAt: current.markedAt || null,
    };
  });

  return attachChannelToItem({
    id: String(safe.id || id('bingo')).trim(),
    type: 'bingo',
    title: String(safe.title || 'Bingo del stream').trim(),
    size,
    active: safe.active === undefined ? true : Boolean(safe.active),
    cells,
    createdAt: safe.createdAt || nowIso(),
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getBingoPayload(body = {}) {
  const size = Math.max(3, Math.min(8, Math.round(Number(body.size || 5))));
  const totalCells = size * size;
  const items = Array.isArray(body.items)
    ? body.items
    : String(body.items || '')
      .split(/\r?\n/)
      .map((item) => item.trim())
      .filter(Boolean);

  return {
    title: String(body.title || 'Bingo del stream').trim(),
    size,
    items: Array.from({ length: totalCells }, (_, index) => String(items[index] || '').trim() || `Casilla ${getBingoCoordinate(index, size)}`),
  };
}

function normalizeHexColor(value, fallback) {
  const color = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

function normalizeGoalWidget(widget, channel) {
  const safe = widget && typeof widget === 'object' ? widget : {};
  const style = safe.style && typeof safe.style === 'object' ? safe.style : {};
  const goalType = ['followers', 'subs', 'bits', 'donations', 'custom'].includes(String(safe.goalType || ''))
    ? String(safe.goalType)
    : 'custom';
  const target = Math.max(1, Math.round(Number(safe.target || 100)));
  const current = Math.max(0, Math.round(Number(safe.current || 0)));

  return attachChannelToItem({
    id: String(safe.id || id('goal')).trim(),
    type: 'goal',
    goalType,
    title: String(safe.title || 'Meta del stream').trim(),
    current,
    target,
    caption: String(safe.caption || '').trim(),
    style: {
      accent: normalizeHexColor(style.accent, '#ffa43d'),
      backgroundMode: ['solid', 'gradient'].includes(String(style.backgroundMode || ''))
        ? String(style.backgroundMode)
        : 'solid',
      gradientColorCount: Number(style.gradientColorCount) === 3 ? 3 : 2,
      background: normalizeHexColor(style.background, '#101820'),
      background2: normalizeHexColor(style.background2, '#2d3642'),
      background3: normalizeHexColor(style.background3, '#243241'),
      gradientDirection: ['horizontal', 'vertical', 'center'].includes(String(style.gradientDirection || ''))
        ? String(style.gradientDirection)
        : 'horizontal',
      textColor: normalizeHexColor(style.textColor, '#f4efe8'),
      font: ['Manrope', 'Space Grotesk', 'Arial', 'Georgia', 'Verdana'].includes(String(style.font || ''))
        ? String(style.font)
        : 'Manrope',
      size: ['compact', 'normal', 'large'].includes(String(style.size || ''))
        ? String(style.size)
        : 'normal',
    },
    createdAt: safe.createdAt || nowIso(),
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getGoalPayload(body = {}) {
  const style = body.style && typeof body.style === 'object' ? body.style : {};
  return {
    goalType: String(body.goalType || 'custom').trim(),
    title: String(body.title || 'Meta del stream').trim(),
    current: Math.max(0, Math.round(Number(body.current || 0))),
    target: Math.max(1, Math.round(Number(body.target || 100))),
    caption: String(body.caption || '').trim(),
    style,
  };
}

function normalizeTelestratorAsset(asset = {}) {
  const type = ['image', 'gif', 'audio', 'video', 'text'].includes(String(asset.type || '')) ? String(asset.type) : 'image';
  const fallbackWidth = Math.max(8, Math.min(100, Number(asset.size || 28)));
  const fallbackHeight = type === 'text' ? Math.max(6, Math.min(100, Number(asset.height || 12))) : Math.max(6, Math.min(100, Number(asset.height || fallbackWidth * 0.62)));
  return {
    id: String(asset.id || id('asset')).trim(),
    type,
    name: String(asset.name || (type === 'audio' ? 'Audio' : type === 'video' ? 'Video' : type === 'text' ? 'Texto' : 'Asset')).trim(),
    url: String(asset.url || '').trim(),
    text: String(asset.text || '').trim(),
    visible: asset.visible === undefined ? type !== 'audio' : Boolean(asset.visible),
    x: Number.isFinite(Number(asset.x)) ? Number(asset.x) : 50,
    y: Number.isFinite(Number(asset.y)) ? Number(asset.y) : 50,
    width: Math.max(8, Math.min(100, Number(asset.width || fallbackWidth))),
    height: fallbackHeight,
    size: fallbackWidth,
    createdAt: asset.createdAt || nowIso(),
  };
}

function normalizeTelestratorDrawing(drawing = {}) {
  const points = Array.isArray(drawing.points)
    ? drawing.points
      .map((point) => ({
        x: Number.isFinite(Number(point?.x)) ? Number(point.x) : 0,
        y: Number.isFinite(Number(point?.y)) ? Number(point.y) : 0,
      }))
      .slice(0, 600)
    : [];

  return {
    id: String(drawing.id || id('stroke')).trim(),
    color: normalizeHexColor(drawing.color, '#ff3d3d'),
    width: Math.max(2, Math.min(48, Number(drawing.width || 8))),
    visible: drawing.visible === undefined ? true : Boolean(drawing.visible),
    points,
    createdAt: drawing.createdAt || nowIso(),
  };
}

function normalizeTelestratorSoundSlot(slot = {}, index = 0) {
  return {
    slot: Math.max(0, Math.min(9, Math.round(Number(slot.slot ?? index)))),
    name: String(slot.name || '').trim(),
    url: String(slot.url || '').trim(),
  };
}

function normalizeTelestratorWidget(widget, channel) {
  const safe = widget && typeof widget === 'object' ? widget : {};
  const safeZone = safe.safeZone && typeof safe.safeZone === 'object' ? safe.safeZone : {};
  const sourceSounds = Array.isArray(safe.sounds) ? safe.sounds : [];
  const soundEvent = safe.soundEvent && typeof safe.soundEvent === 'object' ? safe.soundEvent : null;

  return attachChannelToItem({
    id: String(safe.id || id('telestrator')).trim(),
    type: 'telestrator',
    title: String(safe.title || 'Telestrator del stream').trim(),
    token: String(safe.token || crypto.randomBytes(12).toString('hex')).trim(),
    active: safe.active === undefined ? true : Boolean(safe.active),
    safeZone: {
      width: Math.max(320, Math.min(1920, Math.round(Number(safeZone.width || 1280)))),
      height: Math.max(180, Math.min(1080, Math.round(Number(safeZone.height || 720)))),
    },
    assets: (Array.isArray(safe.assets) ? safe.assets : []).map(normalizeTelestratorAsset).slice(0, 80),
    drawings: (Array.isArray(safe.drawings) ? safe.drawings : []).map(normalizeTelestratorDrawing).filter((drawing) => drawing.points.length > 1).slice(-120),
    sounds: Array.from({ length: 10 }, (_, index) => normalizeTelestratorSoundSlot(sourceSounds[index] || { slot: index }, index)),
    soundEvent: soundEvent
      ? {
        slot: Math.max(0, Math.min(9, Math.round(Number(soundEvent.slot || 0)))),
        nonce: String(soundEvent.nonce || '').trim(),
        createdAt: soundEvent.createdAt || nowIso(),
      }
      : null,
    createdAt: safe.createdAt || nowIso(),
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getTelestratorPayload(body = {}) {
  return {
    title: String(body.title || 'Telestrator del stream').trim(),
    safeZone: body.safeZone && typeof body.safeZone === 'object' ? body.safeZone : {},
  };
}

function createDefaultModerationSettings(timestamp = nowIso()) {
  return [
    {
      id: 'blacklist',
      title: 'Blacklist Words/Phrases',
      description: 'Bloquea palabras, frases o patrones que no quieres en el chat.',
      icon: '🚫',
      enabled: false,
      action: 'warn',
      timeoutSeconds: 60,
      settings: { words: [], rules: [] },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'excess-caps',
      title: 'Excess Caps',
      description: 'Detecta mensajes con demasiadas mayusculas.',
      icon: 'A',
      enabled: true,
      action: 'warn',
      timeoutSeconds: 30,
      settings: { minLength: 12, percent: 70 },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'excess-emotes',
      title: 'Excess Emotes',
      description: 'Detecta abuso de emotes en un mismo mensaje.',
      icon: '😵',
      enabled: true,
      action: 'warn',
      timeoutSeconds: 30,
      settings: { maxEmotes: 8 },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'links',
      title: 'Links',
      description: 'Detecta links no permitidos.',
      icon: '🔗',
      enabled: true,
      action: 'warn',
      timeoutSeconds: 60,
      settings: { allowlist: ['twitch.tv', 'youtube.com', 'youtu.be', 'spotify.com', 'soundcloud.com'] },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'excess-symbols',
      title: 'Excess Symbols',
      description: 'Detecta mensajes con demasiados simbolos repetidos.',
      icon: '*',
      enabled: true,
      action: 'warn',
      timeoutSeconds: 30,
      settings: { maxSymbols: 12 },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'repetitions',
      title: 'Repetitions',
      description: 'Detecta palabras repetidas o spam de frases.',
      icon: '↻',
      enabled: false,
      action: 'warn',
      timeoutSeconds: 30,
      settings: { maxRepeatedWord: 4 },
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'shared-chat',
      title: 'Shared Chat',
      description: 'Filtra mensajes enviados desde otros canales compartidos.',
      icon: '⛃',
      enabled: false,
      action: 'warn',
      timeoutSeconds: 30,
      settings: {},
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ];
}

function normalizeGiveawayParticipant(participant = {}) {
  const login = normalizeUserName(participant.login || participant.user || participant.displayName || '');
  const level = ['Owner', 'Moderator', 'VIP', 'Subscriber', 'Everyone'].includes(participant.level)
    ? participant.level
    : 'Everyone';
  return {
    id: String(participant.id || participant.userId || login || id('participant')).trim(),
    userId: String(participant.userId || participant.id || '').trim(),
    login,
    displayName: String(participant.displayName || login).trim(),
    level,
    weight: Math.max(1, Number(participant.weight || 1) || 1),
    joinedAt: participant.joinedAt || nowIso(),
  };
}

function normalizeGiveaway(giveaway, channel) {
  const safe = giveaway && typeof giveaway === 'object' ? giveaway : {};
  const keyword = normalizeText(safe.keyword || '').trim();
  const status = ['active', 'ended', 'cancelled'].includes(safe.status) ? safe.status : 'active';
  const multipliers = safe.multipliers && typeof safe.multipliers === 'object' ? safe.multipliers : {};
  const participantMap = new Map();
  for (const participant of Array.isArray(safe.participants) ? safe.participants : []) {
    const normalized = normalizeGiveawayParticipant(participant);
    if (normalized.login) participantMap.set(normalized.login.toLowerCase(), normalized);
  }

  const winner = safe.winner && typeof safe.winner === 'object'
    ? normalizeGiveawayParticipant(safe.winner)
    : null;

  return attachChannelToItem({
    id: String(safe.id || id('giveaway')).trim(),
    keyword,
    title: String(safe.title || keyword || 'Sorteo').trim(),
    status,
    multipliers: {
      subscribers: Math.max(1, Number(multipliers.subscribers || 1) || 1),
      moderators: Math.max(1, Number(multipliers.moderators || 1) || 1),
      vips: Math.max(1, Number(multipliers.vips || 1) || 1),
    },
    participants: [...participantMap.values()],
    winner,
    createdAt: safe.createdAt || nowIso(),
    startedAt: safe.startedAt || safe.createdAt || nowIso(),
    endedAt: safe.endedAt || null,
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getGiveawayPayload(body = {}) {
  const subscribersWeight = Math.max(1, Number(body.subscribersWeight || (body.subscribersBoost ? 2 : 1)) || 1);
  const moderatorsWeight = Math.max(1, Number(body.moderatorsWeight || (body.moderatorsBoost ? 3 : 1)) || 1);
  const vipsWeight = Math.max(1, Number(body.vipsWeight || (body.vipsBoost ? 2 : 1)) || 1);

  return {
    keyword: String(body.keyword || '').replace(/^!+/, '').trim().toLowerCase(),
    title: String(body.title || '').trim(),
    multipliers: {
      subscribers: subscribersWeight,
      moderators: moderatorsWeight,
      vips: vipsWeight,
    },
  };
}

function appendChatMessage(state, event, messageText, user, channel) {
  state.chatMessages = Array.isArray(state.chatMessages) ? state.chatMessages : [];
  const message = attachChannelToItem({
    id: String(event?.message_id || id('chat')).trim(),
    userId: String(event?.chatter_user_id || '').trim(),
    login: normalizeUserName(user).toLowerCase(),
    displayName: String(event?.chatter_user_name || event?.chatter_user_login || user || 'usuario').trim(),
    level: getChatterLevel(event, user, channel),
    text: String(messageText || '').trim().slice(0, 500),
    createdAt: nowIso(),
  }, channel);

  state.chatMessages = [
    message,
    ...state.chatMessages.filter((item) => String(item.id || '') !== message.id),
  ].slice(0, 120);
}

function getActiveGiveaways(state, channel) {
  return getChannelGiveaways(state, channel).filter((giveaway) => giveaway.status === 'active');
}

function getActiveGiveaway(state, channel) {
  return getActiveGiveaways(state, channel)[0] || null;
}

function getGiveawayWeight(giveaway, level) {
  if (level === 'Owner' || level === 'Moderator') return Number(giveaway.multipliers?.moderators || 1);
  if (level === 'VIP') return Number(giveaway.multipliers?.vips || 1);
  if (level === 'Subscriber') return Number(giveaway.multipliers?.subscribers || 1);
  return 1;
}

function tryRegisterGiveawayParticipant(state, event, messageText, user, channel) {
  const giveaway = getActiveGiveaways(state, channel)
    .find((item) => normalizeText(messageText) === normalizeText(item.keyword));
  if (!giveaway?.keyword) return null;

  const login = normalizeUserName(user).toLowerCase();
  if (!login) return null;
  giveaway.participants = Array.isArray(giveaway.participants) ? giveaway.participants : [];
  if (giveaway.participants.some((participant) => normalizeUserName(participant.login).toLowerCase() === login)) {
    return { giveaway, added: false };
  }

  const level = getChatterLevel(event, user, channel);
  const participant = normalizeGiveawayParticipant({
    userId: event?.chatter_user_id || '',
    login,
    displayName: event?.chatter_user_name || event?.chatter_user_login || user,
    level,
    weight: getGiveawayWeight(giveaway, level),
    joinedAt: nowIso(),
  });
  giveaway.participants.push(participant);
  giveaway.updatedAt = nowIso();
  return { giveaway, participant, added: true };
}

function parseBingoCommand(messageText) {
  const firstToken = String(messageText || '').trim().split(/\s+/)[0].toLowerCase();
  const match = firstToken.match(/^!([a-h])([1-8])$/);
  if (!match) return '';
  return `${match[1]}${match[2]}`;
}

function markBingoCellFromChat(state, messageText, user, channel) {
  const coordinate = parseBingoCommand(messageText);
  if (!coordinate) return null;

  const activeBingos = getChannelWidgets(state, channel)
    .filter((widget) => widget.type === 'bingo' && widget.active);

  for (const widget of activeBingos) {
    const index = state.widgets.findIndex((item) => item.id === widget.id && widgetBelongsToChannel(item, channel));
    if (index === -1) continue;

    const bingo = normalizeBingoWidget(state.widgets[index], channel);
    const cellIndex = bingo.cells.findIndex((cell) => cell.coordinate === coordinate);
    if (cellIndex === -1) continue;

    if (!bingo.cells[cellIndex].marked) {
      bingo.cells[cellIndex] = {
        ...bingo.cells[cellIndex],
        marked: true,
        markedBy: normalizeUserName(user),
        markedAt: nowIso(),
      };
      bingo.updatedAt = nowIso();
      state.widgets[index] = bingo;
      return { marked: true, bingo, coordinate };
    }

    return { marked: false, bingo, coordinate };
  }

  return null;
}

function pickGiveawayWinner(giveaway) {
  const participants = Array.isArray(giveaway?.participants) ? giveaway.participants : [];
  const totalWeight = participants.reduce((sum, participant) => sum + Math.max(1, Number(participant.weight || 1) || 1), 0);
  if (!participants.length || totalWeight <= 0) return null;

  let ticket = Math.random() * totalWeight;
  for (const participant of participants) {
    ticket -= Math.max(1, Number(participant.weight || 1) || 1);
    if (ticket <= 0) return participant;
  }
  return participants[participants.length - 1] || null;
}

function normalizeModerationSettings(settings, channel) {
  const byId = new Map((Array.isArray(settings) ? settings : []).map((setting) => [String(setting.id || ''), setting]));
  return createDefaultModerationSettings().map((fallback) => {
    const current = byId.get(fallback.id) || {};
    return attachChannelToItem({
      ...fallback,
      ...current,
      id: fallback.id,
      title: fallback.title,
      description: fallback.description,
      icon: fallback.icon,
      enabled: current.enabled === undefined ? fallback.enabled : Boolean(current.enabled),
      action: ['warn', 'delete', 'timeout', 'ban'].includes(current.action) ? current.action : fallback.action,
      timeoutSeconds: Number.isFinite(Number(current.timeoutSeconds))
        ? Math.max(5, Math.min(1209600, Math.round(Number(current.timeoutSeconds))))
        : fallback.timeoutSeconds,
      settings: normalizeModerationRuleSettings(fallback.id, current.settings || fallback.settings, fallback),
      createdAt: current.createdAt || fallback.createdAt,
      updatedAt: current.updatedAt || fallback.updatedAt,
    }, channel);
  });
}

function normalizeModerationRuleSettings(settingId, settings = {}, fallback = {}) {
  const safeSettings = settings && typeof settings === 'object' ? settings : {};
  if (settingId !== 'blacklist') return safeSettings;

  const legacyWords = Array.isArray(safeSettings.words) ? safeSettings.words : [];
  const rawRules = Array.isArray(safeSettings.rules) && safeSettings.rules.length
    ? safeSettings.rules
    : legacyWords.map((word, index) => ({
      id: `legacy_${index}`,
      phrase: word,
      action: fallback.action || 'timeout',
      timeoutMinutes: Math.max(1, Math.round(Number(fallback.timeoutSeconds || 60) / 60)),
    }));

  const rules = rawRules
    .map((rule, index) => {
      const action = ['delete', 'timeout', 'ban'].includes(rule?.action) ? rule.action : 'timeout';
      return {
        id: String(rule?.id || `rule_${index}`).trim(),
        phrase: String(rule?.phrase || rule?.word || '').trim(),
        action,
      timeoutMinutes: action === 'timeout'
        ? Math.max(1, Math.min(20160, Math.round(Number(rule?.timeoutMinutes || 5))))
        : 0,
      };
    })
    .filter((rule) => rule.phrase);

  return {
    ...safeSettings,
    rules,
    words: rules.map((rule) => rule.phrase),
  };
}

function moderationBelongsToChannel(setting, channel) {
  if (!setting) return false;
  const settingChannelId = String(setting.channelId || '').trim();
  const settingChannelLogin = normalizeUserName(setting.channelLogin || '').toLowerCase();
  return settingChannelId
    ? settingChannelId === channel.id
    : settingChannelLogin
      ? settingChannelLogin === channel.login
      : true;
}

function getChannelModerationSettings(state, channel = getStateChannelIdentity(state)) {
  return normalizeModerationSettings(
    (Array.isArray(state?.moderationSettings) ? state.moderationSettings : []).filter((setting) => moderationBelongsToChannel(setting, channel)),
    channel
  );
}

function attachChannelToItem(item, channel) {
  return {
    ...item,
    channelId: String(item.channelId || channel.id).trim(),
    channelLogin: normalizeUserName(item.channelLogin || channel.login).toLowerCase(),
  };
}

function upsertStreamerProfile(state, channel) {
  state.streamers = Array.isArray(state.streamers) ? state.streamers : [];
  const now = nowIso();
  const index = state.streamers.findIndex((streamer) => {
    const streamerId = String(streamer.id || '').trim();
    const streamerLogin = normalizeUserName(streamer.login || '').toLowerCase();
    return streamerId ? streamerId === channel.id : streamerLogin === channel.login;
  });
  const profile = {
    id: channel.id,
    login: channel.login,
    displayName: channel.displayName || channel.login,
    lastActiveAt: now,
    connectedAt: index >= 0 ? state.streamers[index].connectedAt || now : now,
  };

  if (index >= 0) {
    state.streamers[index] = {
      ...state.streamers[index],
      ...profile,
    };
  } else {
    state.streamers.unshift(profile);
  }

  state.activeStreamerId = channel.id;
  return profile;
}

function normalizeDatabaseField(field, index = 0) {
  const name = String(field?.name || field || '').trim();
  const slug = slugify(name || `campo-${index + 1}`);
  const type = ['texto', 'numero', 'fecha', 'si-no'].includes(field?.type) ? field.type : 'texto';
  return {
    id: String(field?.id || `field_${slug}`).trim(),
    name: name || `Campo ${index + 1}`,
    type,
  };
}

function normalizeDatabase(database, channel) {
  const safe = database && typeof database === 'object' ? database : {};
  const fields = Array.isArray(safe.fields) ? safe.fields.map(normalizeDatabaseField).filter((field) => field.name) : [];
  const safeFields = fields.length ? fields : [normalizeDatabaseField('usuario'), normalizeDatabaseField('valor')];
  const fieldIds = new Set(safeFields.map((field) => field.id));
  const rows = Array.isArray(safe.rows) ? safe.rows.map((row) => {
    const values = row?.values && typeof row.values === 'object' ? row.values : {};
    const filteredValues = {};
    for (const field of safeFields) {
      filteredValues[field.id] = String(values[field.id] ?? values[field.name] ?? '').trim();
    }
    for (const [key, value] of Object.entries(values)) {
      if (!fieldIds.has(key)) continue;
      filteredValues[key] = String(value ?? '').trim();
    }
    return {
      id: String(row?.id || id('dbrow')).trim(),
      values: filteredValues,
      createdAt: row?.createdAt || nowIso(),
      updatedAt: row?.updatedAt || row?.createdAt || nowIso(),
    };
  }) : [];

  return attachChannelToItem({
    id: String(safe.id || id('db')).trim(),
    name: String(safe.name || 'Base sin nombre').trim(),
    description: String(safe.description || '').trim(),
    fields: safeFields,
    rows,
    createdAt: safe.createdAt || nowIso(),
    updatedAt: safe.updatedAt || safe.createdAt || nowIso(),
  }, channel);
}

function getDatabasePayload(body, existing = null) {
  const name = String(body.name || existing?.name || '').trim();
  const description = String(body.description || existing?.description || '').trim();
  const rawFields = Array.isArray(body.fields)
    ? body.fields
    : String(body.fields || '')
      .split(',')
      .map((field) => field.trim())
      .filter(Boolean);
  const fields = rawFields.map(normalizeDatabaseField).filter((field) => field.name);

  return {
    name,
    description,
    fields: fields.length ? fields : existing?.fields || [],
  };
}

function getDatabaseRowPayload(database, body) {
  const source = body.values && typeof body.values === 'object' ? body.values : body;
  const values = {};
  for (const field of database.fields || []) {
    values[field.id] = String(source[field.id] ?? source[field.name] ?? '').trim();
  }
  return values;
}

function buildSetupSnapshot(state = null) {
  const twitchReady = isTwitchSetupReady();
  const openaiReady = Boolean(OPENAI_API_KEY);
  const twitchBot = state?.streamer?.twitchBot || {};
  const missingBotChatScopes = getMissingBotChatScopes(twitchBot.scopes);
  const missingBotModerationScopes = getMissingBotModerationScopes(twitchBot.scopes);
  const botReady = Boolean(twitchBot.authenticated && twitchBot.userId && !missingBotChatScopes.length);

  return {
    openai: {
      ready: openaiReady,
      label: 'OpenAI',
      detail: openaiReady ? 'IA real habilitada' : 'Falta OPENAI_API_KEY',
    },
    twitch: {
      ready: twitchReady,
      label: 'Twitch OAuth',
      detail: twitchReady
        ? 'Login real listo con HTTPS local'
        : isHttpsMode()
          ? 'Faltan TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET o TWITCH_REDIRECT_URI'
          : 'TWITCH_REDIRECT_URI debe usar https:// para este flujo',
    },
    twitchBot: {
      ready: botReady,
      label: 'Bot SunriseBOT',
      detail: botReady
        ? missingBotModerationScopes.length
          ? `Bot conectado como @${twitchBot.login || 'sunrisebot'}; faltan permisos extra de moderacion: ${missingBotModerationScopes.join(', ')}`
          : `Bot conectado como @${twitchBot.login || 'sunrisebot'}`
        : twitchBot.authenticated && missingBotChatScopes.length
          ? `Falta reautorizar bot: ${missingBotChatScopes.join(', ')}`
          : 'Falta conectar la cuenta bot',
    },
    deploy: {
      ready: false,
      label: 'Produccion',
      detail: 'Falta elegir hosting y dominio final',
    },
  };
}

function createInitialState() {
  const timestamp = nowIso();
  return {
    meta: {
      version: '0.1.0',
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    streamer: {
      displayName: 'SunriseBOT Demo',
      discordContact: 'tangov91',
      twitch: {
        connected: false,
        channelName: 'sunrisebot_demo',
        userName: 'sunrisebot',
        authenticated: false,
        connectedAt: null,
        callbackUrl: TWITCH_REDIRECT_URI || '',
        login: '',
        displayName: '',
        userId: '',
        scopes: [],
        expiresAt: null,
        validatedAt: null,
      },
      twitchBot: {
        connected: false,
        authenticated: false,
        login: '',
        displayName: '',
        userId: '',
        scopes: [],
        connectedAt: null,
        expiresAt: null,
        validatedAt: null,
        callbackUrl: TWITCH_REDIRECT_URI || '',
      },
      bot: {
        online: true,
        status: 'Modo demo listo',
        lastHeartbeat: timestamp,
      },
    },
    commands: [
      {
        id: 'cmd_ubicacion',
        title: 'Ubicacion del usuario',
        trigger: '!ubicacion',
        goal: 'Responder con la ciudad del usuario que activa el comando.',
        sourceType: 'channel-db',
        template: '@{user} es de {city}.',
        fallback: '@{user} no tiene ubicacion registrada.',
        cooldownSeconds: 30,
        requiredData: ['user', 'city'],
        notes: 'Usa la base de datos del canal.',
        enabled: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'cmd_horario',
        title: 'Horario del canal',
        trigger: '!horario',
        goal: 'Mostrar el horario habitual de directos.',
        sourceType: 'static-text',
        template: 'El horario de {channel} es de lunes a viernes a las 20:00.',
        fallback: 'Aun no hay horario configurado.',
        cooldownSeconds: 20,
        requiredData: ['channel'],
        notes: 'Ejemplo de comando informativo.',
        enabled: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'cmd_reglas',
        title: 'Reglas del canal',
        trigger: '!reglas',
        goal: 'Compartir las reglas del chat.',
        sourceType: 'static-text',
        template: 'Respeta el chat, no spam, no insultos y sigue las indicaciones de moderacion.',
        fallback: 'Las reglas aun no estan cargadas.',
        cooldownSeconds: 45,
        requiredData: [],
        notes: 'Ideal para moderacion basica.',
        enabled: true,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ],
    records: [
      {
        id: 'rec_norte',
        user: 'norte',
        city: 'Rosario',
        status: 'activo',
        notes: 'Demo seed',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'rec_luna',
        user: 'luna',
        city: 'Montevideo',
        status: 'activo',
        notes: 'Demo seed',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      {
        id: 'rec_pixel',
        user: 'pixel',
        city: '',
        status: 'pendiente',
        notes: 'Falta cargar ciudad',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ],
    databases: [
      {
        id: 'db_ejemplo',
        name: 'Ejemplo simple',
        description: 'Una base de ejemplo para guardar datos propios del canal.',
        fields: [
          { id: 'field_usuario', name: 'usuario', type: 'texto' },
          { id: 'field_puntos', name: 'puntos', type: 'numero' },
          { id: 'field_nota', name: 'nota', type: 'texto' },
        ],
        rows: [
          {
            id: 'dbrow_ejemplo',
            values: {
              field_usuario: 'norte',
              field_puntos: '10',
              field_nota: 'Dato de ejemplo',
            },
            createdAt: timestamp,
            updatedAt: timestamp,
          },
        ],
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ],
    giveaways: [],
    chatMessages: [],
    apiIntegrations: [],
    widgets: [],
    teamMembers: [],
    moderationSettings: createDefaultModerationSettings(timestamp),
    logs: [
      {
        id: id('log'),
        type: 'info',
        message: 'SunriseBOT se inicializo con datos de demo.',
        createdAt: timestamp,
      },
      {
        id: id('log'),
        type: 'success',
        message: 'El tablero ya tiene comandos, datos y panel de vista previa.',
        createdAt: timestamp,
      },
    ],
  };
}

function normalizeStateShape(state) {
  const fallback = createInitialState();
  const safeState = state && typeof state === 'object' ? state : {};

  safeState.meta = safeState.meta && typeof safeState.meta === 'object' ? safeState.meta : fallback.meta;
  safeState.streamer = safeState.streamer && typeof safeState.streamer === 'object' ? safeState.streamer : fallback.streamer;
  safeState.streamer.twitch =
    safeState.streamer.twitch && typeof safeState.streamer.twitch === 'object'
      ? normalizeTwitchStateShape(safeState.streamer.twitch)
      : fallback.streamer.twitch;
  safeState.streamer.twitchBot =
    safeState.streamer.twitchBot && typeof safeState.streamer.twitchBot === 'object'
      ? normalizeTwitchBotStateShape(safeState.streamer.twitchBot)
      : fallback.streamer.twitchBot;
  safeState.streamer.bot =
    safeState.streamer.bot && typeof safeState.streamer.bot === 'object'
      ? safeState.streamer.bot
      : fallback.streamer.bot;

  const currentChannel = getStateChannelIdentity(safeState);
  safeState.streamers = Array.isArray(safeState.streamers) ? safeState.streamers : [];
  upsertStreamerProfile(safeState, {
    ...currentChannel,
    displayName: safeState.streamer?.twitch?.displayName || currentChannel.login,
  });
  safeState.commands = Array.isArray(safeState.commands) ? safeState.commands : [];
  safeState.records = Array.isArray(safeState.records) ? safeState.records : [];
  safeState.databases = Array.isArray(safeState.databases) ? safeState.databases : [];
  safeState.regulars = Array.isArray(safeState.regulars) ? safeState.regulars : [];
  safeState.songRequests = Array.isArray(safeState.songRequests) ? safeState.songRequests : [];
  safeState.giveaways = Array.isArray(safeState.giveaways) ? safeState.giveaways : [];
  safeState.chatMessages = Array.isArray(safeState.chatMessages) ? safeState.chatMessages : [];
  safeState.apiIntegrations = Array.isArray(safeState.apiIntegrations) ? safeState.apiIntegrations : [];
  safeState.widgets = Array.isArray(safeState.widgets) ? safeState.widgets : [];
  safeState.teamMembers = Array.isArray(safeState.teamMembers) ? safeState.teamMembers : [];
  safeState.moderationSettings = Array.isArray(safeState.moderationSettings)
    ? safeState.moderationSettings
    : createDefaultModerationSettings(nowIso());
  safeState.commandUsage = safeState.commandUsage && typeof safeState.commandUsage === 'object' ? safeState.commandUsage : {};
  safeState.commands = safeState.commands.map((command) => attachChannelToItem(command, currentChannel));
  safeState.records = safeState.records.map((record) => attachChannelToItem(record, currentChannel));
  safeState.databases = safeState.databases.map((database) => normalizeDatabase(database, currentChannel));
  safeState.regulars = safeState.regulars.map((regular) => attachChannelToItem(regular, currentChannel));
  safeState.songRequests = safeState.songRequests.map((request) => attachChannelToItem(request, currentChannel));
  safeState.giveaways = safeState.giveaways.map((giveaway) => normalizeGiveaway(giveaway, currentChannel));
  safeState.chatMessages = safeState.chatMessages
    .map((message) => attachChannelToItem(message, currentChannel))
    .slice(0, 120);
  safeState.apiIntegrations = safeState.apiIntegrations.map((api) => normalizeApiIntegration(api, currentChannel));
  safeState.widgets = safeState.widgets.map((widget) => (
    widget?.type === 'bingo'
      ? normalizeBingoWidget(widget, currentChannel)
      : widget?.type === 'goal'
        ? normalizeGoalWidget(widget, currentChannel)
        : widget?.type === 'telestrator'
          ? normalizeTelestratorWidget(widget, currentChannel)
          : attachChannelToItem(widget, currentChannel)
  ));
  safeState.teamMembers = safeState.teamMembers
    .map((member) => normalizeTeamMember(member, currentChannel))
    .filter((member) => member.twitchLogin);
  safeState.moderationSettings = normalizeModerationSettings(safeState.moderationSettings, currentChannel);
  const logsCutoff = Date.now() - (7 * 24 * 60 * 60 * 1000);
  safeState.logs = (Array.isArray(safeState.logs) ? safeState.logs : [])
    .filter((log) => {
      const createdAt = new Date(log?.createdAt || 0).getTime();
      return Number.isFinite(createdAt) && createdAt >= logsCutoff;
    })
    .map((log) => attachChannelToItem(log, currentChannel));

  return safeState;
}

async function ensureStateFile() {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  if (!fs.existsSync(STATE_FILE)) {
    const initialState = createInitialState();
    await fsp.writeFile(STATE_FILE, JSON.stringify(initialState, null, 2), 'utf8');
  }
}

async function loadState() {
  await ensureStateFile();
  const raw = await fsp.readFile(STATE_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  return normalizeStateShape(parsed);
}

async function saveState(state) {
  const normalized = normalizeStateShape(state);
  normalized.meta.updatedAt = nowIso();
  await fsp.writeFile(STATE_FILE, JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function appendLog(state, type, message) {
  const cutoff = Date.now() - (7 * 24 * 60 * 60 * 1000);
  const recentLogs = (Array.isArray(state.logs) ? state.logs : []).filter((log) => {
    const createdAt = new Date(log?.createdAt || 0).getTime();
    return Number.isFinite(createdAt) && createdAt >= cutoff;
  });

  state.logs = [
    {
      id: id('log'),
      type,
      message,
      channelId: getStateChannelIdentity(state).id,
      channelLogin: getStateChannelIdentity(state).login,
      createdAt: nowIso(),
    },
    ...recentLogs,
  ];
}

function commandMatchScore(command, message) {
  const firstToken = String(message || '').trim().split(/\s+/)[0].toLowerCase();
  const trigger = String(command.trigger || '').trim().toLowerCase();
  if (!firstToken || !trigger) return 0;
  if (firstToken === trigger) return 3;
  if (firstToken.startsWith(trigger)) return 2;
  return 0;
}

function findMatchingCommand(commands, message) {
  const candidates = commands
    .filter((command) => command.enabled !== false && !command.isInterval)
    .map((command) => ({ command, score: commandMatchScore(command, message) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  return candidates.length ? candidates[0].command : null;
}

function findRecordByUser(records, user) {
  const normalized = normalizeUserName(user).toLowerCase();
  return records.find((record) => normalizeUserName(record.user).toLowerCase() === normalized) || null;
}

function getDatabaseLookupKey(value) {
  return normalizeText(value).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function findCommandDatabase(state, command, channel) {
  const databaseId = String(command?.databaseId || '').trim();
  if (!databaseId) return null;
  return getChannelDatabases(state, channel).find((database) => database.id === databaseId) || null;
}

function pickDatabaseRow(database) {
  const rows = Array.isArray(database?.rows) ? database.rows : [];
  if (!rows.length) return null;
  return rows[Math.floor(Math.random() * rows.length)];
}

function buildDatabaseTemplateValues(database, row) {
  const values = {};
  const rowValues = row?.values && typeof row.values === 'object' ? row.values : {};

  for (const field of database?.fields || []) {
    const value = String(rowValues[field.id] ?? rowValues[field.name] ?? '').trim();
    values[getDatabaseLookupKey(field.id)] = value;
    values[getDatabaseLookupKey(field.name)] = value;
    values[slugify(field.name)] = value;
  }

  return values;
}

function findDatabaseField(database, candidates = []) {
  const normalizedCandidates = candidates.map((candidate) => getDatabaseLookupKey(candidate)).filter(Boolean);
  const fields = Array.isArray(database?.fields) ? database.fields : [];

  return fields.find((field) => {
    const names = [field.id, field.name].map((item) => getDatabaseLookupKey(item));
    return normalizedCandidates.some((candidate) => names.includes(candidate));
  }) || null;
}

function findUserRowInDatabase(database, userField, user) {
  const normalizedUser = normalizeUserName(user).toLowerCase();
  return (database?.rows || []).find((row) => {
    const value = row?.values?.[userField.id] ?? row?.values?.[userField.name] ?? '';
    return normalizeUserName(value).toLowerCase() === normalizedUser;
  }) || null;
}

function parseInteger(value) {
  const parsed = Number.parseInt(String(value || '').replace(/[^\d-]/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function getBadgeSetIds(event) {
  const badges = Array.isArray(event?.badges) ? event.badges : [];
  return new Set(badges.map((badge) => normalizeText(badge.set_id || badge.setId || badge.id || badge.name)).filter(Boolean));
}

function getUserLevelRank(level) {
  const ranks = {
    everyone: 0,
    subscriber: 1,
    regular: 2,
    vip: 3,
    moderator: 4,
    owner: 5,
  };
  return ranks[normalizeText(level)] ?? 0;
}

function getChatterLevel(event, user, channel) {
  const chatter = normalizeUserName(user).toLowerCase();
  const owner = normalizeUserName(channel?.login || '').toLowerCase();
  if (chatter && owner && chatter === owner) return 'Owner';

  const badges = getBadgeSetIds(event);
  if (badges.has('broadcaster')) return 'Owner';
  if (badges.has('moderator')) return 'Moderator';
  if (badges.has('vip')) return 'VIP';
  if (badges.has('subscriber') || badges.has('founder')) return 'Subscriber';
  return 'Everyone';
}

function incrementRegularMessageCount(state, user, channel) {
  const login = normalizeUserName(user).toLowerCase();
  if (!login) return null;

  state.regulars = Array.isArray(state.regulars) ? state.regulars : [];
  const index = state.regulars.findIndex((regular) => (
    regularBelongsToChannel(regular, channel)
    && normalizeUserName(regular.login || regular.user || '').toLowerCase() === login
  ));
  const current = index >= 0 ? state.regulars[index] : null;
  const next = attachChannelToItem({
    id: current?.id || id('regular'),
    login,
    displayName: current?.displayName || user,
    messageCount: Number(current?.messageCount || 0) + 1,
    firstSeenAt: current?.firstSeenAt || nowIso(),
    lastMessageAt: nowIso(),
  }, channel);

  if (index >= 0) {
    state.regulars[index] = next;
  } else {
    state.regulars.unshift(next);
  }
  return next;
}

function isValidSongRequestUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return ['http:', 'https:'].includes(url.protocol)
      && /(^|\.)((youtube\.com)|(youtu\.be))$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function getYouTubeVideoIdFromUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (/youtu\.be$/i.test(url.hostname)) {
      return url.pathname.split('/').filter(Boolean)[0] || '';
    } else if (/youtube\.com$/i.test(url.hostname) || /\.youtube\.com$/i.test(url.hostname)) {
      return url.searchParams.get('v') || '';
    }
    return '';
  } catch {
    return '';
  }
}

function getYouTubeEmbedUrl(value) {
  try {
    const videoId = getYouTubeVideoIdFromUrl(value);
    return videoId ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&rel=0&modestbranding=1&playsinline=1` : '';
  } catch {
    return '';
  }
}

async function fetchSongMetadata(url) {
  const fallback = {
    title: '',
    author: '',
    provider: '',
  };

  try {
    const oembedUrl = new URL('https://www.youtube.com/oembed');
    oembedUrl.searchParams.set('url', url);
    oembedUrl.searchParams.set('format', 'json');
    const response = await fetch(oembedUrl, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return fallback;
    const payload = await response.json();
    return {
      title: String(payload.title || '').trim(),
      author: String(payload.author_name || '').trim(),
      provider: String(payload.provider_name || 'YouTube').trim(),
    };
  } catch {
    return fallback;
  }
}

async function addSongRequest(state, { user, url, channel }) {
  state.songRequests = Array.isArray(state.songRequests) ? state.songRequests : [];
  const metadata = await fetchSongMetadata(url);
  const request = attachChannelToItem({
    id: id('song'),
    url,
    embedUrl: getYouTubeEmbedUrl(url),
    videoId: getYouTubeVideoIdFromUrl(url),
    title: metadata.title,
    author: metadata.author,
    provider: metadata.provider,
    requestedBy: normalizeUserName(user),
    status: 'queued',
    createdAt: nowIso(),
  }, channel);
  state.songRequests.push(request);
  return request;
}

function evaluateModerationMessage(state, event, messageText, user, channel) {
  const settings = getChannelModerationSettings(state, channel).filter((setting) => setting.enabled);
  if (!settings.length) return null;

  for (const setting of settings) {
    if (setting.id === 'blacklist') {
      const matchedRule = getMatchingBlacklistRule(messageText, setting.settings);
      if (matchedRule) {
        return {
          setting,
          rule: matchedRule,
          reason: `palabra o frase bloqueada: ${matchedRule.phrase}`,
        };
      }
    }
    if (setting.id === 'excess-caps' && hasExcessCaps(messageText, setting.settings)) {
      return { setting, reason: 'demasiadas mayusculas' };
    }
    if (setting.id === 'excess-emotes' && hasExcessEmotes(event, messageText, setting.settings)) {
      return { setting, reason: 'demasiados emotes' };
    }
    if (setting.id === 'links' && hasBlockedLink(messageText, setting.settings)) {
      return { setting, reason: 'link no permitido' };
    }
    if (setting.id === 'excess-symbols' && hasExcessSymbols(messageText, setting.settings)) {
      return { setting, reason: 'demasiados simbolos' };
    }
    if (setting.id === 'repetitions' && hasRepetitions(messageText, setting.settings)) {
      return { setting, reason: 'mensaje repetitivo' };
    }
    if (setting.id === 'shared-chat' && isSharedChatMessage(event)) {
      return { setting, reason: 'mensaje de shared chat' };
    }
  }

  return null;
}

function getMatchingBlacklistRule(messageText, settings = {}) {
  const normalizedMessage = normalizeText(messageText);
  const rules = Array.isArray(settings?.rules) && settings.rules.length
    ? settings.rules
    : (Array.isArray(settings?.words) ? settings.words : []).map((word) => ({ phrase: word }));
  return rules.find((rule) => {
    const phrase = normalizeText(rule?.phrase || rule?.word || '');
    return phrase && normalizedMessage.includes(phrase);
  }) || null;
}

function hasExcessCaps(messageText, settings = {}) {
  const letters = String(messageText || '').replace(/[^a-zA-ZÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  const minLength = Number(settings.minLength || 12);
  if (letters.length < minLength) return false;
  const caps = letters.replace(/[^A-ZÁÉÍÓÚÜÑ]/g, '').length;
  return (caps / letters.length) * 100 >= Number(settings.percent || 70);
}

function hasExcessEmotes(event, messageText, settings = {}) {
  const fragments = Array.isArray(event?.message?.fragments) ? event.message.fragments : [];
  const twitchEmotes = fragments.filter((fragment) => fragment?.type === 'emote').length;
  const emojiMatches = String(messageText || '').match(/[\u{1F300}-\u{1FAFF}]/gu) || [];
  return twitchEmotes + emojiMatches.length > Number(settings.maxEmotes || 8);
}

function hasBlockedLink(messageText, settings = {}) {
  const matches = String(messageText || '').match(/https?:\/\/[^\s]+|(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?/gi) || [];
  if (!matches.length) return false;
  const allowlist = (Array.isArray(settings.allowlist) ? settings.allowlist : []).map((item) => normalizeText(item));
  return matches.some((match) => {
    try {
      const url = new URL(match.startsWith('http') ? match : `https://${match}`);
      const host = normalizeText(url.hostname.replace(/^www\./, ''));
      return !allowlist.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    } catch {
      return true;
    }
  });
}

function hasExcessSymbols(messageText, settings = {}) {
  const symbols = String(messageText || '').match(/[!@#$%^&*_=+~|\\/<>?¿¡.,;:()[\]{}-]/g) || [];
  return symbols.length > Number(settings.maxSymbols || 12) || /([!?.¿¡])\1{5,}/.test(messageText);
}

function hasRepetitions(messageText, settings = {}) {
  const maxRepeatedWord = Number(settings.maxRepeatedWord || 4);
  const words = normalizeText(messageText).split(/\s+/).filter(Boolean);
  const counts = new Map();
  for (const word of words) {
    counts.set(word, (counts.get(word) || 0) + 1);
    if (counts.get(word) >= maxRepeatedWord) return true;
  }
  return /(.{3,})\1{3,}/i.test(messageText);
}

function isSharedChatMessage(event) {
  const sourceBroadcasterId = String(event?.source_broadcaster_user_id || '').trim();
  const broadcasterId = String(event?.broadcaster_user_id || '').trim();
  return Boolean(sourceBroadcasterId && broadcasterId && sourceBroadcasterId !== broadcasterId);
}

function userMeetsRequiredLevel(command, event, user, channel) {
  const required = command?.requiredUserLevel || 'Everyone';
  if (required === 'Regular') {
    return getUserLevelRank(getChatterLevel(event, user, channel)) >= getUserLevelRank('Subscriber');
  }
  return getUserLevelRank(getChatterLevel(event, user, channel)) >= getUserLevelRank(required);
}

function isRouletteCommand(command) {
  const haystack = [command?.actionType, command?.trigger, command?.title, command?.goal, command?.template, command?.notes]
    .map((item) => normalizeText(item))
    .join(' ');
  return haystack.includes('roulette') || haystack.includes('ruleta') || /\{chosen_number\}|\{result_number\}|\{result_message\}|\{value\}/i.test(command?.template || '');
}

function isDailyPointsCommand(command) {
  const haystack = [command?.actionType, command?.trigger, command?.title, command?.goal, command?.template, command?.notes]
    .map((item) => normalizeText(item))
    .join(' ');
  return haystack.includes('daily-points') || haystack.includes('pdiarios') || haystack.includes('puntos diarios');
}

function isRankingCommand(command) {
  const haystack = [command?.actionType, command?.trigger, command?.title, command?.goal, command?.template, command?.notes]
    .map((item) => normalizeText(item))
    .join(' ');
  return haystack.includes('ranking') || haystack.includes('top puntos');
}

function getUsageKey(command, user, channel) {
  return [
    command?.actionType || command?.trigger || 'command',
    channel?.id || channel?.login || 'channel',
    command?.databaseId || command?.id || command?.trigger || 'no-db',
    normalizeUserName(user).toLowerCase(),
  ].join(':');
}

function getTimeRemainingLabel(milliseconds) {
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function runDailyPointsAction(state, command, { user, channel }) {
  const database = findCommandDatabase(state, command, channel);
  if (!database) {
    return {
      responseText: 'Este comando necesita una base de puntos enlazada.',
      usedFallback: true,
      database: null,
      databaseRow: null,
    };
  }

  const userField = findDatabaseField(database, ['usuario', 'user', 'username', 'nombre']);
  const pointsField = findDatabaseField(database, ['puntos', 'points', 'saldo', 'score', 'balance']);
  if (!userField || !pointsField) {
    return {
      responseText: 'La base enlazada necesita campos llamados usuario y puntos.',
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  state.commandUsage = state.commandUsage && typeof state.commandUsage === 'object' ? state.commandUsage : {};
  const cooldownSeconds = Math.max(60, Number(command.userCooldownSeconds || 86400) || 86400);
  const lastUsed = Number(state.commandUsage[getUsageKey(command, user, channel)] || 0);
  const elapsed = Date.now() - lastUsed;
  const cooldownMs = cooldownSeconds * 1000;

  if (lastUsed && elapsed < cooldownMs) {
    return {
      responseText: `@${user}, ya reclamaste tus puntos diarios. Vuelve en ${getTimeRemainingLabel(cooldownMs - elapsed)}.`,
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const amount = Math.max(1, Number(command.dailyAmount || 100) || 100);
  let row = findUserRowInDatabase(database, userField, user);

  if (!row) {
    row = {
      id: id('dbrow'),
      values: {
        [userField.id]: normalizeUserName(user),
        [pointsField.id]: String(amount),
      },
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    database.rows = Array.isArray(database.rows) ? database.rows : [];
    database.rows.unshift(row);
  } else {
    const currentPoints = parseInteger(row.values?.[pointsField.id] ?? row.values?.[pointsField.name]) || 0;
    row.values = {
      ...row.values,
      [userField.id]: row.values?.[userField.id] || normalizeUserName(user),
      [pointsField.id]: String(currentPoints + amount),
    };
    row.updatedAt = nowIso();
  }

  database.updatedAt = nowIso();
  state.commandUsage[getUsageKey(command, user, channel)] = Date.now();

  const balance = parseInteger(row.values?.[pointsField.id]) || amount;
  const context = {
    user,
    trigger: command.trigger,
    channel: channel.login,
    awardedPoints: amount,
    balance,
    points: balance,
    databaseValues: buildDatabaseTemplateValues(database, row),
  };

  return {
    responseText: renderTemplate(command.template, context),
    usedFallback: false,
    database,
    databaseRow: row,
  };
}

function runRankingAction(state, command, { channel }) {
  const database = findCommandDatabase(state, command, channel);
  if (!database) {
    return {
      responseText: 'Este comando necesita una base de puntos enlazada.',
      usedFallback: true,
      database: null,
      databaseRow: null,
    };
  }

  const userField = findDatabaseField(database, ['usuario', 'user', 'username', 'nombre']);
  const pointsField = findDatabaseField(database, ['puntos', 'points', 'saldo', 'score', 'balance']);
  if (!userField || !pointsField) {
    return {
      responseText: 'La base enlazada necesita campos llamados usuario y puntos.',
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const ranking = (database.rows || [])
    .map((row) => ({
      user: normalizeUserName(row.values?.[userField.id] || row.values?.[userField.name] || 'usuario'),
      points: parseInteger(row.values?.[pointsField.id] ?? row.values?.[pointsField.name]) || 0,
    }))
    .filter((row) => row.user)
    .sort((a, b) => b.points - a.points)
    .slice(0, 5);

  if (!ranking.length) {
    return {
      responseText: 'Todavia no hay puntos cargados para mostrar ranking.',
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const rankingText = ranking.map((row, index) => `${index + 1}. ${row.user} (${row.points})`).join(' | ');
  return {
    responseText: renderTemplate(command.template, { ranking: rankingText, channel: channel.login }),
    usedFallback: false,
    database,
    databaseRow: null,
  };
}

function runRouletteAction(state, command, { user, args, channel }) {
  const database = findCommandDatabase(state, command, channel);
  if (!database) {
    return {
      responseText: 'Este comando necesita una base de puntos enlazada.',
      usedFallback: true,
      database: null,
      databaseRow: null,
    };
  }

  const userField = findDatabaseField(database, ['usuario', 'user', 'username', 'nombre']);
  const pointsField = findDatabaseField(database, ['puntos', 'points', 'saldo', 'score', 'balance']);
  if (!userField || !pointsField) {
    return {
      responseText: 'La base enlazada necesita campos llamados usuario y puntos.',
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const chosenNumber = parseInteger(args[0]);
  const betValue = parseInteger(args[1]);

  if (chosenNumber === null || chosenNumber < 0 || chosenNumber > 36) {
    return {
      responseText: `@${user}, usa el comando asi: ${command.trigger} numero apuesta. El numero debe estar entre 0 y 36.`,
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  if (betValue === null || betValue <= 0) {
    return {
      responseText: `@${user}, indica cuantos puntos quieres apostar. Ejemplo: ${command.trigger} 24 100.`,
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const row = findUserRowInDatabase(database, userField, user);
  if (!row) {
    return {
      responseText: `@${user}, no tienes puntos cargados todavia en la base ${database.name}.`,
      usedFallback: true,
      database,
      databaseRow: null,
    };
  }

  const currentPoints = parseInteger(row.values?.[pointsField.id] ?? row.values?.[pointsField.name]);
  if (currentPoints === null) {
    return {
      responseText: `@${user}, tus puntos no tienen un numero valido cargado.`,
      usedFallback: true,
      database,
      databaseRow: row,
    };
  }

  if (currentPoints < betValue) {
    return {
      responseText: `@${user}, no tienes puntos suficientes. Tienes ${currentPoints} y quieres apostar ${betValue}.`,
      usedFallback: true,
      database,
      databaseRow: row,
    };
  }

  const resultNumber = Math.floor(Math.random() * 37);
  const won = resultNumber === chosenNumber;
  const prize = won ? betValue * 35 : 0;
  const nextPoints = won ? currentPoints + prize : currentPoints - betValue;
  const resultMessage = won
    ? `Ganaste ${prize} puntos. Saldo actual: ${nextPoints}.`
    : `Perdiste ${betValue} puntos. Saldo actual: ${nextPoints}.`;

  row.values = {
    ...row.values,
    [pointsField.id]: String(nextPoints),
  };
  row.updatedAt = nowIso();
  database.updatedAt = nowIso();

  const context = {
    user,
    trigger: command.trigger,
    channel: channel.login,
    value: betValue,
    chosenNumber,
    resultNumber,
    resultMessage,
    balance: nextPoints,
    points: nextPoints,
    databaseValues: buildDatabaseTemplateValues(database, row),
  };

  return {
    responseText: renderTemplate(command.template, context),
    usedFallback: false,
    database,
    databaseRow: row,
  };
}

function renderTemplate(template, context) {
  const user = normalizeUserName(context.user || '');
  const city = String(context.city || '').trim();
  const channel = String(context.channel || '').trim();
  const trigger = String(context.trigger || '').trim();
  const status = String(context.status || '').trim();
  const user1 = String(context.user1 || '').trim();
  const user2 = String(context.user2 || '').trim();
  const randomPercent = String(context.randomPercent || Math.floor(Math.random() * 100) + 1);
  const value = String(context.value ?? '').trim();
  const chosenNumber = String(context.chosenNumber ?? '').trim();
  const resultNumber = String(context.resultNumber ?? '').trim();
  const resultMessage = String(context.resultMessage ?? '').trim();
  const balance = String(context.balance ?? '').trim();
  const points = String(context.points ?? '').trim();
  const awardedPoints = String(context.awardedPoints ?? '').trim();
  const ranking = String(context.ranking ?? '').trim();
  const databaseValues = context.databaseValues && typeof context.databaseValues === 'object' ? context.databaseValues : {};
  const reservedKeys = new Set(['user', 'city', 'canal', 'channel', 'trigger', 'status', 'user1', 'user2', 'porcentaje', 'random_percent', 'date', 'value', 'chosen_number', 'result_number', 'result_message', 'balance', 'points', 'awarded_points', 'ranking']);

  return String(template || '')
    .replace(/\{(?:db|dato)\.([a-z0-9_\-\s]+)\}/gi, (match, key) => {
      const value = databaseValues[getDatabaseLookupKey(key)];
      return value === undefined ? match : value;
    })
    .replace(/@\{user\}/gi, `@${user}`)
    .replace(/@usuario/gi, `@${user}`)
    .replace(/\{user\}/gi, user)
    .replace(/\{city\}/gi, city)
    .replace(/\{canal\}/gi, channel)
    .replace(/\{channel\}/gi, channel)
    .replace(/\{trigger\}/gi, trigger)
    .replace(/\{status\}/gi, status)
    .replace(/\{user1\}/gi, user1)
    .replace(/\{user2\}/gi, user2)
    .replace(/\{porcentaje\}/gi, randomPercent)
    .replace(/\{random_percent\}/gi, randomPercent)
    .replace(/\{value\}/gi, value)
    .replace(/\{chosen_number\}/gi, chosenNumber)
    .replace(/\{result_number\}/gi, resultNumber)
    .replace(/\{result_message\}/gi, resultMessage)
    .replace(/\{balance\}/gi, balance)
    .replace(/\{points\}/gi, points)
    .replace(/\{awarded_points\}/gi, awardedPoints)
    .replace(/\{ranking\}/gi, ranking)
    .replace(/\{date\}/gi, new Date().toLocaleDateString('es-AR'))
    .replace(/\{([a-z0-9_\-\s]+)\}/gi, (match, key) => {
      const lookupKey = getDatabaseLookupKey(key);
      if (!lookupKey || reservedKeys.has(lookupKey)) return match;
      const value = databaseValues[lookupKey];
      return value === undefined ? match : value;
    });
}

function summarizePrompt(prompt) {
  const clean = String(prompt || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'Comando personalizado';
  return clean.length > 64 ? `${clean.slice(0, 61)}...` : clean;
}

function inferTriggerFromPrompt(prompt) {
  const existingTrigger = stripCommandTrigger(prompt);
  if (existingTrigger) return existingTrigger.toLowerCase();

  const words = normalizeText(prompt)
    .replace(/[!?.,:;()"']/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const meaningful = words.filter((word) => !['quiero', 'un', 'una', 'el', 'la', 'de', 'que', 'para', 'con', 'por', 'y'].includes(word));
  const base = meaningful.slice(0, 2).join('-') || 'comando';
  return `!${slugify(base)}`;
}

function makeSuggestionFromPrompt(prompt) {
  const normalized = normalizeText(prompt);
  const wantsLocation = /(ubicacion|ubicación|de donde|de dónde|ciudad|pais|país)/.test(normalized);
  const wantsRules = /(reglas|normas|moderacion|moderación)/.test(normalized);
  const wantsSchedule = /(horario|schedule|stream|en vivo)/.test(normalized);
  const wantsGreeting = /(saluda|saludo|bienvenida|bienvenido|welcome)/.test(normalized);
  const title = titleCase(summarizePrompt(prompt).replace(/[!?]/g, ''));
  const trigger = inferTriggerFromPrompt(prompt);

  if (wantsLocation) {
    return normalizeSuggestion({
      title: 'Ubicacion del usuario',
      trigger: '!ubicacion',
      goal: 'Responder con la ciudad del usuario que activa el comando.',
      sourceType: 'channel-db',
      template: '@{user} es de {city}.',
      fallback: '@{user} no tiene ubicacion registrada.',
      cooldownSeconds: 30,
      requiredData: ['user', 'city'],
      notes: 'Perfecto para bases de datos grandes o listas personalizadas.',
    });
  }

  if (wantsRules) {
    return normalizeSuggestion({
      title: 'Reglas del canal',
      trigger: '!reglas',
      goal: 'Mostrar las reglas del canal.',
      sourceType: 'static-text',
      template: 'Respeta el chat, evita spam y sigue las indicaciones de moderacion.',
      fallback: 'Las reglas aun no estan disponibles.',
      cooldownSeconds: 45,
      requiredData: [],
      notes: 'Plantilla simple para moderacion.',
    });
  }

  if (wantsSchedule) {
    return normalizeSuggestion({
      title: 'Horario del canal',
      trigger: '!horario',
      goal: 'Compartir el horario habitual de directos.',
      sourceType: 'static-text',
      template: 'El horario de {channel} se publica en el panel del canal.',
      fallback: 'Aun no hay horario cargado.',
      cooldownSeconds: 20,
      requiredData: ['channel'],
      notes: 'Sirve para avisar directos y cambios de horario.',
    });
  }

  if (wantsGreeting) {
    return normalizeSuggestion({
      title: 'Saludo automatico',
      trigger,
      goal: 'Saludar a quien usa el comando.',
      sourceType: 'static-text',
      template: 'Bienvenido @{user} a {channel}.',
      fallback: 'Bienvenido al canal.',
      cooldownSeconds: 10,
      requiredData: ['user', 'channel'],
      notes: 'Ideal para dar bienvenida a nuevos espectadores.',
    });
  }

  if (/(pdiarios|puntos diarios|diarios|reclamar puntos|daily points)/.test(normalized)) {
    return normalizeSuggestion({
      title: 'Puntos diarios',
      trigger: '!pdiarios',
      goal: 'Dar 100 puntos diarios al usuario para que pueda participar en comandos de puntos.',
      sourceType: 'channel-db',
      actionType: 'daily-points',
      template: '@{user}, recibiste {awarded_points} puntos diarios. Saldo actual: {balance}.',
      fallback: '@{user}, no pude entregar tus puntos diarios.',
      cooldownSeconds: 5,
      requiredData: ['user', 'database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos. Solo se puede reclamar una vez cada 24 horas por usuario.',
    });
  }

  if (/(ranking|top|clasificacion|clasificaci[oó]n|leaderboard)/.test(normalized)) {
    return normalizeSuggestion({
      title: 'Ranking de puntos',
      trigger: '!ranking',
      goal: 'Mostrar el top de usuarios con mas puntos.',
      sourceType: 'channel-db',
      actionType: 'ranking',
      template: 'Top puntos: {ranking}',
      fallback: 'Todavia no hay puntos para mostrar ranking.',
      cooldownSeconds: 20,
      requiredData: ['database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos.',
    });
  }

  if (/(ruleta|apostar|apuesta|casino|numero|n[uú]mero|puntos)/.test(normalized)) {
    return normalizeSuggestion({
      title: 'Ruleta de puntos',
      trigger: '!ruleta',
      goal: 'Permitir apostar puntos a un numero de ruleta usando una base con usuario y puntos.',
      sourceType: 'channel-db',
      actionType: 'roulette',
      template: '@{user}, apostaste {value} puntos al numero {chosen_number}. Salio el {result_number}. {result_message}',
      fallback: 'Usa !ruleta numero apuesta. Ejemplo: !ruleta 24 100.',
      cooldownSeconds: 10,
      requiredData: ['user', 'database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos. SunriseBOT tambien creara !pdiarios para que los usuarios puedan reclamar puntos iniciales una vez cada 24 horas.',
    });
  }

  return normalizeSuggestion({
    title: title || 'Comando personalizado',
    trigger,
    goal: summarizePrompt(prompt),
    sourceType: 'static-text',
    actionType: 'none',
    template: summarizePrompt(prompt),
    fallback: 'Aun no hay respuesta configurada.',
    cooldownSeconds: 15,
    requiredData: [],
    notes: 'Revisa esta sugerencia antes de guardarla.',
  });
}

function normalizeSuggestion(suggestion) {
  const actionType = ['none', 'roulette', 'daily-points', 'ranking'].includes(suggestion.actionType) ? suggestion.actionType : 'none';
  const trigger = normalizeCommandTrigger(suggestion.trigger);
  const isRoulette = actionType === 'roulette' || /\bruleta\b|roulette/i.test(`${trigger} ${suggestion.title || ''} ${suggestion.goal || ''}`);
  const isDailyPoints = actionType === 'daily-points' || /\b(pdiarios|puntos diarios|daily points)\b/i.test(`${trigger} ${suggestion.title || ''} ${suggestion.goal || ''}`);
  const isRanking = actionType === 'ranking' || /\b(ranking|leaderboard|top puntos)\b/i.test(`${trigger} ${suggestion.title || ''} ${suggestion.goal || ''}`);

  if (isRoulette) {
    return {
      title: String(suggestion.title || 'Ruleta de puntos').trim(),
      trigger: trigger || '!ruleta',
      goal: String(suggestion.goal || 'Permitir apostar puntos a un numero de ruleta.').trim(),
      sourceType: 'channel-db',
      actionType: 'roulette',
      template: '@{user}, apostaste {value} puntos al numero {chosen_number}. Salio el {result_number}. {result_message}',
      fallback: 'Usa !ruleta numero apuesta. Ejemplo: !ruleta 24 100.',
      cooldownSeconds: Math.max(5, Math.min(3600, Number(suggestion.cooldownSeconds || 10) || 10)),
      requiredData: ['user', 'database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos. SunriseBOT tambien creara !pdiarios para que los usuarios puedan reclamar puntos iniciales una vez cada 24 horas.',
    };
  }

  if (isDailyPoints) {
    return {
      title: String(suggestion.title || 'Puntos diarios').trim(),
      trigger: trigger || '!pdiarios',
      goal: String(suggestion.goal || 'Dar 100 puntos diarios al usuario.').trim(),
      sourceType: 'channel-db',
      actionType: 'daily-points',
      template: '@{user}, recibiste {awarded_points} puntos diarios. Saldo actual: {balance}.',
      fallback: '@{user}, no pude entregar tus puntos diarios.',
      cooldownSeconds: Math.max(5, Math.min(3600, Number(suggestion.cooldownSeconds || 5) || 5)),
      requiredData: ['user', 'database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos. Solo se puede reclamar una vez cada 24 horas por usuario.',
    };
  }

  if (isRanking) {
    return {
      title: String(suggestion.title || 'Ranking de puntos').trim(),
      trigger: trigger || '!ranking',
      goal: String(suggestion.goal || 'Mostrar el top de usuarios por puntos.').trim(),
      sourceType: 'channel-db',
      actionType: 'ranking',
      template: 'Top puntos: {ranking}',
      fallback: 'Todavia no hay puntos para mostrar ranking.',
      cooldownSeconds: Math.max(5, Math.min(3600, Number(suggestion.cooldownSeconds || 20) || 20)),
      requiredData: ['database'],
      notes: 'Necesita enlazar una base con campos usuario y puntos.',
    };
  }

  return {
    title: String(suggestion.title || 'Comando personalizado').trim(),
    trigger,
    goal: String(suggestion.goal || 'Responder en el chat').trim(),
    sourceType: ['channel-db', 'static-text', 'external-api'].includes(suggestion.sourceType)
      ? suggestion.sourceType
      : 'static-text',
    actionType: 'none',
    template: String(suggestion.template || '').trim() || 'Respuesta configurada.',
    fallback: String(suggestion.fallback || 'No hay respuesta disponible.').trim(),
    cooldownSeconds: Math.max(5, Math.min(3600, Number(suggestion.cooldownSeconds || 15) || 15)),
    requiredData: Array.isArray(suggestion.requiredData) ? suggestion.requiredData.map((item) => String(item)) : [],
    notes: String(suggestion.notes || '').trim(),
  };
}

async function generateSuggestion(prompt, state) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('Necesito una idea para generar un comando.');
  }

  if (!OPENAI_API_KEY) {
    return {
      ...makeSuggestionFromPrompt(cleanPrompt),
      mode: 'local',
    };
  }

  try {
    const suggestion = await generateSuggestionWithOpenAI(cleanPrompt, state);
    return {
      ...suggestion,
      mode: 'openai',
    };
  } catch (error) {
    appendLog(state, 'warning', `La IA real fallo y se uso la sugerencia local: ${error.message}`);
    return {
      ...makeSuggestionFromPrompt(cleanPrompt),
      mode: 'fallback',
      fallbackReason: error.message,
    };
  }
}

async function generateSuggestionWithOpenAI(prompt, state) {
  const systemPrompt = [
    'Eres SunriseBOT, un asistente para crear comandos de Twitch.',
    'Responde exclusivamente con un JSON valido que siga el esquema indicado.',
    'No inventes datos concretos. Si el usuario quiere datos dinamicos, usa placeholders como {user}, {city}, {channel} o {trigger}.',
    'Si el comando necesita datos de una base del canal, usa sourceType = "channel-db".',
    'Si el comando solo responde texto fijo, usa sourceType = "static-text".',
    'Si depende de una API externa, usa sourceType = "external-api".',
    'Usa actionType = "roulette" solo cuando el usuario quiera un comando de ruleta o apuesta de puntos con formato !ruleta numero puntos.',
    'Para actionType = "roulette", la respuesta debe usar exactamente estos placeholders: {value}, {chosen_number}, {result_number}, {result_message}.',
    'Para actionType = "roulette", no uses placeholders {db.*}; el motor de SunriseBOT lee y actualiza la base internamente.',
    'Si el usuario pide ruleta, apuestas o economia de puntos, menciona en notes que tambien hace falta un comando !pdiarios para dar puntos iniciales cada 24 horas por usuario.',
    'Usa actionType = "daily-points" cuando el usuario pida puntos diarios, recompensa diaria, saldo inicial o una forma de reclamar puntos.',
    'Para actionType = "daily-points", usa exactamente esta idea: entregar 100 puntos, una vez cada 24 horas por usuario, sobre una base con campos usuario y puntos.',
    'Para actionType = "daily-points", la respuesta puede usar {awarded_points} y {balance}.',
    'Usa actionType = "ranking" cuando el usuario pida ranking, top o leaderboard de puntos.',
    'Para actionType = "ranking", la respuesta debe usar {ranking} y requiere una base con usuario y puntos.',
    'Para comandos normales usa actionType = "none".',
    'Si usas bases del canal, solo uses campos con formato {db.nombre_del_campo}; no inventes placeholders fuera de los permitidos.',
    'El trigger debe comenzar con "!" y ser corto.',
    'La respuesta debe ser util para moderadores y streamers.',
  ].join(' ');

  const requestBody = {
    model: OPENAI_MODEL,
    instructions: systemPrompt,
    input: prompt,
    text: {
      format: {
        type: 'json_schema',
        name: 'sunrisebot_command_suggestion',
        strict: true,
        schema: COMMAND_SCHEMA,
      },
    },
  };

  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${OPENAI_API_KEY}`,
    },
    body: JSON.stringify(requestBody),
  });

  const payload = await response.json();
  if (!response.ok) {
    const message = payload?.error?.message || `OpenAI respondio con estado ${response.status}`;
    throw new Error(message);
  }

  const extractedText = extractOpenAIText(payload);
  if (!extractedText) {
    throw new Error('OpenAI no devolvio texto utilizable.');
  }

  let parsed;
  try {
    parsed = JSON.parse(extractedText);
  } catch (error) {
    throw new Error(`No se pudo leer el JSON de OpenAI: ${error.message}`);
  }

  return normalizeSuggestion(parsed);
}

function extractOpenAIText(payload) {
  const pieces = [];

  function visit(node) {
    if (node == null) return;

    if (typeof node === 'string') {
      pieces.push(node);
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }

    if (typeof node === 'object') {
      if (typeof node.output_text === 'string' && node.output_text.trim()) {
        pieces.push(node.output_text);
      }
      if (typeof node.text === 'string' && node.text.trim()) {
        pieces.push(node.text);
      }
      if (typeof node.content === 'string' && node.content.trim()) {
        pieces.push(node.content);
      }
      if (Array.isArray(node.content)) {
        for (const item of node.content) visit(item);
      }
      if (Array.isArray(node.output)) {
        for (const item of node.output) visit(item);
      }
    }
  }

  visit(payload);
  return pieces.join('\n').trim();
}

function isValidTimeString(value) {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(value || '').trim());
}

function normalizeTimezone(value, fallback = 'America/Buenos_Aires') {
  const timezone = String(value || '').trim() || fallback;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch {
    return fallback;
  }
}

function normalizeCategoryNames(value) {
  const rawList = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(rawList
    .map((item) => String(item || '').trim())
    .filter(Boolean))]
    .slice(0, 12);
}

function normalizeCommandConditions(value = {}, existing = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const previous = existing && typeof existing === 'object' ? existing : {};
  const scheduleSource = source.schedule && typeof source.schedule === 'object' ? source.schedule : previous.schedule || {};
  const categorySource = source.categories && typeof source.categories === 'object' ? source.categories : previous.categories || {};
  const categoryNames = normalizeCategoryNames(categorySource.names || categorySource.values || categorySource.categories || []);

  return {
    schedule: {
      enabled: Boolean(scheduleSource.enabled),
      timezone: normalizeTimezone(scheduleSource.timezone),
      start: isValidTimeString(scheduleSource.start) ? scheduleSource.start : '01:00',
      end: isValidTimeString(scheduleSource.end) ? scheduleSource.end : '08:00',
    },
    categories: {
      enabled: Boolean(categorySource.enabled && categoryNames.length),
      names: categoryNames,
    },
  };
}

function getCommandPayload(body, existing = null) {
  const isInterval = Boolean(body.isInterval ?? existing?.isInterval ?? false);
  const trigger = isInterval ? '' : normalizeCommandTrigger(body.trigger || existing?.trigger || '');
  const title = String(body.title || body.name || existing?.title || '').trim()
    || (isInterval ? 'Mensaje automatico' : titleCase(trigger.replace(/^!/, '')));
  const goal = String(body.goal || existing?.goal || '').trim() || 'Responder en el chat.';
  const sourceType = ['channel-db', 'static-text', 'external-api'].includes(body.sourceType)
    ? body.sourceType
    : existing?.sourceType || 'static-text';
  const inferredActionType = /\b(ruleta|roulette)\b/i.test(`${body.trigger || existing?.trigger || ''} ${body.goal || existing?.goal || ''} ${body.template || existing?.template || ''}`)
    || /\{chosen_number\}|\{result_number\}|\{result_message\}|\{value\}/i.test(body.template || existing?.template || '')
    ? 'roulette'
    : /\b(pdiarios|puntos diarios|daily points)\b/i.test(`${body.trigger || existing?.trigger || ''} ${body.goal || existing?.goal || ''} ${body.template || existing?.template || ''}`)
      ? 'daily-points'
      : 'none';
  const actionType = ['none', 'roulette', 'daily-points', 'ranking'].includes(body.actionType)
    ? body.actionType
    : existing?.actionType || inferredActionType;
  const template = String(body.template || existing?.template || '').trim() || 'Respuesta configurada.';
  const fallback = String(body.fallback || existing?.fallback || '').trim() || 'No hay respuesta disponible.';
  const cooldownSeconds = Number(body.cooldownSeconds || existing?.cooldownSeconds || 15);
  const enabled = body.enabled === undefined ? existing?.enabled !== false : Boolean(body.enabled);
  const notes = String(body.notes || existing?.notes || '').trim();
  const requiredUserLevel = ['Owner', 'Moderator', 'VIP', 'Regular', 'Subscriber', 'Everyone'].includes(body.requiredUserLevel)
    ? body.requiredUserLevel
    : existing?.requiredUserLevel || 'Everyone';
  const requiredData = Array.isArray(body.requiredData)
    ? body.requiredData.map((item) => String(item).trim()).filter(Boolean)
    : Array.isArray(existing?.requiredData)
      ? existing.requiredData
      : [];
  const databaseId = String(body.databaseId ?? existing?.databaseId ?? '').trim();
  const apiIntegrationId = String(body.apiIntegrationId ?? existing?.apiIntegrationId ?? '').trim();
  const databaseMode = databaseId
    ? ['random-row'].includes(body.databaseMode)
      ? body.databaseMode
      : existing?.databaseMode || 'random-row'
    : '';
  const intervalMinutes = Number(body.intervalMinutes ?? existing?.intervalMinutes ?? 5);
  const dailyAmount = Number(body.dailyAmount ?? existing?.dailyAmount ?? 100);
  const userCooldownSeconds = Number(body.userCooldownSeconds ?? existing?.userCooldownSeconds ?? 86400);
  const conditions = normalizeCommandConditions(body.conditions, existing?.conditions);

  return {
    title,
    trigger,
    goal,
    sourceType,
    actionType,
    template,
    fallback,
    cooldownSeconds: Number.isFinite(cooldownSeconds) ? Math.max(5, Math.min(3600, Math.round(cooldownSeconds))) : 15,
    requiredUserLevel,
    requiredData,
    notes,
    databaseId,
    apiIntegrationId,
    databaseMode,
    isInterval,
    intervalMinutes: Number.isFinite(intervalMinutes) ? Math.max(1, Math.min(1440, Math.round(intervalMinutes))) : 5,
    lastIntervalAt: existing?.lastIntervalAt || null,
    conditions,
    dailyAmount: Number.isFinite(dailyAmount) ? Math.max(1, Math.round(dailyAmount)) : 100,
    userCooldownSeconds: Number.isFinite(userCooldownSeconds) ? Math.max(60, Math.round(userCooldownSeconds)) : 86400,
    enabled,
  };
}

function ensureDailyPointsCompanionCommand(state, rouletteCommand, channel) {
  if (!rouletteCommand?.databaseId || !isRouletteCommand(rouletteCommand)) return null;

  const existing = (state.commands || []).find((command) => {
    return commandBelongsToChannel(command, channel)
      && String(command.databaseId || '') === String(rouletteCommand.databaseId)
      && (command.actionType === 'daily-points' || normalizeCommandTrigger(command.trigger || '') === '!pdiarios');
  });

  if (existing) return existing;

  const timestamp = nowIso();
  const command = attachChannelToItem({
    id: id('cmd'),
    title: 'Puntos diarios',
    trigger: '!pdiarios',
    goal: 'Dar 100 puntos diarios al usuario para que pueda participar en comandos de apuestas.',
    sourceType: 'channel-db',
    actionType: 'daily-points',
    template: '@{user}, recibiste {awarded_points} puntos diarios. Saldo actual: {balance}.',
    fallback: '@{user}, no pude entregar tus puntos diarios.',
    cooldownSeconds: 5,
    requiredUserLevel: 'Everyone',
    requiredData: ['user', 'database'],
    notes: 'Comando creado automaticamente porque la ruleta necesita una forma de obtener puntos. Solo se puede reclamar una vez cada 24 horas por usuario.',
    databaseId: rouletteCommand.databaseId,
    databaseMode: 'random-row',
    dailyAmount: 100,
    userCooldownSeconds: 86400,
    enabled: true,
    createdAt: timestamp,
    updatedAt: timestamp,
  }, channel);

  state.commands.unshift(command);
  appendLog(state, 'success', 'Se creo automaticamente !pdiarios para entregar puntos diarios.');
  return command;
}

function simulateCommand(state, { user, message, channel = null, event = null, streamInfo = null, enforceContext = false }) {
  const safeUser = normalizeUserName(user) || 'usuario';
  const safeMessage = String(message || '').trim();
  const channelIdentity = channel || getStateChannelIdentity(state);
  const channelCommands = getChannelCommands(state, channelIdentity);
  const channelRecords = getChannelRecords(state, channelIdentity);
  const command = findMatchingCommand(channelCommands, safeMessage);
  const channelLogin = normalizeUserName(channelIdentity.login || state.streamer?.twitch?.login || state.streamer?.twitch?.channelName || 'canal');
  const args = safeMessage.split(/\s+/).slice(1);
  const randomPercent = Math.floor(Math.random() * 100) + 1;

  if (!command) {
    return {
      matched: false,
      responseText: `No encontre un comando para "${safeMessage || 'el mensaje'}".`,
      usedFallback: true,
      command: null,
      record: null,
    };
  }

  if (!userMeetsRequiredLevel(command, event, safeUser, channelIdentity)) {
    return {
      matched: true,
      responseText: '',
      usedFallback: true,
      permissionDenied: true,
      command,
      record: null,
    };
  }

  if (enforceContext) {
    const contextBlockReason = getCommandContextBlockReason(command, streamInfo);
    if (contextBlockReason) {
      return {
        matched: true,
        responseText: '',
        usedFallback: true,
        contextBlocked: true,
        contextBlockReason,
        command,
        record: null,
      };
    }
  }

  if (isDailyPointsCommand(command)) {
    const result = runDailyPointsAction(state, command, {
      user: safeUser,
      channel: channelIdentity,
    });

    return {
      matched: true,
      command,
      record: null,
      ...result,
    };
  }

  if (isRouletteCommand(command)) {
    const result = runRouletteAction(state, command, {
      user: safeUser,
      args,
      channel: channelIdentity,
    });

    return {
      matched: true,
      command,
      record: null,
      ...result,
    };
  }

  if (isRankingCommand(command)) {
    const result = runRankingAction(state, command, {
      channel: channelIdentity,
    });

    return {
      matched: true,
      command,
      record: null,
      ...result,
    };
  }

  const record = findRecordByUser(channelRecords, safeUser);
  const database = findCommandDatabase(state, command, channelIdentity);
  const databaseRow = database ? pickDatabaseRow(database) : null;
  const databaseValues = database && databaseRow ? buildDatabaseTemplateValues(database, databaseRow) : {};
  const hasDatabasePlaceholders = /\{(?:db|dato)\.[^}]+\}/i.test(command.template) || /\{(?:db|dato)\.[^}]+\}/i.test(command.fallback);
  const needsRecord = !database && (command.sourceType === 'channel-db' || /\{city\}/i.test(command.template) || /\{city\}/i.test(command.fallback));
  const needsDatabase = Boolean(command.databaseId || hasDatabasePlaceholders);
  const context = {
    user: safeUser,
    city: record?.city || '',
    channel: channelLogin,
    trigger: command.trigger,
    status: record?.status || '',
    user1: args[0] || safeUser,
    user2: args[1] || '',
    randomPercent,
    databaseValues,
  };

  const hasRecord = Boolean(record && record.city);
  const hasDatabaseRow = Boolean(database && databaseRow);
  const shouldUseFallback = (needsRecord && !hasRecord) || (needsDatabase && !hasDatabaseRow);
  const responseText = shouldUseFallback ? renderTemplate(command.fallback, context) : renderTemplate(command.template, context);

  return {
    matched: true,
    responseText,
    usedFallback: shouldUseFallback,
    command,
    record,
    database,
    databaseRow,
  };
}

async function handleApi(req, res, url) {
  const state = await loadState();
  await ensureTwitchAuthState(state);
  const currentChannel = getStateChannelIdentity(state);
  const panelActor = getPanelActor(req, state, currentChannel);
  if (isPanelAccessRestricted() && !panelActor.authenticated && !['/api/health', '/api/session'].includes(url.pathname)) {
    sendJson(res, 401, {
      error: 'unauthorized',
      message: 'Inicia sesion con Twitch para usar el panel.',
    });
    return;
  }
  const permissionRequirement = getApiPermissionRequirement(req.method, url.pathname);
  if (!panelActorHasRequirement(panelActor, permissionRequirement)) {
    sendJson(res, panelActor.authenticated ? 403 : 401, {
      error: panelActor.authenticated ? 'forbidden' : 'unauthorized',
      message: panelActor.authenticated
        ? getPermissionDeniedMessage(permissionRequirement)
        : 'Inicia sesion con Twitch para usar el panel.',
    });
    return;
  }
  const sessionPayload = getPanelSessionPayload(panelActor, currentChannel);
  const commandCountBeforeCompanions = state.commands.length;
  for (const command of getChannelCommands(state, currentChannel)) {
    ensureDailyPointsCompanionCommand(state, command, currentChannel);
  }
  if (state.commands.length !== commandCountBeforeCompanions) {
    await saveState(state);
  }
  const channelCommands = getChannelCommands(state, currentChannel);
  const channelRecords = getChannelRecords(state, currentChannel);
  const channelDatabases = getChannelDatabases(state, currentChannel);
  const channelLogs = getChannelLogs(state, currentChannel);
  const channelRegulars = getChannelRegulars(state, currentChannel);
  const channelSongRequests = getChannelSongRequests(state, currentChannel);
  const channelModerationSettings = getChannelModerationSettings(state, currentChannel);
  const channelGiveaways = getChannelGiveaways(state, currentChannel);
  const channelChatMessages = getChannelChatMessages(state, currentChannel);
  const channelApiIntegrations = getChannelApiIntegrations(state, currentChannel);
  const channelWidgets = getChannelWidgets(state, currentChannel);
  const channelTeamMembers = getChannelTeamMembers(state, currentChannel);

  if (req.method === 'GET' && url.pathname === '/api/state') {
    sendJson(res, 200, {
      ...state,
      activeChannel: currentChannel,
      commands: channelCommands,
      records: channelRecords,
      databases: channelDatabases,
      logs: channelLogs,
      regulars: channelRegulars,
      songRequests: channelSongRequests,
      giveaways: channelGiveaways,
      chatMessages: channelChatMessages,
      apiIntegrations: channelApiIntegrations.map((api) => ({ ...api, secret: undefined, hasSecret: Boolean(api.secret || api.hasSecret) })),
      widgets: channelWidgets,
      teamMembers: channelTeamMembers,
      teamPermissionDefinitions: TEAM_PERMISSION_DEFINITIONS,
      moderationSettings: channelModerationSettings,
      streamers: state.streamers,
      session: sessionPayload,
      setup: buildSetupSnapshot(state),
      counts: {
        commands: channelCommands.length,
        records: channelRecords.length,
        databases: channelDatabases.length,
        logs: channelLogs.length,
        regulars: channelRegulars.length,
        songRequests: channelSongRequests.length,
        giveaways: channelGiveaways.length,
        chatMessages: channelChatMessages.length,
        apiIntegrations: channelApiIntegrations.length,
        widgets: channelWidgets.length,
        teamMembers: channelTeamMembers.length,
        moderationSettings: channelModerationSettings.length,
      },
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      port: PORT,
      setup: buildSetupSnapshot(state),
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/session') {
    sendJson(res, 200, {
      ...sessionPayload,
      streamers: state.streamers,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/logout') {
    const cookies = parseCookies(req);
    const sessionId = cookies[PANEL_SESSION_COOKIE];
    if (sessionId) {
      panelSessions.delete(sessionId);
    }
    state.streamer.bot.status = 'Sesion del panel cerrada';
    state.streamer.bot.lastHeartbeat = nowIso();
    appendLog(state, 'warning', `Se cerro la sesion web de @${panelActor.login || 'usuario'}.`);
    await saveState(state);
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildPanelSessionClearCookie() });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/twitch-bot/status') {
    const ws = twitchBotRuntime.ws;
    sendJson(res, 200, {
      ok: true,
      runtime: {
        socketState: ws ? ws.readyState : null,
        socketStateLabel: ws ? ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][ws.readyState] || String(ws.readyState) : 'NO_SOCKET',
        connectionId: twitchBotRuntime.connectionId,
        sessionId: twitchBotRuntime.currentSessionId,
        reconnectUrl: twitchBotRuntime.currentReconnectUrl,
        lastMessageType: twitchBotRuntime.lastMessageType,
        lastNotificationAt: twitchBotRuntime.lastNotificationAt,
        lastError: twitchBotRuntime.lastError,
        lastClose: twitchBotRuntime.lastClose,
        missingBotScopes: getMissingBotChatScopes(state.streamer?.twitchBot?.scopes),
        missingBotModerationScopes: getMissingBotModerationScopes(state.streamer?.twitchBot?.scopes),
      },
      bot: state.streamer?.bot || {},
      twitchBot: state.streamer?.twitchBot || {},
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/twitch-bot/reconnect') {
    await syncTwitchBot('manual reconnect', { force: true });
    const nextState = await loadState();
    sendJson(res, 200, {
      ok: true,
      bot: nextState.streamer?.bot || {},
      twitchBot: nextState.streamer?.twitchBot || {},
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/connect-twitch') {
    const body = await readJson(req);
    const channelName = normalizeUserName(body.channelName || body.channel || '');
    const userName = normalizeUserName(body.userName || body.botUserName || state.streamer.twitch.userName || 'sunrisebot');
    const twitchLogin = normalizeUserName(state.streamer.twitch.login || '');

    if (!channelName) {
      sendJson(res, 400, { error: 'validation_error', message: 'El nombre del canal es obligatorio.' });
      return;
    }

    state.streamer.twitch = {
      connected: true,
      channelName: twitchLogin || channelName,
      userName: twitchLogin || userName,
      authenticated: Boolean(state.streamer.twitch.authenticated),
      connectedAt: nowIso(),
      callbackUrl: TWITCH_REDIRECT_URI || state.streamer.twitch.callbackUrl || '',
      login: state.streamer.twitch.login || channelName,
      displayName: state.streamer.twitch.displayName || '',
      userId: state.streamer.twitch.userId || '',
      scopes: state.streamer.twitch.scopes || [],
      expiresAt: state.streamer.twitch.expiresAt || null,
      validatedAt: state.streamer.twitch.validatedAt || null,
    };
    state.streamer.bot.online = true;
    state.streamer.bot.status = `Conectado a ${channelName}`;
    state.streamer.bot.lastHeartbeat = nowIso();
    appendLog(state, 'success', `Canal conectado: ${channelName}`);

    await saveState(state);
    sendJson(res, 200, { ok: true, twitch: state.streamer.twitch, bot: state.streamer.bot });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/team-members') {
    const body = await readJson(req);
    const payload = getTeamMemberPayload(body);

    if (!payload.twitchLogin) {
      sendJson(res, 400, { error: 'validation_error', message: 'El usuario de Twitch es obligatorio.' });
      return;
    }

    const duplicate = getChannelTeamMembers(state, currentChannel)
      .some((member) => member.twitchLogin.toLowerCase() === payload.twitchLogin.toLowerCase());
    if (duplicate) {
      sendJson(res, 409, { error: 'duplicate_team_member', message: 'Ese usuario ya tiene permisos en este canal.' });
      return;
    }

    const member = normalizeTeamMember({
      id: id('team'),
      ...payload,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.teamMembers.unshift(member);
    appendLog(state, 'success', `Se agrego @${member.twitchLogin} al equipo del panel.`);
    await saveState(state);
    sendJson(res, 201, member);
    return;
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/team-members/')) {
    const memberId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const body = await readJson(req);
    const index = state.teamMembers.findIndex((member) => member.id === memberId && teamMemberBelongsToChannel(member, currentChannel));

    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El usuario del equipo no existe.' });
      return;
    }

    const current = normalizeTeamMember(state.teamMembers[index], currentChannel);
    const payload = getTeamMemberPayload(body, current);
    if (!payload.twitchLogin) {
      sendJson(res, 400, { error: 'validation_error', message: 'El usuario de Twitch es obligatorio.' });
      return;
    }

    const duplicate = getChannelTeamMembers(state, currentChannel)
      .some((member) => member.id !== memberId && member.twitchLogin.toLowerCase() === payload.twitchLogin.toLowerCase());
    if (duplicate) {
      sendJson(res, 409, { error: 'duplicate_team_member', message: 'Ese usuario ya tiene permisos en este canal.' });
      return;
    }

    const updated = normalizeTeamMember({
      ...current,
      ...payload,
      updatedAt: nowIso(),
    }, currentChannel);

    state.teamMembers[index] = updated;
    appendLog(state, 'info', `Se actualizaron permisos de @${updated.twitchLogin}.`);
    await saveState(state);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/team-members/')) {
    const memberId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const member = state.teamMembers.find((item) => item.id === memberId && teamMemberBelongsToChannel(item, currentChannel));

    if (!member) {
      sendJson(res, 404, { error: 'not_found', message: 'El usuario del equipo no existe.' });
      return;
    }

    state.teamMembers = state.teamMembers.filter((item) => !(item.id === memberId && teamMemberBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se quito @${member.twitchLogin} del equipo del panel.`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/commands/generate') {
    const body = await readJson(req);
    const suggestion = await generateSuggestion(body.prompt, state);
    appendLog(state, suggestion.mode === 'openai' ? 'success' : 'info', `Se genero una propuesta para: ${summarizePrompt(body.prompt)}`);
    await saveState(state);
    sendJson(res, 200, suggestion);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/databases') {
    const body = await readJson(req);
    const payload = getDatabasePayload(body);

    if (!payload.name) {
      sendJson(res, 400, { error: 'validation_error', message: 'La base necesita un nombre.' });
      return;
    }

    if (!payload.fields.length) {
      sendJson(res, 400, { error: 'validation_error', message: 'Agrega al menos un campo.' });
      return;
    }

    const database = normalizeDatabase({
      id: id('db'),
      ...payload,
      rows: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.databases.unshift(database);
    appendLog(state, 'success', `Se creo la base ${database.name}`);
    await saveState(state);
    sendJson(res, 201, database);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/song-requests') {
    const body = await readJson(req);
    const requestUrl = String(body.url || '').trim();
    const requestedBy = normalizeUserName(body.requestedBy || body.user || state.streamer?.twitch?.login || 'panel');

    if (!isValidSongRequestUrl(requestUrl)) {
      sendJson(res, 400, { error: 'validation_error', message: 'Usa un link de YouTube.' });
      return;
    }

    const request = await addSongRequest(state, { user: requestedBy, url: requestUrl, channel: currentChannel });
    appendLog(state, 'success', `Song request agregado por @${requestedBy}.`);
    await saveState(state);
    sendJson(res, 201, request);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/integrations/apis') {
    const body = await readJson(req);
    const payload = getApiIntegrationPayload(body);

    if (!payload.name || !payload.baseUrl) {
      sendJson(res, 400, { error: 'validation_error', message: 'La API necesita nombre y URL base.' });
      return;
    }

    try {
      const parsedUrl = new URL(payload.baseUrl);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('invalid_protocol');
    } catch {
      sendJson(res, 400, { error: 'validation_error', message: 'La URL base no es valida.' });
      return;
    }

    state.apiIntegrations = Array.isArray(state.apiIntegrations) ? state.apiIntegrations : [];
    const api = normalizeApiIntegration({
      id: id('api'),
      ...payload,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.apiIntegrations.unshift(api);
    appendLog(state, 'success', `API guardada: ${api.name}.`);
    await saveState(state);
    sendJson(res, 201, { ...api, secret: undefined, hasSecret: Boolean(api.secret) });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/giveaways') {
    const body = await readJson(req);
    const payload = getGiveawayPayload(body);

    if (!payload.keyword) {
      sendJson(res, 400, { error: 'validation_error', message: 'El sorteo necesita una palabra clave.' });
      return;
    }

    state.giveaways = Array.isArray(state.giveaways) ? state.giveaways : [];
    const duplicateActive = getActiveGiveaways(state, currentChannel)
      .some((giveaway) => normalizeText(giveaway.keyword) === normalizeText(payload.keyword));
    if (duplicateActive) {
      sendJson(res, 409, { error: 'duplicate_giveaway', message: 'Ya hay un sorteo activo con esa palabra.' });
      return;
    }

    const giveaway = normalizeGiveaway({
      id: id('giveaway'),
      title: payload.title || payload.keyword,
      keyword: payload.keyword,
      status: 'active',
      multipliers: payload.multipliers,
      participants: [],
      createdAt: nowIso(),
      startedAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.giveaways.unshift(giveaway);
    appendLog(state, 'success', `Sorteo iniciado con palabra "${giveaway.keyword}".`);
    await saveState(state);
    sendJson(res, 201, giveaway);
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/widgets/bingos') {
    const body = await readJson(req);
    const payload = getBingoPayload(body);
    if (!payload.title) {
      sendJson(res, 400, { error: 'validation_error', message: 'El bingo necesita un nombre.' });
      return;
    }

    state.widgets = Array.isArray(state.widgets) ? state.widgets : [];
    const bingo = normalizeBingoWidget({
      id: id('bingo'),
      type: 'bingo',
      title: payload.title,
      size: payload.size,
      items: payload.items,
      active: true,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.widgets.unshift(bingo);
    appendLog(state, 'success', `Se creo el widget bingo "${bingo.title}".`);
    await saveState(state);
    sendJson(res, 201, bingo);
    return;
  }

  if (req.method === 'GET' && url.pathname.match(/^\/api\/widgets\/bingos\/[^/]+$/)) {
    const bingoId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const bingo = state.widgets.find((item) => item.id === bingoId && item.type === 'bingo');
    if (!bingo) {
      sendJson(res, 404, { error: 'not_found', message: 'El bingo no existe.' });
      return;
    }
    sendJson(res, 200, normalizeBingoWidget(bingo, { id: bingo.channelId || currentChannel.id, login: bingo.channelLogin || currentChannel.login }));
    return;
  }

  if (req.method === 'POST' && url.pathname.match(/^\/api\/widgets\/bingos\/[^/]+\/(toggle|reset)$/)) {
    const parts = url.pathname.split('/');
    const bingoId = decodeURIComponent(parts[4] || '');
    const action = parts[5] || '';
    const index = state.widgets.findIndex((item) => item.id === bingoId && widgetBelongsToChannel(item, currentChannel));
    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El bingo no existe.' });
      return;
    }

    const bingo = normalizeBingoWidget(state.widgets[index], currentChannel);
    if (action === 'toggle') {
      bingo.active = !bingo.active;
      appendLog(state, 'info', `${bingo.active ? 'Se activo' : 'Se pauso'} el bingo "${bingo.title}".`);
    }
    if (action === 'reset') {
      bingo.cells = bingo.cells.map((cell) => ({ ...cell, marked: false, markedBy: '', markedAt: null }));
      appendLog(state, 'info', `Se limpiaron las marcas del bingo "${bingo.title}".`);
    }
    bingo.updatedAt = nowIso();
    state.widgets[index] = bingo;
    await saveState(state);
    sendJson(res, 200, bingo);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/widgets/bingos/')) {
    const bingoId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const bingo = state.widgets.find((item) => item.id === bingoId && widgetBelongsToChannel(item, currentChannel));
    if (!bingo) {
      sendJson(res, 404, { error: 'not_found', message: 'El bingo no existe.' });
      return;
    }

    state.widgets = state.widgets.filter((item) => !(item.id === bingoId && widgetBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se elimino el bingo "${bingo.title}".`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/widgets/goals') {
    const body = await readJson(req);
    const payload = getGoalPayload(body);
    if (!payload.title) {
      sendJson(res, 400, { error: 'validation_error', message: 'El goal necesita un titulo.' });
      return;
    }

    state.widgets = Array.isArray(state.widgets) ? state.widgets : [];
    const goal = normalizeGoalWidget({
      id: id('goal'),
      type: 'goal',
      goalType: payload.goalType,
      title: payload.title,
      current: payload.current,
      target: payload.target,
      caption: payload.caption,
      style: payload.style,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    if (goal.goalType === 'subs') {
      const broadcasterAuth = await loadTwitchAuth('broadcaster');
      const subscriberTotal = await fetchTwitchSubscriberTotal(broadcasterAuth).catch(() => null);
      if (subscriberTotal !== null) {
        goal.current = subscriberTotal;
        goal.updatedAt = nowIso();
      }
    }

    state.widgets.unshift(goal);
    appendLog(state, 'success', `Se creo el widget goal "${goal.title}".`);
    await saveState(state);
    sendJson(res, 201, goal);
    return;
  }

  if (req.method === 'GET' && url.pathname.match(/^\/api\/widgets\/goals\/[^/]+$/)) {
    const goalId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const goal = state.widgets.find((item) => item.id === goalId && item.type === 'goal');
    if (!goal) {
      sendJson(res, 404, { error: 'not_found', message: 'El goal no existe.' });
      return;
    }
    sendJson(res, 200, normalizeGoalWidget(goal, { id: goal.channelId || currentChannel.id, login: goal.channelLogin || currentChannel.login }));
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/widgets/goals/')) {
    const goalId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const goal = state.widgets.find((item) => item.id === goalId && item.type === 'goal' && widgetBelongsToChannel(item, currentChannel));
    if (!goal) {
      sendJson(res, 404, { error: 'not_found', message: 'El goal no existe.' });
      return;
    }

    state.widgets = state.widgets.filter((item) => !(item.id === goalId && widgetBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se elimino el goal "${goal.title}".`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/widgets/telestrators') {
    const body = await readJson(req);
    const payload = getTelestratorPayload(body);
    if (!payload.title) {
      sendJson(res, 400, { error: 'validation_error', message: 'El telestrator necesita un nombre.' });
      return;
    }

    state.widgets = Array.isArray(state.widgets) ? state.widgets : [];
    const telestrator = normalizeTelestratorWidget({
      id: id('telestrator'),
      type: 'telestrator',
      title: payload.title,
      safeZone: payload.safeZone,
      active: true,
      token: crypto.randomBytes(12).toString('hex'),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    state.widgets.unshift(telestrator);
    appendLog(state, 'success', `Se creo el telestrator "${telestrator.title}".`);
    await saveState(state);
    sendJson(res, 201, telestrator);
    return;
  }

  if (req.method === 'GET' && url.pathname.match(/^\/api\/widgets\/telestrators\/[^/]+$/)) {
    const telestratorId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const telestrator = state.widgets.find((item) => item.id === telestratorId && item.type === 'telestrator');
    if (!telestrator) {
      sendJson(res, 404, { error: 'not_found', message: 'El telestrator no existe.' });
      return;
    }
    sendJson(res, 200, normalizeTelestratorWidget(telestrator, { id: telestrator.channelId || currentChannel.id, login: telestrator.channelLogin || currentChannel.login }));
    return;
  }

  if (req.method === 'PUT' && url.pathname.match(/^\/api\/widgets\/telestrators\/[^/]+$/)) {
    const telestratorId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const index = state.widgets.findIndex((item) => item.id === telestratorId && item.type === 'telestrator' && widgetBelongsToChannel(item, currentChannel));
    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El telestrator no existe.' });
      return;
    }

    const body = await readJson(req);
    const current = normalizeTelestratorWidget(state.widgets[index], currentChannel);
    const updated = normalizeTelestratorWidget({
      ...current,
      title: body.title !== undefined ? String(body.title || '').trim() : current.title,
      safeZone: body.safeZone && typeof body.safeZone === 'object' ? body.safeZone : current.safeZone,
      assets: Array.isArray(body.assets) ? body.assets : current.assets,
      drawings: Array.isArray(body.drawings) ? body.drawings : current.drawings,
      sounds: Array.isArray(body.sounds) ? body.sounds : current.sounds,
      active: body.active === undefined ? current.active : Boolean(body.active),
      updatedAt: nowIso(),
    }, currentChannel);

    state.widgets[index] = updated;
    await saveState(state);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === 'POST' && url.pathname.match(/^\/api\/widgets\/telestrators\/[^/]+\/sound\/\d$/)) {
    const parts = url.pathname.split('/');
    const telestratorId = decodeURIComponent(parts[4] || '');
    const slot = Math.max(0, Math.min(9, Math.round(Number(parts[6] || 0))));
    const index = state.widgets.findIndex((item) => item.id === telestratorId && item.type === 'telestrator' && widgetBelongsToChannel(item, currentChannel));
    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El telestrator no existe.' });
      return;
    }

    const telestrator = normalizeTelestratorWidget(state.widgets[index], currentChannel);
    const sound = telestrator.sounds[slot];
    if (!sound?.url) {
      sendJson(res, 400, { error: 'empty_slot', message: 'Ese slot no tiene audio cargado.' });
      return;
    }

    telestrator.soundEvent = {
      slot,
      nonce: crypto.randomBytes(8).toString('hex'),
      createdAt: nowIso(),
    };
    telestrator.updatedAt = nowIso();
    state.widgets[index] = telestrator;
    await saveState(state);
    sendJson(res, 200, telestrator);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/widgets/telestrators/')) {
    const telestratorId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const telestrator = state.widgets.find((item) => item.id === telestratorId && item.type === 'telestrator' && widgetBelongsToChannel(item, currentChannel));
    if (!telestrator) {
      sendJson(res, 404, { error: 'not_found', message: 'El telestrator no existe.' });
      return;
    }

    state.widgets = state.widgets.filter((item) => !(item.id === telestratorId && item.type === 'telestrator' && widgetBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se elimino el telestrator "${telestrator.title}".`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname.match(/^\/api\/giveaways\/[^/]+\/draw$/)) {
    const giveawayId = decodeURIComponent(url.pathname.split('/')[3] || '');
    const giveaway = state.giveaways.find((item) => {
      const normalized = normalizeGiveaway(item, currentChannel);
      return normalized.id === giveawayId && giveawayBelongsToChannel(normalized, currentChannel);
    });

    if (!giveaway) {
      sendJson(res, 404, { error: 'not_found', message: 'El sorteo no existe.' });
      return;
    }

    const winner = pickGiveawayWinner(giveaway);
    if (!winner) {
      sendJson(res, 400, { error: 'empty_giveaway', message: 'Todavia no hay participantes.' });
      return;
    }

    giveaway.winner = winner;
    giveaway.status = 'ended';
    giveaway.endedAt = nowIso();
    giveaway.updatedAt = nowIso();
    appendLog(state, 'success', `Ganador del sorteo "${giveaway.keyword}": @${winner.login}.`);
    await saveState(state);
    sendJson(res, 200, giveaway);
    return;
  }

  if (req.method === 'POST' && url.pathname.match(/^\/api\/giveaways\/[^/]+\/cancel$/)) {
    const giveawayId = decodeURIComponent(url.pathname.split('/')[3] || '');
    const giveaway = state.giveaways.find((item) => {
      const normalized = normalizeGiveaway(item, currentChannel);
      return normalized.id === giveawayId && giveawayBelongsToChannel(normalized, currentChannel);
    });

    if (!giveaway) {
      sendJson(res, 404, { error: 'not_found', message: 'El sorteo no existe.' });
      return;
    }

    giveaway.status = 'cancelled';
    giveaway.endedAt = nowIso();
    giveaway.updatedAt = nowIso();
    appendLog(state, 'warning', `Sorteo cancelado: ${giveaway.keyword}.`);
    await saveState(state);
    sendJson(res, 200, giveaway);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/integrations/apis/')) {
    const apiId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const api = state.apiIntegrations.find((item) => {
      const normalized = normalizeApiIntegration(item, currentChannel);
      return normalized.id === apiId && apiIntegrationBelongsToChannel(normalized, currentChannel);
    });

    if (!api) {
      sendJson(res, 404, { error: 'not_found', message: 'La API no existe.' });
      return;
    }

    state.apiIntegrations = state.apiIntegrations.filter((item) => {
      const normalized = normalizeApiIntegration(item, currentChannel);
      return !(normalized.id === apiId && apiIntegrationBelongsToChannel(normalized, currentChannel));
    });
    appendLog(state, 'warning', `API eliminada: ${api.name}.`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/moderation/')) {
    const settingId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const body = await readJson(req);
    const normalized = getChannelModerationSettings(state, currentChannel);
    const current = normalized.find((setting) => setting.id === settingId);

    if (!current) {
      sendJson(res, 404, { error: 'not_found', message: 'La regla de moderacion no existe.' });
      return;
    }

    const updated = attachChannelToItem({
      ...current,
      enabled: body.enabled === undefined ? current.enabled : Boolean(body.enabled),
      action: ['warn', 'delete', 'timeout', 'ban'].includes(body.action) ? body.action : current.action,
      timeoutSeconds: Number.isFinite(Number(body.timeoutSeconds))
        ? Math.max(5, Math.min(1209600, Math.round(Number(body.timeoutSeconds))))
        : current.timeoutSeconds,
      settings: body.settings && typeof body.settings === 'object' ? body.settings : current.settings,
      updatedAt: nowIso(),
    }, currentChannel);

    state.moderationSettings = [
      ...state.moderationSettings.filter((setting) => !(setting.id === settingId && moderationBelongsToChannel(setting, currentChannel))),
      updated,
    ];
    appendLog(state, 'info', `${updated.enabled ? 'Se activo' : 'Se desactivo'} moderacion: ${updated.title}`);
    await saveState(state);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/song-requests/')) {
    const requestId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const request = state.songRequests.find((item) => item.id === requestId && songRequestBelongsToChannel(item, currentChannel));

    if (!request) {
      sendJson(res, 404, { error: 'not_found', message: 'La cancion no existe en la cola.' });
      return;
    }

    state.songRequests = state.songRequests.filter((item) => !(item.id === requestId && songRequestBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Song request eliminado de @${request.requestedBy || 'usuario'}.`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/databases/')) {
    const databaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const body = await readJson(req);
    const index = state.databases.findIndex((database) => database.id === databaseId && databaseBelongsToChannel(database, currentChannel));

    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'La base no existe.' });
      return;
    }

    const current = state.databases[index];
    const payload = getDatabasePayload(body, current);
    const updated = normalizeDatabase({
      ...current,
      ...payload,
      updatedAt: nowIso(),
    }, currentChannel);

    state.databases[index] = updated;
    appendLog(state, 'info', `Se actualizo la base ${updated.name}`);
    await saveState(state);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/databases/') && !url.pathname.includes('/rows/')) {
    const databaseId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const database = state.databases.find((item) => item.id === databaseId && databaseBelongsToChannel(item, currentChannel));

    if (!database) {
      sendJson(res, 404, { error: 'not_found', message: 'La base no existe.' });
      return;
    }

    state.databases = state.databases.filter((item) => !(item.id === databaseId && databaseBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se elimino la base ${database.name}`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/databases/') && url.pathname.endsWith('/rows')) {
    const databaseId = decodeURIComponent(url.pathname.split('/')[3] || '');
    const body = await readJson(req);
    const database = state.databases.find((item) => item.id === databaseId && databaseBelongsToChannel(item, currentChannel));

    if (!database) {
      sendJson(res, 404, { error: 'not_found', message: 'La base no existe.' });
      return;
    }

    const row = {
      id: id('dbrow'),
      values: getDatabaseRowPayload(database, body),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };

    database.rows = Array.isArray(database.rows) ? database.rows : [];
    database.rows.unshift(row);
    database.updatedAt = nowIso();
    appendLog(state, 'success', `Se agrego un dato a ${database.name}`);
    await saveState(state);
    sendJson(res, 201, row);
    return;
  }

  if (req.method === 'PUT' && url.pathname.includes('/rows/')) {
    const parts = url.pathname.split('/');
    const databaseId = decodeURIComponent(parts[3] || '');
    const rowId = decodeURIComponent(parts[5] || '');
    const body = await readJson(req);
    const database = state.databases.find((item) => item.id === databaseId && databaseBelongsToChannel(item, currentChannel));

    if (!database) {
      sendJson(res, 404, { error: 'not_found', message: 'La base no existe.' });
      return;
    }

    const rowIndex = (database.rows || []).findIndex((row) => row.id === rowId);
    if (rowIndex === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El dato no existe.' });
      return;
    }

    database.rows[rowIndex] = {
      ...database.rows[rowIndex],
      values: getDatabaseRowPayload(database, body),
      updatedAt: nowIso(),
    };
    database.updatedAt = nowIso();
    appendLog(state, 'info', `Se actualizo un dato de ${database.name}`);
    await saveState(state);
    sendJson(res, 200, database.rows[rowIndex]);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.includes('/rows/')) {
    const parts = url.pathname.split('/');
    const databaseId = decodeURIComponent(parts[3] || '');
    const rowId = decodeURIComponent(parts[5] || '');
    const database = state.databases.find((item) => item.id === databaseId && databaseBelongsToChannel(item, currentChannel));

    if (!database) {
      sendJson(res, 404, { error: 'not_found', message: 'La base no existe.' });
      return;
    }

    const row = (database.rows || []).find((item) => item.id === rowId);
    if (!row) {
      sendJson(res, 404, { error: 'not_found', message: 'El dato no existe.' });
      return;
    }

    database.rows = database.rows.filter((item) => item.id !== rowId);
    database.updatedAt = nowIso();
    appendLog(state, 'warning', `Se elimino un dato de ${database.name}`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/commands') {
    const body = await readJson(req);
    const payload = attachChannelToItem(getCommandPayload(body), currentChannel);

    if (!payload.isInterval && !payload.trigger) {
      sendJson(res, 400, { error: 'validation_error', message: 'El trigger es obligatorio.' });
      return;
    }

    const command = {
      id: id('cmd'),
      ...payload,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };

    state.commands.unshift(command);
    ensureDailyPointsCompanionCommand(state, command, currentChannel);
    appendLog(state, 'success', command.isInterval ? `Se creo el timer ${command.title}` : `Se creo el comando ${command.trigger}`);
    await saveState(state);
    sendJson(res, 201, command);
    return;
  }

  if (req.method === 'PUT' && url.pathname.startsWith('/api/commands/')) {
    const commandId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const body = await readJson(req);
    const index = state.commands.findIndex((command) => command.id === commandId && commandBelongsToChannel(command, currentChannel));

    if (index === -1) {
      sendJson(res, 404, { error: 'not_found', message: 'El comando no existe.' });
      return;
    }

    const current = state.commands[index];
    const payload = attachChannelToItem(getCommandPayload(body, current), currentChannel);
    const updated = {
      ...current,
      ...payload,
      updatedAt: nowIso(),
    };

    state.commands[index] = updated;
    ensureDailyPointsCompanionCommand(state, updated, currentChannel);
    appendLog(state, 'info', updated.isInterval ? `Se actualizo el timer ${updated.title}` : `Se actualizo el comando ${updated.trigger}`);
    await saveState(state);
    sendJson(res, 200, updated);
    return;
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/commands/') && url.pathname.endsWith('/toggle')) {
    const commandId = decodeURIComponent(url.pathname.split('/')[3] || '');
    const command = state.commands.find((item) => item.id === commandId && commandBelongsToChannel(item, currentChannel));

    if (!command) {
      sendJson(res, 404, { error: 'not_found', message: 'El comando no existe.' });
      return;
    }

    command.enabled = !command.enabled;
    command.updatedAt = nowIso();
    appendLog(state, 'info', `${command.enabled ? 'Se activo' : 'Se desactivo'} ${command.trigger}`);
    await saveState(state);
    sendJson(res, 200, command);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/commands/')) {
    const commandId = decodeURIComponent(url.pathname.split('/').pop() || '');
    const command = state.commands.find((item) => item.id === commandId && commandBelongsToChannel(item, currentChannel));

    if (!command) {
      sendJson(res, 404, { error: 'not_found', message: 'El comando no existe.' });
      return;
    }

    state.commands = state.commands.filter((item) => !(item.id === commandId && commandBelongsToChannel(item, currentChannel)));
    appendLog(state, 'warning', `Se elimino el comando ${command.trigger}`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/commands/') && url.pathname.endsWith('/test')) {
    const commandId = decodeURIComponent(url.pathname.split('/')[3] || '');
    const command = state.commands.find((item) => item.id === commandId && commandBelongsToChannel(item, currentChannel));

    if (!command) {
      sendJson(res, 404, { error: 'not_found', message: 'El comando no existe.' });
      return;
    }

    const body = await readJson(req);
    const simulation = simulateCommand(state, {
      user: body.user || 'usuario',
      message: body.message || command.trigger,
      channel: currentChannel,
    });

    appendLog(state, 'info', `Se probo ${command.trigger} con ${normalizeUserName(body.user || 'usuario')}`);
    await saveState(state);
    sendJson(res, 200, {
      ...simulation,
      commandId: command.id,
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/records') {
    const body = await readJson(req);
    const user = normalizeUserName(body.user || body.username || '');
    const city = String(body.city || '').trim();
    const status = String(body.status || 'activo').trim() || 'activo';
    const notes = String(body.notes || '').trim();

    if (!user) {
      sendJson(res, 400, { error: 'validation_error', message: 'El usuario es obligatorio.' });
      return;
    }

    const existingIndex = state.records.findIndex((record) => recordBelongsToChannel(record, currentChannel) && normalizeUserName(record.user).toLowerCase() === user.toLowerCase());
    const record = attachChannelToItem({
      id: existingIndex >= 0 ? state.records[existingIndex].id : id('rec'),
      user,
      city,
      status,
      notes,
      createdAt: existingIndex >= 0 ? state.records[existingIndex].createdAt : nowIso(),
      updatedAt: nowIso(),
    }, currentChannel);

    if (existingIndex >= 0) {
      state.records[existingIndex] = record;
    } else {
      state.records.unshift(record);
    }

    appendLog(state, 'success', `Se guardo el registro de ${user}${city ? ` (${city})` : ''}`);
    await saveState(state);
    sendJson(res, existingIndex >= 0 ? 200 : 201, record);
    return;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/records/')) {
    const user = normalizeUserName(decodeURIComponent(url.pathname.split('/').pop() || ''));
    const record = state.records.find((item) => recordBelongsToChannel(item, currentChannel) && normalizeUserName(item.user).toLowerCase() === user.toLowerCase());

    if (!record) {
      sendJson(res, 404, { error: 'not_found', message: 'El registro no existe.' });
      return;
    }

    state.records = state.records.filter((item) => !(recordBelongsToChannel(item, currentChannel) && normalizeUserName(item.user).toLowerCase() === user.toLowerCase()));
    appendLog(state, 'warning', `Se elimino el registro de ${user}`);
    await saveState(state);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/records/import') {
    const body = await readJson(req);
    const content = String(body.content || '').trim();

    if (!content) {
      sendJson(res, 400, { error: 'validation_error', message: 'No hay contenido para importar.' });
      return;
    }

    const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    let imported = 0;

    for (const line of lines) {
      const sanitized = line.replace(/^["']|["']$/g, '');
      if (/^(user|usuario)\s*[,;|]/i.test(sanitized)) continue;

      const parts = sanitized.split(/[;,|]/).map((item) => item.trim()).filter(Boolean);
      if (parts.length < 2) continue;

      const recordBody = {
        user: parts[0],
        city: parts[1],
        status: parts[2] || 'activo',
        notes: 'Importado en lote',
      };

      const existingIndex = state.records.findIndex((record) => recordBelongsToChannel(record, currentChannel) && normalizeUserName(record.user).toLowerCase() === normalizeUserName(recordBody.user).toLowerCase());
      const record = attachChannelToItem({
        id: existingIndex >= 0 ? state.records[existingIndex].id : id('rec'),
        user: normalizeUserName(recordBody.user),
        city: recordBody.city,
        status: recordBody.status,
        notes: recordBody.notes,
        createdAt: existingIndex >= 0 ? state.records[existingIndex].createdAt : nowIso(),
        updatedAt: nowIso(),
      }, currentChannel);

      if (existingIndex >= 0) {
        state.records[existingIndex] = record;
      } else {
        state.records.unshift(record);
      }

      imported += 1;
    }

    appendLog(state, 'success', `Se importaron ${imported} registros.`);
    await saveState(state);
    sendJson(res, 200, { ok: true, imported });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/simulate') {
    const body = await readJson(req);
    const simulation = simulateCommand(state, {
      user: body.user || 'usuario',
      message: body.message || '',
      channel: currentChannel,
    });

    appendLog(
      state,
      simulation.matched ? (simulation.usedFallback ? 'warning' : 'success') : 'info',
      simulation.matched
        ? `Se simulo ${simulation.command.trigger} para ${normalizeUserName(body.user || 'usuario')}`
        : `No se encontro un comando para ${String(body.message || '').slice(0, 40)}`
    );
    await saveState(state);

    sendJson(res, 200, simulation);
    return;
  }

  sendJson(res, 404, {
    error: 'not_found',
    message: 'La ruta solicitada no existe.',
  });
}

async function handleBingoOverlay(req, res, url) {
  const state = await loadState();
  const bingoId = decodeURIComponent(url.pathname.split('/').pop() || '');
  const bingo = (Array.isArray(state.widgets) ? state.widgets : []).find((widget) => widget.id === bingoId && widget.type === 'bingo');

  if (!bingo) {
    sendHtml(res, 404, renderBingoOverlayPage(null));
    return;
  }

  sendHtml(res, 200, renderBingoOverlayPage(normalizeBingoWidget(bingo, getStateChannelIdentity(state))));
}

async function handleGoalOverlay(req, res, url) {
  const state = await loadState();
  const goalId = decodeURIComponent(url.pathname.split('/').pop() || '');
  const goal = (Array.isArray(state.widgets) ? state.widgets : []).find((widget) => widget.id === goalId && widget.type === 'goal');

  if (!goal) {
    sendHtml(res, 404, renderGoalOverlayPage(null));
    return;
  }

  sendHtml(res, 200, renderGoalOverlayPage(normalizeGoalWidget(goal, getStateChannelIdentity(state))));
}

async function handleTelestratorOverlay(req, res, url) {
  const state = await loadState();
  const parts = url.pathname.split('/');
  const telestratorId = decodeURIComponent(parts[3] || '');
  const token = decodeURIComponent(parts[4] || url.searchParams.get('token') || '');
  const telestrator = (Array.isArray(state.widgets) ? state.widgets : []).find((widget) => widget.id === telestratorId && widget.type === 'telestrator');

  if (!telestrator) {
    sendHtml(res, 404, renderTelestratorOverlayPage(null));
    return;
  }

  const normalized = normalizeTelestratorWidget(telestrator, getStateChannelIdentity(state));
  if (normalized.token && token !== normalized.token) {
    sendHtml(res, 403, renderTelestratorOverlayPage(null, 'Token invalido para este overlay.'));
    return;
  }

  sendHtml(res, 200, renderTelestratorOverlayPage(normalized));
}

async function handleTelestratorOverlayState(req, res, url) {
  const state = await loadState();
  const parts = url.pathname.split('/');
  const telestratorId = decodeURIComponent(parts[3] || '');
  const token = decodeURIComponent(parts[4] || url.searchParams.get('token') || '');
  const telestrator = (Array.isArray(state.widgets) ? state.widgets : []).find((widget) => widget.id === telestratorId && widget.type === 'telestrator');

  if (!telestrator) {
    sendJson(res, 404, { error: 'not_found', message: 'El telestrator no existe.' });
    return;
  }

  const normalized = normalizeTelestratorWidget(telestrator, getStateChannelIdentity(state));
  if (normalized.token && token !== normalized.token) {
    sendJson(res, 403, { error: 'forbidden', message: 'Token invalido para este overlay.' });
    return;
  }

  sendJson(res, 200, normalized);
}

async function handleTelestratorControl(req, res, url) {
  const state = await loadState();
  const currentChannel = getStateChannelIdentity(state);
  const actor = getPanelActor(req, state, currentChannel);
  if (!panelActorHasRequirement(actor, { permission: 'widgets.manage' })) {
    sendHtml(res, 403, renderAuthResultPage({
      title: 'SunriseBOT | Telestrator',
      headline: 'No tienes permisos para usar este telestrator',
      message: getPermissionDeniedMessage({ permission: 'widgets.manage' }),
      tone: 'error',
      details: [['Permiso requerido', 'OBS Widgets']],
    }));
    return;
  }

  const telestratorId = decodeURIComponent(url.pathname.split('/').pop() || '');
  const telestrator = (Array.isArray(state.widgets) ? state.widgets : []).find((widget) => (
    widget.id === telestratorId
    && widget.type === 'telestrator'
    && widgetBelongsToChannel(widget, currentChannel)
  ));

  if (!telestrator) {
    sendHtml(res, 404, renderAuthResultPage({
      title: 'SunriseBOT | Telestrator',
      headline: 'Telestrator no encontrado',
      message: 'No encontre ese widget en este canal.',
      tone: 'error',
    }));
    return;
  }

  sendHtml(res, 200, renderTelestratorControlPage(normalizeTelestratorWidget(telestrator, currentChannel)));
}

function getTelestratorOverlayUrl(telestrator) {
  return `/widgets/telestrator/${encodeURIComponent(telestrator.id)}/${encodeURIComponent(telestrator.token)}`;
}

function getTelestratorOverlayStateUrl(telestrator) {
  return `/widgets/telestrator-state/${encodeURIComponent(telestrator.id)}/${encodeURIComponent(telestrator.token)}`;
}

function renderTelestratorOverlayPage(telestrator, message = 'Telestrator no encontrado.') {
  const safe = telestrator ? normalizeTelestratorWidget(telestrator, getStateChannelIdentity({ streamer: { twitch: { login: telestrator.channelLogin, userId: telestrator.channelId } } })) : null;
  const width = Number(safe?.safeZone?.width || 1280);
  const height = Number(safe?.safeZone?.height || 720);
  const visibleAssets = (safe?.assets || []).filter((asset) => asset.visible && asset.type !== 'audio' && (asset.url || asset.text));
  const assetsHtml = visibleAssets.map((asset) => {
    const assetWidth = Number(asset.width || asset.size || 28);
    const assetHeight = Number(asset.height || (asset.type === 'text' ? 12 : assetWidth * 0.62));
    const fontSize = Math.max(14, Math.min(150, (height * assetHeight / 100) * 0.42));
    const commonStyle = `left:${Number(asset.x)}%;top:${Number(asset.y)}%;width:${assetWidth}%;height:${assetHeight}%;`;
    const common = `class="asset" data-asset-id="${escapeHtml(asset.id)}" style="${commonStyle}${asset.type === 'text' ? `font-size:${fontSize}px;` : ''}"`;
    return asset.type === 'text'
      ? `<div ${common}>${escapeHtml(asset.text || asset.name)}</div>`
      : asset.type === 'video'
      ? `<video ${common} src="${escapeHtml(asset.url)}" autoplay loop muted playsinline></video>`
      : `<img ${common} src="${escapeHtml(asset.url)}" alt="${escapeHtml(asset.name)}" />`;
  }).join('');
  const drawingsHtml = (safe?.drawings || [])
    .filter((drawing) => drawing.visible && drawing.points.length > 1)
    .map((drawing) => `<polyline points="${drawing.points.map((point) => `${Number(point.x)},${Number(point.y)}`).join(' ')}" fill="none" stroke="${escapeHtml(drawing.color)}" stroke-width="${Math.max(0.25, Number(drawing.width) / 8)}" stroke-linecap="round" stroke-linejoin="round" />`)
    .join('');

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SunriseBOT Telestrator</title>
    <style>
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: transparent !important;
      }
      body {
        display: grid;
        place-items: center;
        font-family: "Manrope", Arial, sans-serif;
        color: #f4efe8;
      }
      .safe-zone {
        position: relative;
        width: min(100vw, ${width}px);
        aspect-ratio: ${width} / ${height};
        max-height: 100vh;
        overflow: hidden;
        background: transparent;
      }
      .asset {
        position: absolute;
        transform: translate(-50%, -50%);
        max-width: 100%;
        max-height: 100%;
        z-index: 2;
        object-fit: fill;
        filter: drop-shadow(0 12px 22px rgba(0, 0, 0, 0.45));
        color: #f4efe8;
        font-weight: 1000;
        text-align: center;
        text-shadow: 0 8px 22px rgba(0, 0, 0, 0.72);
        overflow-wrap: anywhere;
      }
      div.asset {
        display: grid;
        place-items: center;
      }
      .draw-layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: 5;
        overflow: visible;
        pointer-events: none;
      }
      .empty {
        padding: 20px 28px;
        border: 1px solid rgba(255, 164, 61, 0.28);
        border-radius: 22px;
        background: rgba(12, 19, 28, 0.9);
        color: #ffd2a1;
        font-weight: 950;
      }
    </style>
  </head>
  <body>
    ${safe ? `
      <main class="safe-zone" id="safe-zone">${assetsHtml}<svg class="draw-layer" id="draw-layer" viewBox="0 0 100 100" preserveAspectRatio="none">${drawingsHtml}</svg></main>
      <audio id="sound-player"></audio>
      <iframe id="youtube-player" title="YouTube sound" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0;" allow="autoplay"></iframe>
      <script>
        const telestratorId = ${JSON.stringify(safe.id)};
        const token = ${JSON.stringify(safe.token)};
        const stateUrl = ${JSON.stringify(getTelestratorOverlayStateUrl(safe))};
        let lastSoundNonce = ${JSON.stringify(safe.soundEvent?.nonce || '')};
        const player = document.getElementById('sound-player');
        const youtubePlayer = document.getElementById('youtube-player');
        const zone = document.getElementById('safe-zone');

        function escapeAttr(value) {
          return String(value || '').replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        }

        function renderAssets(assets) {
          const media = (assets || [])
            .filter((asset) => asset.visible && asset.type !== 'audio' && (asset.url || asset.text))
            .map((asset) => {
              const assetWidth = Number(asset.width || asset.size || 28);
              const assetHeight = Number(asset.height || (asset.type === 'text' ? 12 : assetWidth * 0.62));
              const fontSize = Math.max(14, Math.min(150, (${height} * assetHeight / 100) * 0.42));
              const common = 'class="asset" data-asset-id="' + escapeAttr(asset.id) + '" style="left:' + Number(asset.x || 50) + '%;top:' + Number(asset.y || 50) + '%;width:' + assetWidth + '%;height:' + assetHeight + '%;' + (asset.type === 'text' ? 'font-size:' + fontSize + 'px;' : '') + '"';
              return asset.type === 'text'
                ? '<div ' + common + '>' + escapeAttr(asset.text || asset.name || 'Texto') + '</div>'
                : asset.type === 'video'
                ? '<video ' + common + ' src="' + escapeAttr(asset.url) + '" autoplay loop muted playsinline></video>'
                : '<img ' + common + ' src="' + escapeAttr(asset.url) + '" alt="" />';
            })
            .join('');
          const drawings = (widgetDrawings || [])
            .filter((drawing) => drawing.visible && Array.isArray(drawing.points) && drawing.points.length > 1)
            .map((drawing) => '<polyline points="' + drawing.points.map((point) => Number(point.x) + ',' + Number(point.y)).join(' ') + '" fill="none" stroke="' + escapeAttr(drawing.color || '#ff3d3d') + '" stroke-width="' + Math.max(0.25, Number(drawing.width || 8) / 8) + '" stroke-linecap="round" stroke-linejoin="round" />')
            .join('');
          zone.innerHTML = media + '<svg class="draw-layer" id="draw-layer" viewBox="0 0 100 100" preserveAspectRatio="none">' + drawings + '</svg>';
        }
        let widgetDrawings = ${JSON.stringify(safe?.drawings || [])};

        function youtubeEmbed(url) {
          const match = String(url || '').match(/(?:youtube\\.com\\/(?:watch\\?v=|embed\\/|shorts\\/)|youtu\\.be\\/)([a-zA-Z0-9_-]{6,})/);
          return match ? 'https://www.youtube.com/embed/' + match[1] + '?autoplay=1&controls=0&playsinline=1' : '';
        }

        async function refreshTelestrator() {
          try {
            const response = await fetch(stateUrl, { cache: 'no-store' });
            if (!response.ok) return;
            const widget = await response.json();
            widgetDrawings = widget.drawings || [];
            renderAssets(widget.assets);
            const event = widget.soundEvent || null;
            if (event && event.nonce && event.nonce !== lastSoundNonce) {
              lastSoundNonce = event.nonce;
              const sound = (widget.sounds || [])[Number(event.slot || 0)];
              if (sound && sound.url) {
                const yt = youtubeEmbed(sound.url);
                if (yt) {
                  player.pause();
                  youtubePlayer.src = yt + '&nonce=' + encodeURIComponent(event.nonce);
                } else {
                  youtubePlayer.src = 'about:blank';
                  player.src = sound.url;
                  player.volume = 0.8;
                  player.currentTime = 0;
                  player.play().catch(() => {});
                }
              }
            }
          } catch {}
        }

        setInterval(refreshTelestrator, 900);
        void refreshTelestrator();
      </script>
    ` : `<div class="empty">${escapeHtml(message)}</div>`}
  </body>
</html>`;
}

function renderTelestratorControlPage(telestrator) {
  const safe = normalizeTelestratorWidget(telestrator, getStateChannelIdentity({ streamer: { twitch: { login: telestrator.channelLogin, userId: telestrator.channelId } } }));
  const overlayUrl = getTelestratorOverlayUrl(safe);
  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SunriseBOT Telestrator Control</title>
    <style>
      :root {
        --bg: #081018;
        --surface: rgba(17, 27, 40, 0.92);
        --surface-2: rgba(255, 255, 255, 0.05);
        --line: rgba(255, 255, 255, 0.1);
        --text: #f4efe8;
        --muted: #b9c0ca;
        --accent: #ffa43d;
        --danger: #ef4444;
        --safe: #ffe600;
        --blue: #10a7dc;
        --green: #22c55e;
      }
      * { box-sizing: border-box; }
      html, body { width: 100%; height: 100%; overflow: hidden; }
      * {
        scrollbar-width: thin;
        scrollbar-color: rgba(255, 164, 61, 0.85) rgba(255, 255, 255, 0.06);
      }
      *::-webkit-scrollbar { width: 10px; height: 10px; }
      *::-webkit-scrollbar-track {
        background: rgba(255, 255, 255, 0.06);
        border-radius: 999px;
      }
      *::-webkit-scrollbar-thumb {
        background: linear-gradient(180deg, #ffa43d, #ffbd6b);
        border: 2px solid rgba(10, 16, 24, 0.85);
        border-radius: 999px;
      }
      body {
        margin: 0;
        color: var(--text);
        font-family: "Manrope", "Segoe UI", Arial, sans-serif;
        background:
          radial-gradient(circle at top left, rgba(243, 154, 59, 0.18), transparent 28%),
          linear-gradient(135deg, #081018, #111a24 62%, #070c12);
      }
      main {
        display: grid;
        grid-template-columns: 260px minmax(420px, 1fr) 260px;
        grid-template-rows: 82px minmax(0, 1fr) 86px;
        grid-template-areas:
          "library sound brush"
          "library canvas brush"
          "library canvas zoom";
        gap: 14px;
        height: 100vh;
        padding: 14px;
      }
      section {
        border: 1px solid var(--line);
        border-radius: 20px;
        background: var(--surface);
        box-shadow: 0 28px 80px rgba(0, 0, 0, 0.34);
      }
      .panel {
        display: grid;
        align-content: start;
        gap: 12px;
        padding: 14px;
        min-width: 0;
        min-height: 0;
      }
      .library-panel { grid-area: library; border-color: rgba(34, 197, 94, 0.36); }
      .sound-panel {
        grid-area: sound;
        display: flex;
        align-items: center;
        min-width: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        box-shadow: none;
      }
      .brush-panel {
        grid-area: brush;
        align-self: start;
        border-color: rgba(16, 167, 220, 0.45);
      }
      .zoom-panel {
        grid-area: zoom;
        align-self: end;
        display: flex;
        justify-content: center;
        border: 0;
        border-radius: 0;
        background: transparent;
        box-shadow: none;
      }
      h1, h2, h3, p { margin: 0; }
      h1 { font-size: 22px; letter-spacing: -0.04em; }
      h2 { font-size: 12px; color: #ffd2a1; text-transform: uppercase; letter-spacing: 0.08em; }
      p, small { color: var(--muted); font-weight: 800; line-height: 1.5; }
      input, select, textarea {
        width: 100%;
        min-height: 38px;
        border: 1px solid var(--line);
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.06);
        color: var(--text);
        padding: 9px 10px;
        font-weight: 850;
      }
      textarea { min-height: 92px; resize: vertical; }
      select {
        appearance: none;
        background:
          linear-gradient(45deg, transparent 50%, #ffd2a1 50%) calc(100% - 18px) 50% / 7px 7px no-repeat,
          linear-gradient(135deg, #2b3036, #22282f);
      }
      select option { background: #111a24; color: var(--text); }
      input[type="range"] {
        accent-color: var(--accent);
        padding: 0;
        cursor: pointer;
      }
      input[type="file"]::file-selector-button {
        margin-right: 10px;
        border: 1px solid rgba(255, 164, 61, 0.45);
        border-radius: 999px;
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
        padding: 8px 12px;
        font-weight: 1000;
        cursor: pointer;
      }
      input[type="color"] { padding: 4px; cursor: pointer; }
      label { display: grid; gap: 7px; font-weight: 900; }
      button {
        border: 0;
        border-radius: 999px;
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
        padding: 11px 15px;
        font-weight: 1000;
        cursor: pointer;
      }
      button.secondary {
        border: 1px solid var(--line);
        background: rgba(255, 255, 255, 0.07);
        color: var(--text);
      }
      .button-row { display: flex; flex-wrap: wrap; gap: 8px; }
      .asset-list, .sound-list {
        display: grid;
        gap: 10px;
        overflow: auto;
        padding-right: 2px;
      }
      .asset-list { max-height: calc(100vh - 520px); }
      .file-drop {
        display: grid;
        gap: 5px;
        place-items: center;
        min-height: 92px;
        border: 1px dashed rgba(255, 164, 61, 0.46);
        border-radius: 18px;
        background: rgba(255, 164, 61, 0.08);
        cursor: pointer;
        text-align: center;
      }
      .file-drop span {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 999px;
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
        padding: 10px 16px;
        font-weight: 1000;
      }
      .sr-only-file {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
      }
      .library-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
        padding: 4px;
        border: 1px solid var(--line);
        border-radius: 14px;
        background: rgba(255,255,255,.04);
      }
      .library-tab {
        padding: 8px 6px;
        border-radius: 10px;
        background: transparent;
        color: var(--muted);
      }
      .library-tab.active {
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
      }
      .library-pane { display: none; gap: 10px; }
      .library-pane.active { display: grid; }
      .asset-row, .sound-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        padding: 11px;
        border: 1px solid var(--line);
        border-radius: 16px;
        background: var(--surface-2);
      }
      .asset-row header, .sound-row header, .actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .asset-row.is-hidden { opacity: 0.55; }
      .asset-meta, .sound-meta {
        display: grid;
        gap: 3px;
        min-width: 0;
      }
      .asset-meta strong, .sound-meta strong {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .icon-button {
        min-width: 42px;
        min-height: 42px;
        border: 1px solid var(--line);
        background: rgba(255,255,255,.07);
        color: var(--text);
        padding: 8px;
        font-size: 17px;
      }
      .slot-select {
        width: 58px;
        min-height: 42px;
        padding: 8px 24px 8px 12px;
        border-radius: 999px;
        text-align: center;
      }
      .stage-wrap {
        grid-area: canvas;
        position: relative;
        overflow: hidden;
        border-color: rgba(255, 230, 0, 0.45);
        background:
          radial-gradient(circle at center, rgba(255, 164, 61, 0.08), transparent 35%),
          repeating-linear-gradient(0deg, rgba(255,255,255,.035), rgba(255,255,255,.035) 1px, transparent 1px, transparent 48px),
          repeating-linear-gradient(90deg, rgba(255,255,255,.035), rgba(255,255,255,.035) 1px, transparent 1px, transparent 48px),
          #020509;
        cursor: grab;
      }
      .stage-wrap.is-panning { cursor: grabbing; }
      .world {
        position: absolute;
        left: 50%;
        top: 50%;
        width: ${safe.safeZone.width}px;
        height: ${safe.safeZone.height}px;
        transform-origin: 50% 50%;
      }
      .safe-zone {
        position: relative;
        width: 100%;
        height: 100%;
        border: 3px dashed rgba(255, 230, 0, 0.88);
        border-radius: 16px;
        background:
          linear-gradient(135deg, rgba(255, 230, 0, 0.08), rgba(255, 230, 0, 0.025)),
          transparent;
        overflow: hidden;
      }
      .safe-zone::before {
        content: "ZONA SEGURA OBS";
        position: absolute;
        top: 12px;
        left: 14px;
        z-index: 3;
        color: rgba(255, 230, 0, 0.9);
        font-size: 12px;
        font-weight: 1000;
        letter-spacing: 0.08em;
      }
      .stage-asset {
        position: relative;
        display: block;
        width: 100%;
        height: 100%;
        object-fit: fill;
        filter: drop-shadow(0 14px 24px rgba(0, 0, 0, 0.45));
        cursor: default;
        user-select: none;
        pointer-events: none;
      }
      .stage-asset.is-hidden {
        opacity: 0.28;
        outline: 2px dashed rgba(255, 255, 255, 0.35);
      }
      .asset-shell {
        position: absolute;
        transform: translate(-50%, -50%);
        width: 28%;
        height: 18%;
        min-width: 60px;
        min-height: 34px;
        touch-action: none;
      }
      .asset-shell.selected .stage-asset {
        outline: 2px solid var(--accent);
      }
      .asset-frame {
        position: relative;
        width: 100%;
        height: 100%;
      }
      .resize-handle {
        display: none;
        position: absolute;
        width: 16px;
        height: 16px;
        border: 2px solid #111820;
        border-radius: 5px;
        background: var(--accent);
        box-shadow: 0 8px 18px rgba(0,0,0,.35);
        z-index: 8;
      }
      .asset-shell.selected .resize-handle { display: block; }
      .resize-handle[data-corner="nw"] { left: -8px; top: -8px; cursor: nwse-resize; }
      .resize-handle[data-corner="ne"] { right: -8px; top: -8px; cursor: nesw-resize; }
      .resize-handle[data-corner="sw"] { left: -8px; bottom: -8px; cursor: nesw-resize; }
      .resize-handle[data-corner="se"] { right: -8px; bottom: -8px; cursor: nwse-resize; }
      .asset-toolbar {
        display: none;
        position: absolute;
        right: -8px;
        top: -44px;
        gap: 6px;
        z-index: 9;
      }
      .asset-shell.selected .asset-toolbar { display: flex; }
      .asset-move-handle {
        display: none;
        position: absolute;
        left: 50%;
        top: 50%;
        translate: -50% -50%;
        width: 34px;
        height: 34px;
        border-radius: 999px;
        border: 1px solid rgba(255, 164, 61, .55);
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
        box-shadow: 0 14px 30px rgba(255, 164, 61, .22);
        cursor: grab;
        z-index: 9;
      }
      .asset-shell.selected .asset-move-handle { display: grid; place-items: center; }
      .asset-move-handle:active { cursor: grabbing; }
      .asset-stage-button {
        width: 34px;
        height: 34px;
        display: grid;
        place-items: center;
        align-items: center;
        justify-items: center;
        border-radius: 999px;
        border: 1px solid var(--line);
        background: rgba(17, 27, 40, .94);
        color: var(--text);
        padding: 0;
        line-height: 1;
        font-size: 15px;
        text-align: center;
        box-shadow: 0 12px 28px rgba(0,0,0,.35);
      }
      .asset-stage-button img,
      .asset-stage-button svg,
      .asset-stage-button span {
        display: block;
        margin: auto;
      }
      .asset-stage-button:hover {
        border-color: rgba(255, 164, 61, .55);
        color: var(--accent-soft);
      }
      .asset-stage-button.danger:hover {
        border-color: rgba(255, 93, 108, .72);
        color: #ff8d9a;
      }
      .stage-text {
        display: grid;
        place-items: center;
        min-height: 42px;
        padding: 8px 10px;
        color: #f4efe8;
        font-weight: 1000;
        text-align: center;
        text-shadow: 0 10px 25px rgba(0, 0, 0, 0.75);
        overflow-wrap: anywhere;
      }
      .draw-layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: 5;
        pointer-events: none;
      }
      .sound-grid {
        display: grid;
        grid-template-columns: repeat(10, 46px) 46px 46px minmax(110px, 160px);
        gap: 8px;
        align-items: center;
        width: 100%;
        overflow: auto hidden;
      }
      .sound-pad {
        width: 46px;
        min-width: 46px;
        min-height: 46px;
        aspect-ratio: 1;
        border-radius: 14px;
        padding: 0;
        font-size: 16px;
      }
      .sound-pad.has-sound {
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
        box-shadow: inset 0 0 0 1px rgba(255, 164, 61, .65), 0 14px 30px rgba(255, 164, 61, .18);
      }
      .sound-control {
        min-height: 46px;
        min-width: 46px;
        border: 1px solid var(--line);
        background: rgba(255,255,255,.07);
        color: var(--text);
      }
      .sound-volume {
        width: 100%;
        min-width: 110px;
      }
      .tool-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(48px, 1fr));
        gap: 8px;
      }
      .tool-button {
        min-height: 48px;
        border: 1px solid var(--line);
        background: rgba(255,255,255,.07);
        color: var(--text);
        font-size: 18px;
      }
      .tool-button.active {
        background: linear-gradient(135deg, #ffa43d, #ffbd6b);
        color: #111820;
      }
      .tool-button.is-off {
        color: var(--muted);
      }
      .popover {
        display: none;
        gap: 8px;
        padding: 10px;
        border: 1px solid var(--line);
        border-radius: 16px;
        background: rgba(255,255,255,.055);
      }
      .popover.active { display: grid; }
      .hint {
        border: 1px solid rgba(255, 164, 61, 0.22);
        border-radius: 14px;
        padding: 10px;
        background: rgba(255, 164, 61, 0.08);
      }
      .topbar {
        position: fixed;
        bottom: 14px;
        left: 50%;
        z-index: 10;
        display: flex;
        gap: 10px;
        transform: translateX(-50%);
      }
      @media (max-width: 1100px) {
        html, body { overflow: auto; }
        main {
          grid-template-columns: 1fr;
          grid-template-rows: auto auto minmax(420px, 70vh) auto auto;
          grid-template-areas:
            "library"
            "sound"
            "canvas"
            "brush"
            "zoom";
          height: auto;
        }
        .topbar { position: static; transform: none; padding: 14px; justify-content: center; }
      }
    </style>
  </head>
  <body>
    <div class="topbar">
      <button class="secondary" id="copy-overlay">Copiar URL OBS</button>
      <button class="secondary" id="open-overlay">Abrir overlay</button>
    </div>
    <main>
      <section class="panel library-panel">
        <h2>Biblioteca</h2>
        <h1>${escapeHtml(safe.title)}</h1>
        <div class="library-tabs" role="tablist">
          <button class="library-tab active" type="button" data-library-tab="assets">Assets</button>
          <button class="library-tab" type="button" data-library-tab="audio">Soundboard</button>
          <button class="library-tab" type="button" data-library-tab="text">Texto</button>
        </div>

        <div class="library-pane active" data-library-pane="assets">
          <p>Selecciona imagenes, GIFs o videos. Se agregan automaticamente.</p>
          <label class="file-drop" for="asset-file">
            <span>Seleccionar archivos</span>
            <small>PNG, JPG, GIF, MP4 o WEBM</small>
          </label>
          <input id="asset-file" class="sr-only-file" type="file" accept="image/*,video/mp4,video/webm,.gif" multiple />
          <div class="asset-list" id="asset-list"></div>
        </div>

        <div class="library-pane" data-library-pane="audio">
          <p>Selecciona audios locales y asignales un slot del 0 al 9.</p>
          <label class="file-drop" for="sound-file">
            <span>Seleccionar audios</span>
            <small>MP3, WAV, OGG o WEBM audio</small>
          </label>
          <input id="sound-file" class="sr-only-file" type="file" accept="audio/*" multiple />
          <div class="asset-list" id="sound-list"></div>
        </div>

        <div class="library-pane" data-library-pane="text">
          <p>Texto simple para colocar en la zona segura. El tamano se controla redimensionandolo.</p>
          <label>Nombre<input id="text-name" placeholder="Titulo, recordatorio, alerta..." /></label>
          <label>Texto<textarea id="text-content" placeholder="Escribe el texto que quieres poner en pantalla"></textarea></label>
          <button id="add-text">Agregar texto</button>
        </div>
      </section>
      <section class="sound-panel" aria-label="Soundboard">
        <div class="sound-grid" id="sound-grid"></div>
      </section>
      <section class="stage-wrap">
        <div class="world" id="world">
          <div class="safe-zone" id="safe-zone"></div>
        </div>
      </section>
      <section class="panel brush-panel">
        <h2>Pincel</h2>
        <div class="tool-grid" aria-label="Herramientas de pincel">
          <button class="tool-button is-off" id="brush-power" type="button" title="Activar o desactivar pincel">OFF</button>
          <button class="tool-button" id="brush-toggle" type="button" title="Pincel">🖌️</button>
          <button class="tool-button" id="eraser-toggle" type="button" title="Goma">🧽</button>
          <button class="tool-button" id="brush-size-button" type="button" title="Tamano">↔️</button>
          <button class="tool-button" id="brush-color-button" type="button" title="Color">🎨</button>
          <button class="tool-button" id="undo-drawing" type="button" title="Deshacer">↩️</button>
          <button class="tool-button" id="clear-drawings" type="button" title="Limpiar trazos">🧹</button>
        </div>
        <div class="popover" id="brush-size-popover">
          <label>Tamano<input id="brush-size" type="range" min="2" max="48" value="8" /></label>
        </div>
        <div class="popover" id="brush-color-popover">
          <label>Color<input id="brush-color" type="color" value="#149cff" /></label>
        </div>
        <audio id="local-audio"></audio>
        <iframe id="local-youtube-audio" title="YouTube audio" style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0;" allow="autoplay"></iframe>
      </section>
      <section class="zoom-panel" aria-label="Zoom">
        <div class="button-row">
          <button class="tool-button" id="zoom-out" type="button" title="Alejar">➖</button>
          <button class="tool-button" id="zoom-center" type="button" title="Centrar">🎯</button>
          <button class="tool-button" id="zoom-in" type="button" title="Acercar">➕</button>
        </div>
      </section>
    </main>
    <script>
      const widgetId = ${JSON.stringify(safe.id)};
      const overlayUrl = ${JSON.stringify(overlayUrl)};
      let widget = ${JSON.stringify(safe)};
      const audio = document.getElementById('local-audio');
      const assetList = document.getElementById('asset-list');
      const safeZone = document.getElementById('safe-zone');
      const stageWrap = document.querySelector('.stage-wrap');
      const world = document.getElementById('world');
      const soundGrid = document.getElementById('sound-grid');
      const brushPower = document.getElementById('brush-power');
      const brushToggle = document.getElementById('brush-toggle');
      const eraserToggle = document.getElementById('eraser-toggle');
      const brushColor = document.getElementById('brush-color');
      const brushSize = document.getElementById('brush-size');
      const soundList = document.getElementById('sound-list');
      const youtubeAudio = document.getElementById('local-youtube-audio');
      let zoom = 0.62;
      let pan = { x: 0, y: 0 };
      let brushEnabled = false;
      let eraserEnabled = false;
      let selectedAssetId = '';
      let dragState = null;
      let saveTimer = null;
      let masterVolume = 80;

      async function api(path, options = {}) {
        const response = await fetch(path, {
          ...options,
          headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
          body: options.body ? JSON.stringify(options.body) : undefined,
        });
        if (!response.ok) throw new Error('Request failed');
        return response.json();
      }

      function fileToDataUrl(file) {
        return new Promise((resolve, reject) => {
          if (!file) return resolve('');
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
      }

      function escapeText(value) {
        return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
      }

      function fileTitle(file) {
        return String(file?.name || 'Asset').replace(/\.[^/.]+$/, '') || 'Asset';
      }

      function assetTypeFromFile(file) {
        const name = String(file?.name || '').toLowerCase();
        const mime = String(file?.type || '').toLowerCase();
        if (mime.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(name)) return 'video';
        if (mime === 'image/gif' || name.endsWith('.gif')) return 'gif';
        return 'image';
      }

      function nextFreeSoundSlot(sounds) {
        return Array.from({ length: 10 }, (_, index) => index).find((slot) => !sounds[slot]?.url);
      }

      function youtubeEmbed(url) {
        const match = String(url || '').match(/(?:youtube\\.com\\/(?:watch\\?v=|embed\\/|shorts\\/)|youtu\\.be\\/)([a-zA-Z0-9_-]{6,})/);
        return match ? 'https://www.youtube.com/embed/' + match[1] + '?autoplay=1&controls=0&playsinline=1' : '';
      }

      function isTypingTarget() {
        return ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');
      }

      function queueSave() {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => void saveWidget(false), 350);
      }

      async function saveWidget(shouldRender = true) {
        widget = await api('/api/widgets/telestrators/' + encodeURIComponent(widgetId), {
          method: 'PUT',
          body: {
            title: widget.title,
            safeZone: widget.safeZone,
            assets: widget.assets,
            drawings: widget.drawings,
            sounds: widget.sounds,
            active: widget.active,
          },
        });
        if (shouldRender) render();
      }

      function applyTransform() {
        world.style.transform = 'translate(calc(-50% + ' + pan.x + 'px), calc(-50% + ' + pan.y + 'px)) scale(' + zoom + ')';
      }

      function renderAssets() {
        safeZone.innerHTML = '';
        (widget.assets || []).filter((asset) => asset.type !== 'audio' && (asset.url || asset.text)).forEach((asset) => {
          const shell = document.createElement('div');
          shell.className = 'asset-shell' + (asset.id === selectedAssetId ? ' selected' : '');
          shell.dataset.assetId = asset.id;
          shell.style.left = Number(asset.x || 50) + '%';
          shell.style.top = Number(asset.y || 50) + '%';
          const assetWidth = Number(asset.width || asset.size || 28);
          const assetHeight = Number(asset.height || (asset.type === 'text' ? 12 : assetWidth * 0.62));
          shell.style.width = assetWidth + '%';
          shell.style.height = assetHeight + '%';

          const media = document.createElement(asset.type === 'text' ? 'div' : asset.type === 'video' ? 'video' : 'img');
          media.className = (asset.type === 'text' ? 'stage-asset stage-text' : 'stage-asset') + (asset.visible ? '' : ' is-hidden');
          media.style.width = '100%';
          media.style.height = '100%';
          if (asset.type === 'text') {
            const safeHeight = Number(widget.safeZone?.height || 720);
            media.style.fontSize = Math.max(14, Math.min(150, (safeHeight * assetHeight / 100) * 0.42)) + 'px';
          }
          if (asset.type === 'text') {
            media.textContent = asset.text || asset.name || 'Texto';
          } else {
            media.src = asset.url;
          }
          if (asset.type === 'video') {
            media.autoplay = true;
            media.loop = true;
            media.muted = true;
            media.playsInline = true;
          } else if (asset.type !== 'text') {
            media.alt = asset.name || '';
          }

          const frame = document.createElement('div');
          frame.className = 'asset-frame';
          frame.append(media);
          shell.append(frame);
          ['nw', 'ne', 'sw', 'se'].forEach((corner) => {
            const handle = document.createElement('button');
            handle.className = 'resize-handle';
            handle.type = 'button';
            handle.dataset.corner = corner;
            handle.setAttribute('aria-label', 'Redimensionar ' + corner + ' ' + (asset.name || 'asset'));
            shell.appendChild(handle);
          });
          const moveHandle = document.createElement('button');
          moveHandle.className = 'asset-move-handle';
          moveHandle.type = 'button';
          moveHandle.dataset.assetTool = 'move';
          moveHandle.setAttribute('aria-label', 'Mover ' + (asset.name || 'asset'));
          moveHandle.textContent = '↕';
          shell.appendChild(moveHandle);

          const toolbar = document.createElement('div');
          toolbar.className = 'asset-toolbar';
          const toggleButton = document.createElement('button');
          toggleButton.className = 'asset-stage-button';
          toggleButton.type = 'button';
          toggleButton.dataset.assetTool = 'toggle';
          toggleButton.title = asset.visible ? 'Ocultar en overlay' : 'Mostrar en overlay';
          toggleButton.textContent = asset.visible ? '👁️' : '🙈';
          const deleteButton = document.createElement('button');
          deleteButton.className = 'asset-stage-button danger';
          deleteButton.type = 'button';
          deleteButton.dataset.assetTool = 'delete';
          deleteButton.title = 'Eliminar';
          deleteButton.textContent = '🗑️';
          toolbar.append(toggleButton, deleteButton);
          shell.appendChild(toolbar);
          safeZone.appendChild(shell);
        });

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'draw-layer');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('preserveAspectRatio', 'none');
        (widget.drawings || []).filter((drawing) => drawing.visible && drawing.points.length > 1).forEach((drawing) => {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
          line.setAttribute('points', drawing.points.map((point) => Number(point.x) + ',' + Number(point.y)).join(' '));
          line.setAttribute('fill', 'none');
          line.setAttribute('stroke', drawing.color || '#ff3d3d');
          line.setAttribute('stroke-width', Math.max(0.25, Number(drawing.width || 8) / 8));
          line.setAttribute('stroke-linecap', 'round');
          line.setAttribute('stroke-linejoin', 'round');
          svg.appendChild(line);
        });
        safeZone.appendChild(svg);
      }

      function renderLibrary() {
        const assets = (widget.assets || []).filter((asset) => asset.type !== 'audio');
        assetList.innerHTML = assets.map((asset) => \`
          <article class="asset-row \${asset.visible ? '' : 'is-hidden'}" data-asset-id="\${asset.id}">
            <div class="asset-meta"><strong>\${escapeText(asset.name || 'Asset')}</strong><small>\${escapeText(asset.type || 'asset')}</small></div>
            <div class="actions">
              <button class="icon-button" data-asset-action="toggle" type="button" title="\${asset.visible ? 'Ocultar' : 'Mostrar'}">\${asset.visible ? '👁️' : '🙈'}</button>
              <button class="icon-button" data-asset-action="delete" type="button" title="Eliminar">🗑️</button>
            </div>
          </article>
        \`).join('') || '<small>Todavia no hay assets.</small>';
      }

      function renderSounds() {
        const pads = Array.from({ length: 10 }, (_, index) => {
          const sound = (widget.sounds || [])[index] || {};
          return \`
            <button class="sound-pad \${sound.url ? 'has-sound' : ''}" data-slot="\${index}" data-sound-action="play" type="button" title="\${sound.name || 'Slot vacio'}">
              <strong>\${index}</strong>
            </button>
          \`;
        }).join('');
        soundGrid.innerHTML = pads + \`
          <button class="sound-control" id="pause-sound" type="button" title="Play/Pause">▶</button>
          <button class="sound-control" id="stop-sound" type="button" title="Stop">⏹</button>
          <input class="sound-volume" id="volume" type="range" min="0" max="100" value="\${masterVolume}" title="Volumen" />
        \`;

        soundList.innerHTML = Array.from({ length: 10 }, (_, index) => {
          const sound = (widget.sounds || [])[index] || {};
          if (!sound.url) return '';
          return \`
            <article class="sound-row" data-slot="\${index}">
              <div class="sound-meta"><strong>\${escapeText(sound.name || 'Audio ' + index)}</strong></div>
              <div class="actions">
                <select class="slot-select" data-sound-action="slot" title="Slot">
                  \${Array.from({ length: 10 }, (_, slot) => '<option value="' + slot + '"' + (slot === index ? ' selected' : '') + '>' + slot + '</option>').join('')}
                </select>
                <button class="icon-button" data-sound-action="clear" type="button" title="Eliminar">🗑️</button>
              </div>
            </article>
          \`;
        }).join('') || '<small>Todavia no hay audios cargados.</small>';
      }

      function render() {
        renderAssets();
        renderLibrary();
        renderSounds();
        applyTransform();
        updateBrushPreview();
      }

      function updateBrushPreview() {
        const active = brushEnabled || eraserEnabled;
        brushPower.textContent = active ? 'ON' : 'OFF';
        brushPower.classList.toggle('active', active);
        brushPower.classList.toggle('is-off', !active);
        brushToggle.classList.toggle('active', brushEnabled && !eraserEnabled);
        eraserToggle.classList.toggle('active', eraserEnabled);
      }

      function stopSound() {
        audio.pause();
        audio.currentTime = 0;
        youtubeAudio.src = 'about:blank';
      }

      function eraseAt(point) {
        const radius = Math.max(2, Number(brushSize.value || 8) / 3);
        const nextDrawings = [];
        (widget.drawings || []).forEach((drawing) => {
          let segment = [];
          (drawing.points || []).forEach((storedPoint) => {
            const dx = Number(storedPoint.x) - point.x;
            const dy = Number(storedPoint.y) - point.y;
            const shouldErase = Math.sqrt(dx * dx + dy * dy) <= radius;
            if (shouldErase) {
              if (segment.length > 1) {
                nextDrawings.push({ ...drawing, id: drawing.id + '_cut_' + nextDrawings.length, points: segment });
              }
              segment = [];
              return;
            }
            segment.push(storedPoint);
          });
          if (segment.length > 1) {
            nextDrawings.push({ ...drawing, id: drawing.id + '_cut_' + nextDrawings.length, points: segment });
          }
        });
        widget.drawings = nextDrawings.slice(-120);
      }

      function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
      }

      function pointFromEvent(event) {
        const rect = safeZone.getBoundingClientRect();
        return {
          x: clamp(((event.clientX - rect.left) / rect.width) * 100, 0, 100),
          y: clamp(((event.clientY - rect.top) / rect.height) * 100, 0, 100),
        };
      }

      function beginBrushStroke(event) {
        if ((!brushEnabled && !eraserEnabled) || event.button !== 0) return false;
        event.preventDefault();
        const point = pointFromEvent(event);
        if (eraserEnabled) {
          eraseAt(point);
          dragState = { type: 'erase' };
          safeZone.setPointerCapture(event.pointerId);
          renderAssets();
          queueSave();
          return true;
        }
        const drawing = {
          id: 'stroke_' + Date.now().toString(16),
          color: brushColor.value,
          width: Number(brushSize.value || 8),
          visible: true,
          points: [point],
          createdAt: new Date().toISOString(),
        };
        widget.drawings = [...(widget.drawings || []), drawing];
        dragState = { type: 'draw', id: drawing.id };
        safeZone.setPointerCapture(event.pointerId);
        renderAssets();
        return true;
      }

      document.getElementById('copy-overlay').addEventListener('click', async () => {
        await navigator.clipboard.writeText(window.location.origin + overlayUrl);
      });
      document.getElementById('open-overlay').addEventListener('click', () => {
        window.open(overlayUrl, '_blank', 'noopener,noreferrer');
      });
      document.getElementById('asset-file').addEventListener('change', async (event) => {
        const files = Array.from(event.target.files || []);
        if (!files.length) return;
        const createdAt = new Date().toISOString();
        const assets = [];
        for (const file of files) {
          const url = await fileToDataUrl(file);
          if (!url) continue;
          assets.push({
            id: 'asset_' + Date.now().toString(16) + '_' + Math.random().toString(16).slice(2),
            name: fileTitle(file),
            type: assetTypeFromFile(file),
            url,
            visible: true,
            x: 50,
            y: 50,
            width: 28,
            height: 18,
            size: 28,
            createdAt,
          });
        }
        if (!assets.length) return;
        widget.assets = [...assets, ...(widget.assets || [])];
        event.target.value = '';
        await saveWidget();
      });
      document.getElementById('sound-file').addEventListener('change', async (event) => {
        const files = Array.from(event.target.files || []);
        if (!files.length) return;
        widget.sounds = Array.isArray(widget.sounds) ? widget.sounds : [];
        for (const file of files) {
          const slot = nextFreeSoundSlot(widget.sounds);
          if (slot === undefined) break;
          const url = await fileToDataUrl(file);
          if (!url) continue;
          widget.sounds[slot] = { slot, name: fileTitle(file), url };
        }
        event.target.value = '';
        await saveWidget();
      });
      document.getElementById('add-text').addEventListener('click', async () => {
        const name = document.getElementById('text-name').value.trim() || 'Texto';
        const text = document.getElementById('text-content').value.trim();
        if (!text) return;
        widget.assets = [{ id: 'asset_' + Date.now().toString(16), name, type: 'text', text, visible: true, x: 50, y: 50, width: 26, height: 12, size: 26, createdAt: new Date().toISOString() }, ...(widget.assets || [])];
        document.getElementById('text-name').value = '';
        document.getElementById('text-content').value = '';
        await saveWidget();
      });
      assetList.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-asset-action]');
        const row = event.target.closest('[data-asset-id]');
        if (!row) return;
        const id = row.dataset.assetId;
        if (!button) {
          selectedAssetId = id;
          render();
          return;
        }
        if (button.dataset.assetAction === 'delete') {
          widget.assets = (widget.assets || []).filter((asset) => asset.id !== id);
          if (selectedAssetId === id) selectedAssetId = '';
        } else {
          widget.assets = (widget.assets || []).map((asset) => asset.id === id ? { ...asset, visible: !asset.visible } : asset);
        }
        await saveWidget();
      });
      async function playSlot(slot) {
        const sound = (widget.sounds || [])[slot];
        if (!sound || !sound.url) return;
        stopSound();
        const embedUrl = youtubeEmbed(sound.url);
        if (embedUrl) {
          youtubeAudio.src = embedUrl + '&t=' + Date.now();
        } else {
          audio.src = sound.url;
          audio.volume = masterVolume / 100;
          audio.currentTime = 0;
          await audio.play().catch(() => {});
        }
        await api('/api/widgets/telestrators/' + encodeURIComponent(widgetId) + '/sound/' + slot, { method: 'POST', body: {} }).catch(() => {});
      }
      soundGrid.addEventListener('click', (event) => {
        const button = event.target.closest('[data-sound-action="play"]');
        if (button) void playSlot(Number(button.dataset.slot || 0));
        if (event.target.id === 'pause-sound') {
          if (youtubeAudio.src && youtubeAudio.src !== 'about:blank') {
            youtubeAudio.src = 'about:blank';
          } else if (audio.src) {
            audio.paused ? audio.play().catch(() => {}) : audio.pause();
          }
        }
        if (event.target.id === 'stop-sound') stopSound();
      });
      soundGrid.addEventListener('input', (event) => {
        if (event.target.id !== 'volume') return;
        masterVolume = Number(event.target.value || 80);
        audio.volume = masterVolume / 100;
      });
      soundList.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-sound-action]');
        if (!button) return;
        const slot = Number(button.closest('[data-slot]')?.dataset.slot || 0);
        if (button.dataset.soundAction === 'clear') {
          widget.sounds = Array.isArray(widget.sounds) ? widget.sounds : [];
          widget.sounds[slot] = { slot, name: '', url: '' };
          await saveWidget();
        }
      });
      soundList.addEventListener('change', async (event) => {
        if (event.target.dataset.soundAction !== 'slot') return;
        const from = Number(event.target.closest('[data-slot]')?.dataset.slot || 0);
        const to = Number(event.target.value || 0);
        if (from === to) return;
        widget.sounds = Array.isArray(widget.sounds) ? widget.sounds : [];
        const moving = widget.sounds[from] || { slot: from, name: '', url: '' };
        const target = widget.sounds[to] || { slot: to, name: '', url: '' };
        widget.sounds[to] = { ...moving, slot: to };
        widget.sounds[from] = target.url ? { ...target, slot: from } : { slot: from, name: '', url: '' };
        await saveWidget();
      });
      safeZone.addEventListener('pointerdown', async (event) => {
        const assetControl = event.target.closest('[data-asset-tool], .resize-handle, .asset-move-handle');
        if (!assetControl && beginBrushStroke(event)) return;

        const shell = event.target.closest('.asset-shell');
        if (shell) {
          selectedAssetId = shell.dataset.assetId;
          const asset = (widget.assets || []).find((item) => item.id === selectedAssetId);
          if (!asset) return;
          const tool = event.target.closest('[data-asset-tool]');
          if (tool) {
            event.preventDefault();
            event.stopPropagation();
            if (tool.dataset.assetTool === 'delete') {
              widget.assets = (widget.assets || []).filter((item) => item.id !== selectedAssetId);
              selectedAssetId = '';
              await saveWidget();
              return;
            }
            if (tool.dataset.assetTool === 'toggle') {
              widget.assets = (widget.assets || []).map((item) => item.id === selectedAssetId ? { ...item, visible: !item.visible } : item);
              await saveWidget();
              return;
            }
          }
          const resizeHandle = event.target.closest('.resize-handle');
          const moveHandle = event.target.closest('.asset-move-handle');
          if (!resizeHandle && !moveHandle) {
            renderAssets();
            return;
          }
          dragState = {
            type: resizeHandle ? 'resize' : 'move',
            id: selectedAssetId,
            corner: resizeHandle?.dataset.corner || 'se',
            startPoint: pointFromEvent(event),
            startX: Number(asset.x || 50),
            startY: Number(asset.y || 50),
            startWidth: Number(asset.width || asset.size || 28),
            startHeight: Number(asset.height || (asset.type === 'text' ? 12 : Number(asset.width || asset.size || 28) * 0.62)),
          };
          shell.setPointerCapture(event.pointerId);
          render();
          return;
        }

        beginBrushStroke(event);
      });
      safeZone.addEventListener('pointermove', (event) => {
        if (!dragState) return;
        const point = pointFromEvent(event);
        if (dragState.type === 'draw') {
          widget.drawings = (widget.drawings || []).map((drawing) => drawing.id === dragState.id ? { ...drawing, points: [...drawing.points, point].slice(-600) } : drawing);
          renderAssets();
          queueSave();
          return;
        }
        if (dragState.type === 'erase') {
          eraseAt(point);
          renderAssets();
          queueSave();
          return;
        }

        const dx = point.x - dragState.startPoint.x;
        const dy = point.y - dragState.startPoint.y;
        widget.assets = (widget.assets || []).map((asset) => {
          if (asset.id !== dragState.id) return asset;
          if (dragState.type === 'resize') {
            const startLeft = dragState.startX - (dragState.startWidth / 2);
            const startRight = dragState.startX + (dragState.startWidth / 2);
            const startTop = dragState.startY - (dragState.startHeight / 2);
            const startBottom = dragState.startY + (dragState.startHeight / 2);
            let left = startLeft;
            let right = startRight;
            let top = startTop;
            let bottom = startBottom;
            if (dragState.corner.includes('w')) left = startLeft + dx;
            if (dragState.corner.includes('e')) right = startRight + dx;
            if (dragState.corner.includes('n')) top = startTop + dy;
            if (dragState.corner.includes('s')) bottom = startBottom + dy;
            const minWidth = 4;
            const minHeight = 3;
            if (right - left < minWidth) {
              if (dragState.corner.includes('w')) left = right - minWidth;
              else right = left + minWidth;
            }
            if (bottom - top < minHeight) {
              if (dragState.corner.includes('n')) top = bottom - minHeight;
              else bottom = top + minHeight;
            }
            const width = clamp(right - left, minWidth, 100);
            const height = clamp(bottom - top, minHeight, 100);
            return {
              ...asset,
              x: clamp(left + (width / 2), 0, 100),
              y: clamp(top + (height / 2), 0, 100),
              width,
              height,
              size: width,
            };
          }
          return { ...asset, x: clamp(dragState.startX + dx, 0, 100), y: clamp(dragState.startY + dy, 0, 100) };
        });
        renderAssets();
        queueSave();
      });
      safeZone.addEventListener('pointerup', async () => {
        if (!dragState) return;
        dragState = null;
        await saveWidget();
      });
      safeZone.addEventListener('pointercancel', () => { dragState = null; });

      stageWrap.addEventListener('mousedown', (event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        dragState = { type: 'pan', clientX: event.clientX, clientY: event.clientY, panX: pan.x, panY: pan.y };
        stageWrap.classList.add('is-panning');
      });
      stageWrap.addEventListener('auxclick', (event) => {
        if (event.button === 1) event.preventDefault();
      });
      window.addEventListener('mousemove', (event) => {
        if (!dragState || dragState.type !== 'pan') return;
        pan.x = dragState.panX + event.clientX - dragState.clientX;
        pan.y = dragState.panY + event.clientY - dragState.clientY;
        applyTransform();
      });
      window.addEventListener('mouseup', () => {
        if (dragState?.type === 'pan') {
          dragState = null;
          stageWrap.classList.remove('is-panning');
        }
      });
      stageWrap.addEventListener('wheel', (event) => {
        event.preventDefault();
        const factor = event.deltaY > 0 ? 0.9 : 1.1;
        zoom = clamp(zoom * factor, 0.18, 2.6);
        applyTransform();
      }, { passive: false });

      document.getElementById('zoom-in').addEventListener('click', () => { zoom = clamp(zoom * 1.16, 0.18, 2.6); applyTransform(); });
      document.getElementById('zoom-out').addEventListener('click', () => { zoom = clamp(zoom / 1.16, 0.18, 2.6); applyTransform(); });
      document.getElementById('zoom-center').addEventListener('click', () => { zoom = 0.62; pan = { x: 0, y: 0 }; applyTransform(); });
      brushPower.addEventListener('click', () => {
        const active = brushEnabled || eraserEnabled;
        brushEnabled = !active;
        eraserEnabled = false;
        updateBrushPreview();
      });
      brushToggle.addEventListener('click', () => { brushEnabled = true; eraserEnabled = false; updateBrushPreview(); });
      eraserToggle.addEventListener('click', () => { eraserEnabled = true; brushEnabled = false; updateBrushPreview(); });
      document.getElementById('brush-size-button').addEventListener('click', () => {
        document.getElementById('brush-size-popover').classList.toggle('active');
        document.getElementById('brush-color-popover').classList.remove('active');
      });
      document.getElementById('brush-color-button').addEventListener('click', () => {
        document.getElementById('brush-color-popover').classList.toggle('active');
        document.getElementById('brush-size-popover').classList.remove('active');
      });
      brushColor.addEventListener('input', updateBrushPreview);
      brushSize.addEventListener('input', updateBrushPreview);
      document.getElementById('undo-drawing').addEventListener('click', async () => {
        widget.drawings = (widget.drawings || []).slice(0, -1);
        await saveWidget();
      });
      document.getElementById('clear-drawings').addEventListener('click', async () => {
        widget.drawings = [];
        await saveWidget();
      });
      document.addEventListener('keydown', (event) => {
        if (/^[0-9]$/.test(event.key) && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '')) {
          void playSlot(Number(event.key));
        }
      });
      document.querySelectorAll('[data-library-tab]').forEach((tab) => {
        tab.addEventListener('click', () => {
          document.querySelectorAll('[data-library-tab]').forEach((item) => item.classList.toggle('active', item === tab));
          document.querySelectorAll('[data-library-pane]').forEach((pane) => pane.classList.toggle('active', pane.dataset.libraryPane === tab.dataset.libraryTab));
        });
      });
      render();
    </script>
  </body>
</html>`;
}

function renderGoalOverlayPage(goal) {
  const safeGoal = goal ? normalizeGoalWidget(goal, getStateChannelIdentity({ streamer: { twitch: { login: goal.channelLogin, userId: goal.channelId } } })) : null;
  const title = safeGoal ? escapeHtml(safeGoal.title) : 'Goal no encontrado';
  const caption = safeGoal ? escapeHtml(safeGoal.caption || '') : '';
  const current = Number(safeGoal?.current || 0);
  const target = Math.max(1, Number(safeGoal?.target || 1));
  const progress = Math.max(0, Math.min(100, (current / target) * 100));
  const style = safeGoal?.style || {};
  const size = style.size || 'normal';
  const width = size === 'compact' ? '520px' : size === 'large' ? '920px' : '720px';
  const titleSize = size === 'compact' ? '28px' : size === 'large' ? '54px' : '40px';
  const bodySize = size === 'compact' ? '16px' : size === 'large' ? '25px' : '19px';
  const barHeight = size === 'compact' ? '18px' : size === 'large' ? '34px' : '24px';
  const accent = normalizeHexColor(style.accent, '#ffa43d');
  const background = normalizeHexColor(style.background, '#101820');
  const background2 = normalizeHexColor(style.background2, '#2d3642');
  const background3 = normalizeHexColor(style.background3, '#243241');
  const backgroundMode = style.backgroundMode === 'gradient' ? 'gradient' : 'solid';
  const gradientColorCount = Number(style.gradientColorCount) === 3 ? 3 : 2;
  const gradientDirection = ['horizontal', 'vertical', 'center'].includes(style.gradientDirection) ? style.gradientDirection : 'horizontal';
  const textColor = normalizeHexColor(style.textColor, '#f4efe8');
  const font = ['Manrope', 'Space Grotesk', 'Arial', 'Georgia', 'Verdana'].includes(style.font) ? style.font : 'Manrope';
  const gradientStops = gradientColorCount === 3
    ? `${background}f5, ${background3}ee, ${background2}e8`
    : `${background}f5, ${background2}e8`;
  const gradientLayer = gradientDirection === 'center'
    ? `radial-gradient(circle at center, ${gradientStops})`
    : gradientDirection === 'vertical'
      ? `linear-gradient(180deg, ${gradientStops})`
      : `linear-gradient(90deg, ${gradientStops})`;
  const overlayBackground = backgroundMode === 'gradient'
    ? `radial-gradient(circle at top left, ${accent}30, transparent 36%), ${gradientLayer}`
    : `radial-gradient(circle at top left, ${accent}42, transparent 38%), linear-gradient(135deg, ${background}f2, ${background}cc)`;

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SunriseBOT Goal</title>
    <style>
      * { box-sizing: border-box; }
      html,
      body {
        margin: 0;
        min-height: 100%;
        background: transparent !important;
      }
      body {
        min-height: 100vh;
        display: grid;
        place-items: center;
        overflow: hidden;
        color: ${textColor};
        font-family: ${JSON.stringify(font)}, Arial, sans-serif;
      }
      .goal-overlay {
        width: min(94vw, ${width});
        padding: ${size === 'compact' ? '18px' : size === 'large' ? '32px' : '24px'};
        border: 2px solid ${accent};
        border-radius: ${size === 'compact' ? '22px' : '30px'};
        background: ${overlayBackground};
        box-shadow: 0 28px 90px rgba(0, 0, 0, 0.42);
        backdrop-filter: blur(8px);
      }
      .goal-head {
        display: flex;
        justify-content: space-between;
        align-items: end;
        gap: 18px;
        margin-bottom: 16px;
      }
      h1 {
        margin: 0;
        font-size: ${titleSize};
        line-height: 0.96;
        letter-spacing: -0.06em;
        text-shadow: 0 5px 20px rgba(0, 0, 0, 0.42);
      }
      .goal-brand {
        color: ${accent};
        font-size: 13px;
        font-weight: 1000;
        letter-spacing: 0.1em;
        text-transform: uppercase;
      }
      .goal-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 14px;
        margin-bottom: 10px;
        color: ${textColor};
        font-size: ${bodySize};
        font-weight: 900;
      }
      .goal-percent {
        color: ${accent};
      }
      .goal-bar {
        width: 100%;
        height: ${barHeight};
        padding: 4px;
        border: 1px solid rgba(255, 255, 255, 0.24);
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.36);
        overflow: hidden;
      }
      .goal-fill {
        width: ${progress}%;
        height: 100%;
        border-radius: inherit;
        background:
          linear-gradient(90deg, ${accent}, #ffd2a1);
        box-shadow: 0 0 32px ${accent}99;
        transition: width 300ms ease;
      }
      .goal-fill.is-complete {
        animation: pulseGoal 1200ms ease-in-out infinite;
      }
      .goal-caption {
        margin: 12px 0 0;
        color: rgba(255, 255, 255, 0.78);
        font-size: ${Math.max(13, Number.parseInt(bodySize, 10) - 3)}px;
        font-weight: 800;
      }
      .goal-caption:empty {
        display: none;
      }
      .empty {
        padding: 34px;
        border-radius: 20px;
        background: rgba(8, 14, 20, 0.8);
        color: #f4efe8;
        font-size: 24px;
        font-weight: 900;
      }
      @keyframes pulseGoal {
        0%, 100% { filter: brightness(1); }
        50% { filter: brightness(1.24); }
      }
    </style>
  </head>
  <body>
    ${safeGoal ? `
      <main class="goal-overlay">
        <header class="goal-head">
          <h1 id="goal-title">${title}</h1>
          <span class="goal-brand">SunriseBOT</span>
        </header>
        <div class="goal-meta">
          <span><span id="goal-current">${current}</span> / <span id="goal-target">${target}</span></span>
          <span class="goal-percent" id="goal-percent">${Math.round(progress)}%</span>
        </div>
        <div class="goal-bar" aria-label="Progreso del goal">
          <div class="goal-fill" id="goal-fill"></div>
        </div>
        <p class="goal-caption" id="goal-caption">${caption}</p>
      </main>
      <script>
        const goalId = ${JSON.stringify(safeGoal.id)};
        const titleEl = document.getElementById('goal-title');
        const currentEl = document.getElementById('goal-current');
        const targetEl = document.getElementById('goal-target');
        const percentEl = document.getElementById('goal-percent');
        const fillEl = document.getElementById('goal-fill');
        const captionEl = document.getElementById('goal-caption');

        async function refreshGoal() {
          try {
            const response = await fetch('/api/widgets/goals/' + encodeURIComponent(goalId), { cache: 'no-store' });
            if (!response.ok) return;
            const goal = await response.json();
            const current = Math.max(0, Number(goal.current || 0));
            const target = Math.max(1, Number(goal.target || 1));
            const progress = Math.max(0, Math.min(100, (current / target) * 100));

            titleEl.textContent = goal.title || 'Meta del stream';
            currentEl.textContent = Math.round(current);
            targetEl.textContent = Math.round(target);
            percentEl.textContent = Math.round(progress) + '%';
            fillEl.style.width = progress + '%';
            fillEl.classList.toggle('is-complete', progress >= 100);
            captionEl.textContent = goal.caption || '';
          } catch {
            // OBS puede abrir el overlay antes que el servidor responda; reintentamos en el proximo ciclo.
          }
        }

        setInterval(refreshGoal, 2500);
        void refreshGoal();
      </script>
    ` : '<div class="empty">Goal no encontrado.</div>'}
  </body>
</html>`;
}

function renderBingoOverlayPage(bingo) {
  const title = bingo ? escapeHtml(bingo.title) : 'Bingo no encontrado';
  const size = Math.max(3, Math.min(8, Number(bingo?.size || 5)));
  const cells = Array.isArray(bingo?.cells) ? bingo.cells : [];
  const cellsHtml = cells.map((cell) => `
    <article class="bingo-cell ${cell.marked ? 'is-marked' : ''}" data-coordinate="${escapeHtml(cell.coordinate)}">
      <span class="bingo-coordinate">${escapeHtml(String(cell.coordinate || '').toUpperCase())}</span>
      <strong>${escapeHtml(cell.label || '')}</strong>
      <span class="bingo-x" aria-hidden="true">X</span>
    </article>
  `).join('');

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SunriseBOT Bingo</title>
    <style>
      :root {
        --text: #f4efe8;
        --muted: rgba(244, 239, 232, 0.76);
        --line: rgba(255, 255, 255, 0.18);
        --accent: #ffa43d;
        --card: rgba(8, 14, 20, 0.72);
      }
      * { box-sizing: border-box; }
      html {
        margin: 0;
        min-height: 100%;
        background: transparent !important;
      }
      body {
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        background: transparent !important;
        color: var(--text);
        font-family: "Segoe UI", Arial, sans-serif;
        overflow: hidden;
      }
      .bingo-overlay {
        width: min(94vw, 980px);
        padding: 22px;
        border: 2px solid rgba(255, 164, 61, 0.5);
        border-radius: 28px;
        background:
          radial-gradient(circle at top left, rgba(255, 164, 61, 0.22), transparent 36%),
          linear-gradient(135deg, rgba(9, 17, 26, 0.86), rgba(17, 27, 40, 0.78));
        box-shadow: 0 30px 90px rgba(0, 0, 0, 0.42);
        backdrop-filter: blur(8px);
      }
      .bingo-title {
        display: flex;
        justify-content: space-between;
        align-items: end;
        gap: 16px;
        margin-bottom: 18px;
      }
      h1 {
        margin: 0;
        font-size: clamp(30px, 5vw, 62px);
        letter-spacing: -0.06em;
        text-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
      }
      .bingo-badge {
        color: #ffd2a1;
        font-weight: 900;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .bingo-grid {
        display: grid;
        grid-template-columns: repeat(${size}, minmax(0, 1fr));
        border: 2px solid var(--line);
        border-radius: 18px;
        overflow: hidden;
      }
      .bingo-cell {
        position: relative;
        min-height: clamp(88px, 13vw, 150px);
        display: grid;
        place-items: center;
        padding: 18px 12px 12px;
        border-right: 2px solid var(--line);
        border-bottom: 2px solid var(--line);
        background: var(--card);
        text-align: center;
      }
      .bingo-cell:nth-child(${size}n) { border-right: 0; }
      .bingo-cell:nth-last-child(-n + ${size}) { border-bottom: 0; }
      .bingo-coordinate {
        position: absolute;
        top: 8px;
        left: 10px;
        color: #ffd2a1;
        font-size: 12px;
        font-weight: 950;
      }
      .bingo-cell strong {
        font-size: clamp(13px, 2vw, 23px);
        line-height: 1.16;
        text-wrap: balance;
        text-shadow: 0 3px 12px rgba(0, 0, 0, 0.45);
      }
      .bingo-x {
        position: absolute;
        top: 50%;
        left: 50%;
        color: rgba(255, 75, 75, 0.86);
        font-size: clamp(76px, 11vw, 145px);
        font-weight: 1000;
        line-height: 0.82;
        opacity: 0;
        transform: translate(-50%, -50%) scale(0.82) rotate(-12deg);
        text-shadow: 0 6px 24px rgba(0, 0, 0, 0.48);
        transition: opacity 180ms ease, transform 180ms ease;
        pointer-events: none;
        z-index: 3;
      }
      .bingo-cell.is-marked .bingo-x {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1) rotate(-12deg);
      }
      .bingo-callout {
        position: fixed;
        inset: 0;
        z-index: 20;
        display: grid;
        place-items: center;
        pointer-events: none;
        opacity: 0;
        transform: scale(0.88);
      }
      .bingo-callout.is-visible {
        animation: callout-pop 1800ms ease both;
      }
      .bingo-callout span {
        padding: 18px 34px;
        border: 2px solid rgba(255, 255, 255, 0.38);
        border-radius: 999px;
        background:
          radial-gradient(circle at top left, rgba(255, 255, 255, 0.26), transparent 38%),
          linear-gradient(135deg, rgba(255, 164, 61, 0.98), rgba(255, 79, 70, 0.92));
        color: #111820;
        font-size: clamp(48px, 10vw, 132px);
        font-weight: 1000;
        letter-spacing: -0.08em;
        text-transform: uppercase;
        box-shadow: 0 24px 90px rgba(0, 0, 0, 0.5);
        text-shadow: 0 2px 0 rgba(255, 255, 255, 0.22);
      }
      .confetti {
        position: fixed;
        top: -24px;
        width: 10px;
        height: 18px;
        border-radius: 3px;
        z-index: 19;
        pointer-events: none;
        animation: confetti-fall var(--fall-duration, 1600ms) linear forwards;
      }
      @keyframes callout-pop {
        0% { opacity: 0; transform: scale(0.72); filter: blur(8px); }
        14% { opacity: 1; transform: scale(1.08); filter: blur(0); }
        24% { transform: scale(1); }
        78% { opacity: 1; transform: scale(1); }
        100% { opacity: 0; transform: scale(1.12); }
      }
      @keyframes confetti-fall {
        0% { transform: translate3d(0, -20px, 0) rotate(0deg); opacity: 1; }
        100% { transform: translate3d(var(--drift, 0px), 110vh, 0) rotate(760deg); opacity: 0; }
      }
      .empty {
        padding: 34px;
        border-radius: 20px;
        background: rgba(8, 14, 20, 0.8);
        color: var(--muted);
        font-size: 24px;
        font-weight: 900;
      }
    </style>
  </head>
  <body>
    ${bingo ? `
      <main class="bingo-overlay">
        <header class="bingo-title">
          <h1>${title}</h1>
          <span class="bingo-badge">SunriseBOT</span>
        </header>
        <section class="bingo-grid" id="bingo-grid">
          ${cellsHtml}
        </section>
      </main>
      <div class="bingo-callout" id="bingo-callout" aria-live="polite"><span></span></div>
      <script>
        const bingoId = ${JSON.stringify(bingo.id)};
        const bingoSize = ${JSON.stringify(size)};
        const announcedLines = new Set();
        let announcedBingo = false;

        function getMarkedCoordinates() {
          return new Set(
            Array.from(document.querySelectorAll('.bingo-cell.is-marked'))
              .map((cell) => String(cell.dataset.coordinate || '').toLowerCase())
              .filter(Boolean)
          );
        }

        function getCompletedLines(marked) {
          const lines = [];
          const letters = 'abcdefgh'.slice(0, bingoSize).split('');
          const numbers = Array.from({ length: bingoSize }, (_, index) => String(index + 1));
          for (const letter of letters) {
            if (numbers.every((number) => marked.has(letter + number))) lines.push('row-' + letter);
          }
          for (const number of numbers) {
            if (letters.every((letter) => marked.has(letter + number))) lines.push('col-' + number);
          }
          return lines;
        }

        function launchConfetti(amount) {
          const colors = ['#ffa43d', '#ff4f46', '#ffd2a1', '#f4efe8', '#55d6be'];
          for (let index = 0; index < amount; index += 1) {
            const piece = document.createElement('i');
            piece.className = 'confetti';
            piece.style.left = Math.random() * 100 + 'vw';
            piece.style.background = colors[index % colors.length];
            piece.style.setProperty('--drift', ((Math.random() * 260) - 130) + 'px');
            piece.style.setProperty('--fall-duration', (1200 + Math.random() * 1200) + 'ms');
            piece.style.animationDelay = (Math.random() * 260) + 'ms';
            document.body.appendChild(piece);
            window.setTimeout(() => piece.remove(), 2800);
          }
        }

        function showCallout(text) {
          const callout = document.getElementById('bingo-callout');
          if (!callout) return;
          callout.querySelector('span').textContent = text;
          callout.classList.remove('is-visible');
          void callout.offsetWidth;
          callout.classList.add('is-visible');
          launchConfetti(text === 'BINGO!' ? 120 : 70);
        }

        function evaluateBingoMoments() {
          const marked = getMarkedCoordinates();
          const completedLines = getCompletedLines(marked);
          for (const line of Array.from(announcedLines)) {
            if (!completedLines.includes(line)) announcedLines.delete(line);
          }
          if (marked.size < bingoSize * bingoSize) {
            announcedBingo = false;
          }
          const hasNewLine = completedLines.some((line) => !announcedLines.has(line));
          completedLines.forEach((line) => announcedLines.add(line));

          const totalCells = bingoSize * bingoSize;
          if (!announcedBingo && marked.size >= totalCells) {
            announcedBingo = true;
            showCallout('BINGO!');
            return;
          }

          if (hasNewLine) {
            showCallout('LINEA!');
          }
        }

        getCompletedLines(getMarkedCoordinates()).forEach((line) => announcedLines.add(line));
        announcedBingo = getMarkedCoordinates().size >= bingoSize * bingoSize;

        async function refreshBingo() {
          try {
            const response = await fetch('/api/widgets/bingos/' + encodeURIComponent(bingoId), { cache: 'no-store' });
            if (!response.ok) return;
            const data = await response.json();
            const marked = new Set((data.cells || []).filter((cell) => cell.marked).map((cell) => String(cell.coordinate || '').toLowerCase()));
            document.querySelectorAll('.bingo-cell').forEach((cell) => {
              cell.classList.toggle('is-marked', marked.has(String(cell.dataset.coordinate || '').toLowerCase()));
            });
            evaluateBingoMoments();
          } catch {}
        }
        window.setInterval(refreshBingo, 1500);
      </script>
    ` : '<div class="empty">Bingo no encontrado.</div>'}
  </body>
</html>`;
}

async function readJson(req) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > 80_000_000) {
      throw new Error('El cuerpo de la solicitud es demasiado grande.');
    }
    chunks.push(chunk);
  }

  if (!chunks.length) return {};

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('El cuerpo de la solicitud no es JSON valido.');
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload, null, 2));
}

function sendHtml(res, statusCode, html, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(html);
}

async function serveStatic(requestPath, res) {
  const normalizedRequestPath = requestPath === '/' ? '/index.html' : requestPath;
  const relativePath = decodeURIComponent(normalizedRequestPath).replace(/^\/+/, '');
  const filePath = path.resolve(ROOT, relativePath);

  if (!(filePath === ROOT || filePath.startsWith(`${ROOT}${path.sep}`))) {
    sendJson(res, 403, { error: 'forbidden', message: 'Ruta no permitida.' });
    return;
  }

  try {
    const file = await fsp.readFile(filePath);
    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
    });
    res.end(file);
  } catch {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
    });
    res.end('404 - Archivo no encontrado');
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
