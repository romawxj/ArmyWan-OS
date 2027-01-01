// Build 35-row persona-vs-mounted-tools matrix from old source presets.js.
import fs from 'node:fs';
import crypto from 'node:crypto';
const SRC = 'E:/dsh-workspace/v5-audit/old-digital-corps/corps-archive/plugins/dsh-digital-corps/presets.js';
const src = await import('file:///' + SRC);
function flatten(arr, out = []) { for (const pl of arr || []) { if (pl && (pl.group || pl.name === 'cordis:group')) flatten(pl.config, out); else out.push(pl); } return out; }
function strings(v, out = []) { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) for (const x of v) strings(x, out); else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out); return out; }
const rows = [];
for (const p of src.CORPS_PRESETS) {
  const c = p.config;
  const flat = flatten(c.plugins);
  const names = flat.map(x => x.name);
  const has = (n) => names.includes(n);
  const texts = strings(flat.filter(x => x.name !== '@deepseek-ai/dsh-persona' || true).map(x => ({ persona: x.name === '@deepseek-ai/dsh-persona' ? x.config : undefined, other: x.name === '@deepseek-ai/dsh-persona' ? undefined : x.config })));
  const allText = strings(flat.map(x => x.config)).join('\n');
  const personaText = flat.filter(x => x.name === '@deepseek-ai/dsh-persona').map(x => x.config?.prefix || '').join('\n');
  const corps = [...new Set((allText.match(/corps_[a-z_]+/g) || []))];
  const skillPaths = [...new Set((allText.match(/org\/skills\/([A-Za-z0-9_.-]+)/g) || []).map(s => s.split('/').pop()))];
  const knowledgePaths = [...new Set((allText.match(/org\/knowledge\/(?:[^\s`"'）)，。;]+)/g) || []))];
  const unmountedCorps = corps.filter(x => !has('@local/dsh-digital-corps'));
  const skillDirs = flat.filter(x => /dsh-skill-filesystem/.test(x.name)).map(x => ({ provider: x.config?.providerName || null, custom: x.config?.customSkillDirs || null, bundled: !!x.config?.bundledSkillDir }));
  const mcp = flat.filter(x => x.name === '@deepseek-ai/dsh-mcp-client').map(x => ({ id: x.id, serverName: x.config?.serverName, transport: x.config?.transport }));
  const modelCfg = flat.filter(x => /model|llm|provider/i.test(x.name)).map(x => x.name);
  rows.push({
    presetId: p.id, id: c.id, name: c.name, order: c.order,
    pluginCount: flat.length,
    mounts: { digitalCorps: has('@local/dsh-digital-corps'), bash: has('@deepseek-ai/dsh-tool-bash'), pwsh: has('@deepseek-ai/dsh-tool-pwsh'), web: has('@deepseek-ai/dsh-tool-web'), mcpClient: has('@deepseek-ai/dsh-mcp-client'), fsWrite: has('@deepseek-ai/dsh-tool-fs'), fsSearch: has('@deepseek-ai/dsh-tool-fs-search'), skill: has('@deepseek-ai/dsh-tool-skill'), askUser: has('@deepseek-ai/dsh-tool-ask-user'), present: has('@deepseek-ai/dsh-tool-present'), compaction: has('@deepseek-ai/dsh-compaction-basic') },
    skillDirs, mcpServers: mcp,
    personaChars: personaText.length,
    claims: { corpsTools: corps, unmountedCorps, skillPaths, skillPathCount: (allText.match(/org\/skills\//g) || []).length, knowledgePathCount: (allText.match(/org\/knowledge\//g) || []).length, knowledgeFilesUnique: knowledgePaths.length, qwenStopCount: (personaText.match(/停用|权益确认/g) || []).length, jianyingMention: (personaText.match(/剪映|jianying/gi) || []).length },
    modelConfigPlugins: modelCfg,
  });
}
const agg = {
  presets: rows.length,
  withDigitalCorps: rows.filter(r => r.mounts.digitalCorps).map(r => r.id),
  withMcpClient: rows.filter(r => r.mounts.mcpClient).map(r => r.id),
  withBash: rows.filter(r => r.mounts.bash).map(r => r.id),
  withWeb: rows.filter(r => r.mounts.web).map(r => r.id),
  withAnyUnmountedCorpsClaim: rows.filter(r => r.claims.unmountedCorps.length > 0).map(r => ({ id: r.id, tools: r.claims.unmountedCorps })),
  withSkillPathClaims: rows.filter(r => r.claims.skillPaths.length > 0).map(r => r.id),
  withKnowledgePathClaims: rows.filter(r => r.claims.knowledgePathCount > 0).map(r => r.id),
  qwenStopTotal: rows.reduce((n, r) => n + r.claims.qwenStopCount, 0),
  noModelBindingPlugin: rows.filter(r => r.modelConfigPlugins.length === 0).length,
  skillDirVariants: [...new Set(rows.flatMap(r => r.skillDirs.map(d => JSON.stringify(d))))],
};
console.log(JSON.stringify(agg, null, 1).slice(0, 8000));
fs.writeFileSync('E:/ArmyWan/evidence/v5/audit/persona-tools-matrix.json', JSON.stringify({ source: 'e6cb164:corps-archive/plugins/dsh-digital-corps/presets.js', sha256: crypto.createHash('sha256').update(fs.readFileSync(SRC)).digest('hex'), aggregate: agg, rows }, null, 2));
