// Token Radar's model, radar-2: one sealed snapshot in, one ranked board out.
//
// The board ranks the protocols that record no token yet. A protocol is pre-token when its
// record carries no market cap, no CoinGecko id and no symbol. The watchlist is the floor:
// every watchlist slug is ranked, and the early radar adds every other pre-token protocol
// that is not an exchange, not a versioned pool and not a wrapped, staked or bridged product
// of a token that already trades. Live-token protocols are set aside and shown with the
// market's own values, never mixed into the ranking.
//
// Implied value is a comparables model, built from the snapshot's own figures only:
//
//   comp     = the category's live-token multiple (median market-cap / TVL of the live
//              protocols in the same category), shrunk toward the whole market's median
//              multiple so a category with one or two live names cannot set the price
//              on its own, then clamped to [0.05, 1.50]
//   base     = tvl_usd x comp
//   growth   = 1 + 0.5 x clamp(change_7d, -50, 200) / 100
//   maturity = 0.7 + 0.3 x min(age_days, 1460) / 1460      (age unknown: 365 days)
//   breadth  = 1 + 0.02 x min(chains - 1, 8)
//   implied  = max(1, round(base x growth x maturity x breadth))
//
// No protocol name is ever special-cased: the same function scores every row, and the
// dashboard's Method tab prints the comparables table the run actually used, so any
// reader can check the arithmetic. A protocol's launch is a may, never a when: the
// implied value is this entry's own claim about what a token would be worth if the
// protocol's record stayed as it is.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the Method tab prints. */
export interface ModelConstants {
  prior_weight: number;
  comp_min: number;
  comp_max: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
}

export const MODEL: ModelConstants = {
  prior_weight: 4,
  comp_min: 0.05,
  comp_max: 1.5,
  growth_weight: 0.5,
  growth_floor: -50,
  growth_cap: 200,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1460,
  unknown_age_days: 365,
  breadth_per_chain: 0.02,
  breadth_max_chains: 8,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of the comparables table the Method tab prints. */
export interface CompRow {
  category: string;
  live_n: number;
  category_median: number | null;
  multiple: number;
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  radar_score: number;
  capital_usd: number;
  weekly_minutes: number;
  model: {
    comp_multiple: number;
    comp_live_n: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  radar_score: number;
  capital_usd: number;
  weekly_minutes: number;
  comp_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  watchlist: boolean;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
  multiple: number | null;
}

/** Everything the dashboard needs: the board, the live set, the comps and the model. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_median: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  comps: CompRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a sorted list of numbers; null when it holds none. */
function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name carrying a whole word wrapped, staked or staking is a product of a token that trades. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned
 *  pool and not a wrapped, staked or bridged product of a token that already trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The comparables: for every category with live-token protocols, the median market-cap /
 *  TVL of its live names, shrunk toward the market-wide median by the prior weight, then
 *  clamped. Categories with no live names take the market median outright. */
export function buildComps(snapshot: Snapshot, model: ModelConstants = MODEL): { globalMedian: number; byCategory: Map<string, CompRow>; rows: CompRow[] } {
  const liveByCategory = new Map<string, number[]>();
  const allLive: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const multiple = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(multiple) || multiple <= 0) continue;
    allLive.push(multiple);
    if (p.category !== null) {
      const list = liveByCategory.get(p.category) ?? [];
      list.push(multiple);
      liveByCategory.set(p.category, list);
    }
  }
  allLive.sort((a, b) => a - b);
  const globalMedian = median(allLive) ?? 0.2;
  const byCategory = new Map<string, CompRow>();
  const rows: CompRow[] = [];
  const categories = new Set<string>();
  for (const p of snapshot.protocols) if (p.category !== null) categories.add(p.category);
  for (const category of [...categories].sort()) {
    const live = (liveByCategory.get(category) ?? []).sort((a, b) => a - b);
    const catMedian = median(live);
    const n = live.length;
    const shrunk = catMedian === null
      ? globalMedian
      : (n * catMedian + model.prior_weight * globalMedian) / (n + model.prior_weight);
    const multiple = Math.min(model.comp_max, Math.max(model.comp_min, shrunk));
    const row: CompRow = { category, live_n: n, category_median: catMedian === null ? null : round4(catMedian), multiple: round4(multiple) };
    byCategory.set(category, row);
    rows.push(row);
  }
  rows.sort((a, b) => b.multiple - a.multiple || (a.category < b.category ? -1 : 1));
  return { globalMedian: round4(globalMedian), byCategory, rows };
}

/** The category's comparables multiple, or the market median when the category has none. */
export function compMultiple(category: string | null, comps: Map<string, CompRow>, globalMedian: number): { multiple: number; liveN: number } {
  if (category === null) return { multiple: globalMedian, liveN: 0 };
  const row = comps.get(category);
  if (row === undefined) return { multiple: globalMedian, liveN: 0 };
  return { multiple: row.multiple, liveN: row.live_n };
}

/** The four multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  comps: Map<string, CompRow>,
  globalMedian: number,
  model: ModelConstants,
): { implied: number; compMultiple: number; compLiveN: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const { multiple, liveN } = compMultiple(protocol.category, comps, globalMedian);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + model.breadth_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_chains);
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, compMultiple: multiple, compLiveN: liveN, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
export function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 300;
  if (p.tvl_usd >= 100_000_000) return 150;
  return 75;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  return 45;
}

/** The native gas token of a chain, by the name DefiLlama writes; a chain not listed here
 *  takes its own native token, named generically. */
const GAS_TOKEN: Record<string, string> = {
  Ethereum: 'ETH',
  Arbitrum: 'ETH',
  Base: 'ETH',
  Optimism: 'ETH',
  'zkSync Era': 'ETH',
  Linea: 'ETH',
  Scroll: 'ETH',
  Blast: 'ETH',
  Mode: 'ETH',
  Solana: 'SOL',
  Binance: 'BNB',
  BSC: 'BNB',
  Avalanche: 'AVAX',
  Polygon: 'POL',
  Fantom: 'FTM',
  Gnosis: 'xDAI',
  'Hyperliquid L1': 'HYPE',
  Sui: 'SUI',
  Aptos: 'APT',
  Sei: 'SEI',
  Near: 'NEAR',
  Cosmos: 'ATOM',
  Tron: 'TRX',
  Cronos: 'CRO',
  Kava: 'KAVA',
  Mantle: 'MNT',
  Berachain: 'BERA',
  Sonic: 'S',
  Story: 'IP',
};

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The gas token of the protocol's first chain. */
function gasOf(p: SnapshotProtocol): string {
  const chain = chainOf(p);
  return GAS_TOKEN[chain] ?? `the ${chain} native token`;
}

/** The category's main farming action, in the words a farmer can follow. */
function mainAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and leave the deposit earning.`;
  if (c.includes('dex') || c.includes('amm')) return `Add $${capital} of liquidity to ${name}'s deepest pool on ${chain} and keep the position in range.`;
  if (c.includes('yield aggregator') || c.includes('yield') || c.includes('leveraged farm')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL vault on ${chain} and let it compound.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge $${capital} of USDC to ${chain} through ${name} and put the bridged funds to work in its app.`;
  if (c.includes('stak') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and hold the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund ${name} with $${capital} and place one position on a market that settles after a week.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Allocate $${capital} into a ${name} vault on ${chain} and keep the shares until the epoch ends.`;
  if (c.includes('rwa') || c.includes('real world')) return `Mint $${capital} of ${name}'s yield-bearing asset on ${chain} and hold it in your wallet.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and keep it deployed.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('payment')) return `Route one $${capital} payment through ${name} on ${chain} and keep the receipt.`;
  if (c.includes('launchpad')) return `Lock $${capital} of USDC in ${name}'s staking pool on ${chain} to qualify for launches.`;
  if (c.includes('privacy')) return `Move $${capital} through ${name}'s private pool on ${chain} and keep the note.`;
  if (c.includes('chain') && c.includes('liquid')) return `Provide $${capital} of liquidity to ${name} on ${chain} and keep the position open.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and use its core feature once a week.`;
}

/** The category's second, weekly action: a different touchpoint so the activity is not one deposit. */
function weeklyAction(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow a small amount against your deposit on ${name} and repay it the same week, so the loan book records you.`;
  if (c.includes('dex') || c.includes('amm')) return `Swap a small amount through ${name}'s pool on ${chain} instead of only holding liquidity.`;
  if (c.includes('yield aggregator') || c.includes('yield') || c.includes('leveraged farm')) return `Claim the vault's rewards on ${name} and restake them rather than letting them sit.`;
  if (c.includes('bridge') || c.includes('cross chain')) return `Bridge a small amount back through ${name} so the flow runs both ways.`;
  if (c.includes('stak') || c.includes('restak')) return `Top up the stake by a small amount on ${name} and claim any staking rewards on offer.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return `Close the week's position on ${name} and open one fresh small hedge.`;
  if (c.includes('prediction')) return `Place one new market position on ${name} each week, on a market you have read.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return `Rebalance between ${name}'s vaults on ${chain} when a new vault opens.`;
  if (c.includes('rwa') || c.includes('real world')) return `Check the yield that accrued on ${name} and reinvest it into the same asset.`;
  if (c.includes('stable')) return `Rebalance the stable position on ${name} when its peg or rate moves.`;
  if (c.includes('insurance')) return `Review the cover on ${name} and renew it before it lapses.`;
  if (c.includes('payment')) return `Make one more small payment through ${name} so the volume is weekly, not once.`;
  if (c.includes('launchpad')) return `Check ${name} for a new launch and complete its qualification task.`;
  if (c.includes('privacy')) return `Run one more private transfer through ${name} each week.`;
  return `Use a second feature of ${name} on ${chain} each week, such as its vote, referral or rewards page.`;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: eight steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names: the chain picks the gas token, the category picks the two
 * actions, the TVL picks the capital, the age picks the hold.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const gas = gasOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const crossChain: FarmStep = secondChain === null
    ? {
        text: `Use a second feature of ${p.name} on ${chain}, such as its governance vote, referral program or rewards page, so the activity is not one deposit.`,
        cost: 'about $2 of gas',
        time: '10 minutes',
      }
    : {
        text: `Repeat the core action on ${secondChain} with half the capital, $${Math.floor(capital / 2)}, so the farm is not tied to one chain.`,
        cost: `$${Math.floor(capital / 2)} of capital and about $3 of gas`,
        time: '15 minutes',
      };
  return [
    {
      text: `Open a fresh wallet that holds only the funds you plan to farm, keep its seed phrase offline, and fund it with a little ${gas} for gas on ${chain}.`,
      cost: 'about $5 of gas to start',
      time: '10 minutes',
    },
    {
      text: mainAction(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 300 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyAction(p, chain),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    crossChain,
    {
      text: `Join ${p.name}'s official Discord and X account from the links on its own site, and finish any quests on its points page.`,
      cost: 'nothing but the time',
      time: '15 minutes',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction hash in a farm log, and plan the unwind: withdraw in two parts so one failed transaction does not strand the position.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; comps: CompRow[]; globalMedian: number; earlySize: number } {
  const { globalMedian, byCategory, rows: comps } = buildComps(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it is ranked, whatever its record says.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol in the snapshot, not only the
  // largest few. A protocol below the floor is no worse a subject than one on it.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const earlySize = [...chosen.keys()].filter((s) => !snapshot.watchlist.includes(s)).length;

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, byCategory, globalMedian, model);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const lo = Math.min(...scored.map((s) => Math.log(Math.max(s.implied, 1))));
  const hi = Math.max(...scored.map((s) => Math.log(Math.max(s.implied, 1))));
  const board: BoardRow[] = scored.map((s, i) => {
    const score = hi === lo ? 100 : Math.round(((Math.log(Math.max(s.implied, 1)) - lo) / (hi - lo)) * 100);
    const capital = capitalFor(s.p);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      radar_score: score,
      capital_usd: capital,
      weekly_minutes: 25,
      model: {
        comp_multiple: round4(s.compMultiple),
        comp_live_n: s.compLiveN,
        growth_pct: round4(s.growthPct),
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        breadth_multiplier: round4(s.breadthMult),
        age_days: s.age,
      },
      farm_steps: farmSteps(s.p, s.age).map(stepText),
    };
  });
  return { board, comps, globalMedian, earlySize };
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
      multiple: p.mcap_usd !== null && p.tvl_usd > 0 ? round4(p.mcap_usd / p.tvl_usd) : null,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    radar_score: row.radar_score,
    capital_usd: row.capital_usd,
    weekly_minutes: row.weekly_minutes,
    comp_multiple: row.model.comp_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    watchlist: watchlist.has(row.slug),
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const { board, comps, globalMedian, earlySize } = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_median: globalMedian,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlySize,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
    comps,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
