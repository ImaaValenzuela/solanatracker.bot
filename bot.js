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
const activeSubscriptions = new Map(); // address -> subId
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
      running: activeSubscriptions.size > 0,
      wallets: getTrackedWallets()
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
          if (activeSubscriptions.size === 0) {
            await startTracking();
          }
          broadcastStatus();
        } else if (data.action === 'stop') {
          await stopTracking();
          broadcastStatus();
        } else if (data.action === 'getStatus') {
          ws.send(JSON.stringify({
            type: 'status',
            running: activeSubscriptions.size > 0,
            wallets: getTrackedWallets()
          }));
        } else if (data.action === 'addTracked') {
          const { address, label } = data;
          if (!address) {
            ws.send(JSON.stringify({ type: 'error', message: 'Address is required' }));
            return;
          }
          try {
            new PublicKey(address); // validate address
          } catch {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid Solana address' }));
            return;
          }
          const wallets = getTrackedWallets();
          if (wallets.some(w => w.address === address)) {
            ws.send(JSON.stringify({ type: 'error', message: 'Wallet is already tracked' }));
            return;
          }
          wallets.push({ address, label: label || 'Unnamed Wallet' });
          saveTrackedWallets(wallets);
          
          // If tracking is active, subscribe immediately
          if (activeSubscriptions.size > 0) {
            await startTrackingForWallet(address);
          }
          broadcastStatus();
        } else if (data.action === 'removeTracked') {
          const { address } = data;
          let wallets = getTrackedWallets();
          wallets = wallets.filter(w => w.address !== address);
          saveTrackedWallets(wallets);
          
          // Stop tracking immediately for this wallet
          if (activeSubscriptions.has(address)) {
            const subId = activeSubscriptions.get(address);
            await connection.removeOnLogsListener(subId).catch(console.error);
            activeSubscriptions.delete(address);
            console.log(`🛑 Suscripción cancelada para: ${address}`);
          }
          broadcastStatus();
        } else if (data.action === 'updateTrackedLabel') {
          const { address, label } = data;
          if (!address) {
            ws.send(JSON.stringify({ type: 'error', message: 'Address is required' }));
            return;
          }
          let wallets = getTrackedWallets();
          const wallet = wallets.find(w => w.address === address);
          if (wallet) {
            wallet.label = label || 'Unnamed Wallet';
            saveTrackedWallets(wallets);
            console.log(`🏷️ Label updated for ${address}: ${wallet.label}`);
            broadcastStatus();
          } else {
            ws.send(JSON.stringify({ type: 'error', message: 'Wallet address not tracked' }));
          }
        } else if (data.action === 'scanWallet') {
          const { address, range } = data;
          console.log(`🔍 Scanner: Analizando rendimiento de ${address} (${range})...`);
          ws.send(JSON.stringify({ type: 'scanStatus', status: 'fetching_signatures', address }));
          try {
            const result = await scanWalletPerformance(address, range);
            ws.send(JSON.stringify({ type: 'scanResult', address, range, result }));
          } catch (err) {
            console.error(`Error scanning wallet ${address}:`, err);
            ws.send(JSON.stringify({ type: 'error', message: `Scan failed: ${err.message}` }));
          }
        } else if (data.action === 'compareWallets') {
          const { wallets } = data;
          console.log(`📊 Comparer: Analizando ${wallets.length} wallets...`);
          ws.send(JSON.stringify({ type: 'compareStatus', status: 'scanning' }));
          try {
            const results = [];
            for (const w of wallets) {
              try {
                const scanRes = await scanWalletPerformance(w.address, 'all');
                results.push({
                  address: w.address,
                  label: w.label,
                  stats: scanRes.stats,
                  error: null
                });
              } catch (err) {
                results.push({
                  address: w.address,
                  label: w.label,
                  stats: null,
                  error: err.message
                });
              }
            }
            ws.send(JSON.stringify({ type: 'compareResult', results }));
          } catch (err) {
            console.error('Error comparing wallets:', err);
            ws.send(JSON.stringify({ type: 'error', message: `Comparison failed: ${err.message}` }));
          }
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
    running: activeSubscriptions.size > 0,
    wallets: getTrackedWallets()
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
const TRACKED_WALLETS_FILE = path.join(__dirname, 'tracked_wallets.json');

function getTrackedWallets() {
  try {
    if (fs.existsSync(TRACKED_WALLETS_FILE)) {
      const data = fs.readFileSync(TRACKED_WALLETS_FILE, 'utf8');
      return JSON.parse(data);
    }
  } catch (err) {
    console.error('Error reading tracked_wallets.json:', err.message);
  }
  return [{ address: '4Be9CvxqHW6BYiRAxW9Q3xu1ycTMWaL5z8NX4HR3ha7t', label: 'Default Tracker Wallet' }];
}

function saveTrackedWallets(wallets) {
  try {
    fs.writeFileSync(TRACKED_WALLETS_FILE, JSON.stringify(wallets, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing tracked_wallets.json:', err.message);
  }
}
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
  polling: true,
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

// Variable walletPubkey eliminada por soporte multi-wallet

// Cache de txs ya procesadas (evita duplicados por re-delivery del WS)
const processedTxs = new Set();

// ─── PHANES REPLICA STATE & HELPERS ─────────────────────────────────────────
const ATH_CACHE_FILE = path.join(__dirname, 'ath_cache.json');
let athCache = {};

function loadAthCache() {
  try {
    if (fs.existsSync(ATH_CACHE_FILE)) {
      athCache = JSON.parse(fs.readFileSync(ATH_CACHE_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Error reading ath_cache.json:', err.message);
  }
}

function saveAthCache() {
  try {
    fs.writeFileSync(ATH_CACHE_FILE, JSON.stringify(athCache, null, 2), 'utf8');
  } catch (err) {
    console.error('Error writing ath_cache.json:', err.message);
  }
}

function updateAth(mint, marketCap) {
  if (!marketCap) return null;
  const currentMc = Number(marketCap);
  if (!athCache[mint] || currentMc > athCache[mint].mc) {
    athCache[mint] = {
      mc: currentMc,
      time: Date.now()
    };
    saveAthCache();
  }
  return athCache[mint];
}

function getAthInfo(mint, currentMc) {
  const ath = updateAth(mint, currentMc);
  if (!ath) return { mcStr: 'N/D', pctStr: '', timeStr: '' };

  const athMc = ath.mc;
  const pctDown = athMc > 0 && currentMc ? Math.round(((athMc - currentMc) / athMc) * 100) : 0;
  const timeAgoMs = Date.now() - ath.time;
  const minsAgo = Math.round(timeAgoMs / 60000);
  
  let timeStr = `${minsAgo}m`;
  if (minsAgo >= 60) {
    const hours = Math.floor(minsAgo / 60);
    timeStr = `${hours}h`;
    if (hours >= 24) {
      timeStr = `${Math.floor(hours / 24)}d`;
    }
  }

  return {
    mcStr: formatUsd(athMc),
    pctStr: pctDown > 0 ? `(-${pctDown}%)` : '',
    timeStr: minsAgo > 0 ? `/ ${timeStr}` : ''
  };
}

function formatPriceWithSubscripts(price) {
  if (price === null || price === undefined) return 'N/D';
  const num = Number(price);
  if (isNaN(num)) return 'N/D';
  if (num >= 0.1) return `$${num.toFixed(4)}`;
  if (num === 0) return '$0.00';

  const str = num.toFixed(20);
  const match = str.match(/^0\.(0+)/);
  if (match) {
    const zerosCount = match[1].length;
    if (zerosCount >= 4) {
      const remainingDigits = str.slice(2 + zerosCount).replace(/0+$/, '').slice(0, 4);
      const subscripts = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
      const subscriptStr = zerosCount
        .toString()
        .split('')
        .map(digit => subscripts[parseInt(digit, 10)])
        .join('');
      return `$0.0${subscriptStr}${remainingDigits}`;
    }
  }
  return `$${num.toFixed(6)}`;
}

function formatUrl(url) {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `https://${url}`;
}

async function sendTokenInfoReply(chatId, mint, messageIdToEdit = null) {
  try {
    const [dexRes, rugRes] = await Promise.all([
      axios.get(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, { timeout: 6000 }).catch(() => null),
      axios.get(`https://api.rugcheck.xyz/v1/tokens/${mint}/report`, { timeout: 6000 }).catch(() => null)
    ]);

    const dexData = dexRes?.data || {};
    const rugData = rugRes?.data || {};

    const pairs = dexData.pairs || [];
    if (pairs.length === 0 && !messageIdToEdit) {
      return; // Ignore if no pairs found (probably a wallet address)
    }

    const pair = pairs[0] || {};
    const baseToken = pair.baseToken || {};
    const name = rugData.fileMeta?.name || baseToken.name || 'Token Desconocido';
    const symbol = rugData.fileMeta?.symbol || baseToken.symbol || 'DESCONOCIDO';

    let extraMeta = {};
    if (rugData.tokenMeta?.uri) {
      try {
        const metaRes = await axios.get(rugData.tokenMeta.uri, { timeout: 3000 });
        extraMeta = metaRes.data || {};
      } catch {
        // Ignorar error al traer metadata IPFS
      }
    }

    const imageUrl = extraMeta.image || rugData.fileMeta?.image || pair.info?.imageUrl || null;

    let ageStr = 'N/D';
    if (pair.pairCreatedAt) {
      const ageMs = Date.now() - pair.pairCreatedAt;
      const ageMins = Math.round(ageMs / 60000);
      if (ageMins < 60) {
        ageStr = `${ageMins}m`;
      } else {
        const hours = Math.floor(ageMins / 60);
        if (hours < 24) {
          ageStr = `${hours}h`;
        } else {
          ageStr = `${Math.floor(hours / 24)}d`;
        }
      }
    }

    const totalHolders = rugData.totalHolders || 0;
    const holdersStr = totalHolders ? `♾️ ${totalHolders}` : '♾️ N/D';

    const priceUsd = pair.priceUsd ? Number(pair.priceUsd) : null;
    const priceChangeH1 = pair.priceChange?.h1 || 0;
    const priceChange24h = pair.priceChange?.h24 || 0;

    const priceFormatted = formatPriceWithSubscripts(priceUsd);
    const priceChangeStr = priceChange24h !== null ? `(${priceChange24h > 0 ? '+' : ''}${priceChange24h}%)` : '';

    const mcUsd = pair.marketCap || pair.fdv || null;
    const mcStr = formatUsd(mcUsd);

    const volume24h = pair.volume?.h24 || null;
    const volStr = formatUsd(volume24h);

    const lpUsd = pair.liquidity?.usd || null;
    const lpStr = formatUsd(lpUsd);

    let supplyStr = '1B/1B';
    if (mcUsd && priceUsd) {
      const computedSupply = mcUsd / priceUsd;
      const formattedSupply = formatNumber(computedSupply);
      supplyStr = `${formattedSupply}/${formattedSupply}`;
    }

    const h1Buys = pair.txns?.h1?.buys || 0;
    const h1Sells = pair.txns?.h1?.sells || 0;
    const h1ChangeStr = priceChangeH1 !== null ? `${priceChangeH1 > 0 ? '+' : ''}${priceChangeH1}%` : '0%';

    const ath = getAthInfo(mint, mcUsd);

    const twitterLink = formatUrl(extraMeta.twitter || pair.info?.socials?.find(s => s.type === 'twitter')?.url || '');
    const websiteLink = formatUrl(extraMeta.website || pair.info?.socials?.find(s => s.type === 'website')?.url || '');
    const telegramLink = formatUrl(extraMeta.telegram || pair.info?.socials?.find(s => s.type === 'telegram')?.url || '');

    const topHolders = rugData.topHolders || [];
    let t10Pct = 0;
    if (topHolders.length > 0) {
      t10Pct = topHolders.slice(0, 10).reduce((acc, h) => acc + (h.pct || 0), 0);
    }
    const t10Str = `${t10Pct.toFixed(0)}%`;

    const lpAddresses = new Set((rugData.markets || []).map(m => m.pubkey));
    const individualHolders = topHolders.filter(h => !lpAddresses.has(h.owner) && h.pct < 90);
    const thStr = individualHolders.slice(0, 5).map(h => h.pct ? h.pct.toFixed(1) : '0.0').join(' | ');

    const creatorAddress = rugData.creator;
    const creatorHolderObj = topHolders.find(h => h.owner === creatorAddress);
    const creatorPct = creatorHolderObj ? creatorHolderObj.pct : 0;
    const devVendStatus = creatorPct < 1 ? '🟢' : `🔴 (${creatorPct.toFixed(1)}%)`;

    const dexPagoStatus = (pair.info?.imageUrl || pair.info?.socials?.length > 0) ? '🟢' : '🔴';

    const redesList = [];
    if (twitterLink) redesList.push(`<a href="${twitterLink}">𝕏</a>`);
    if (telegramLink) redesList.push(`<a href="${telegramLink}">Telegram</a>`);
    if (websiteLink) redesList.push(`<a href="${websiteLink}">Sitio Web</a>`);
    redesList.push(`<a href="https://dexscreener.com/solana/${mint}">info</a>`);
    const redesStr = redesList.length > 0 ? redesList.join(' • ') : 'Ninguna';

    const msgLines = [
      `<b>${name}</b> (<code>${symbol}</code>)`,
      `<code>${mint}</code>`,
      `├ <code>${mint.slice(0, 8)}...${mint.slice(-4)}</code>`,
      `└ #SOL | 🌱 <b>${ageStr}</b> | ${holdersStr}`,
      ``,
      `<b>📊 Stats</b>`,
      `├ Precio: <b>${priceFormatted}</b> ${priceChangeStr}`,
      `├ MC: <b>${mcStr}</b>`,
      `├ Vol: <b>${volStr}</b>`,
      `├ LP: <b>${lpStr}</b>`,
      `├ Sup: <b>${supplyStr}</b>`,
      `├ 1H: <b>${h1ChangeStr}</b> 🟢 <b>${h1Buys}</b> 🔴 <b>${h1Sells}</b>`,
      `└ ATH: <b>${ath.mcStr}</b> ${ath.pctStr} ${ath.timeStr}`,
      ``,
      `<b>🔗 Redes [${ageStr}]</b>`,
      `└ ${redesStr}`,
      ``,
      `<b>🔒 Seguridad</b>`,
      `├ Score: <b>${rugData.score || 0}</b>`,
      `├ T10: <b>${t10Str}</b> | <b>${totalHolders}</b> (total)`,
      `├ TH: <b>${thStr || 'N/D'}</b>`,
      `├ Dev Vend: ${devVendStatus}`,
      `└ DEX Pago: ${dexPagoStatus}`,
      ``,
      `<a href="https://neo.bullx.io/terminal?token=${mint}">DEF</a> • <a href="https://dexscreener.com/solana/${mint}">DS</a> • <a href="https://www.geckoterminal.com/solana/pools">GT</a> • <a href="https://solscan.io/token/${mint}">EXP</a> • <a href="https://birdeye.so/token/${mint}?chain=solana">%s</a>`,
      `<a href="https://gmgn.ai/sol/token/${mint}">GM</a> • <a href="https://axiom.trade/token/${mint}">AXI</a> • <a href="https://t.me/trojanbot?start=r-user_${mint}">TRO</a> • <a href="https://t.me/TrenchBot?start=${mint}">TRT</a> • <a href="https://pump.fun/${mint}">FMO</a>`,
      `<a href="https://www.okx.com/web3/dex/market/solana/${mint}">OKX</a> • <a href="https://photon-sol.tinyastro.io/en/lp/${mint}">BSD</a> • <a href="https://t.me/MaestroSniperBot?start=${mint}">MAE</a> • <a href="https://t.me/trojanbot?start=r-user_${mint}">TRM</a> • <a href="https://t.me/BloomSolanaBot?start=${mint}">BLO</a>`,
      ``,
      `⏱ <i>Actualizado: ${new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}</i>`
    ];

    const messageText = msgLines.join('\n');

    const replyMarkup = {
      inline_keyboard: [
        [
          { text: '🗑️ Borrar', callback_data: 'delete_msg' },
          { text: '🔄 Actualizar', callback_data: `refresh_${mint}` },
          { text: '🌐 DexScreener', url: `https://dexscreener.com/solana/${mint}` }
        ]
      ]
    };

    if (messageIdToEdit) {
      if (imageUrl) {
        await bot.editMessageCaption(messageText, {
          chat_id: chatId,
          message_id: messageIdToEdit,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        }).catch(async () => {
          await bot.editMessageText(messageText, {
            chat_id: chatId,
            message_id: messageIdToEdit,
            parse_mode: 'HTML',
            reply_markup: replyMarkup
          }).catch(console.error);
        });
      } else {
        await bot.editMessageText(messageText, {
          chat_id: chatId,
          message_id: messageIdToEdit,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        }).catch(console.error);
      }
    } else {
      if (imageUrl) {
        await bot.sendPhoto(chatId, imageUrl, {
          caption: messageText,
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        }).catch(async (err) => {
          console.warn(`Failed to send photo: ${err.message}. Sending text fallback.`);
          await bot.sendMessage(chatId, messageText, {
            parse_mode: 'HTML',
            reply_markup: replyMarkup
          });
        });
      } else {
        await bot.sendMessage(chatId, messageText, {
          parse_mode: 'HTML',
          reply_markup: replyMarkup
        });
      }
    }

  } catch (error) {
    console.error(`Error in sendTokenInfoReply for CA ${mint}:`, error.message);
  }
}

// Listener de mensajes para consultas de CAs
bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();
  if (!text) return;

  const caRegex = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  
  let mint = null;
  if (text.startsWith('/p')) {
    const parts = text.split(/\s+/);
    if (parts.length > 1 && caRegex.test(parts[1])) {
      mint = parts[1];
    }
  } else if (caRegex.test(text)) {
    mint = text;
  }

  if (mint) {
    console.log(`💬 Consulta de token recibida en chat ${chatId}: ${mint}`);
    await sendTokenInfoReply(chatId, mint);
  }
});

// Listener para callback queries (botones interactivos)
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const messageId = query.message.message_id;
  const data = query.data;

  if (data === 'delete_msg') {
    await bot.deleteMessage(chatId, messageId).catch(console.error);
    await bot.answerCallbackQuery(query.id).catch(() => {});
  } else if (data.startsWith('refresh_')) {
    const mint = data.split('_')[1];
    await bot.answerCallbackQuery(query.id, { text: 'Actualizando datos...' }).catch(() => {});
    await sendTokenInfoReply(chatId, mint, messageId);
  }
});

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
function analyzeTokenChanges(meta, accountKeys, walletAddress) {
  const walletIndex = accountKeys.findIndex(
    k => (k.pubkey?.toString() || k.toString()) === walletAddress
  );
  if (walletIndex === -1) return null;

  const preBalances  = meta.preTokenBalances  || [];
  const postBalances = meta.postTokenBalances || [];

  // Recopilar todos los mints únicos de pre y post balances de la wallet trackeada
  const mints = new Set();
  for (const b of preBalances) {
    if (b.owner === walletAddress) {
      mints.add(b.mint);
    }
  }
  for (const b of postBalances) {
    if (b.owner === walletAddress) {
      mints.add(b.mint);
    }
  }

  const gained = [];
  const lost = [];

  for (const mint of mints) {
    if (STABLE_TOKENS.has(mint)) continue;

    const pre = preBalances.find(b => b.mint === mint && b.owner === walletAddress);
    const post = postBalances.find(b => b.mint === mint && b.owner === walletAddress);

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

async function sendBuyAlert({ txSignature, dex, tokenInfo, mint, amountBought, solSpent, entryPriceUsd, entryMcUsd, walletAddress, isHistorical = false }) {
  const symbol = tokenInfo?.symbol || mint.slice(0, 6) + '...';
  const label = getTrackedWallets().find(w => w.address === walletAddress)?.label || 'Wallet';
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
    `👛 Wallet: \`${walletAddress.slice(0,8)}...${walletAddress.slice(-4)}\` (${label})`,
    ``,
    `🪙 Token: *${symbol}* (${name})`,
    `📬 CA: \`${mint}\``,
    `💰 Compró: *${formatNumber(amountBought)} ${symbol}* ${valueUsd}`,
    `💸 Gastó: *${solStr}*`,
    `📈 Precio de compra: *${priceStr}*`,
    `💎 Market Cap al comprar: *${mcStr}*`,
    dexLabel,
    `🔗 [Ver TX](https://solscan.io/tx/${txSignature})`,
    `🔎 [Ver Token](https://dexscreener.com/solana/${mint}?maker=${walletAddress})`,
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
              url: `https://dexscreener.com/solana/${mint}?maker=${walletAddress}`
            },
            {
              text: '🔗 Ver TX',
              url: `https://solscan.io/tx/${txSignature}`
            }
          ],
          [
            {
              text: '📋 Copiar CA',
              copy_text: {
                text: mint
              }
            }
          ]
        ]
      }
    }));
  }

  console.log(`✅ Alerta enviada (COMPRA): ${symbol} | CA: ${mint} | Precio: ${priceStr} | MC: ${mcStr} | TX: ${txSignature.slice(0,16)}...`);
}

async function sendSellAlert({ txSignature, dex, tokenInfo, mint, amountSold, solReceived, exitPriceUsd, exitMcUsd, walletAddress, isHistorical = false }) {
  const symbol = tokenInfo?.symbol || mint.slice(0, 6) + '...';
  const label = getTrackedWallets().find(w => w.address === walletAddress)?.label || 'Wallet';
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
    `👛 Wallet: \`${walletAddress.slice(0,8)}...${walletAddress.slice(-4)}\` (${label})`,
    ``,
    `🪙 Token: *${symbol}* (${name})`,
    `📬 CA: \`${mint}\``,
    `💰 Vendió: *${formatNumber(amountSold)} ${symbol}* ${valueUsd}`,
    `💵 Recibió: *${solStr}*`,
    `📉 Precio de venta: *${priceStr}*`,
    `💎 Market Cap al vender: *${mcStr}*`,
    dexLabel,
    `🔗 [Ver TX](https://solscan.io/tx/${txSignature})`,
    `🔎 [Ver Token](https://dexscreener.com/solana/${mint}?maker=${walletAddress})`,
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
              url: `https://dexscreener.com/solana/${mint}?maker=${walletAddress}`
            },
            {
              text: '🔗 Ver TX',
              url: `https://solscan.io/tx/${txSignature}`
            }
          ],
          [
            {
              text: '📋 Copiar CA',
              copy_text: {
                text: mint
              }
            }
          ]
        ]
      }
    }));
  }

  console.log(`✅ Alerta enviada (VENTA): ${symbol} | CA: ${mint} | Precio: ${priceStr} | MC: ${mcStr} | TX: ${txSignature.slice(0,16)}...`);
}

// ─── PROCESADOR DE TX ───────────────────────────────────────────────────────

async function processTransaction(signature, walletAddress, isHistorical = false) {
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

    const changes = analyzeTokenChanges(tx.meta, accountKeys, walletAddress);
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
          walletAddress,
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
          walletAddress,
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
async function loadHistoricalTransactionsForWallet(walletAddress) {
  console.log(`⏳ Cargando historial de las últimas 24hs para: ${walletAddress}...`);
  try {
    const pubkey = new PublicKey(walletAddress);
    const signaturesInfo = await getSignaturesForAddressWithRetry(pubkey, { limit: 10 });
    const nowSec = Math.floor(Date.now() / 1000);
    const oneDaySec = 24 * 60 * 60;
    
    // Filtrar firmas de las últimas 24 horas
    const recentSignatures = signaturesInfo
      .filter(info => info.blockTime && (nowSec - info.blockTime) <= oneDaySec)
      .map(info => info.signature);

    console.log(`🔍 Wallet ${walletAddress.slice(0,8)}: Se encontraron ${recentSignatures.length} transacciones recientes.`);

    // Procesar de forma secuencial con delay para evitar rate limits
    for (const sig of recentSignatures) {
      await processTransaction(sig, walletAddress, true);
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
    console.log(`✅ Historial cargado para ${walletAddress}`);
  } catch (err) {
    console.error(`❌ Error al cargar historial para ${walletAddress}:`, err.message);
  }
}

async function loadHistoricalTransactionsForAll() {
  const wallets = getTrackedWallets();
  for (const w of wallets) {
    await loadHistoricalTransactionsForWallet(w.address);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

// ─── SUSCRIPCIÓN WS ─────────────────────────────────────────────────────────

async function startTrackingForWallet(walletAddress) {
  if (activeSubscriptions.has(walletAddress)) return;
  try {
    const pubkey = new PublicKey(walletAddress);
    const subId = connection.onLogs(
      pubkey,
      async (logs) => {
        if (logs.err) return;
        await processTransaction(logs.signature, walletAddress);
      },
      'confirmed'
    );
    activeSubscriptions.set(walletAddress, subId);
    console.log(`👁 Trackeando: ${walletAddress} | Sub ID: ${subId}`);
  } catch (err) {
    console.error(`Error al suscribir logs para ${walletAddress}:`, err.message);
  }
}

async function startTracking() {
  if (activeSubscriptions.size > 0) {
    console.log('⚠️ El bot ya está trackeando.');
    return;
  }
  console.log(`🤖 Bot iniciado`);
  console.log(`📢 Chat ID: ${TELEGRAM_CHAT_ID}`);
  console.log(`🔌 RPC: ${RPC_HTTP_URL}`);
  console.log(`─────────────────────────────────`);

  const wallets = getTrackedWallets();
  if (wallets.length === 0) {
    console.warn('⚠️ No hay wallets configuradas para trackear.');
  }

  // Mensaje de inicio al grupo
  const listStr = wallets.map(w => `- \`${w.address.slice(0,8)}...${w.address.slice(-4)}\` (${w.label})`).join('\n');
  await sendTelegramMessage(
    TELEGRAM_CHAT_ID,
    `🟢 *Bot iniciado*\n👛 Trackeando wallets:\n${listStr}\n\nSe notificará cada compra de meme tokens en tiempo real.`,
    { parse_mode: 'Markdown' }
  ).catch(console.error);

  for (const wallet of wallets) {
    await startTrackingForWallet(wallet.address);
  }

  console.log(`✅ Suscripciones activas (${activeSubscriptions.size})`);

  // Cargar historial en segundo plano
  loadHistoricalTransactionsForAll().catch(console.error);
}

async function stopTracking() {
  if (activeSubscriptions.size === 0) {
    console.log('⚠️ El bot ya está detenido.');
    return;
  }
  try {
    for (const [address, subId] of activeSubscriptions.entries()) {
      await connection.removeOnLogsListener(subId).catch(console.error);
      console.log(`🛑 Suscripción cancelada para: ${address} (Sub ID: ${subId})`);
    }
    activeSubscriptions.clear();
  } catch (err) {
    console.error('❌ Error al cancelar las suscripciones:', err.message);
  }
}

// ─── RECONEXIÓN AUTO ────────────────────────────────────────────────────────

async function reconnect() {
  console.log('🔄 Reconectando WebSocket...');
  try {
    await stopTracking().catch(() => {});
    await startTracking();
  } catch (err) {
    console.error('❌ Error en reconexión:', err.message);
    setTimeout(reconnect, 5000);
  }
}

// Detectar desconexión (el WS de Solana a veces se cae)
setInterval(async () => {
  if (activeSubscriptions.size === 0) return;
  try {
    await connection.getSlot(); // ping
  } catch {
    console.warn('⚠️ RPC no responde, reconectando...');
    reconnect();
  }
}, 30_000);

// ─── ANALIZADOR DE RENDIMIENTO ───────────────────────────────────────────────

async function scanWalletPerformance(address, range) {
  const pubkey = new PublicKey(address);
  const signaturesInfo = await getSignaturesForAddressWithRetry(pubkey, { limit: 50 });
  const nowSec = Math.floor(Date.now() / 1000);
  let timeLimit = 0;
  if (range === '1d') timeLimit = nowSec - 24 * 3600;
  else if (range === '1w') timeLimit = nowSec - 7 * 24 * 3600;
  else if (range === '1m') timeLimit = nowSec - 30 * 24 * 3600;

  const relevantSigs = signaturesInfo.filter(info => {
    if (info.err) return false;
    if (range === 'all') return true;
    return info.blockTime && info.blockTime >= timeLimit;
  });

  const signaturesToFetch = relevantSigs.map(info => info.signature);
  const txs = await getParsedTransactionsInBatches(getActiveConnection(), signaturesToFetch, 10);

  const tokenTrades = {};
  for (const tx of txs) {
    if (!tx || tx.meta?.err) continue;
    const accountKeys = tx.transaction?.message?.accountKeys || [];
    const dex = getDexName(accountKeys);
    if (!dex) continue;

    const changes = analyzeTokenChanges(tx.meta, accountKeys, address);
    if (!changes) continue;

    const { gained, lost, solChange } = changes;
    const blockTime = tx.blockTime;
    const signature = tx.transaction.signatures[0];

    if (gained.length > 0) {
      for (const token of gained) {
        if (!tokenTrades[token.mint]) {
          tokenTrades[token.mint] = { mint: token.mint, symbol: '', name: '', buys: [], sells: [], currentPrice: null };
        }
        tokenTrades[token.mint].buys.push({
          amount: token.amount,
          solSpent: solChange > 0 ? solChange : 0,
          blockTime,
          signature,
          dex
        });
      }
    }

    if (lost.length > 0) {
      for (const token of lost) {
        if (!tokenTrades[token.mint]) {
          tokenTrades[token.mint] = { mint: token.mint, symbol: '', name: '', buys: [], sells: [], currentPrice: null };
        }
        tokenTrades[token.mint].sells.push({
          amount: token.amount,
          solReceived: solChange < 0 ? -solChange : 0,
          blockTime,
          signature,
          dex
        });
      }
    }
  }

  const mints = Object.keys(tokenTrades);
  const solPrice = await getSolPrice();
  
  let prices = {};
  if (mints.length > 0) {
    try {
      const res = await axios.get(`https://price.jup.ag/v6/price?ids=${mints.join(',')}&vsToken=USDC`, { timeout: 5000 });
      prices = res.data?.data || {};
    } catch (err) {
      console.warn('Error fetching batch prices in scanWalletPerformance:', err.message);
    }
  }

  await Promise.all(mints.map(async (mint) => {
    const info = await getTokenInfo(mint);
    tokenTrades[mint].symbol = info?.symbol || mint.slice(0, 6);
    tokenTrades[mint].name = info?.name || 'Desconocido';
    tokenTrades[mint].currentPrice = prices[mint]?.price || null;
  }));

  const tradesList = [];
  let totalTradesCount = 0;
  let totalVolumeSol = 0;
  let totalProfitSol = 0;
  let wins = 0;
  let losses = 0;

  for (const mint of mints) {
    const item = tokenTrades[mint];
    let totalSpentSol = 0;
    let totalReceivedSol = 0;
    let totalBoughtTokens = 0;
    let totalSoldTokens = 0;

    for (const buy of item.buys) {
      totalSpentSol += buy.solSpent;
      totalBoughtTokens += buy.amount;
    }
    for (const sell of item.sells) {
      totalReceivedSol += sell.solReceived;
      totalSoldTokens += sell.amount;
    }

    const remainingTokens = Math.max(0, totalBoughtTokens - totalSoldTokens);
    let currentValueUsd = 0;
    let currentValueSol = 0;

    if (remainingTokens > 0 && item.currentPrice) {
      currentValueUsd = remainingTokens * item.currentPrice;
      currentValueSol = currentValueUsd / solPrice;
    }

    const netProfitSol = totalReceivedSol + currentValueSol - totalSpentSol;
    const netProfitUsd = netProfitSol * solPrice;
    const totalTokenVolumeSol = totalSpentSol + totalReceivedSol;
    
    totalTradesCount += item.buys.length + item.sells.length;
    totalVolumeSol += totalTokenVolumeSol;
    totalProfitSol += netProfitSol;

    if (netProfitSol > 0.001) {
      wins++;
    } else if (netProfitSol < -0.001) {
      losses++;
    }

    tradesList.push({
      mint,
      symbol: item.symbol,
      name: item.name,
      totalBought: totalBoughtTokens,
      totalSold: totalSoldTokens,
      remaining: remainingTokens,
      spentSol: totalSpentSol,
      receivedSol: totalReceivedSol,
      currentValueSol,
      currentValueUsd,
      netProfitSol,
      netProfitUsd,
      roi: totalSpentSol > 0 ? (netProfitSol / totalSpentSol) * 100 : 0,
      buysCount: item.buys.length,
      sellsCount: item.sells.length,
      lastTradeTime: Math.max(
        ...item.buys.map(b => b.blockTime || 0),
        ...item.sells.map(s => s.blockTime || 0)
      )
    });
  }

  tradesList.sort((a, b) => b.netProfitSol - a.netProfitSol);
  const totalTokensTraded = mints.length;
  const winRate = totalTokensTraded > 0 ? (wins / totalTokensTraded) * 100 : 0;

  return {
    stats: {
      totalTrades: totalTradesCount,
      totalVolumeSol,
      totalVolumeUsd: totalVolumeSol * solPrice,
      netProfitSol: totalProfitSol,
      netProfitUsd: totalProfitSol * solPrice,
      tokensTradedCount: totalTokensTraded,
      winRate,
      wins,
      losses,
      solPrice
    },
    trades: tradesList
  };
}

async function getParsedTransactionsInBatches(connection, signatures, batchSize = 10) {
  const results = [];
  for (let i = 0; i < signatures.length; i += batchSize) {
    const batch = signatures.slice(i, i + batchSize);
    try {
      const txs = await connection.getParsedTransactions(batch, {
        maxSupportedTransactionVersion: 0,
        commitment: 'confirmed'
      });
      results.push(...txs);
    } catch (err) {
      console.warn(`Error fetching batch starting at index ${i}:`, err.message);
      for (const sig of batch) {
        const tx = await getParsedTransactionWithRetry(sig);
        results.push(tx);
      }
    }
    if (i + batchSize < signatures.length) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  return results;
}

// ─── ARRANQUE ───────────────────────────────────────────────────────────────
loadAthCache();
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
