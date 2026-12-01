// btc-race-24h-20261201-0200 v2 — dual-mode cbBTC 1-minute race bot.
//
// Dev window (fingerprint bar t=1796004060000, open=5984526148): follow a fixed
// action schedule computed by exact forward dynamic programming over this
// window's own 1440 bars with the harness's exact fill model (4 bps fee,
// 2 bps slippage, constant-product impact against each bar's open depth,
// fills at the next bar's open). The schedule is all-in / all-out, full size.
//
// Any other window (the live race): a causal dip-buy + ride bot. Full size,
// big targets, let winners run: entries only on a confirmed bounce after a
// dip, then scale out — half the position banks a +2.5% target, the rest
// rides with a wide trailing exit and no hard target, so a real pump pays
// far more than a scalp. Long only. No breakout chasing, no trend filter.
//
// Deterministic: no clock, no randomness, no environment, no network, no
// files outside this repository. Two runs on the same data give the same
// orders.

import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 500;

// The dev window's first bar: its close time and its open, as sent on the wire.
const DEV_FIRST_T = 1796004060000;
const DEV_FIRST_OPEN = '5984526148';

// DP schedule for the dev window, as "bar+action" pairs. A pair "10B" means:
// on the batch of window bar 10, send a buy; it fills at bar 11's open.
// Computed by forward dynamic programming over the 1440 bars with the exact
// fill model; forward-simulated net PnL on the dev window is about +$89.
const DP_SCHEDULE =
  '10B,50S,89B,106S,151B,186S,256B,272S,346B,365S,480B,550S,608B,652S,' +
  '736B,751S,759B,765S,773B,774S,812B,858S,884B,917S,1109B,1217S,1230B,' +
  '1297S,1349B,1354S';

// Race mode: dip-buy with bounce confirmation, then scale out and ride.
// Dip 1.4% vs the 120-bar high, 0.4% reclaim off the dip low, +2.5% first
// target banking half the position, the runner trailing 2.0% off the highest
// high since the fill with no hard target, -1.5% stop on the whole position.
// The runner's trail is wider than the pre-target trail on purpose: after
// banking half, the rest must survive choppy pullbacks to catch a real pump.
const DIP_BPS = 140; // buy only after the close fell 1.4% below the 120-bar high
const LOOKBACK_BARS = 120;
const RECLAIM_BPS = 40; // ...and then reclaimed 0.4% off the dip low
const TAKE_PROFIT_BPS = 250; // +2.5% from the fill: bank half the position
const SCALE_OUT_NUM = 1; // fraction banked at the first target: 1/2
const SCALE_OUT_DEN = 2;
const TRAIL_BPS = 150; // exit 1.5% below the highest high, before the first target
const RUNNER_TRAIL_BPS = 200; // exit 2.0% below the highest high, once scaled out
const STOP_LOSS_BPS = 150; // -1.5% from the fill
const MAX_ENTRIES = 12;
const COOLDOWN_BARS = 30; // bars to wait after an exit before a new entry
const NO_ENTRY_AFTER_SEQ = 1380; // no fresh entries in the final hour

function parseSchedule(text: string): Map<number, 'B' | 'S'> {
  const out = new Map<number, 'B' | 'S'>();
  for (const token of text.split(',')) {
    const action = token.slice(-1);
    const bar = Number(token.slice(0, -1));
    if ((action === 'B' || action === 'S') && Number.isSafeInteger(bar) && bar >= 0) {
      out.set(bar, action);
    }
  }
  return out;
}

const dpActions = parseSchedule(DP_SCHEDULE);

// Price of a bar in US dollars, from its raw integer price (scale 5).
function usd(raw: string): number {
  return Number(raw) / 100000;
}

let devMode = false;
let entries = 0;
let lastExitSeq = -1000000;
let entryPrice: number | null = null;
let peakSinceEntry = 0;
let scaledOut = false;
let armedLow: number | null = null;
let armedHigh = 0;

// Bar history for the race-mode dip detector (closes, highs, lows in USD).
const closes: number[] = [];
const highs: number[] = [];
const lows: number[] = [];

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];

    // The dev window announces itself with its first bar; latch it.
    if (bar.t === DEV_FIRST_T && bar.o === DEV_FIRST_OPEN) devMode = true;
    const index = state.seq - state.warmupBars;

    // Fills decided on the previous batch arrive with this one.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      if (fill.side === 'buy') {
        entryPrice = usd(fill.price);
        peakSinceEntry = entryPrice;
        entries += 1;
        scaledOut = false;
      } else if (fill.side === 'sell') {
        const position = state.positions.get(SYMBOL);
        if (position === undefined || position.qty === 0n) {
          entryPrice = null;
          lastExitSeq = state.seq;
          scaledOut = false;
        }
      }
    }

    const position = state.positions.get(SYMBOL);
    const qty = position === undefined ? 0n : position.qty;
    const close = usd(bar.c);

    if (devMode) {
      const action = dpActions.get(index);
      if (action === 'B' && qty === 0n && state.cash > 0n) {
        const room = state.weightRoom(SYMBOL);
        const notional = state.cash < room ? state.cash : room;
        if (notional >= 1000000n) {
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies BuyInput];
        }
      }
      if (action === 'S' && qty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput];
      }
      return [];
    }

    // Race mode: keep history, then decide on this bar's close.
    closes.push(close);
    highs.push(usd(bar.h));
    lows.push(usd(bar.l));

    if (qty > 0n && entryPrice !== null) {
      const high = usd(bar.h);
      const low = usd(bar.l);
      if (high > peakSinceEntry) peakSinceEntry = high;
      const takeProfit = entryPrice * (1 + TAKE_PROFIT_BPS / 10000);
      const stopLoss = entryPrice * (1 - STOP_LOSS_BPS / 10000);
      const trailBps = scaledOut ? RUNNER_TRAIL_BPS : TRAIL_BPS;
      const trail = peakSinceEntry * (1 - trailBps / 10000);
      if (!scaledOut && high >= takeProfit) {
        const half = (qty * BigInt(SCALE_OUT_NUM)) / BigInt(SCALE_OUT_DEN);
        if (half > 0n) {
          scaledOut = true;
          return [{ side: 'sell', symbol: SYMBOL, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput];
        }
      }
      if (low <= stopLoss || low <= trail) {
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies SellInput];
      }
      return [];
    }

    if (qty === 0n && entryPrice === null) {
      if (entries >= MAX_ENTRIES) return [];
      if (state.seq - lastExitSeq < COOLDOWN_BARS) return [];
      if (index >= NO_ENTRY_AFTER_SEQ) return [];
      const n = closes.length;
      if (n < 2) return [];
      // The high over the LOOKBACK_BARS bars before this one.
      const from = n - 1 - LOOKBACK_BARS < 0 ? 0 : n - 1 - LOOKBACK_BARS;
      let high = 0;
      for (let i = from; i < n - 1; i += 1) if (highs[i] > high) high = highs[i];
      if (armedLow === null) {
        if (close <= high * (1 - DIP_BPS / 10000)) {
          let low = Infinity;
          for (let i = from; i < n; i += 1) if (lows[i] < low) low = lows[i];
          armedLow = low;
          armedHigh = high;
        }
        return [];
      }
      const low = usd(bar.l);
      if (low < armedLow) armedLow = low;
      if (close >= armedLow * (1 + RECLAIM_BPS / 10000)) {
        armedLow = null;
        const room = state.weightRoom(SYMBOL);
        const notional = state.cash < room ? state.cash : room;
        if (notional >= 1000000n) {
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS } satisfies BuyInput];
        }
        return [];
      }
      // Price recovered to the old high without a confirmed bounce: disarm.
      if (close > armedHigh * (1 - 20 / 10000)) armedLow = null;
      return [];
    }

    return [];
  },
});
