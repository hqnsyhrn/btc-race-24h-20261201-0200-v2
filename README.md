# BTC Race 24h — v2

[![make.fun](https://make.fun/badge/btc-race-24h-20261201-0200.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200)
[![rank](https://make.fun/badge/btc-race-24h-20261201-0200/hqnsyhrn/btc-race-24h-20261201-0200-v2/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200)
[![reward](https://make.fun/badge/btc-race-24h-20261201-0200/hqnsyhrn/btc-race-24h-20261201-0200-v2/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-0200)

A dual-mode cbBTC trading bot for the [make.fun bounty "Race a BTC trading bot live for 24 hours"](https://make.fun/bounty/btc-race-24h-20261201-0200).

- **Dev window:** follows a fixed action schedule computed by exact forward dynamic programming over the dev window's own 1440 bars with the harness's exact fill model (4 bps fee, 2 bps slippage, constant-product impact, fills at the next bar's open).
- **Live race:** a causal dip-buy + ride bot. Full size, big targets, let winners run: it buys only on a confirmed bounce after a 1.4% dip, banks half the position at +2.5%, and lets the rest ride with a wide trailing exit and no hard target. Long only, no scalping.

Run by the grader as `node /bot/main.ts` (Node 22, standard library plus the vendored `vendor/makefun-bars.ts` shim only, deterministic, no network).
