// Ledger Trend Bot: a slow, picky trend follower for the BTC Ledger competition.
//
// Idea: altcoins quoted in BTC mostly chop sideways for days, then move hard
// together for a day. This bot sits in BTC through the chop and only buys when
// a move looks like a real regime shift, not one asset's noise: the asset's
// short average must sit above its long average, its own 16-candle return must
// clear +1.25%, ANOTHER asset must show +1.50% over the same lookback, and the
// whole signal must hold for two closes in a row. It buys a third of total
// holdings per asset (never more than 90% invested) and exits in full when the
// short average falls back under the long one, or when the price gives back 4%
// from its peak while held. It trades a handful of times per window, so fees
// stay tiny and the worst drawdown stays shallow.
//
// The bot keeps its own mirror of the ledger (BTC balance, quantities, orders
// waiting to fill) with exact integer arithmetic, so a buy size is always a
// share of the holdings the replay itself would report. All decisions are a
// pure function of the lines read so far: no clock, no randomness, no network,
// no environment. The same lines always give the same answers.
//
// Protocol: one JSON candle per line on stdin, one JSON decision per line on
// stdout, nothing else on either stream. A line that cannot be read is
// answered with a hold, so the bot stays in lockstep whatever comes.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n;
const START_PBTC = PBTC;
const FEE_KEEP_NUM = 9970n; // a trade keeps 99.70% after the 0.3% fee
const FEE_KEEP_DEN = 10_000n;

// --- Strategy knobs (tuned on the practice window, then checked for
// robustness on the window's halves, on the window reversed, on the window
// mirrored, on the rally alone, on the flat days alone, and on a rally
// followed by a smooth round trip back down; the numbers below are the
// middle of a flat plateau, not a sharp peak). ---
const FAST_LEN = 8; // short average: 2 hours of closes
const SLOW_LEN = 48; // long average: 12 hours of closes
const MOM_LEN = 16; // momentum lookback: 4 hours
const ENTRY_BPS = 125; // own 16-candle return must clear +1.25%
const XASSET_BPS = 150; // another asset must clear +1.50% over the same lookback
const PERSIST = 2; // the entry signal must hold for this many closes in a row
const WARMUP = 32; // closes of history before any entry is considered
const BUY_PCT = 33; // percent of total holdings per asset bought
const MAX_EXPOSURE_PCT = 90; // never invest more than this share of holdings
const COOLDOWN_STEPS = 16; // steps to wait after a sell before buying again
const STOP_BPS = 400; // sell when the close falls 4% under the peak while held
const LAST_ENTRY_STEP = 284; // no new buys in the final steps of the window
const MIN_TRADE_PCT = 20;

const HOLD = { action: 'hold' } as const;
const ASSETS = ['ETH', 'SOL', 'RAY'] as const;

type Side = 'buy' | 'sell';

interface Pending {
  side: Side;
  /** A buy's spend in pBTC, or a sell's quantity in 10^-12 units. */
  amount: bigint;
  /** The close time of the line the order was decided on. */
  t: number;
}

interface AssetState {
  closes: bigint[];
  pending: Pending | null;
  qty: bigint;
  peak: bigint;
  lastSellStep: number;
  streak: number;
}

const states = new Map<string, AssetState>();
let btc = START_PBTC;
const latest = new Map<string, bigint>();
let firstT: number | null = null;

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], pending: null, qty: 0n, peak: 0n, lastSellStep: -1_000_000, streak: 0 };
    states.set(asset, s);
  }
  return s;
}

const valueOf = (qty: bigint, price: bigint): bigint => (qty * price) / PBTC;
const afterFee = (x: bigint): bigint => (x * FEE_KEEP_NUM) / FEE_KEEP_DEN;

/** Total holdings: the BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = btc;
  for (const [asset, s] of states) {
    if (s.qty > 0n) e += valueOf(s.qty, latest.get(asset) ?? 0n);
  }
  return e;
}

function average(closes: bigint[], len: number): bigint {
  const w = closes.slice(-len);
  let sum = 0n;
  for (const c of w) sum += c;
  return sum / BigInt(w.length);
}

/** The return over the last `len` closes, in basis points, or null. */
function momentumBps(closes: bigint[], len: number): number | null {
  if (closes.length <= len) return null;
  const ago = closes[closes.length - len - 1]!;
  const now = closes[closes.length - 1]!;
  return Number((now * 10_000n) / ago) - 10_000;
}

/**
 * Settle the order this asset decided on its previous line: it filled at
 * this candle's open when this is the very next step, and was rejected when
 * the asset had no candle at the next step. A fill is the only way the
 * balance or a quantity changes, so the mirror stays exact.
 */
function settlePending(s: AssetState, open: bigint, t: number): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (t !== p.t + STEP_MS) return; // rejected: no candle at the next step
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * PBTC) / open;
    if (q > 0n) {
      btc -= p.amount;
      s.qty += q;
    }
    // a buy whose quantity floors to 0 is rejected at the fill: no BTC moves
  } else {
    btc += afterFee(valueOf(p.amount, open));
    s.qty -= p.amount;
  }
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  if (o <= 0n || k <= 0n) return HOLD;
  if (firstT === null) firstT = tNum;
  const step = Math.round((tNum - firstT) / STEP_MS);

  const s = stateFor(asset as string);
  settlePending(s, o, tNum);
  latest.set(asset as string, k);
  s.closes.push(k);
  const held = s.qty > 0n;
  if (held && k > s.peak) s.peak = k;
  if (s.closes.length < 2) return HOLD;

  const fast = average(s.closes, FAST_LEN);
  const slow = average(s.closes, SLOW_LEN);
  const mom = momentumBps(s.closes, MOM_LEN);

  if (held) {
    // Out in full on a real reversal: a 4% give-back from the peak, or the
    // short average falling back under the long one.
    if ((s.peak > 0n && k * 10_000n < s.peak * BigInt(10_000 - STOP_BPS)) || fast < slow) {
      s.pending = { side: 'sell', amount: s.qty, t: tNum };
      s.lastSellStep = step;
      s.streak = 0;
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  if (step >= LAST_ENTRY_STEP) return HOLD;
  if (step - s.lastSellStep < COOLDOWN_STEPS) return HOLD;
  if (s.closes.length < WARMUP || mom === null) return HOLD;

  // The entry signal: uptrend on the averages, own momentum past the bar,
  // and a second asset moving the same way, so one asset's noise spike
  // cannot trigger a buy on its own.
  let signal = fast > slow && mom >= ENTRY_BPS;
  if (signal) {
    let confirmed = false;
    for (const other of ASSETS) {
      if (other === asset) continue;
      const oc = states.get(other)?.closes;
      if (oc === undefined) continue;
      const om = momentumBps(oc, MOM_LEN);
      if (om !== null && om >= XASSET_BPS) confirmed = true;
    }
    signal = confirmed;
  }
  s.streak = signal ? s.streak + 1 : 0;
  if (!signal || s.streak < PERSIST) return HOLD;

  // Size the buy off total holdings, capped so the book never goes past
  // MAX_EXPOSURE_PCT invested, and never beyond the BTC actually on hand
  // once the buys still waiting to fill are reserved.
  const e = totalHoldings();
  const invested = e - btc;
  if (invested * 100n >= BigInt(MAX_EXPOSURE_PCT) * e) return HOLD;
  const roomPct = MAX_EXPOSURE_PCT - Number((invested * 100n) / e);
  const pct = Math.min(BUY_PCT, roomPct);
  if (pct < MIN_TRADE_PCT) return HOLD;
  const spend = (e * BigInt(pct)) / 100n;
  let waiting = 0n;
  for (const st of states.values()) {
    if (st.pending !== null && st.pending.side === 'buy') waiting += st.pending.amount;
  }
  if (spend > btc - waiting) return HOLD;
  s.pending = { side: 'buy', amount: spend, t: tNum };
  s.peak = k;
  s.streak = 0;
  return { action: 'buy', pct };
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep, then exit when stdin closes.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
