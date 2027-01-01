import fs from 'node:fs';
const src = await import('file:///E:/dsh-workspace/v5-audit/old-digital-corps/corps-archive/plugins/dsh-digital-corps/presets.js');
const p = src.CORPS_PRESETS.find(x => x.config.id === 'dc-16-01');
for (const pl of p.config.plugins) {
  if (pl.name === 'cordis:group') {
    for (const q of pl.config) {
      if (['@deepseek-ai/dsh-persona', '@deepseek-ai/dsh-agent-instructions', '@deepseek-ai/dsh-mcp-client', '@deepseek-ai/dsh-skill-filesystem', '@deepseek-ai/dsh-tool-skill'].includes(q.name)) {
        console.log('==', q.id, q.name, 'keys', Object.keys(q.config || {}));
        const s = JSON.stringify(q.config || {});
        console.log(s.slice(0, 3000));
        console.log('...len', s.length);
      }
    }
  } else console.log('TOP', pl.id, pl.name, JSON.stringify(pl.config || {}).slice(0, 600));
}
