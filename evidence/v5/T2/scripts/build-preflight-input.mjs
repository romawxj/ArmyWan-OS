// Build compliance-preflight input variants from the single source of truth (post.json).
// Usage: node evidence/v5/T2/scripts/build-preflight-input.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const ROOT = 'E:/ArmyWan';
const post = JSON.parse(await readFile(path.join(ROOT, 'deliverables/v5/T2/copy/post.json'), 'utf8'));
const outDir = path.join(ROOT, 'evidence/v5/T2/compliance');
await mkdir(outDir, { recursive: true });

const baseContent = {
  title: post.title,
  script: [...post.script],
  subtitles: [...post.subtitles],
  cover_copy: post.cover_copy,
  caption: post.caption,
};

const variants = {
  // Main run: state of the illustrative, non-commercial, AI-labelled draft.
  'input-main.json': {
    platform: post.platform,
    content: baseContent,
    state: { ...post.declared_state },
  },
  // Sensitivity A: if this were a real commercial 种草 post with no ad label.
  'input-sensitivity-commercial-no-adlabel.json': {
    platform: post.platform,
    content: baseContent,
    state: { ai_generated: true, ai_label_declared: true, commercial: true, ad_label_present: false },
  },
  // Sensitivity B: real commercial post WITH ad label (adds 广告 to caption for the check only).
  'input-sensitivity-commercial-adlabel.json': {
    platform: post.platform,
    content: { ...baseContent, caption: `${post.caption}（广告）` },
    state: { ai_generated: true, ai_label_declared: true, commercial: true, ad_label_present: true },
  },
  // Negative control: deliberately non-compliant text, NEVER part of the post. Proves the gate can BLOCK.
  'input-negative-control.json': {
    platform: post.platform,
    content: {
      title: '三天改善睡眠｜全网第一助眠神器',
      script: [
        '这款枕头能治疗失眠，助眠效果最佳，一次见效。',
        '睡不着就买它，改善睡眠质量，缓解焦虑。',
      ],
      subtitles: ['全网第一｜治疗失眠｜一次见效'],
      cover_copy: '全网第一助眠神器 治疗失眠',
      caption: '无效退款，无副作用。',
    },
    state: { ai_generated: true, ai_label_declared: false, commercial: true, ad_label_present: false },
  },
};

for (const [name, payload] of Object.entries(variants)) {
  await writeFile(path.join(outDir, name), JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log('wrote', name);
}
