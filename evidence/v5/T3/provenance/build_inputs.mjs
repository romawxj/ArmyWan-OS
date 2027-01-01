// Builds deliverables/v5/T3/model/pricing-inputs.json from curated vendor-page quotes.
// Every numeric fact carries the exact substring from the frozen normalized snapshot and a
// regex with a named group `v` that re-extracts the number from that quote. verify.mjs
// re-checks all of this independently.
import fs from 'node:fs';
import path from 'node:path';

const root = 'E:/ArmyWan';
const srcDir = path.join(root, 'deliverables/v5/T3/model/sources');
const outFile = path.join(root, 'deliverables/v5/T3/model/pricing-inputs.json');
const texts = {};
const textOf = (id) => (texts[id] ??= fs.readFileSync(path.join(srcDir, `${id}.txt`), 'utf8'));

const DS = 'deepseek-pricing';
const ALI = 'alibaba-model-studio-pricing';
const RW = 'runway-pricing';
const EL = 'elevenlabs-pricing';
const SUNO = 'suno-pricing';
const HG = 'heygen-pricing';
const CC = 'capcut-pricing';
const GEM = 'gemini-pricing';

const Q = {
  dsIn: '1M INPUT TOKENS (CACHE MISS) OFF-PEAK $0.15 $0.66 PEAK $0.3 $1.32',
  dsOut: '1M OUTPUT TOKENS OFF-PEAK $0.6 $1.98 PEAK $1.2 $3.96',
  dsVersion: 'MODEL VERSION DeepSeek-V4.1-Flash-1214 DeepSeek-V4-Pro-0813',
  dsPeak: 'Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays.',
  dsOffpeak: 'Off-peak rates are half of the peak rates.',
  aliImg: 'qwen-image-3.5 International 1K $0.008/image $0.012/image 10 images total across input and output 2K $0.024/image',
  aliVid: 'wan3.0-video International 480P $0.05/s 30 s 720P $0.1/s 1080P $0.2/s',
  aliPrime: 'wan3.0-video-prime International 480P $0.068/s None 720P $0.14/s 1080P $0.28/s',
  aliGlobal: 'wan3.0-video Global 480P $0.041256/s None 720P $0.082513/s 1080P $0.165025/s',
  aliTts: 'qwen3-tts-flash International $0.1 No free quota China (Beijing)',
  aliAsr: 'qwen-audio-4-asr International $0.00003/second Not billed 36,000 seconds',
  aliBill: 'Wan3.0-Video Generation Billing rule: Both the input video and the output video are billed based on the seconds of video . Failed requests do not incur fees or consume the free quota.',
  rwStd: 'Standard Billed annually. Save $36/year. For curious creators trying AI video $15 $12 /month 625 credits /mo',
  rwPro: 'Pro Billed annually. Save $84/year. For creators leveling up their craft $35 $28 /month 2250 credits /mo',
  rwMax: 'Max Credits roll over 1 mo. Billed annually. Save $228/year. Best value for heavy solo usage $95 $76 /month 9500 credits /mo',
  rwGen45: 'Gen-4.5 60 credits/5s 125 videos 450 videos 1,900 videos',
  rwSeedream: 'Seedream 5.5 2K 4 credits/image 1,875 images 6,750 images 28,500 images',
  rwEleven: 'Eleven v4 1 credit/200 chars 1,500,000 characters 5,400,000 characters 22,800,000 characters',
  rwTopup: 'The minimum purchase is 1,000 credits.',
  rwRoll: 'On the Max plan, up to one month of unused credits rolls over to the following month.',
  elStarter: 'Starter Billed monthly $1 first month Then $6 per month',
  elCreator: 'Creator Popular Billed monthly $11 first month Then $22 per month',
  elPro: 'Pro Billed monthly $99 /mo',
  sunoPro: 'Pro Most Popular Unlock our best models, song downloads and commercial use rights. $10 $8 / month Billed $96/year Get Pro',
  sunoCredits: '2,500 song credits per month',
  hgCreator: 'Creator $29 / mo For publishing video',
  hgPro: 'Pro Most Popular $49 / mo For high volume, best quality creations Get started , Pro 1,000 credits',
  ccPro: 'Pro SGD 23.48 /month',
  ccUltra: 'Ultra SGD 100.98 /month',
  gemIn25: '$0.75 through December 31, 2026. $1.50 starting January 1, 2027.',
  gemOut25: '$3.75 through December 31, 2026. $7.50 starting January 1, 2027.',
};

const facts = [];
const F = (id, label, value, unit, kind, source_id, quote, regex) =>
  facts.push({ id, label, value, unit, kind, source_id, quote, regex });

// ---- DeepSeek (core: LLM text) ----
F('DS.IN.PEAK', 'deepseek-flash / 1M input tokens, cache miss, peak', 0.30, 'USD_per_1M_tokens', 'unit_price', DS, Q.dsIn, 'PEAK \\$(?<v>0\\.3)\\b');
F('DS.IN.OFF', 'deepseek-flash / 1M input tokens, cache miss, off-peak', 0.15, 'USD_per_1M_tokens', 'unit_price', DS, Q.dsIn, 'OFF-PEAK \\$(?<v>0\\.15)\\b');
F('DS.OUT.PEAK', 'deepseek-flash / 1M output tokens, peak', 1.20, 'USD_per_1M_tokens', 'unit_price', DS, Q.dsOut, 'PEAK \\$(?<v>1\\.2)\\b');
F('DS.OUT.OFF', 'deepseek-flash / 1M output tokens, off-peak', 0.60, 'USD_per_1M_tokens', 'unit_price', DS, Q.dsOut, 'OFF-PEAK \\$(?<v>0\\.6)\\b');

// ---- Alibaba Cloud Model Studio (core: image / video / TTS / ASR), Singapore "International" scope ----
F('ALI.IMG.1K', 'qwen-image-3.5 1K output image (International)', 0.012, 'USD_per_image', 'unit_price', ALI, Q.aliImg, '1K \\$0\\.008/image \\$(?<v>0\\.012)/image');
F('ALI.IMG.2K', 'qwen-image-3.5 2K output image (International)', 0.024, 'USD_per_image', 'unit_price', ALI, Q.aliImg, '2K \\$(?<v>0\\.024)/image');
F('ALI.VIDEO.480', 'wan3.0-video 480P output (International)', 0.05, 'USD_per_second', 'unit_price', ALI, Q.aliVid, '480P \\$(?<v>0\\.05)/s');
F('ALI.VIDEO.720', 'wan3.0-video 720P output (International)', 0.10, 'USD_per_second', 'unit_price', ALI, Q.aliVid, '720P \\$(?<v>0\\.1)/s');
F('ALI.VIDEO.1080', 'wan3.0-video 1080P output (International)', 0.20, 'USD_per_second', 'unit_price', ALI, Q.aliVid, '1080P \\$(?<v>0\\.2)/s');
F('ALI.PRIME.720', 'wan3.0-video-prime 720P output (International)', 0.14, 'USD_per_second', 'unit_price', ALI, Q.aliPrime, '720P \\$(?<v>0\\.14)/s');
F('ALI.PRIME.1080', 'wan3.0-video-prime 1080P output (International)', 0.28, 'USD_per_second', 'unit_price', ALI, Q.aliPrime, '1080P \\$(?<v>0\\.28)/s');
F('ALI.VIDEO.GLOBAL.720', 'wan3.0-video 720P output, "Global" deployment scope (procurement option, not base)', 0.082513, 'USD_per_second', 'unit_price', ALI, Q.aliGlobal, '720P \\$(?<v>0\\.082513)/s');
F('ALI.TTS', 'qwen3-tts-flash input text, per 10,000 characters (International)', 0.10, 'USD_per_10k_chars', 'unit_price', ALI, Q.aliTts, 'qwen3-tts-flash International \\$(?<v>0\\.1) No free quota');
F('ALI.ASR', 'qwen-audio-4-asr input audio, per second (International)', 0.00003, 'USD_per_second', 'unit_price', ALI, Q.aliAsr, 'qwen-audio-4-asr International \\$(?<v>0\\.00003)/second');

// ---- Runway (core: subscription plan alternative) ----
F('RW.STD.MONTHLY', 'Runway Standard, monthly billing', 15, 'USD_per_month', 'plan_price', RW, Q.rwStd, '\\$(?<v>15) \\$12 /month 625 credits /mo');
F('RW.STD.ANNUAL', 'Runway Standard, annual billing, effective per month', 12, 'USD_per_month', 'plan_price', RW, Q.rwStd, '\\$15 \\$(?<v>12) /month 625 credits /mo');
F('RW.STD.CREDITS', 'Runway Standard credits per month', 625, 'credits_per_month', 'plan_term', RW, Q.rwStd, '\\$12 /month (?<v>625) credits /mo');
F('RW.PRO.MONTHLY', 'Runway Pro, monthly billing', 35, 'USD_per_month', 'plan_price', RW, Q.rwPro, '\\$(?<v>35) \\$28 /month 2250 credits /mo');
F('RW.PRO.ANNUAL', 'Runway Pro, annual billing, effective per month', 28, 'USD_per_month', 'plan_price', RW, Q.rwPro, '\\$35 \\$(?<v>28) /month 2250 credits /mo');
F('RW.PRO.CREDITS', 'Runway Pro credits per month', 2250, 'credits_per_month', 'plan_term', RW, Q.rwPro, '\\$28 /month (?<v>2250) credits /mo');
F('RW.MAX.MONTHLY', 'Runway Max, monthly billing', 95, 'USD_per_month', 'plan_price', RW, Q.rwMax, '\\$(?<v>95) \\$76 /month 9500 credits /mo');
F('RW.MAX.ANNUAL', 'Runway Max, annual billing, effective per month', 76, 'USD_per_month', 'plan_price', RW, Q.rwMax, '\\$95 \\$(?<v>76) /month 9500 credits /mo');
F('RW.MAX.CREDITS', 'Runway Max credits per month', 9500, 'credits_per_month', 'plan_term', RW, Q.rwMax, '\\$76 /month (?<v>9500) credits /mo');
F('RW.GEN45.CREDITS', 'Runway Gen-4.5, credits per 5-second generation', 60, 'credits_per_generation', 'model_credit_rate', RW, Q.rwGen45, 'Gen-4\\.5 (?<v>60) credits/5s');
F('RW.SEEDREAM.CREDITS', 'Runway Seedream 5.5 2K, credits per image', 4, 'credits_per_image', 'model_credit_rate', RW, Q.rwSeedream, 'Seedream 5\\.5 2K (?<v>4) credits/image');
F('RW.ELEVEN.CREDITS', 'Runway Eleven v4, credits per 200 characters', 1, 'credits_per_200_chars', 'model_credit_rate', RW, Q.rwEleven, 'Eleven v4 (?<v>1) credit/200 chars');
F('RW.TOPUP.MIN', 'Runway top-up minimum purchase (top-up unit price not published)', 1000, 'credits', 'plan_term', RW, Q.rwTopup, 'minimum purchase is (?<v>1,000) credits');

// ---- Supporting market snapshot (not in base budget) ----
F('EL.STARTER.MONTHLY', 'ElevenLabs Starter monthly (regular price after $1 first month)', 6, 'USD_per_month', 'market_benchmark', EL, Q.elStarter, 'Then \\$(?<v>6) per month');
F('EL.CREATOR.MONTHLY', 'ElevenLabs Creator monthly (regular price after $11 first month)', 22, 'USD_per_month', 'market_benchmark', EL, Q.elCreator, 'Then \\$(?<v>22) per month');
F('EL.PRO.MONTHLY', 'ElevenLabs Pro monthly', 99, 'USD_per_month', 'market_benchmark', EL, Q.elPro, 'Pro Billed monthly \\$(?<v>99) /mo');
F('SUNO.PRO.MONTHLY', 'Suno Pro monthly', 10, 'USD_per_month', 'market_benchmark', SUNO, Q.sunoPro, '\\$(?<v>10) \\$8 / month Billed \\$96/year');
F('SUNO.PRO.ANNUAL', 'Suno Pro annual billing, effective per month', 8, 'USD_per_month', 'market_benchmark', SUNO, Q.sunoPro, '\\$10 \\$(?<v>8) / month Billed \\$96/year');
F('SUNO.PRO.CREDITS', 'Suno Pro song credits per month', 2500, 'credits_per_month', 'market_benchmark', SUNO, Q.sunoCredits, '(?<v>2,500) song credits per month');
F('HG.CREATOR.MONTHLY', 'HeyGen Creator monthly', 29, 'USD_per_month', 'market_benchmark', HG, Q.hgCreator, 'Creator \\$(?<v>29) / mo');
F('HG.PRO.MONTHLY', 'HeyGen Pro monthly', 49, 'USD_per_month', 'market_benchmark', HG, Q.hgPro, 'Pro Most Popular \\$(?<v>49) / mo');
F('HG.PRO.CREDITS', 'HeyGen Pro credits per month', 1000, 'credits_per_month', 'market_benchmark', HG, Q.hgPro, 'Pro (?<v>1,000) credits');
F('CC.PRO.SGD', 'CapCut Pro monthly, page displays SGD', 23.48, 'SGD_per_month', 'market_benchmark', CC, Q.ccPro, 'Pro SGD (?<v>23\\.48) /month');
F('CC.ULTRA.SGD', 'CapCut Ultra monthly, page displays SGD', 100.98, 'SGD_per_month', 'market_benchmark', CC, Q.ccUltra, 'Ultra SGD (?<v>100\\.98) /month');
F('GEM.IN.2026', 'Gemini 3.8 Flash input per 1M tokens, through 2026-12-31', 0.75, 'USD_per_1M_tokens', 'price_change', GEM, Q.gemIn25, '\\$(?<v>0\\.75) through December 31, 2026');
F('GEM.IN.2027', 'Gemini 3.8 Flash input per 1M tokens, from 2027-01-01', 1.50, 'USD_per_1M_tokens', 'price_change', GEM, Q.gemIn25, '\\$(?<v>1\\.50) starting January 1, 2027');
F('GEM.OUT.2026', 'Gemini 3.8 Flash output per 1M tokens, through 2026-12-31', 3.75, 'USD_per_1M_tokens', 'price_change', GEM, Q.gemOut25, '\\$(?<v>3\\.75) through December 31, 2026');
F('GEM.OUT.2027', 'Gemini 3.8 Flash output per 1M tokens, from 2027-01-01', 7.50, 'USD_per_1M_tokens', 'price_change', GEM, Q.gemOut25, '\\$(?<v>7\\.50) starting January 1, 2027');

// ---- Rules / explanatory quotes (no numeric value; checked for verbatim presence) ----
const rules = [
  { id: 'R.DS.OFFPEAK', source_id: DS, quote: Q.dsOffpeak, statement: 'Off-peak rates are half of peak rates.' },
  { id: 'R.DS.PEAK', source_id: DS, quote: Q.dsPeak, statement: 'Peak hours are 01:00-04:00 and 06:00-10:00 UTC on weekdays (excl. Chinese public holidays); all other hours are off-peak.' },
  { id: 'R.WAN.BILLING', source_id: ALI, quote: Q.aliBill, statement: 'Wan3.0 output video is billed by successfully generated seconds; failed requests incur no fee and do not consume quota.' },
  { id: 'R.RW.ROLLOVER', source_id: RW, quote: Q.rwRoll, statement: 'Only Runway Max rolls unused credits over for up to one month.' },
  { id: 'R.DS.MODEL', source_id: DS, quote: Q.dsVersion, statement: 'The deepseek-flash model name is served by the model version DeepSeek-V4.1-Flash-1214 (deepseek-v4-pro is DeepSeek-V4-Pro-0813).' },
];

// ---- Consistency checks while building ----
const errors = [];
const factById = new Map();
for (const f of facts) {
  if (factById.has(f.id)) errors.push(`duplicate fact id ${f.id}`);
  factById.set(f.id, f);
  const text = textOf(f.source_id);
  const occ = text.split(f.quote).length - 1;
  if (occ < 1) errors.push(`quote not found for ${f.id} in ${f.source_id}`);
  const re = new RegExp(f.regex, 'g');
  const ms = [...f.quote.matchAll(re)];
  if (ms.length !== 1) errors.push(`regex matches ${ms.length} times in quote for ${f.id}: ${f.regex}`);
  else {
    const got = Number(ms[0].groups.v.replace(/,/g, ''));
    if (got !== f.value) errors.push(`regex value ${got} != declared ${f.value} for ${f.id}`);
  }
}
for (const r of rules) {
  const text = textOf(r.source_id);
  const occ = text.split(r.quote).length - 1;
  if (occ < 1) errors.push(`rule quote not found for ${r.id}`);
  r.quote_occurrences = occ;
}
if (errors.length) {
  console.error('BUILD ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}

const out = {
  schema: 'armywan.t3.pricing-inputs.v1',
  currency: 'USD unless unit says SGD',
  region_scope: 'Alibaba Cloud Model Studio "International" (Singapore) scope for core model; DeepSeek global USD list; Runway USD list.',
  built_from: 'deliverables/v5/T3/model/sources/*.txt (frozen snapshots; hashes in sources.json)',
  extraction_rule: 'Each fact.quote must occur verbatim in the normalized snapshot text. fact.regex (named group `v`) is applied to the quote; Number(v.replace(/,/g, "")) must equal fact.value exactly.',
  exclusions: [
    'one-off/new-customer free quotas (e.g. Alibaba 30 s wan3.0-video free quota, 10 free images, qwen3-tts-flash none)',
    'first-month / limited-time promotions (e.g. ElevenLabs $1 first month, Runway no promo used)',
    'taxes, payment/FX fees, enterprise/custom pricing, annual-prepay time value of money',
    'Alibaba "Global"/China/other regional price rows are NOT used in the base route (only the 720P Global row is kept as a procurement sensitivity)',
  ],
  facts,
  rules,
  count: { facts: facts.length, rules: rules.length },
};
fs.writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
console.log(`OK wrote ${facts.length} facts + ${rules.length} rules -> ${outFile}`);
for (const f of facts) console.log(f.id.padEnd(24), String(f.value).padStart(9), f.unit);
