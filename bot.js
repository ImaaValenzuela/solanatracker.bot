/**
 * Solana Wallet Tracker Bot para Telegram
 * Trackea compras de meme tokens en tiempo real
 * 
 * SETUP:
 *   npm install @solana/web3.js node-telegram-bot-api axios dotenv
 *   Crear .env con las variables requeridas
 *   node bot.js
 */

require('dotenv').config();
const { Connection, PublicKey } = require('@solana/web3.js');
const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

// ─── WEBSOCKET STATE ────────────────────────────────────────────────────────
let subscriptionId = null;
const wsClients = new Set();
let isBroadcastingLog = false;
const logHistory = [];
const MAX_LOG_HISTORY = 100;

const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

function broadcastWS(data) {
  const payload = JSON.stringify(data);
  for (const client of wsClients) {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(payload);
    }
  }
}

function broadcastLog(line, logType) {
  // Store log in history
  logHistory.push({ line, logType });
  if (logHistory.length > MAX_LOG_HISTORY) {
    logHistory.shift();
  }

  if (isBroadcastingLog) return;
  isBroadcastingLog = true;
  try {
    const payload = JSON.stringify({
      type: 'log',
      line,
      logType
    });
    for (const client of wsClients) {
      if (client.readyState === 1) { // WebSocket.OPEN
        client.send(payload);
      }
    }
    // Broadcast as alert if it contains tracking milestones
    if (line.includes('Alerta enviada') || line.includes('COMPRA DETECTADA') || line.includes('VENTA DETECTADA')) {
      const alertPayload = JSON.stringify({
        type: 'alert',
        line
      });
      for (const client of wsClients) {
        if (client.readyState === 1) {
          client.send(alertPayload);
        }
      }
    }
  } catch (err) {
    originalError.apply(console, ['Error broadcasting log:', err.message]);
  } finally {
    isBroadcastingLog = false;
  }
}

console.log = function(...args) {
  originalLog.apply(console, args);
  const line = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : arg).join(' ');
  broadcastLog(line, 'stdout');
};

console.error = function(...args) {
  originalError.apply(console, args);
  const line = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : arg).join(' ');
  broadcastLog(line, 'stderr');
};

console.warn = function(...args) {
  originalWarn.apply(console, args);
  const line = args.map(arg => typeof arg === 'object' ? JSON.stringify(arg) : arg).join(' ');
  broadcastLog(line, 'warn');
};

// ─── WEBSOCKET SERVER ────────────────────────────────────────────────────────
const WS_PORT = process.env.WS_PORT || 3001;
let wss = null;

function initWebSocketServer() {
  wss = new WebSocket.Server({ port: WS_PORT });
  originalLog.apply(console, [`🔌 WebSocket server listening on port ${WS_PORT}`]);
  
  wss.on('connection', (ws) => {
    wsClients.add(ws);
    
    // Send initial status
    ws.send(JSON.stringify({
      type: 'status',
      running: subscriptionId !== null,
      wallet: WALLET_TO_TRACK
    }));

    // Send log history to sync new connection
    for (const logItem of logHistory) {
      ws.send(JSON.stringify({
        type: 'log',
        line: logItem.line,
        logType: logItem.logType
      }));
    }
    
    ws.on('message', async (message) => {
      try {
        const data = JSON.parse(message);
        if (data.action === 'start') {
          if (subscriptionId === null) {
            await startTracking();
          }
          broadcastStatus();
        } else if (data.action === 'stop') {
          await stopTracking();
          broadcastStatus();
        } else if (data.action === 'getStatus') {
          ws.send(JSON.stringify({
            type: 'status',
            running: subscriptionId !== null,
            wallet: WALLET_TO_TRACK
          }));
        }
      } catch (err) {
        originalError.apply(console, ['❌ Error handling WS message:', err.message]);
      }
    });
    
    ws.on('close', () => {
      wsClients.delete(ws);
    });
  });
}

function broadcastStatus() {
  broadcastWS({
    type: 'status',
    running: subscriptionId !== null,
    wallet: WALLET_TO_TRACK
  });
}

// ─── HTTP SERVER ────────────────────────────────────────────────────────────
const HTTP_PORT = process.env.HTTP_PORT || 3000;

function initHttpServer() {
  const http = require('http');
  const server = http.createServer((req, res) => {
    // Prevent directory traversal attacks
    let safeUrl = req.url.split('?')[0];
    if (safeUrl === '/') safeUrl = '/index.html';
    
    const filePath = path.join(__dirname, 'dashboard', safeUrl);
    
    // Ensure the resolved path is within the dashboard folder
    if (!filePath.startsWith(path.join(__dirname, 'dashboard'))) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }

    const extname = path.extname(filePath);
    let contentType = 'text/html';
    switch (extname) {
      case '.js':
        contentType = 'text/javascript';
        break;
      case '.css':
        contentType = 'text/css';
        break;
      case '.json':
        contentType = 'application/json';
        break;
      case '.png':
        contentType = 'image/png';
        break;
      case '.jpg':
        contentType = 'image/jpg';
        break;
      case '.svg':
        contentType = 'image/svg+xml';
        break;
    }

    fs.readFile(filePath, (err, content) => {
      if (err) {
        if (err.code === 'ENOENT') {
          res.statusCode = 404;
          res.end('Not Found');
        } else {
          res.statusCode = 500;
          res.end(`Server Error: ${err.code}`);
        }
      } else {
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content, 'utf-8');
      }
    });
  });

  server.listen(HTTP_PORT, () => {
    originalLog.apply(console, [`🖥️  Web Dashboard available at http://localhost:${HTTP_PORT}`]);
  });
}

// ─── CONFIG ────────────────────────────────────────────────────────────────
const WALLET_TO_TRACK = '4Be9CvxqHW6BYiRAxW9Q3xu1ycTMWaL5z8NX4HR3ha7t';
const TELEGRAM_TOKEN   = process.env.TELEGRAM_TOKEN;   // Token del bot (@BotFather)
let TELEGRAM_CHAT_ID   = process.env.TELEGRAM_CHAT_ID; // ID del grupo (negativo, ej: -1001234567890)
const RPC_WS_URL       = process.env.RPC_WS_URL  || 'wss://api.mainnet-beta.solana.com';
const RPC_HTTP_URL     = process.env.RPC_HTTP_URL || 'https://api.mainnet-beta.solana.com';

// DEXs conocidos en Solana (incluyendo Pump.fun y Moonshot)
const DEX_PROGRAMS = {
  'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4': 'Jupiter',
  '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8': 'Raydium',
  'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc': 'Orca',
  'srmqPvymJeFKQ4zGQed1GFppgkRHL9kaELCbyksJtPX': 'Serum',
  'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK': 'Raydium CLMM',
  'PhoeNiXZ8ByJGLkxNfZRnkUfjvmuYqLR89jjFHGqdXY': 'Phoenix',
  '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P': 'Pump.fun',
  'pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA': 'Pump.fun AMM',
  'MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG': 'Moonshot',
};

// Pool de RPCs HTTP para consultas robustas
const HTTP_RPC_ENDPOINTS = [
  RPC_HTTP_URL,
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet.solana.com',
];

const connectionPool = HTTP_RPC_ENDPOINTS.map(url => {
  return new Connection(url, {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
  });
});

let currentPoolIndex = 0;

function getActiveConnection() {
  return connectionPool[currentPoolIndex];
}

function rotateConnection() {
  currentPoolIndex = (currentPoolIndex + 1) % connectionPool.length;
  console.log(`🔄 Rotando a RPC HTTP: ${HTTP_RPC_ENDPOINTS[currentPoolIndex]}`);
}

// Tokens "estables" a ignorar (no son memes)
const STABLE_TOKENS = new Set([
  'So11111111111111111111111111111111111111112',  // SOL (wrapped)
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', // mSOL
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // Bonk (grande, ya no es "meme puro")
]);

// ─── INIT ───────────────────────────────────────────────────────────────────
if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) {
  console.error('❌ Faltan TELEGRAM_TOKEN o TELEGRAM_CHAT_ID en .env');
  process.exit(1);
}

const bot        = new TelegramBot(TELEGRAM_TOKEN, {
  polling: false,
  request: {
    agentOptions: {
      keepAlive: true,
      family: 4, // Forzar uso de IPv4 para evitar EFATAL: AggregateError en Node 20+
    },
  },
});
const connection = new Connection(RPC_HTTP_URL, {
  wsEndpoint: RPC_WS_URL,
  commitment: 'confirmed',  // 'confirmed' = ~500ms post-finalización
  disableRetryOnRateLimit: true, // Evita los molestos logs de reintento internos de web3.js en 429
});

const walletPubkey = new PublicKey(WALLET_TO_TRACK);

// Cache de txs ya procesadas (evita duplicados por re-delivery del WS)
const processedTxs = new Set();

// ─── HELPERS ────────────────────────────────────────────────────────────────

/** Actualiza la variable TELEGRAM_CHAT_ID en el archivo .env */
function updateEnvChatId(newChatId) {
  try {
    const envPath = path.join(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    
    let content = fs.readFileSync(envPath, 'utf8');
    content = content.replace(/(TELEGRAM_CHAT_ID\s*=\s*)[-\w]+/g, `$1${newChatId}`);
    
    fs.writeFileSync(envPath, content, 'utf8');
    console.log(`✅ Archivo .env actualizado automáticamente con el nuevo Chat ID: ${newChatId}`);
  } catch (err) {
    console.error('❌ Error al actualizar el archivo .env automáticamente:', err.message);
  }
}

/** Envuelve bot.sendMessage para manejar la migración automática de grupo a supergrupo */
async function sendTelegramMessage(chatId, text, options) {
  try {
    return await bot.sendMessage(chatId, text, options);
  } catch (error) {
    const migrateTo = error.response?.body?.parameters?.migrate_to_chat_id;
    if (migrateTo) {
      console.warn(`\n⚠️ EL GRUPO DE TELEGRAM SE ACTUALIZÓ A SUPERGRUPO.`);
      console.warn(`El Chat ID anterior (${chatId}) ya no es válido.`);
      console.warn(`Nuevo Chat ID detectado: ${migrateTo}`);
      
      // Actualizar en memoria
      TELEGRAM_CHAT_ID = migrateTo;
      
      // Actualizar archivo .env
      updateEnvChatId(migrateTo);
      
      // Reintentar enviar de inmediato al nuevo ID
      console.log(`🔄 Reenviando mensaje al nuevo Chat ID: ${migrateTo}...`);
      return await bot.sendMessage(migrateTo, text, options);
    }
    throw error;
  }
}

/** Función de reintento con backoff exponencial */
async function retryWithBackoff(fn, retries = 3, delay = 1000) {
  try {
    return await fn();
  } catch (error) {
    if (retries <= 0) throw error;
    console.warn(`⚠️ Error detectado. Reintentando en ${delay}ms... (${retries} intentos restantes). Detalle: ${error.message || error}`);
    await new Promise(resolve => setTimeout(resolve, delay));
    return retryWithBackoff(fn, retries - 1, delay * 2);
  }
}

/** Obtiene una transacción parseada con reintentos para manejar lag o rate limits en el RPC */
async function getParsedTransactionWithRetry(signature) {
  let tx = null;
  const maxRetries = 5;
  let delay = 1000;
  
  for (let i = 0; i < maxRetries; i++) {
    const conn = getActiveConnection();
    try {
      tx = await conn.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: 'confirmed',
      });
      if (tx) break;
    } catch (err) {
      if (err.message && (err.message.includes('429') || err.message.includes('Rate limit') || err.message.includes('fetch failed'))) {
        console.warn(`⚠️ RPC issue (${err.message}) en getParsedTransaction para ${signature.slice(0, 8)}. Rotando RPC y reintentando...`);
        rotateConnection();
      } else {
        console.warn(`⚠️ Error al obtener tx ${signature.slice(0, 8)} (intento ${i + 1}/${maxRetries}):`, err.message || err);
      }
    }
    await new Promise(resolve => setTimeout(resolve, delay));
    delay = Math.min(delay * 1.5, 5000);
  }
  return tx;
}

/** Obtiene firmas para una dirección con reintento y rotación de RPC en caso de error */
async function getSignaturesForAddressWithRetry(pubkey, options) {
  const maxRetries = 3;
  let delay = 1000;
  for (let i = 0; i < maxRetries; i++) {
    const conn = getActiveConnection();
    try {
      return await conn.getSignaturesForAddress(pubkey, options);
    } catch (err) {
      console.warn(`⚠️ Error al obtener firmas (intento ${i + 1}/${maxRetries}):`, err.message || err);
      rotateConnection();
      await new Promise(resolve => setTimeout(resolve, delay));
      delay *= 2;
    }
  }
  throw new Error('No se pudieron obtener las firmas de la wallet después de varios reintentos.');
}

/** Obtiene metadata del token vía Jupiter Token API */
async function getTokenInfo(mintAddress) {
  try {
    const res = await axios.get(`https://tokens.jup.ag/token/${mintAddress}`, { timeout: 4000 });
    return res.data;
  } catch {
    try {
      // Fallback: Solana Token List
      const res2 = await axios.get(
        `https://token.jup.ag/strict`,
        { timeout: 5000 }
      );
      const token = res2.data?.find(t => t.address === mintAddress);
      return token || null;
    } catch {
      return null;
    }
  }
}

/** Obtiene precio actual del token vía Jupiter Price API */
async function getTokenPrice(mintAddress) {
  try {
    const res = await axios.get(
      `https://price.jup.ag/v6/price?ids=${mintAddress}&vsToken=USDC`,
      { timeout: 4000 }
    );
    return res.data?.data?.[mintAddress]?.price || null;
  } catch {
    return null;
  }
}

let cachedSolPrice = null;
let lastSolPriceFetch = 0;

/** Obtiene el precio actual de SOL en USD con cache de 1 minuto */
async function getSolPrice() {
  const now = Date.now();
  if (cachedSolPrice && (now - lastSolPriceFetch) < 60000) {
    return cachedSolPrice;
  }
  try {
    const res = await axios.get(
      `https://price.jup.ag/v6/price?ids=So11111111111111111111111111111111111111112&vsToken=USDC`,
      { timeout: 4000 }
    );
    cachedSolPrice = res.data?.data?.['So11111111111111111111111111111111111111112']?.price || 140;
    lastSolPriceFetch = now;
    return cachedSolPrice;
  } catch {
    return cachedSolPrice || 140; // Fallback si falla la API
  }
}

/** Formatea montos en USD con sufijos K/M/B */
function formatUsd(val) {
  if (!val) return 'N/D';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(2)}`;
}

/** Formatea número grande con sufijos K/M/B */
function formatNumber(n) {
  if (!n) return '?';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return n.toFixed(2);
}

/** Detecta si una tx involucra un DEX conocido */
function getDexName(accountKeys) {
  for (const key of accountKeys) {
    const addr = key.pubkey?.toString() || key.toString();
    if (DEX_PROGRAMS[addr]) return DEX_PROGRAMS[addr];
  }
  return null;
}

/** Analiza los cambios de balance de tokens en la tx para detectar compras y ventas */
function analyzeTokenChanges(meta, accountKeys) {
  const walletIndex = accountKeys.findIndex(
    k => (k.pubkey?.toString() || k.toString()) === WALLET_TO_TRACK
  );
  if (walletIndex === -1) return null;

  const preBalances  = meta.preTokenBalances  || [];
  const postBalances = meta.postTokenBalances || [];

  // Recopilar todos los mints únicos de pre y post balances de la wallet trackeada
  const mints = new Set();
  for (const b of preBalances) {
    if (b.owner === WALLET_TO_TRACK) {
      mints.add(b.mint);
    }
  }
  for (const b of postBalances) {
    if (b.owner === WALLET_TO_TRACK) {
      mints.add(b.mint);
    }
  }

  const gained = [];
  const lost = [];

  for (const mint of mints) {
    if (STABLE_TOKENS.has(mint)) continue;

    const pre = preBalances.find(b => b.mint === mint && b.owner === WALLET_TO_TRACK);
    const post = postBalances.find(b => b.mint === mint && b.owner === WALLET_TO_TRACK);

    const preAmt = Number(pre?.uiTokenAmount?.uiAmount || 0);
    const postAmt = Number(post?.uiTokenAmount?.uiAmount || 0);
    const decimals = post?.uiTokenAmount?.decimals || pre?.uiTokenAmount?.decimals || 0;

    if (postAmt > preAmt) {
      gained.push({
        mint,
        amount: postAmt - preAmt,
        decimals,
      });
    } else if (postAmt < preAmt) {
      lost.push({
        mint,
        amount: preAmt - postAmt,
        decimals,
      });
    }
  }

  const preSol  = (meta.preBalances?.[walletIndex]  || 0) / 1e9;
  const postSol = (meta.postBalances?.[walletIndex] || 0) / 1e9;
  const solChange = preSol - postSol; // > 0 es gastado, < 0 es recibido

  if (gained.length === 0 && lost.length === 0) return null;

  return { gained, lost, solChange };
}

// ─── MENSAJE TELEGRAM ───────────────────────────────────────────────────────

async function sendBuyAlert({ txSignature, dex, tokenInfo, mint, amountBought, solSpent, entryPriceUsd, entryMcUsd, isHistorical = false }) {
  const symbol = tokenInfo?.symbol || mint.slice(0, 6) + '...';
  const name   = tokenInfo?.name   || 'Token desconocido';

  const priceStr = entryPriceUsd
    ? `$${entryPriceUsd < 0.0001 ? entryPriceUsd.toExponential(4) : entryPriceUsd.toFixed(8)}`
    : 'N/D';
  const valueUsd = entryPriceUsd ? `≈ $${(amountBought * entryPriceUsd).toFixed(2)}` : '';
  const mcStr = entryMcUsd ? formatUsd(entryMcUsd) : 'N/D';
  const solStr = solSpent > 0 ? `${solSpent.toFixed(4)} SOL` : 'N/D';

  const dexLabel = dex ? `📊 DEX: *${dex}*\n` : '';

  const msg = [
    `🚨 *COMPRA DETECTADA* 🚨`,
    ``,
    `👛 Wallet: \`${WALLET_TO_TRACK.slice(0,8)}...${WALLET_TO_TRACK.slice(-4)}\``,
    ``,
    `🪙 Token: *${symbol}* (${name})`,
    `📬 Mint: \`${mint}\``,
    `💰 Compró: *${formatNumber(amountBought)} ${symbol}* ${valueUsd}`,
    `💸 Gastó: *${solStr}*`,
    `📈 Precio de compra: *${priceStr}*`,
    `💎 Market Cap al comprar: *${mcStr}*`,
    dexLabel,
    `🔗 [Ver TX](https://solscan.io/tx/${txSignature})`,
    `🔎 [Ver Token](https://dexscreener.com/solana/${mint}?maker=${WALLET_TO_TRACK})`,
    `⏱ ${new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}`,
  ].filter(Boolean).join('\n');

  if (!isHistorical) {
    await retryWithBackoff(() => sendTelegramMessage(TELEGRAM_CHAT_ID, msg, {
      parse_mode: 'Markdown',
      disable_web_page_preview: false,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '🔎 DexScreener (Wallet)',
              url: `https://dexscreener.com/solana/${mint}?maker=${WALLET_TO_TRACK}`
            },
            {
              text: '🔗 Ver TX',
              url: `https://solscan.io/tx/${txSignature}`
            }
          ]
        ]
      }
    }));
  }

  console.log(`✅ Alerta enviada (COMPRA): ${symbol} | CA: ${mint} | Precio: ${priceStr} | MC: ${mcStr} | TX: ${txSignature.slice(0,16)}...`);
}

async function sendSellAlert({ txSignature, dex, tokenInfo, mint, amountSold, solReceived, exitPriceUsd, exitMcUsd, isHistorical = false }) {
  const symbol = tokenInfo?.symbol || mint.slice(0, 6) + '...';
  const name   = tokenInfo?.name   || 'Token desconocido';

  const priceStr = exitPriceUsd
    ? `$${exitPriceUsd < 0.0001 ? exitPriceUsd.toExponential(4) : exitPriceUsd.toFixed(8)}`
    : 'N/D';
  const valueUsd = exitPriceUsd ? `≈ $${(amountSold * exitPriceUsd).toFixed(2)}` : '';
  const mcStr = exitMcUsd ? formatUsd(exitMcUsd) : 'N/D';
  const solStr = solReceived > 0 ? `${solReceived.toFixed(4)} SOL` : 'N/D';

  const dexLabel = dex ? `📊 DEX: *${dex}*\n` : '';

  const msg = [
    `🟢 *VENTA DETECTADA* 🟢`,
    ``,
    `👛 Wallet: \`${WALLET_TO_TRACK.slice(0,8)}...${WALLET_TO_TRACK.slice(-4)}\``,
    ``,
    `🪙 Token: *${symbol}* (${name})`,
    `📬 Mint: \`${mint}\``,
    `💰 Vendió: *${formatNumber(amountSold)} ${symbol}* ${valueUsd}`,
    `💵 Recibió: *${solStr}*`,
    `📉 Precio de venta: *${priceStr}*`,
    `💎 Market Cap al vender: *${mcStr}*`,
    dexLabel,
    `🔗 [Ver TX](https://solscan.io/tx/${txSignature})`,
    `🔎 [Ver Token](https://dexscreener.com/solana/${mint}?maker=${WALLET_TO_TRACK})`,
    `⏱ ${new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}`,
  ].filter(Boolean).join('\n');

  if (!isHistorical) {
    await retryWithBackoff(() => sendTelegramMessage(TELEGRAM_CHAT_ID, msg, {
      parse_mode: 'Markdown',
      disable_web_page_preview: false,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: '🔎 DexScreener (Wallet)',
              url: `https://dexscreener.com/solana/${mint}?maker=${WALLET_TO_TRACK}`
            },
            {
              text: '🔗 Ver TX',
              url: `https://solscan.io/tx/${txSignature}`
            }
          ]
        ]
      }
    }));
  }

  console.log(`✅ Alerta enviada (VENTA): ${symbol} | CA: ${mint} | Precio: ${priceStr} | MC: ${mcStr} | TX: ${txSignature.slice(0,16)}...`);
}

// ─── PROCESADOR DE TX ───────────────────────────────────────────────────────

async function processTransaction(signature, isHistorical = false) {
  if (processedTxs.has(signature)) return;
  processedTxs.add(signature);

  // Limpiar cache si crece mucho
  if (processedTxs.size > 500) {
    const arr = [...processedTxs];
    arr.slice(0, 250).forEach(s => processedTxs.delete(s));
  }

  try {
    const tx = await getParsedTransactionWithRetry(signature);

    if (!tx || tx.meta?.err) return; // tx fallida o no encontrada, ignorar

    const accountKeys = tx.transaction?.message?.accountKeys || [];
    const dex = getDexName(accountKeys);

    // Solo procesar si involucra un DEX
    if (!dex) return;

    const changes = analyzeTokenChanges(tx.meta, accountKeys);
    if (!changes) return;

    const { gained, lost, solChange } = changes;

    // Procesar compras
    if (gained.length > 0) {
      console.log(`🔍 Compra detectada: ${gained.length} token(s) | DEX: ${dex} | TX: ${signature}`);
      for (const token of gained) {
        console.log(`🪙  CA del token comprado: ${token.mint}`);
        
        const [tokenInfo, solPrice, supplyInfo] = await Promise.all([
          getTokenInfo(token.mint),
          getSolPrice(),
          isHistorical ? Promise.resolve(null) : getActiveConnection().getTokenSupply(new PublicKey(token.mint)).catch(() => null),
        ]);

        const amountBought = token.amount;
        const solSpent = solChange; // preSol - postSol
        let entryPriceUsd = null;
        if (solSpent > 0.001) {
          const priceInSol = amountBought > 0 ? (solSpent / amountBought) : 0;
          entryPriceUsd = priceInSol * solPrice;
        } else {
          entryPriceUsd = await getTokenPrice(token.mint);
        }

        const entryMcUsd = (supplyInfo && supplyInfo.value && supplyInfo.value.uiAmount && entryPriceUsd)
          ? (entryPriceUsd * supplyInfo.value.uiAmount)
          : null;

        await sendBuyAlert({
          txSignature: signature,
          dex,
          tokenInfo,
          mint:         token.mint,
          amountBought,
          solSpent:     solSpent > 0 ? solSpent : 0,
          entryPriceUsd,
          entryMcUsd,
          isHistorical,
        });
      }
    }

    // Procesar ventas
    if (lost.length > 0) {
      console.log(`🔍 Venta detectada: ${lost.length} token(s) | DEX: ${dex} | TX: ${signature}`);
      for (const token of lost) {
        console.log(`🪙  CA del token vendido: ${token.mint}`);

        const [tokenInfo, solPrice, supplyInfo] = await Promise.all([
          getTokenInfo(token.mint),
          getSolPrice(),
          isHistorical ? Promise.resolve(null) : getActiveConnection().getTokenSupply(new PublicKey(token.mint)).catch(() => null),
        ]);

        const amountSold = token.amount;
        const solReceived = -solChange; // postSol - preSol
        let exitPriceUsd = null;
        if (solReceived > 0.001) {
          const priceInSol = amountSold > 0 ? (solReceived / amountSold) : 0;
          exitPriceUsd = priceInSol * solPrice;
        } else {
          exitPriceUsd = await getTokenPrice(token.mint);
        }

        const exitMcUsd = (supplyInfo && supplyInfo.value && supplyInfo.value.uiAmount && exitPriceUsd)
          ? (exitPriceUsd * supplyInfo.value.uiAmount)
          : null;

        await sendSellAlert({
          txSignature: signature,
          dex,
          tokenInfo,
          mint:         token.mint,
          amountSold,
          solReceived:  solReceived > 0 ? solReceived : 0,
          exitPriceUsd,
          exitMcUsd,
          isHistorical,
        });
      }
    }
  } catch (err) {
    if (!err.message?.includes('not found')) {
      console.error(`⚠️ Error procesando ${signature.slice(0,16)}...:`, err.message);
    }
  }
}

/** Carga y analiza las transacciones de las últimas 24 horas para poblar la UI al arrancar */
async function loadHistoricalTransactions() {
  console.log(`⏳ Cargando historial de transacciones de las últimas 24hs...`);
  try {
    // Reducir límite a 15 firmas para evitar sobrecargar RPCs públicos
    const signaturesInfo = await getSignaturesForAddressWithRetry(walletPubkey, { limit: 15 });
    const nowSec = Math.floor(Date.now() / 1000);
    const oneDaySec = 24 * 60 * 60;
    
    // Filtrar firmas de las últimas 24 horas
    const recentSignatures = signaturesInfo
      .filter(info => info.blockTime && (nowSec - info.blockTime) <= oneDaySec)
      .map(info => info.signature);

    console.log(`🔍 Se encontraron ${recentSignatures.length} transacciones en las últimas 24 horas. Analizando secuencialmente...`);

    // Procesar de forma secuencial con un delay generoso de 1.5s para no recibir 429 en RPC público
    for (const sig of recentSignatures) {
      await processTransaction(sig, true);
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    console.log(`✅ Historial de 24hs cargado y analizado.`);
  } catch (err) {
    console.error(`❌ Error al cargar historial:`, err.message);
  }
}

// ─── SUSCRIPCIÓN WS ─────────────────────────────────────────────────────────

async function startTracking() {
  if (subscriptionId !== null) {
    console.log('⚠️ El bot ya está trackeando.');
    return;
  }
  console.log(`🤖 Bot iniciado`);
  console.log(`👁 Trackeando: ${WALLET_TO_TRACK}`);
  console.log(`📢 Chat ID: ${TELEGRAM_CHAT_ID}`);
  console.log(`🔌 RPC: ${RPC_HTTP_URL}`);
  console.log(`─────────────────────────────────`);

  // Mensaje de inicio al grupo
  await sendTelegramMessage(
    TELEGRAM_CHAT_ID,
    `🟢 *Bot iniciado*\n👛 Trackeando wallet:\n\`${WALLET_TO_TRACK}\`\n\nSe notificará cada compra de meme tokens en tiempo real.`,
    { parse_mode: 'Markdown' }
  ).catch(console.error);

  // Suscribir a logs de la wallet (trigger más rápido que onAccountChange)
  subscriptionId = connection.onLogs(
    walletPubkey,
    async (logs) => {
      if (logs.err) return; // ignorar txs fallidas
      await processTransaction(logs.signature);
    },
    'confirmed'
  );

  console.log(`✅ Suscripción activa (ID: ${subscriptionId})`);

  // Cargar historial en segundo plano
  loadHistoricalTransactions().catch(console.error);
}

async function stopTracking() {
  if (subscriptionId === null) {
    console.log('⚠️ El bot ya está detenido.');
    return;
  }
  try {
    await connection.removeOnLogsListener(subscriptionId);
    console.log(`🛑 Suscripción cancelada (ID: ${subscriptionId})`);
    subscriptionId = null;
  } catch (err) {
    console.error('❌ Error al cancelar la suscripción:', err.message);
  }
}

// ─── RECONEXIÓN AUTO ────────────────────────────────────────────────────────

async function reconnect() {
  console.log('🔄 Reconectando WebSocket...');
  try {
    if (subscriptionId !== null) {
      await connection.removeOnLogsListener(subscriptionId).catch(() => {});
    }
    await startTracking();
  } catch (err) {
    console.error('❌ Error en reconexión:', err.message);
    setTimeout(reconnect, 5000);
  }
}

// Detectar desconexión (el WS de Solana a veces se cae)
setInterval(async () => {
  if (subscriptionId === null) return;
  try {
    await connection.getSlot(); // ping
  } catch {
    console.warn('⚠️ RPC no responde, reconectando...');
    reconnect();
  }
}, 30_000);

// ─── ARRANQUE ───────────────────────────────────────────────────────────────
initHttpServer();
initWebSocketServer();

startTracking().catch(err => {
  console.error('❌ Error fatal al iniciar:', err);
  process.exit(1);
});

process.on('SIGINT', async () => {
  console.log('\n🛑 Deteniendo bot...');
  await stopTracking().catch(() => {});
  process.exit(0);
});
