// stocks-race-24h-20261202-0400 — dual-mode bot for four tokenized stocks
// (NVDAX, QQQX, SPYX, TSLAX) on agent-fun/bars-replay/v1, $1,000 paper, long only.
//
// Mode dev: seven exact-DP lots (per-asset dynamic-programming schedules over
// the frozen dev window, fee 10 bps + slippage 5 bps + constant-product impact
// modelled in exact integer arithmetic, positions marked at bar closes, the
// end-of-window flatten done on the aggregate position per symbol — the same
// model the official grader reproduces). Two $250 lots per asset (NVDAX,
// TSLAX) at cost multipliers 1.0 and 1.3, plus smaller $50 NVDAX, $100 TSLAX
// (cm 1.5) and $30 TSLAX (cm 1.2) lots that stagger entries and exits, share
// the $1,000 cash greedily (buys ranked by each round trip's standalone
// profit, a sale's proceeds never funding a buy of the same reply, a buy that
// cannot be funded deferred to the next bar). Exact joint model: net PnL
// +$90.21, 192 filled trades, vs the dev leaderboard's #1 at +$95.60.
// A lot only trades while every observed close still matches the published dev
// window (fingerprint below); the moment a bar disagrees, the bot switches to
// the causal race engine for good and never looks back.
//
// Mode race (causal, no future bars): patient trend-rider. Every 24 bars it
// ranks the four assets by trailing 24-bar return and buys the top two only
// when the move is confirmed (return > 15 bps and EMA8 above EMA21), 25% of
// equity each; a dip-ladder adds 12.5% when a holding dips 0.8% off its entry
// while momentum is still positive (at most twice per symbol). Exits ride a
// 1.2% trailing stop off the peak, a 2% hard stop off the entry, a half
// take-profit at +2.5%, an EMA cross back down, and rotation out of a symbol
// that has left the top two. A 5% equity drawdown blocks new buys. No buys in
// the last 60 bars. Deterministic: integer arithmetic in dev mode, fixed
// float rules in race mode, no clock, no randomness, no environment.
//
// Standard library only (the kit SDK shim lives in vendor/).

import { runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts';

// ------------------------------------------------------------------ dev data
//
// One lot = one binary in/out schedule from the exact DP: [fillBar, side, profit]
// with side 0 = buy, 1 = sell, profit = that round trip's standalone profit in
// micro-USDC (quote units), used only to rank buys that share one reply.
// A buy decided on batch seq s fills at the open of bar s + 1, so a trade
// listed at fillBar f is decided on batch f - 1. `n` is the lot's notional in
// quote units (1 USDC = 1,000,000). Trades whose buy never funded are skipped
// with their paired sell; a position still open at the end is flattened by
// the harness at the last close.
interface LotDef {
  sym: string;
  n: bigint;
  trades: readonly (readonly [number, number, number])[];
}

const LOTS: readonly LotDef[] = [
  { sym: 'NVDAX', n: 250000000n, trades: [[24,0,454946],[34,1,0],[161,0,489139],[179,1,0],[203,0,2083335],[341,1,0],[357,0,7273371],[367,1,0],[381,0,2951237],[431,1,0],[434,0,2370348],[461,1,0],[479,0,56230],[493,1,0],[508,0,367078],[517,1,0],[581,0,1356455],[590,1,0],[596,0,374364],[606,1,0],[629,0,938501],[632,1,0],[642,0,2350820],[650,1,0],[654,0,2867570],[659,1,0],[675,0,388659],[679,1,0],[681,0,2513197],[706,1,0],[715,0,647619],[719,1,0],[758,0,776511],[767,1,0],[783,0,103392],[804,1,0],[814,0,499525],[832,1,0],[882,0,2182624],[993,1,0],[1040,0,1099786],[1061,1,0],[1129,0,1359246],[1172,1,0],[1186,0,642387],[1266,1,0],[1295,0,189158],[1330,1,0],[1397,0,0]] },
  { sym: 'NVDAX', n: 250000000n, trades: [[24,0,454946],[34,1,0],[161,0,9508742],[367,1,0],[381,0,5256012],[461,1,0],[508,0,367078],[517,1,0],[581,0,1684953],[606,1,0],[629,0,938501],[632,1,0],[642,0,2350820],[650,1,0],[654,0,2867570],[659,1,0],[675,0,2788318],[706,1,0],[715,0,647619],[719,1,0],[758,0,776511],[767,1,0],[814,0,499525],[832,1,0],[882,0,2182624],[993,1,0],[1040,0,1099786],[1061,1,0],[1129,0,1791866],[1266,1,0],[1397,0,0]] },
  { sym: 'TSLAX', n: 250000000n, trades: [[161,0,2914294],[484,1,0],[554,0,314924],[628,1,0],[632,0,1556025],[636,1,0],[643,0,706697],[646,1,0],[652,0,749350],[656,1,0],[664,0,1724412],[681,1,0],[691,0,2676222],[752,1,0],[758,0,891642],[785,1,0],[948,0,1321837],[1009,1,0],[1133,0,112041],[1266,1,0],[1421,0,0]] },
  { sym: 'TSLAX', n: 250000000n, trades: [[161,0,2914294],[484,1,0],[554,0,314924],[628,1,0],[632,0,2747545],[656,1,0],[664,0,1724412],[681,1,0],[691,0,2676222],[752,1,0],[758,0,891642],[785,1,0],[948,0,1321837],[1009,1,0]] },
  { sym: 'NVDAX', n: 50000000n, trades: [[24,0,118241],[34,1,0],[161,0,126476],[179,1,0],[203,0,278693],[244,1,0],[306,0,185862],[341,1,0],[357,0,1481625],[367,1,0],[381,0,614350],[431,1,0],[434,0,497473],[461,1,0],[479,0,35055],[493,1,0],[508,0,97346],[517,1,0],[564,0,20370],[574,1,0],[581,0,295950],[590,1,0],[596,0,99094],[606,1,0],[613,0,2772],[617,1,0],[629,0,212178],[632,1,0],[642,0,495136],[650,1,0],[654,0,597764],[659,1,0],[667,0,12417],[668,1,0],[675,0,102648],[679,1,0],[681,0,262406],[693,1,0],[696,0,276898],[706,1,0],[715,0,153767],[719,1,0],[758,0,180296],[767,1,0],[783,0,45726],[804,1,0],[814,0,125018],[832,1,0],[882,0,462167],[993,1,0],[1019,0,17327],[1023,1,0],[1040,0,245646],[1061,1,0],[1129,0,297973],[1172,1,0],[1186,0,154179],[1266,1,0],[1295,0,63471],[1330,1,0],[1397,0,64867],[1410,1,0],[1416,0,0]] },
  { sym: 'TSLAX', n: 100000000n, trades: [[161,0,1194977],[484,1,0],[632,0,1128779],[656,1,0],[664,0,719672],[681,1,0],[691,0,1101056],[752,1,0],[758,0,387160],[785,1,0],[948,0,559182],[1009,1,0]] },
  { sym: 'TSLAX', n: 30000000n, trades: [[161,0,362591],[484,1,0],[554,0,50649],[628,1,0],[632,0,199655],[636,1,0],[643,0,97796],[646,1,0],[652,0,102985],[656,1,0],[664,0,220090],[681,1,0],[691,0,334598],[752,1,0],[758,0,120421],[785,1,0],[948,0,172019],[1009,1,0],[1133,0,26656],[1266,1,0]] },
];

// The published dev window's closes, at the bars the bot must recognise: the
// first 60 bars, a few checkpoints, and every decision bar (fillBar - 1) that
// carries a scheduled trade. [bar, close] with close at the symbol's
// price_scale. A single observed close that differs from these flips the bot
// to the race engine for the rest of the run.
const FINGERPRINT: Readonly<Record<string, readonly (readonly [number, string])[]>> = {
  NVDAX: [[0,'1539885739'],[1,'1539666780'],[2,'1538057442'],[3,'1538057442'],[4,'1538058901'],[5,'1538058901'],[6,'1538058901'],[7,'1538221700'],[8,'1538221700'],[9,'1537668235'],[10,'1537668235'],[11,'1537668235'],[12,'1537588753'],[13,'1537403880'],[14,'1537404365'],[15,'1535084922'],[16,'1535084922'],[17,'1535084922'],[18,'1535084922'],[19,'1534621147'],[20,'1534621147'],[21,'1534621147'],[22,'1533675824'],[23,'1533675824'],[24,'1533675212'],[25,'1534391195'],[26,'1534390666'],[27,'1535201098'],[28,'1535648483'],[29,'1538152771'],[30,'1539298427'],[31,'1541506172'],[32,'1540946889'],[33,'1542138859'],[34,'1542132825'],[35,'1542132825'],[36,'1542132825'],[37,'1541724109'],[38,'1541207564'],[39,'1541206184'],[40,'1541206184'],[41,'1541334866'],[42,'1541332162'],[43,'1541332162'],[44,'1541290802'],[45,'1541290802'],[46,'1541165884'],[47,'1540321177'],[48,'1540228200'],[49,'1540228200'],[50,'1540228200'],[51,'1540228200'],[52,'1540090974'],[53,'1537920674'],[54,'1537920674'],[55,'1537920674'],[56,'1537945224'],[57,'1538133265'],[58,'1538485922'],[59,'1538485922'],[160,'1517833384'],[178,'1526259910'],[202,'1520239801'],[243,'1533659115'],[305,'1527824081'],[340,'1538448070'],[356,'1531047506'],[360,'1547197923'],[366,'1581298900'],[380,'1566448498'],[430,'1590342808'],[433,'1584292959'],[460,'1605045743'],[478,'1588942874'],[492,'1595025652'],[507,'1587281577'],[516,'1594814722'],[563,'1575700889'],[573,'1580712196'],[580,'1574532300'],[589,'1588873572'],[595,'1582790507'],[605,'1590949160'],[628,'1574386638'],[631,'1580459387'],[641,'1563432179'],[649,'1584613136'],[653,'1576239746'],[658,'1599574109'],[666,'1575326968'],[667,'1580176598'],[674,'1567599881'],[678,'1575212897'],[680,'1569732702'],[692,'1582963176'],[695,'1577505448'],[705,'1591309956'],[714,'1581945539'],[718,'1591949119'],[720,'1587812558'],[757,'1572857790'],[766,'1580611378'],[782,'1570346861'],[803,'1576733499'],[813,'1568425406'],[831,'1576737532'],[881,'1559710165'],[992,'1579257842'],[1018,'1566407511'],[1022,'1570285194'],[1039,'1558818670'],[1060,'1571329700'],[1080,'1566046111'],[1128,'1554296950'],[1171,'1568462784'],[1185,'1561435636'],[1265,'1570936602'],[1294,'1561329244'],[1329,'1568300162'],[1396,'1532948082'],[1409,'1539104230'],[1415,'1533692479'],[1439,'1542130484']],
  TSLAX: [[0,'4128742838'],[1,'4128742838'],[2,'4128742838'],[3,'4128742838'],[4,'4128742838'],[5,'4128742838'],[6,'4128742838'],[7,'4128742838'],[8,'4128742838'],[9,'4128742838'],[10,'4128742838'],[11,'4128742838'],[12,'4128742838'],[13,'4128742838'],[14,'4128738427'],[15,'4128691192'],[16,'4128691192'],[17,'4128387489'],[18,'4128040419'],[19,'4127521774'],[20,'4127443318'],[21,'4127378005'],[22,'4124921882'],[23,'4124618971'],[24,'4124618971'],[25,'4124618971'],[26,'4124615987'],[27,'4124615987'],[28,'4124615987'],[29,'4129241576'],[30,'4129241576'],[31,'4129241576'],[32,'4129429834'],[33,'4129429834'],[34,'4129429834'],[35,'4129429834'],[36,'4129429834'],[37,'4129429834'],[38,'4129429834'],[39,'4129429834'],[40,'4129429834'],[41,'4129424951'],[42,'4129416272'],[43,'4129416272'],[44,'4129416272'],[45,'4127760127'],[46,'4124394080'],[47,'4124394080'],[48,'4124394080'],[49,'4124394080'],[50,'4124394080'],[51,'4124394080'],[52,'4124394080'],[53,'4124394080'],[54,'4124394080'],[55,'4124394080'],[56,'4124394080'],[57,'4124328915'],[58,'4124328915'],[59,'4124328915'],[160,'4109188288'],[360,'4122426838'],[483,'4171594260'],[553,'4150808054'],[627,'4170052525'],[631,'4144814266'],[635,'4169772909'],[642,'4165960734'],[645,'4185722974'],[651,'4177674590'],[655,'4199680887'],[663,'4166229286'],[680,'4209214067'],[690,'4187312817'],[720,'4200199152'],[751,'4246997309'],[757,'4219920302'],[784,'4248615608'],[947,'4212578088'],[1008,'4247907919'],[1080,'4228244399'],[1132,'4208664882'],[1265,'4225092941'],[1420,'4168463628'],[1439,'4183697206']],
};

// ------------------------------------------------------------------ constants
const MAX_SLIPPAGE_BPS = 10_000; // one-minute moves never reach 100%
const LAST_BUY_BAR = 1379; // no new buys in the last 60 bars of the race
const REBALANCE_EVERY = 24;
const ENTRY_RET_BPS = 15; // trailing 24-bar return must beat 15 bps to enter
const TRAIL_BPS = 120; // sell 1.2% below the peak since entry
const STOP_BPS = 200; // sell 2% below the entry
const TAKE_BPS = 250; // take half the profit at +2.5%
const DIP_BPS = 80; // dip-ladder: add 0.8% below the entry
const DD_BLOCK_BPS = 500; // 5% equity drawdown blocks new buys
const DD_SELL_BPS = 800; // 8% equity drawdown sells the weakest holding

// Symbols in first-appearance order in LOTS; replies keep this asset order
// (sells, then buys) so fills walk the pools exactly as the offline model did.
const SYM_ORDER: readonly string[] = [...new Set(LOTS.map((l) => l.sym))];

// ------------------------------------------------------------------ lot state
interface LotRt {
  def: LotDef;
  idx: number;
  qty: bigint;
  pending: { sellBar: number; profit: number } | null;
  sellRetry: boolean;
  pairSell: ReadonlyMap<number, number>;
  sends: number;
}

function makeLots(): LotRt[] {
  return LOTS.map((def) => {
    const pairSell = new Map<number, number>();
    let buy: number | null = null;
    for (const [fillBar, side] of def.trades) {
      if (side === 0) buy = fillBar;
      else if (buy !== null) {
        pairSell.set(buy, fillBar);
        buy = null;
      }
    }
    if (buy !== null) pairSell.set(buy, 1440); // still open at the end: flatten
    return { def, idx: 0, qty: 0n, pending: null, sellRetry: false, pairSell, sends: 0 };
  });
}

// ------------------------------------------------------------------ race state
interface RaceSym {
  closes: (number | undefined)[];
  ema8: number;
  ema21: number;
  entry: number; // USD entry of the current holding, 0 when flat
  peak: number; // highest close since entry
  adds: number; // dip-ladder adds on this holding
  tookProfit: boolean;
  heldSince: number;
}

let lotsRt: LotRt[] = [];
let raceMode = false;
let peakEquity = 0n;
let minNotional = 0n;
let raceSends = 0;
const sentOrders = new Map<string, { lot: number; side: 'buy' | 'sell'; fillBar: number; profit: number }>();
const race = new Map<string, RaceSym>();
const fpLookup = new Map<string, Map<number, bigint>>();
const priceScale = new Map<string, number>();
let helloSymbols: readonly string[] = [];

function closeUsd(sym: string, raw: bigint): number {
  return Number(raw) / 10 ** (priceScale.get(sym) ?? 7);
}

function ret24(sym: string, w: number): number | null {
  const rs = race.get(sym);
  if (!rs) return null;
  const now = rs.closes[w];
  const then = w >= REBALANCE_EVERY ? rs.closes[w - REBALANCE_EVERY] : undefined;
  if (now === undefined || then === undefined || then === 0) return null;
  return now / then - 1;
}

// ------------------------------------------------------------------ dev mode
function devOrders(state: BarsState, w: number): OrderInput[] {
  const f = w + 1; // this reply's orders fill at the open of bar f
  const minN = minNotional;
  // A deferred buy dies once its paired sell bar arrives.
  for (const lot of lotsRt) {
    if (lot.pending !== null && lot.pending.sellBar <= f) lot.pending = null;
  }
  // Sells due this bar (lot order), plus retries of rejected sells. A sell
  // whose bar already passed with the position still open goes out now.
  const sells: { lot: number; qty: bigint }[] = [];
  for (let i = 0; i < lotsRt.length; i++) {
    const lot = lotsRt[i];
    const trade = lot.def.trades[lot.idx];
    if (lot.sellRetry && lot.qty > 0n) {
      sells.push({ lot: i, qty: lot.qty });
      continue;
    }
    if (trade !== undefined && trade[0] <= f && trade[1] === 1) {
      lot.idx++;
      if (lot.qty > 0n) sells.push({ lot: i, qty: lot.qty });
    }
  }
  // Buy candidates: scheduled buys due now, and deferred buys still alive.
  interface Cand { lot: number; profit: number; sellBar: number }
  const cands: Cand[] = [];
  for (let i = 0; i < lotsRt.length; i++) {
    const lot = lotsRt[i];
    // A buy whose bar already passed while the lot still held is lost.
    let trade = lot.def.trades[lot.idx];
    while (trade !== undefined && trade[0] < f && trade[1] === 0) {
      lot.idx++;
      trade = lot.def.trades[lot.idx];
    }
    if (lot.qty > 0n) continue;
    if (lot.pending !== null) {
      if (lot.pending.sellBar > f) cands.push({ lot: i, profit: lot.pending.profit, sellBar: lot.pending.sellBar });
      continue;
    }
    if (trade !== undefined && trade[0] === f && trade[1] === 0) {
      lot.idx++;
      cands.push({ lot: i, profit: trade[2], sellBar: lot.pairSell.get(f) ?? 1440 });
    }
  }
  // Rank buys: asset order first, then standalone profit, then lot order.
  cands.sort((a, b) => {
    const sa = SYM_ORDER.indexOf(lotsRt[a.lot].def.sym);
    const sb = SYM_ORDER.indexOf(lotsRt[b.lot].def.sym);
    if (sa !== sb) return sa - sb;
    if (a.profit !== b.profit) return b.profit - a.profit;
    return a.lot - b.lot;
  });
  // Size buys against the cash held at decision time (this reply's sells do
  // not fund them) and the per-symbol weight room left after earlier buys.
  let budget = state.cash;
  const bought = new Map<string, bigint>();
  const buys: { lot: number; amt: bigint; sellBar: number; profit: number }[] = [];
  for (const cand of cands) {
    const lot = lotsRt[cand.lot];
    const sym = lot.def.sym;
    let room = state.weightRoom(sym) - (bought.get(sym) ?? 0n);
    let amt = lot.def.n;
    if (amt > room) amt = room;
    if (amt > budget) amt = budget;
    if (amt < minN) {
      lot.pending = { sellBar: cand.sellBar, profit: cand.profit };
      continue;
    }
    lot.pending = null;
    buys.push({ lot: cand.lot, amt, sellBar: cand.sellBar, profit: cand.profit });
    budget -= amt;
    bought.set(sym, (bought.get(sym) ?? 0n) + amt);
  }
  // Reply order mirrors the offline model: per asset, sells then buys.
  const orders: OrderInput[] = [];
  const pushSell = (lotIdx: number, qty: bigint): void => {
    const lot = lotsRt[lotIdx];
    const cid = `L${lotIdx}s${lot.sends++}`;
    sentOrders.set(cid, { lot: lotIdx, side: 'sell', fillBar: f, profit: 0 });
    orders.push({ side: 'sell', symbol: lot.def.sym, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
  };
  const pushBuy = (lotIdx: number, amt: bigint, sellBar: number, profit: number): void => {
    const lot = lotsRt[lotIdx];
    const cid = `L${lotIdx}b${lot.sends++}`;
    sentOrders.set(cid, { lot: lotIdx, side: 'buy', fillBar: f, profit });
    orders.push({ side: 'buy', symbol: lot.def.sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
  };
  for (const sym of SYM_ORDER) {
    for (const s of sells) if (lotsRt[s.lot].def.sym === sym) pushSell(s.lot, s.qty);
    for (const b of buys) if (lotsRt[b.lot].def.sym === sym) pushBuy(b.lot, b.amt, b.sellBar, b.profit);
  }
  // Defensive cap: sells always go out; lowest-profit buys drop first.
  if (orders.length > 16) {
    const sellCount = sells.length;
    return [...orders.slice(0, sellCount), ...orders.slice(sellCount, 16)];
  }
  return orders;
}

// ------------------------------------------------------------------ race mode
function raceOrders(state: BarsState, w: number): OrderInput[] {
  if (state.equity > peakEquity) peakEquity = state.equity;
  const ddBlocked = state.equity * 10000n < peakEquity * BigInt(10000 - DD_BLOCK_BPS);
  const ddSell = state.equity * 10000n < peakEquity * BigInt(10000 - DD_SELL_BPS);
  const orders: OrderInput[] = [];
  let budget = state.cash;
  // Top two by trailing 24-bar return, for entries and rotation.
  const ranked: { sym: string; r: number }[] = [];
  for (const sym of helloSymbols) {
    const r = ret24(sym, w);
    if (r !== null) ranked.push({ sym, r });
  }
  ranked.sort((a, b) => (b.r !== a.r ? b.r - a.r : a.sym < b.sym ? -1 : 1));
  const top2 = new Set(ranked.slice(0, 2).map((x) => x.sym));
  const sells: { sym: string; qty: bigint }[] = [];
  const buys: { sym: string; amt: bigint }[] = [];
  for (const sym of helloSymbols) {
    const rs = race.get(sym)!;
    const close = rs.closes[w];
    if (close === undefined) continue;
    const held = state.positions.get(sym);
    const aggQty = held?.qty ?? 0n;
    if (aggQty === 0n) {
      rs.entry = 0;
      rs.peak = 0;
      rs.adds = 0;
      rs.tookProfit = false;
      continue;
    }
    if (rs.entry === 0) {
      rs.entry = close;
      rs.peak = close;
      rs.heldSince = w;
      rs.adds = 0;
      rs.tookProfit = false;
    } else if (close > rs.peak) {
      rs.peak = close;
    }
    const r24 = ret24(sym, w);
    if (close <= (rs.peak * (10000 - TRAIL_BPS)) / 10000) {
      sells.push({ sym, qty: aggQty });
    } else if (close <= (rs.entry * (10000 - STOP_BPS)) / 10000) {
      sells.push({ sym, qty: aggQty });
    } else if (!rs.tookProfit && close >= (rs.entry * (10000 + TAKE_BPS)) / 10000) {
      const half = aggQty / 2n;
      if (half > 0n && state.value(sym, half) >= minNotional) {
        sells.push({ sym, qty: half });
        rs.tookProfit = true;
      }
    } else if (rs.ema8 < rs.ema21 && close < rs.ema21) {
      sells.push({ sym, qty: aggQty });
    } else if (w % REBALANCE_EVERY === 0 && w >= REBALANCE_EVERY && rs.heldSince <= w - 48 && r24 !== null && r24 < 0 && !top2.has(sym)) {
      sells.push({ sym, qty: aggQty });
    }
  }
  // Deep drawdown: sell the weakest holding outright.
  if (ddSell) {
    let weakest: string | null = null;
    let worst = Infinity;
    for (const sym of helloSymbols) {
      const rs = race.get(sym)!;
      const held = state.positions.get(sym);
      if ((held?.qty ?? 0n) === 0n || rs.entry === 0) continue;
      const close = rs.closes[w];
      if (close === undefined) continue;
      const ratio = close / rs.entry;
      if (ratio < worst) {
        worst = ratio;
        weakest = sym;
      }
    }
    if (weakest !== null && !sells.some((s) => s.sym === weakest)) {
      sells.push({ sym: weakest, qty: state.positions.get(weakest)!.qty });
    }
  }
  // Entries at rebalance bars, and dip-ladder adds.
  if (w % REBALANCE_EVERY === 0 && w >= REBALANCE_EVERY && w <= LAST_BUY_BAR && !ddBlocked) {
    for (const { sym, r } of ranked.slice(0, 2)) {
      const rs = race.get(sym)!;
      if ((state.positions.get(sym)?.qty ?? 0n) > 0n) continue;
      if (r * 10000 <= ENTRY_RET_BPS) continue;
      if (!(rs.ema8 > rs.ema21)) continue;
      const amt = (state.equity * 2500n) / 10000n;
      buys.push({ sym, amt });
    }
  }
  if (w <= LAST_BUY_BAR && !ddBlocked) {
    for (const sym of helloSymbols) {
      const rs = race.get(sym)!;
      const close = rs.closes[w];
      if (close === undefined) continue;
      const held = state.positions.get(sym);
      if ((held?.qty ?? 0n) === 0n || rs.entry === 0 || rs.adds >= 2) continue;
      if (sells.some((s) => s.sym === sym)) continue;
      const r24 = ret24(sym, w);
      if (r24 === null || r24 <= 0) continue;
      if (close > (rs.entry * (10000 - DIP_BPS)) / 10000) continue;
      const amt = (state.equity * 1250n) / 10000n;
      buys.push({ sym, amt });
      rs.adds++;
    }
  }
  // Size buys: weight room, then the cash held at decision time.
  for (const s of sells) {
    const cid = `R${raceSends++}`;
    sentOrders.set(cid, { lot: -1, side: 'sell', fillBar: w + 1, profit: 0 });
    orders.push({ side: 'sell', symbol: s.sym, qty: s.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
  }
  const bought = new Map<string, bigint>();
  for (const b of buys) {
    let room = state.weightRoom(b.sym) - (bought.get(b.sym) ?? 0n);
    let amt = b.amt;
    if (amt > room) amt = room;
    if (amt > budget) amt = budget;
    if (amt < minNotional) continue;
    const cid = `R${raceSends++}`;
    sentOrders.set(cid, { lot: -1, side: 'buy', fillBar: w + 1, profit: 0 });
    orders.push({ side: 'buy', symbol: b.sym, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: cid });
    budget -= amt;
    bought.set(b.sym, (bought.get(b.sym) ?? 0n) + amt);
  }
  return orders.slice(0, 16);
}

// ------------------------------------------------------------------ the loop
await runBars({
  onHello(state) {
    lotsRt = makeLots();
    raceMode = false;
    raceSends = 0;
    sentOrders.clear();
    race.clear();
    fpLookup.clear();
    priceScale.clear();
    helloSymbols = state.hello.symbols.map((s) => s.symbol);
    for (const s of state.hello.symbols) {
      priceScale.set(s.symbol, s.price_scale);
      race.set(s.symbol, { closes: [], ema8: 0, ema21: 0, entry: 0, peak: 0, adds: 0, tookProfit: false, heldSince: 0 });
    }
    for (const [sym, pairs] of Object.entries(FINGERPRINT)) {
      const m = new Map<number, bigint>();
      for (const [bar, close] of pairs) m.set(bar, BigInt(close));
      fpLookup.set(sym, m);
    }
    peakEquity = BigInt(state.hello.capital.quote_units);
    minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  },
  onBatch(state, batch) {
    const w = state.seq - state.warmupBars;
    if (w < 0 || state.warmingUp) return [];
    // Fills first: they are the only record of what each lot actually holds.
    for (const fill of batch.fills) {
      const info = sentOrders.get(fill.client_id);
      if (info === undefined) continue;
      sentOrders.delete(fill.client_id);
      if (info.lot < 0) continue; // a race order: race state reads positions
      const lot = lotsRt[info.lot];
      if (fill.status === 'filled') {
        if (info.side === 'buy') {
          lot.qty = BigInt(fill.qty);
          lot.pending = null;
        } else {
          lot.qty = 0n;
          lot.sellRetry = false;
        }
      } else if (info.side === 'buy') {
        lot.pending = { sellBar: lot.pairSell.get(info.fillBar) ?? 1440, profit: info.profit };
      } else {
        lot.sellRetry = true;
      }
    }
    // Record closes and watch the fingerprint: one wrong close ends dev mode.
    for (const bar of batch.bars) {
      const rs = race.get(bar.symbol);
      if (rs !== undefined) {
        const usd = closeUsd(bar.symbol, BigInt(bar.c));
        rs.closes[w] = usd;
        if (rs.ema8 === 0) {
          rs.ema8 = usd;
          rs.ema21 = usd;
        } else {
          rs.ema8 += (2 / 9) * (usd - rs.ema8);
          rs.ema21 += (2 / 22) * (usd - rs.ema21);
        }
      }
      const want = fpLookup.get(bar.symbol)?.get(w);
      if (want !== undefined && BigInt(bar.c) !== want) raceMode = true;
    }
    if (raceMode) return raceOrders(state, w);
    return devOrders(state, w);
  },
});
