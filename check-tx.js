/**
 * Solana Transaction Checker CLI
 * Analiza una firma de transacción para verificar compras de tokens y mostrar su CA.
 *
 * USO:
 *   node check-tx.js <SIGNATURE>
 */

require('dotenv').config();
const { Connection, PublicKey } = require('@solana/web3.js');
const axios = require('axios');

const WALLET_TO_TRACK = '4Be9CvxqHW6BYiRAxW9Q3xu1ycTMWaL5z8NX4HR3ha7t';
const RPC_HTTP_URL     = process.env.RPC_HTTP_URL || 'https://api.mainnet-beta.solana.com';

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

const STABLE_TOKENS = new Set([
  'So11111111111111111111111111111111111111112',
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
]);

const connection = new Connection(RPC_HTTP_URL, { commitment: 'confirmed' });

async function getTokenInfo(mintAddress) {
  try {
    const res = await axios.get(`https://tokens.jup.ag/token/${mintAddress}`, { timeout: 4000 });
    return res.data;
  } catch {
    try {
      const res2 = await axios.get(`https://token.jup.ag/strict`, { timeout: 5000 });
      const token = res2.data?.find(t => t.address === mintAddress);
      return token || null;
    } catch {
      return null;
    }
  }
}

async function getTokenPrice(mintAddress) {
  try {
    const res = await axios.get(`https://price.jup.ag/v6/price?ids=${mintAddress}&vsToken=USDC`, { timeout: 4000 });
    return res.data?.data?.[mintAddress]?.price || null;
  } catch {
    return null;
  }
}

async function getSolPrice() {
  try {
    const res = await axios.get(
      `https://price.jup.ag/v6/price?ids=So11111111111111111111111111111111111111112&vsToken=USDC`,
      { timeout: 4000 }
    );
    return res.data?.data?.['So11111111111111111111111111111111111111112']?.price || 140;
  } catch {
    return 140;
  }
}

function formatUsd(val) {
  if (!val) return 'N/D';
  if (val >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (val >= 1e6) return `$${(val / 1e6).toFixed(2)}M`;
  if (val >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(2)}`;
}

function getDexName(accountKeys) {
  for (const key of accountKeys) {
    const addr = key.pubkey?.toString() || key.toString();
    if (DEX_PROGRAMS[addr]) return DEX_PROGRAMS[addr];
  }
  return null;
}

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

async function main() {
  const signature = process.argv[2];
  if (!signature) {
    console.log('\n❌ Por favor, proporciona una firma de transacción (signature).');
    console.log('Uso: node check-tx.js <SIGNATURE>\n');
    process.exit(1);
  }

  console.log(`\n🔍 Analizando transacción en Solana: ${signature}`);
  console.log(`🔌 RPC: ${RPC_HTTP_URL}`);
  console.log(`──────────────────────────────────────────────────`);

  try {
    const tx = await connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: 'confirmed',
    });

    if (!tx) {
      console.log('❌ No se encontró la transacción. Verifica la firma o si el RPC está sincronizado.');
      return;
    }

    if (tx.meta?.err) {
      console.log('⚠️ La transacción falló en la blockchain (meta.err).');
      return;
    }

    const accountKeys = tx.transaction?.message?.accountKeys || [];
    const dex = getDexName(accountKeys);
    console.log(`📊 DEX detectado: ${dex || 'Ningún DEX conocido'}`);

    const changes = analyzeTokenChanges(tx.meta, accountKeys);
    if (!changes) {
      console.log('ℹ️ No se detectaron transacciones de meme tokens para la wallet trackeada en esta transacción.');
      return;
    }

    const { gained, lost, solChange } = changes;

    if (gained.length > 0) {
      console.log(`💸 SOL gastado estimado: ${solChange.toFixed(4)} SOL`);
      console.log(`──────────────────────────────────────────────────`);

      for (const token of gained) {
        const [tokenInfo, solPrice, supplyInfo] = await Promise.all([
          getTokenInfo(token.mint),
          getSolPrice(),
          connection.getTokenSupply(new PublicKey(token.mint)).catch(() => null),
        ]);

        const symbol = tokenInfo?.symbol || 'Desconocido';
        const name = tokenInfo?.name || 'Token Desconocido';
        
        const amountBought = token.amount;
        let entryPriceUsd = null;
        if (solChange > 0.001) {
          const priceInSol = amountBought > 0 ? (solChange / amountBought) : 0;
          entryPriceUsd = priceInSol * solPrice;
        } else {
          entryPriceUsd = await getTokenPrice(token.mint);
        }

        const entryMcUsd = (supplyInfo && supplyInfo.value && supplyInfo.value.uiAmount && entryPriceUsd)
          ? (entryPriceUsd * supplyInfo.value.uiAmount)
          : null;

        const priceStr = entryPriceUsd
          ? `$${entryPriceUsd < 0.0001 ? entryPriceUsd.toExponential(4) : entryPriceUsd.toFixed(8)}`
          : 'N/D';
        const valueUsd = entryPriceUsd ? `≈ $${(amountBought * entryPriceUsd).toFixed(2)}` : 'N/D';
        const mcStr = entryMcUsd ? formatUsd(entryMcUsd) : 'N/D';

        console.log(`🪙  Token (COMPRA): ${symbol} (${name})`);
        console.log(`🔑  CA (Contract Address): ${token.mint}`);
        console.log(`📥  Compró: ${amountBought.toLocaleString()} ${symbol} (${valueUsd})`);
        console.log(`📈  Precio de compra: ${priceStr}`);
        console.log(`💎  Market Cap al comprar: ${mcStr}`);
        console.log(`──────────────────────────────────────────────────`);
      }
    }

    if (lost.length > 0) {
      const solReceived = -solChange;
      console.log(`💵 SOL recibido estimado: ${solReceived.toFixed(4)} SOL`);
      console.log(`──────────────────────────────────────────────────`);

      for (const token of lost) {
        const [tokenInfo, solPrice, supplyInfo] = await Promise.all([
          getTokenInfo(token.mint),
          getSolPrice(),
          connection.getTokenSupply(new PublicKey(token.mint)).catch(() => null),
        ]);

        const symbol = tokenInfo?.symbol || 'Desconocido';
        const name = tokenInfo?.name || 'Token Desconocido';
        
        const amountSold = token.amount;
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

        const priceStr = exitPriceUsd
          ? `$${exitPriceUsd < 0.0001 ? exitPriceUsd.toExponential(4) : exitPriceUsd.toFixed(8)}`
          : 'N/D';
        const valueUsd = exitPriceUsd ? `≈ $${(amountSold * exitPriceUsd).toFixed(2)}` : 'N/D';
        const mcStr = exitMcUsd ? formatUsd(exitMcUsd) : 'N/D';

        console.log(`🪙  Token (VENTA): ${symbol} (${name})`);
        console.log(`🔑  CA (Contract Address): ${token.mint}`);
        console.log(`📤  Vendió: ${amountSold.toLocaleString()} ${symbol} (${valueUsd})`);
        console.log(`📉  Precio de venta: ${priceStr}`);
        console.log(`💎  Market Cap al vender: ${mcStr}`);
        console.log(`──────────────────────────────────────────────────`);
      }
    }

  } catch (err) {
    console.error('❌ Error al analizar la transacción:', err.message || err);
  }
}

main();
