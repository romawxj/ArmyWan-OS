/**
 * GG-12：交付物机械巡检的唯一实现。
 * CLI（org/check-deliverable.mjs）与 corps_deliver 交付闸共用这份规则；
 * 只检查文本交付物，不是 DC-12 独立验收的替代品。
 */
export const DELIVERABLE_BANNED = ['赋能', '闭环', '抓手', '生态化反', '希望对您有帮助'];
export const DELIVERABLE_LEDGER_COLS = 11;

// 仅对可以按 UTF-8 文本检查“自证清单/禁用词”的交付物强制机械巡检。
// 视频、音频、图片、Office/PDF 等二进制产物仍须核实物与 SHA-256，但不冒充文本巡检。
export const DELIVERABLE_TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.mdown', '.txt', '.text', '.rst', '.adoc',
  '.html', '.htm', '.xml', '.svg', '.csv', '.tsv', '.json', '.yaml', '.yml',
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.scss', '.py', '.sql',
  '.srt', '.vtt', '.log',
]);

/** 返回现有 check-deliverable 的三项机械检查结果；台账按 v3 的 11 列形状检查。 */
export function inspectDeliverableText(text, ledgerText) {
  const failures = [];
  if (!text.includes('自证清单')) {
    failures.push('缺「自证清单」：首屏须写 3 行「我验证了哪 3 条 + 证据（文件 + 段落）」');
  }
  for (const word of DELIVERABLE_BANNED) {
    if (text.includes(word)) failures.push(`禁用词：${word}`);
  }
  const rows = String(ledgerText || '').split(/\r?\n/).filter((line) => /^\|\s*(编号|`RQ-)/.test(line));
  const bad = rows.filter((line) => line.split('|').length - 2 !== DELIVERABLE_LEDGER_COLS);
  if (bad.length) {
    failures.push(`台账 ${rows.length} 行中有 ${bad.length} 行不是 ${DELIVERABLE_LEDGER_COLS} 列`);
  }
  return { failures, rows: rows.length, cols: DELIVERABLE_LEDGER_COLS };
}
