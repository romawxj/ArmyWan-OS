import fs from 'node:fs';
import path from 'node:path';
const dir = 'E:/ArmyWan/deliverables/v5/T3/model/sources';
const T = (id) => fs.readFileSync(path.join(dir, `${id}.txt`), 'utf8');
const cands = [
  ['deepseek-pricing', '1M INPUT TOKENS (CACHE MISS) OFF-PEAK $0.15 $0.66 PEAK $0.3 $1.32'],
  ['deepseek-pricing', '1M OUTPUT TOKENS OFF-PEAK $0.6 $1.98 PEAK $1.2 $3.96'],
  ['deepseek-pricing', 'Off-peak rates are half of the peak rates.'],
  ['deepseek-pricing', 'MODEL VERSION DeepSeek-V4.1-Flash-1214 DeepSeek-V4-Pro-0813'],
  ['alibaba-model-studio-pricing', 'qwen-image-3.5 International 1K $0.008/image $0.012/image 10 images total across input and output 2K $0.024/image'],
  ['alibaba-model-studio-pricing', 'wan3.0-video International 480P $0.05/s 30 s 720P $0.1/s 1080P $0.2/s'],
  ['alibaba-model-studio-pricing', 'wan3.0-video-prime International 480P $0.068/s None 720P $0.14/s 1080P $0.28/s'],
  ['alibaba-model-studio-pricing', 'wan3.0-video Global 480P $0.041256/s None 720P $0.082513/s 1080P $0.165025/s'],
  ['alibaba-model-studio-pricing', 'qwen3-tts-flash International $0.1 No free quota China (Beijing)'],
  ['alibaba-model-studio-pricing', 'qwen-audio-4-asr International $0.00003/second Not billed 36,000 seconds'],
  ['alibaba-model-studio-pricing', 'Wan3.0-Video Generation Billing rule: Both the input video and the output video are billed based on the seconds of video .'],
  ['alibaba-model-studio-pricing', 'Failed requests do not incur fees or consume the free quota.'],
  ['runway-pricing', 'Standard Billed annually. Save $36/year. For curious creators trying AI video $15 $12 /month 625 credits /mo'],
  ['runway-pricing', 'Pro Billed annually. Save $84/year. For creators leveling up their craft $35 $28 /month 2250 credits /mo'],
  ['runway-pricing', 'Max Credits roll over 1 mo. Billed annually. Save $228/year. Best value for heavy solo usage $95 $76 /month 9500 credits /mo'],
  ['runway-pricing', 'Gen-4.5 60 credits/5s 125 videos 450 videos 1,900 videos'],
  ['runway-pricing', 'Seedream 5.5 2K 4 credits/image 1,875 images 6,750 images 28,500 images'],
  ['runway-pricing', 'Eleven v4 1 credit/200 chars 1,500,000 characters 5,400,000 characters 22,800,000 characters'],
  ['runway-pricing', 'The minimum purchase is 1,000 credits.'],
  ['runway-pricing', 'On the Max plan, up to one month of unused credits rolls over to the following month.'],
  ['elevenlabs-pricing', 'Starter Billed monthly $1 first month Then $6 per month'],
  ['elevenlabs-pricing', 'Creator Popular Billed monthly $11 first month Then $22 per month'],
  ['elevenlabs-pricing', 'Pro Billed monthly $99 /mo'],
  ['suno-pricing', 'Pro Most Popular Unlock our best models, song downloads and commercial use rights. $10 $8 / month Billed $96/year Get Pro'],
  ['suno-pricing', '2,500 song credits per month'],
  ['heygen-pricing', 'Creator $29 / mo For publishing video'],
  ['heygen-pricing', 'Pro $49 / mo'],
  ['capcut-pricing', 'Pro SGD 23.48 /month'],
  ['capcut-pricing', 'Ultra SGD 100.98 /month'],
  ['gemini-pricing', '$0.75 through December 31, 2026. $1.50 starting January 1, 2027.'],
  ['gemini-pricing', '$3.75 through December 31, 2026. $7.50 starting January 1, 2027.'],
];
const cache = new Map();
for (const [id, q] of cands) {
  const t = cache.get(id) ?? T(id);
  cache.set(id, t);
  const i = t.indexOf(q);
  console.log(i >= 0 ? 'OK  ' : 'MISS', id.padEnd(34), JSON.stringify(q.slice(0, 92)));
  if (i < 0) {
    // try a simpler anchor: first 40 chars
    const a = t.indexOf(q.slice(0, 40));
    console.log('      anchor first40 @', a, a >= 0 ? JSON.stringify(t.slice(a, a + 200)) : '');
  }
}
