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

// ── NEW TABS DOM Refs ──
const tabButtons = document.querySelectorAll('.tab-btn');
const tabPanels  = document.querySelectorAll('.tab-panel');

// ── NEW SCANNER DOM Refs ──
const scanAddressInput = document.getElementById('scan-address-input');
const scanRangeSelect  = document.getElementById('scan-range-select');
const btnScan          = document.getElementById('btn-scan');
const scanLoading      = document.getElementById('scan-loading');
const scanLoadingText  = document.getElementById('scan-loading-text');
const scanResults      = document.getElementById('scan-results');

const scanProfitValue  = document.getElementById('scan-profit-value');
const scanProfitSol    = document.getElementById('scan-profit-sol');
const scanWinrateValue = document.getElementById('scan-winrate-value');
const scanWinRatio     = document.getElementById('scan-win-ratio');
const scanTradesValue  = document.getElementById('scan-trades-value');
const scanTokensCount  = document.getElementById('scan-tokens-count');
const scanVolumeValue  = document.getElementById('scan-volume-value');
const scanVolumeSol    = document.getElementById('scan-volume-sol');
const scanTableBody    = document.getElementById('scan-table-body');

// ── NEW COMPARER DOM Refs ──
const compareAddressInput = document.getElementById('compare-address-input');
const compareLabelInput   = document.getElementById('compare-label-input');
const btnCompareAddWallet = document.getElementById('btn-compare-add-wallet');
const compareAddressList  = document.getElementById('compare-address-list');
const compareJsonInput    = document.getElementById('compare-json-input');
const btnCompareLoadJson  = document.getElementById('btn-compare-load-json');
const btnCompareRun       = document.getElementById('btn-compare-run');
const compareLoading      = document.getElementById('compare-loading');
const compareResults      = document.getElementById('compare-results');
const compareTableBody    = document.getElementById('compare-table-body');

// ── NEW SETTINGS DOM Refs ──
const trackAddressInput = document.getElementById('track-address-input');
const trackLabelInput   = document.getElementById('track-label-input');
const btnTrackAdd       = document.getElementById('btn-track-add');
const trackedTableBody  = document.getElementById('tracked-table-body');

let ws = null;
let alertsTotal = 0;
const MAX_LOG_LINES = 250;
let currentTrackedWallets = []; // Store active tracked wallets list
let walletsToCompare = []; // Store list for comparison

// Load saved WS url if present
if (localStorage.getItem('solana_tracker_ws_url')) {
  wsUrlInput.value = localStorage.getItem('solana_tracker_ws_url');
}

// ── TAB SYSTEM ────────────────────────────────────────────────────────────────
tabButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const targetTab = btn.getAttribute('data-tab');
    
    tabButtons.forEach(b => b.classList.remove('active'));
    tabPanels.forEach(p => p.classList.remove('active'));
    
    btn.classList.add('active');
    document.getElementById(`panel-${targetTab}`).classList.add('active');
  });
});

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
    // Request status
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
    setBotStatus(false, [], false);
  } else {
    btnConnect.textContent = 'Connect';
    btnConnect.className = 'btn-conn';
    wsUrlInput.disabled = false;
    setBotStatus(false, [], false);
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
    currentTrackedWallets = data.wallets || [];
    setBotStatus(data.running, data.wallets, true);
    renderTrackedWalletsTable(data.wallets);
  } else if (data.type === 'log') {
    renderLogLine(data.line, data.logType);
  } else if (data.type === 'alert') {
    renderAlertCard(data.line);
  } else if (data.type === 'scanStatus') {
    scanLoadingText.textContent = data.status === 'fetching_signatures' 
      ? 'Fetching transaction signatures from Solana...' 
      : 'Parsing and evaluating transaction details...';
  } else if (data.type === 'scanResult') {
    scanLoading.style.display = 'none';
    renderScanResults(data.result);
  } else if (data.type === 'compareStatus') {
    // comparison running
  } else if (data.type === 'compareResult') {
    compareLoading.style.display = 'none';
    renderCompareLeaderboard(data.results);
  } else if (data.type === 'error') {
    scanLoading.style.display = 'none';
    compareLoading.style.display = 'none';
    alert('Server Error: ' + data.message);
  }
}

function setBotStatus(running, wallets, wsConnected) {
  if (!wsConnected) {
    statusDot.className = 'status-dot disconnected';
    statusLabel.textContent = 'Disconnected';
    statusBadge.textContent = 'OFFLINE';
    statusBadge.className = 'status-badge';
    walletAddr.textContent = '0 Wallets';
    btnStart.disabled = true;
    btnStop.disabled = true;
    return;
  }

  statusDot.className = 'status-dot ' + (running ? 'connected-on' : 'connected-off');
  statusLabel.textContent = running ? '🟢 Bot Active — Tracking' : '🔴 Bot Stopped';
  statusBadge.textContent = running ? 'LIVE' : 'STANDBY';
  statusBadge.className = 'status-badge ' + (running ? 'connected-on' : 'connected-off');
  
  const count = wallets ? wallets.length : 0;
  walletAddr.textContent = `${count} Wallet${count !== 1 ? 's' : ''}`;
  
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

  // Parse token and wallet info from log line
  let token = '???', fullCa = '', displayCa = '', price = '', mc = '', wallet = '';
  let isSell = false;
  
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
    isSell = line.includes('VENTA') || line.includes('Venta');
    const matchSimple = line.match(/(?:Compra|Venta|COMPRA|VENTA)[^:]*:\s*(\S+)/i);
    if (matchSimple) token = matchSimple[1];
  }

  // Parse wallet address if present (from the Telegram log lines)
  const walletMatch = line.match(/Wallet:\s*(\S+)/);
  if (walletMatch) {
    wallet = walletMatch[1].replace(/[`\(\)]/g, '');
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

  const walletHTML = wallet ? `
    <div style="font-size: 10px; color: var(--text-secondary); margin-top: 3px; font-family: monospace;">
      👛 Wallet: <span class="ca-text" data-ca="${wallet}" title="Click to copy">${wallet.slice(0, 8)}...${wallet.slice(-6)}</span>
    </div>
  ` : '';

  const copyBtnHTML = fullCa ? `
    <button class="btn-copy-ca" data-ca="${fullCa}" title="Copy Contract Address (CA)">
      <svg class="copy-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display: block;">
        <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
      </svg>
    </button>
  ` : '';

  const makerParam = wallet ? `?maker=${wallet}` : '';
  const quickLinksHTML = fullCa ? `
    <div class="quick-links" style="margin-top: 4px; display: flex; gap: 8px;">
      <a href="https://dexscreener.com/solana/${fullCa}${makerParam}" target="_blank" style="color: var(--sol-blue); text-decoration: none; font-size: 9px; border: 1px solid rgba(0, 194, 255, 0.2); padding: 1px 4px; border-radius: 3px;">DexScreener</a>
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
        ${walletHTML}
        ${quickLinksHTML}
      </div>
    </div>
    ${copyBtnHTML}
    <div class="alert-time">${now}</div>
  `;

  alertsList.insertBefore(item, alertsList.firstChild);

  // FX trigger
  playFxSound(isSell);
  triggerVisualFx(isSell);

  // Keep only last 50 alerts
  const items = alertsList.querySelectorAll('.alert-item');
  if (items.length > 50) items[items.length - 1].remove();
}

// ── SCANNER IMPLEMENTATION ────────────────────────────────────────────────────
btnScan.addEventListener('click', () => {
  const address = scanAddressInput.value.trim();
  const range = scanRangeSelect.value;
  if (!address) {
    alert('Please enter a wallet address.');
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    scanResults.style.display = 'none';
    scanLoading.style.display = 'flex';
    scanLoadingText.textContent = 'Fetching transaction history...';
    ws.send(JSON.stringify({
      action: 'scanWallet',
      address,
      range
    }));
  } else {
    alert('Not connected to the bot WebSocket');
  }
});

function renderScanResults(result) {
  scanResults.style.display = 'block';
  const stats = result.stats;
  const trades = result.trades;

  // Render metrics
  const profitSign = stats.netProfitSol >= 0 ? '+' : '';
  scanProfitValue.textContent = `${profitSign}$${stats.netProfitUsd.toFixed(2)}`;
  scanProfitValue.className = 'metric-value ' + (stats.netProfitSol >= 0 ? 'positive' : 'negative');
  scanProfitSol.textContent = `${profitSign}${stats.netProfitSol.toFixed(4)} SOL`;

  scanWinrateValue.textContent = `${stats.winRate.toFixed(1)}%`;
  scanWinRatio.textContent = `${stats.wins} Wins / ${stats.losses} Losses`;

  scanTradesValue.textContent = stats.totalTrades;
  scanTokensCount.textContent = `${stats.tokensTradedCount} Unique Tokens`;

  scanVolumeValue.textContent = `$${stats.totalVolumeUsd.toFixed(2)}`;
  scanVolumeSol.textContent = `${stats.totalVolumeSol.toFixed(2)} SOL`;

  // Render Table
  scanTableBody.innerHTML = '';
  if (trades.length === 0) {
    scanTableBody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 20px;">No transaction records found for this timeframe.</td></tr>`;
    return;
  }

  trades.forEach(t => {
    const tr = document.createElement('tr');
    const remainingText = t.remaining > 0 
      ? `<span class="badge-pill holding">Holding ${formatNumber(t.remaining)}</span>` 
      : 'Closed';
    const roiText = `${t.roi >= 0 ? '+' : ''}${t.roi.toFixed(1)}%`;
    const scanAddr = scanAddressInput.value.trim();

    tr.innerHTML = `
      <td>
        <div style="font-weight: 600; color: var(--sol-green);">${escapeHtml(t.symbol)}</div>
        <div style="font-size: 10px; color: var(--text-muted); font-family: monospace;">${t.mint.slice(0,6)}...${t.mint.slice(-4)}</div>
      </td>
      <td class="text-mono">
        <span class="badge-pill buy">${t.buysCount} B</span>
        <span class="badge-pill sell">${t.sellsCount} S</span>
        <div style="margin-top: 4px;">${remainingText}</div>
      </td>
      <td class="text-mono">${t.spentSol.toFixed(3)}</td>
      <td class="text-mono">${t.receivedSol.toFixed(3)}</td>
      <td class="text-mono" title="$${t.currentValueUsd.toFixed(2)}">${t.currentValueSol.toFixed(3)}</td>
      <td class="td-profit ${t.netProfitSol >= 0 ? 'positive' : 'negative'} text-mono">
        ${t.netProfitSol >= 0 ? '+' : ''}${t.netProfitSol.toFixed(3)} SOL
        <div style="font-size: 10px; color: var(--text-muted); font-weight: normal;">
          ${t.netProfitSol >= 0 ? '+' : ''}$${t.netProfitUsd.toFixed(2)}
        </div>
      </td>
      <td class="td-profit ${t.roi >= 0 ? 'positive' : 'negative'} text-mono">${roiText}</td>
      <td>
        <a href="https://dexscreener.com/solana/${t.mint}?maker=${scanAddr}" target="_blank" class="btn-conn" style="padding: 4px 8px; font-size: 10px; text-decoration: none; display: inline-block;">DexScreener</a>
      </td>
    `;
    scanTableBody.appendChild(tr);
  });
}

// Quick-track trigger from scanner
document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'btn-scan-track-this') {
    const address = scanAddressInput.value.trim();
    if (!address) return;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        action: 'addTracked',
        address,
        label: `Scanned Wallet (${address.slice(0, 6)})`
      }));
      alert(`Wallet ${address.slice(0, 8)}... added to live tracker!`);
    } else {
      alert('WebSocket not connected');
    }
  }
});

// ── COMPARER IMPLEMENTATION ───────────────────────────────────────────────────
btnCompareAddWallet.addEventListener('click', () => {
  const address = compareAddressInput.value.trim();
  const label = compareLabelInput.value.trim() || `Wallet ${walletsToCompare.length + 1}`;
  if (!address) {
    alert('Please enter a wallet address.');
    return;
  }
  if (walletsToCompare.some(w => w.address === address)) {
    alert('This wallet is already in the comparison list.');
    return;
  }
  walletsToCompare.push({ address, label });
  compareAddressInput.value = '';
  compareLabelInput.value = '';
  renderCompareList();
});

btnCompareLoadJson.addEventListener('click', () => {
  const raw = compareJsonInput.value.trim();
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    arr.forEach(item => {
      if (item.address && !walletsToCompare.some(w => w.address === item.address)) {
        walletsToCompare.push({
          address: item.address,
          label: item.label || `Wallet ${walletsToCompare.length + 1}`
        });
      }
    });
    compareJsonInput.value = '';
    renderCompareList();
  } catch (err) {
    alert('JSON Syntax Error: ' + err.message);
  }
});

function renderCompareList() {
  compareAddressList.innerHTML = '';
  if (walletsToCompare.length === 0) {
    compareAddressList.innerHTML = `<div class="compare-empty-list">No wallets added yet. Add wallets above or paste JSON below.</div>`;
    return;
  }
  walletsToCompare.forEach((w, idx) => {
    const div = document.createElement('div');
    div.className = 'compare-item';
    div.innerHTML = `
      <div class="compare-item-info">
        <span class="compare-item-label">${escapeHtml(w.label)}</span>
        <span class="compare-item-addr">${w.address.slice(0, 8)}...${w.address.slice(-6)}</span>
      </div>
      <button class="btn-remove-compare" data-index="${idx}">✕</button>
    `;
    compareAddressList.appendChild(div);
  });
}

compareAddressList.addEventListener('click', (e) => {
  if (e.target.classList.contains('btn-remove-compare')) {
    const idx = parseInt(e.target.getAttribute('data-index'), 10);
    walletsToCompare.splice(idx, 1);
    renderCompareList();
  }
});

btnCompareRun.addEventListener('click', () => {
  if (walletsToCompare.length === 0) {
    alert('Please add at least one wallet to compare.');
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    compareResults.style.display = 'none';
    compareLoading.style.display = 'flex';
    ws.send(JSON.stringify({
      action: 'compareWallets',
      wallets: walletsToCompare
    }));
  } else {
    alert('Not connected to the bot WebSocket');
  }
});

function renderCompareLeaderboard(results) {
  compareResults.style.display = 'block';
  compareTableBody.innerHTML = '';

  const sorted = [...results].sort((a, b) => {
    if (a.error && !b.error) return 1;
    if (!a.error && b.error) return -1;
    if (a.error && b.error) return 0;
    return b.stats.netProfitSol - a.stats.netProfitSol;
  });

  sorted.forEach((r, idx) => {
    const tr = document.createElement('tr');
    if (r.error) {
      tr.innerHTML = `
        <td class="text-mono">#${idx + 1}</td>
        <td>
          <div style="font-weight: 600; color: var(--danger);">${escapeHtml(r.label)}</div>
          <div style="font-size: 10px; color: var(--text-muted); font-family: monospace;">${r.address}</div>
        </td>
        <td colspan="5" style="color: var(--danger); font-style: italic;">Scan failed: ${escapeHtml(r.error)}</td>
        <td>
          <button class="btn-conn btn-track-wallet" data-address="${r.address}" data-label="${r.label}">Track</button>
        </td>
      `;
    } else {
      const s = r.stats;
      const profitClass = s.netProfitSol >= 0 ? 'positive' : 'negative';
      const profitSign = s.netProfitSol >= 0 ? '+' : '';
      
      tr.innerHTML = `
        <td class="text-mono" style="font-weight: bold; color: ${idx === 0 ? 'var(--sol-green)' : 'var(--text-primary)'};">#${idx + 1}</td>
        <td>
          <div style="font-weight: 600; color: var(--sol-green);">${escapeHtml(r.label)}</div>
          <div style="font-size: 10px; color: var(--text-muted); font-family: monospace;">${r.address.slice(0, 8)}...${r.address.slice(-6)}</div>
        </td>
        <td class="text-mono">${s.winRate.toFixed(1)}% <div style="font-size: 10px; color: var(--text-muted);">${s.wins}W / ${s.losses}L</div></td>
        <td class="td-profit ${profitClass} text-mono">${profitSign}$${s.netProfitUsd.toFixed(2)}</td>
        <td class="td-profit ${profitClass} text-mono">${profitSign}${s.netProfitSol.toFixed(3)} SOL</td>
        <td class="text-mono">$${s.totalVolumeUsd.toFixed(2)}</td>
        <td class="text-mono">${s.totalTrades}</td>
        <td>
          <button class="btn-conn btn-track-wallet" data-address="${r.address}" data-label="${r.label}">Track</button>
        </td>
      `;
    }
    compareTableBody.appendChild(tr);
  });
}

compareTableBody.addEventListener('click', (e) => {
  if (e.target.classList.contains('btn-track-wallet')) {
    const address = e.target.getAttribute('data-address');
    const label = e.target.getAttribute('data-label');
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        action: 'addTracked',
        address,
        label
      }));
      alert(`Wallet ${label} added to live tracker!`);
    } else {
      alert('WebSocket not connected');
    }
  }
});

// ── TRACKING SETTINGS IMPLEMENTATION ─────────────────────────────────────────
btnTrackAdd.addEventListener('click', () => {
  const address = trackAddressInput.value.trim();
  const label = trackLabelInput.value.trim() || 'Unnamed Wallet';
  if (!address) {
    alert('Please enter a wallet address.');
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      action: 'addTracked',
      address,
      label
    }));
    trackAddressInput.value = '';
    trackLabelInput.value = '';
  } else {
    alert('Not connected to the bot WebSocket');
  }
});

function renderTrackedWalletsTable(wallets) {
  if (!trackedTableBody) return;
  trackedTableBody.innerHTML = '';
  if (!wallets || wallets.length === 0) {
    trackedTableBody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 20px;">No wallets currently tracked. Add one above.</td></tr>`;
    return;
  }

  wallets.forEach(w => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <span class="wallet-label-span" data-address="${w.address}">${escapeHtml(w.label)}</span>
        <input type="text" class="wallet-label-input" data-address="${w.address}" value="${escapeHtml(w.label)}" style="display: none; background: rgba(0,0,0,0.5); border: 1px solid var(--sol-purple); color: #fff; padding: 4px 8px; border-radius: 4px; font-size: 12px; width: 150px; font-family: inherit;" />
      </td>
      <td class="text-mono">${w.address}</td>
      <td><span class="badge-pill buy">ACTIVE</span></td>
      <td style="text-align: right; padding-right: 20px; display: flex; gap: 8px; justify-content: flex-end;">
        <button class="btn-clear btn-edit-wallet" data-address="${w.address}">Edit</button>
        <button class="btn-clear btn-save-wallet" data-address="${w.address}" style="display: none; color: var(--sol-green); font-weight: bold;">Save</button>
        <button class="btn-clear btn-cancel-wallet" data-address="${w.address}" style="display: none; color: var(--text-muted);">Cancel</button>
        <button class="btn-clear btn-remove-wallet" data-address="${w.address}">Remove</button>
      </td>
    `;
    trackedTableBody.appendChild(tr);
  });
}

if (trackedTableBody) {
  trackedTableBody.addEventListener('click', (e) => {
    const address = e.target.getAttribute('data-address');
    
    if (e.target.classList.contains('btn-edit-wallet')) {
      const row = e.target.closest('tr');
      const span = row.querySelector('.wallet-label-span');
      const input = row.querySelector('.wallet-label-input');
      const editBtn = row.querySelector('.btn-edit-wallet');
      const saveBtn = row.querySelector('.btn-save-wallet');
      const cancelBtn = row.querySelector('.btn-cancel-wallet');
      const removeBtn = row.querySelector('.btn-remove-wallet');
      
      span.style.display = 'none';
      input.style.display = 'inline-block';
      input.focus();
      
      editBtn.style.display = 'none';
      removeBtn.style.display = 'none';
      saveBtn.style.display = 'inline-block';
      cancelBtn.style.display = 'inline-block';
    }
    
    else if (e.target.classList.contains('btn-cancel-wallet')) {
      const row = e.target.closest('tr');
      const span = row.querySelector('.wallet-label-span');
      const input = row.querySelector('.wallet-label-input');
      const editBtn = row.querySelector('.btn-edit-wallet');
      const saveBtn = row.querySelector('.btn-save-wallet');
      const cancelBtn = row.querySelector('.btn-cancel-wallet');
      const removeBtn = row.querySelector('.btn-remove-wallet');
      
      input.value = span.textContent;
      input.style.display = 'none';
      span.style.display = 'inline-block';
      
      saveBtn.style.display = 'none';
      cancelBtn.style.display = 'none';
      editBtn.style.display = 'inline-block';
      removeBtn.style.display = 'inline-block';
    }
    
    else if (e.target.classList.contains('btn-save-wallet')) {
      const row = e.target.closest('tr');
      const input = row.querySelector('.wallet-label-input');
      const newLabel = input.value.trim();
      
      if (!newLabel) {
        alert('Label cannot be empty.');
        return;
      }
      
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          action: 'updateTrackedLabel',
          address,
          label: newLabel
        }));
      } else {
        alert('WebSocket not connected');
      }
    }
    
    else if (e.target.classList.contains('btn-remove-wallet')) {
      if (confirm(`Stop tracking wallet ${address}?`)) {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({
            action: 'removeTracked',
            address
          }));
        }
      }
    }
  });
  
  trackedTableBody.addEventListener('keydown', (e) => {
    if (e.target.classList.contains('wallet-label-input') && e.key === 'Enter') {
      const address = e.target.getAttribute('data-address');
      const newLabel = e.target.value.trim();
      
      if (!newLabel) {
        alert('Label cannot be empty.');
        return;
      }
      
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          action: 'updateTrackedLabel',
          address,
          label: newLabel
        }));
      } else {
        alert('WebSocket not connected');
      }
    }
  });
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

// ── HELPERS ───────────────────────────────────────────────────────────────────
function escapeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatNumber(num) {
  if (num >= 1e6) return (num / 1e6).toFixed(2) + 'M';
  if (num >= 1e3) return (num / 1e3).toFixed(2) + 'K';
  return num.toFixed(2);
}
