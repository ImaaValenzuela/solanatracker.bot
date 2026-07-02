// ── DOM refs ──────────────────────────────────────────────────────────────────
const statusDot   = document.getElementById('status-dot');
const statusLabel = document.getElementById('status-label');
const statusBadge = document.getElementById('status-badge');
const walletAddr  = document.getElementById('wallet-addr');
const btnStart    = document.getElementById('btn-start');
const btnStop     = document.getElementById('btn-stop');
const btnClear    = document.getElementById('btn-clear');
const logConsole  = document.getElementById('log-console');
const alertsList  = document.getElementById('alerts-list');
const alertCount  = document.getElementById('alert-count');

const wsUrlInput  = document.getElementById('ws-url-input');
const btnConnect  = document.getElementById('btn-connect');

let ws = null;
let alertsTotal = 0;
const MAX_LOG_LINES = 250;

// Load saved WS url if present
if (localStorage.getItem('solana_tracker_ws_url')) {
  wsUrlInput.value = localStorage.getItem('solana_tracker_ws_url');
}

// ── CONNECTION MANAGER ────────────────────────────────────────────────────────
function connectWS() {
  const url = wsUrlInput.value.trim();
  if (!url) return;

  localStorage.setItem('solana_tracker_ws_url', url);

  if (ws) {
    ws.close();
  }

  updateConnectionStatus('connecting');
  logInfo(`Connecting to WebSocket at ${url}...`);

  ws = new WebSocket(url);

  ws.onopen = () => {
    updateConnectionStatus('connected');
    logInfo('── Connected to Bot WebSocket ──');
    // Request current status
    ws.send(JSON.stringify({ action: 'getStatus' }));
  };

  ws.onclose = () => {
    updateConnectionStatus('disconnected');
    logInfo('── Disconnected from Bot WebSocket ──');
  };

  ws.onerror = () => {
    logError(`WebSocket Error: Connection failed.`);
    updateConnectionStatus('disconnected');
  };

  ws.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      handleWSMessage(data);
    } catch (err) {
      console.error('Failed to parse WebSocket message:', err);
    }
  };
}

function disconnectWS() {
  if (ws) {
    ws.close();
  }
}

function updateConnectionStatus(state) {
  if (state === 'connected') {
    btnConnect.textContent = 'Disconnect';
    btnConnect.className = 'btn-conn connected';
    wsUrlInput.disabled = true;
  } else if (state === 'connecting') {
    btnConnect.textContent = 'Connecting...';
    btnConnect.className = 'btn-conn connecting';
    wsUrlInput.disabled = true;
    setBotStatus(false, '─', false);
  } else {
    btnConnect.textContent = 'Connect';
    btnConnect.className = 'btn-conn';
    wsUrlInput.disabled = false;
    setBotStatus(false, '─', false);
  }
}

// ── CONNECT HANDLERS ──────────────────────────────────────────────────────────
btnConnect.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    disconnectWS();
  } else {
    connectWS();
  }
});

// Auto-connect on startup
connectWS();

// ── CONTROLS ──────────────────────────────────────────────────────────────────
btnStart.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'start' }));
  }
});

btnStop.addEventListener('click', () => {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ action: 'stop' }));
  }
});

btnClear.addEventListener('click', () => {
  logConsole.innerHTML = '<div class="log-line log-info">── Log cleared ──</div>';
});

// ── BOT MSG HANDLER ───────────────────────────────────────────────────────────
function handleWSMessage(data) {
  if (data.type === 'status') {
    setBotStatus(data.running, data.wallet, true);
  } else if (data.type === 'log') {
    renderLogLine(data.line, data.logType);
  } else if (data.type === 'alert') {
    renderAlertCard(data.line);
  }
}

function setBotStatus(running, wallet, wsConnected) {
  if (!wsConnected) {
    statusDot.className = 'status-dot disconnected';
    statusLabel.textContent = 'Disconnected';
    statusBadge.textContent = 'OFFLINE';
    statusBadge.className = 'status-badge';
    walletAddr.textContent = '─';
    btnStart.disabled = true;
    btnStop.disabled = true;
    return;
  }

  statusDot.className = 'status-dot ' + (running ? 'connected-on' : 'connected-off');
  statusLabel.textContent = running ? '🟢 Bot Active — Tracking' : '🔴 Bot Stopped';
  statusBadge.textContent = running ? 'LIVE' : 'STANDBY';
  statusBadge.className = 'status-badge ' + (running ? 'connected-on' : 'connected-off');
  
  if (wallet && wallet !== '─') {
    walletAddr.textContent = `${wallet.slice(0, 10)}...${wallet.slice(-8)}`;
  } else {
    walletAddr.textContent = '─';
  }
  
  btnStart.disabled = running;
  btnStop.disabled = !running;
}

// ── LOG RENDERING ─────────────────────────────────────────────────────────────
const LOG_COLORS = {
  '✅': 'log-success',
  '🟢': 'log-success',
  '⚠️': 'log-warning',
  '❌': 'log-stderr',
  '🔄': 'log-info',
  '🔍': 'log-success',
  '🪙': 'log-success',
};

function classifyLog(line) {
  for (const [emoji, cls] of Object.entries(LOG_COLORS)) {
    if (line.includes(emoji)) return cls;
  }
  return 'log-stdout';
}

function renderLogLine(line, type) {
  const clean = line.replace(/\x1B\[[0-9;]*m/g, '').trim();
  if (!clean) return;

  const el = document.createElement('div');
  el.className = 'log-line ' + (type === 'stderr' ? 'log-stderr' : type === 'warn' ? 'log-warning' : type === 'info' ? 'log-info' : classifyLog(clean));
  el.textContent = clean;
  logConsole.appendChild(el);

  // Limit log lines
  const lines = logConsole.querySelectorAll('.log-line');
  if (lines.length > MAX_LOG_LINES) {
    lines[0].remove();
  }

  // Auto-scroll
  logConsole.scrollTop = logConsole.scrollHeight;
}

function logInfo(text) {
  renderLogLine(text, 'info');
}

function logError(text) {
  renderLogLine(text, 'stderr');
}

// ── FX EFFECTS ────────────────────────────────────────────────────────────────
function playFxSound(isSell) {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    
    const playTone = (freq, type, startTime, duration, vol) => {
      const osc = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();
      
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);
      
      gainNode.gain.setValueAtTime(vol, startTime);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
      
      osc.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      
      osc.start(startTime);
      osc.stop(startTime + duration);
    };

    const now = audioCtx.currentTime;
    if (isSell) {
      playTone(523.25, 'sine', now, 0.15, 0.08);
      playTone(392.00, 'sine', now + 0.1, 0.3, 0.08);
    } else {
      playTone(523.25, 'sine', now, 0.08, 0.06);
      playTone(659.25, 'sine', now + 0.08, 0.08, 0.06);
      playTone(784.00, 'sine', now + 0.16, 0.3, 0.06);
    }
  } catch (err) {
    console.error('Audio FX error:', err);
  }
}

function triggerVisualFx(isSell) {
  const cls = isSell ? 'fx-flash-sell' : 'fx-flash-buy';
  document.body.classList.add(cls);
  setTimeout(() => {
    document.body.classList.remove(cls);
  }, 800);
}

// ── ALERT CARDS ───────────────────────────────────────────────────────────────
function renderAlertCard(line) {
  // Clear empty state if present
  const empty = alertsList.querySelector('.empty-state');
  if (empty) empty.remove();

  // Parse token info from log line
  let token = '???', fullCa = '', displayCa = '', price = '', mc = '';
  let isSell = false;
  
  // Try to parse typical log formats:
  // Format: ✅ Alerta enviada (COMPRA/VENTA): SYMBOL | CA: ... | Precio: ... | MC: ...
  const matchAlerta = line.match(/Alerta enviada(?:\s*\((COMPRA|VENTA)\))?:\s*(\S+)\s*\|\s*CA:\s*(\S+)\s*\|\s*Precio:\s*(\S+)\s*\|\s*MC:\s*(\S+)/);

  if (matchAlerta) {
    isSell = matchAlerta[1] === 'VENTA';
    token = matchAlerta[2];
    fullCa = matchAlerta[3];
    displayCa = fullCa.slice(0, 6) + '...' + fullCa.slice(-4);
    price = matchAlerta[4];
    mc    = matchAlerta[5];
  } else {
    // Fallback: simple parser
    isSell = line.includes('VENTA') || line.includes('Venta');
    const matchSimple = line.match(/(?:Compra|Venta|COMPRA|VENTA)[^:]*:\s*(\S+)/i);
    if (matchSimple) token = matchSimple[1];
  }

  alertsTotal++;
  alertCount.textContent = alertsTotal;

  const now = new Date().toLocaleTimeString();
  const badge = isSell ? '🟢' : '🚨';
  const itemClass = isSell ? 'alert-item sell' : 'alert-item';

  const item = document.createElement('div');
  item.className = itemClass;
  
  const caHTML = fullCa ? `
    <span> · CA: <span class="ca-text" data-ca="${fullCa}" title="Click to copy">${displayCa}</span></span>
  ` : '';

  const copyBtnHTML = fullCa ? `
    <button class="btn-copy-ca" data-ca="${fullCa}" title="Copy Contract Address (CA)">
      <svg class="copy-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: block;">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    </button>
  ` : '';

  // Quick link buttons for Web UI
  const quickLinksHTML = fullCa ? `
    <div class="quick-links" style="margin-top: 4px; display: flex; gap: 8px;">
      <a href="https://dexscreener.com/solana/${fullCa}" target="_blank" style="color: var(--sol-blue); text-decoration: none; font-size: 9px; border: 1px solid rgba(0, 194, 255, 0.2); padding: 1px 4px; border-radius: 3px;">DexScreener</a>
      <a href="https://solscan.io/token/${fullCa}" target="_blank" style="color: var(--sol-green); text-decoration: none; font-size: 9px; border: 1px solid rgba(20, 241, 149, 0.2); padding: 1px 4px; border-radius: 3px;">Solscan</a>
    </div>
  ` : '';

  item.innerHTML = `
    <div class="alert-badge">${badge}</div>
    <div class="alert-body">
      <div class="alert-token">${token} ${isSell ? '(SELL)' : '(BUY)'}</div>
      <div class="alert-meta">
        <span>Price: ${price} · MC: ${mc}</span>
        ${caHTML}
        ${quickLinksHTML}
      </div>
    </div>
    ${copyBtnHTML}
    <div class="alert-time">${now}</div>
  `;

  alertsList.insertBefore(item, alertsList.firstChild);

  // FX trigger (always play or only after first loaded)
  playFxSound(isSell);
  triggerVisualFx(isSell);

  // Keep only last 50 alerts visible
  const items = alertsList.querySelectorAll('.alert-item');
  if (items.length > 50) items[items.length - 1].remove();
}

// ── COPY TO CLIPBOARD HANDLERS ────────────────────────────────────────────────
function copyToClipboard(text, element) {
  navigator.clipboard.writeText(text).then(() => {
    const originalHTML = element.innerHTML;
    element.innerHTML = '✓';
    element.classList.add('copied');
    setTimeout(() => {
      element.innerHTML = originalHTML;
      element.classList.remove('copied');
    }, 1500);
  }).catch(err => {
    console.error('Failed to copy:', err);
  });
}

alertsList.addEventListener('click', (e) => {
  const btn = e.target.closest('.btn-copy-ca');
  if (btn) {
    e.stopPropagation();
    const ca = btn.getAttribute('data-ca');
    copyToClipboard(ca, btn);
    return;
  }
  
  const caText = e.target.closest('.ca-text');
  if (caText) {
    e.stopPropagation();
    const ca = caText.getAttribute('data-ca');
    copyToClipboard(ca, caText);
  }
});
