#!/usr/bin/env node
/**
 * 把知识门禁校验器同步到可发布的插件包内。
 *
 * 唯一源：org/tools/check-knowledge-entry.mjs
 * 发布副本：corps/plugin/check-knowledge-entry.mjs（knowledge.js 使用）
 *
 *   node scripts/sync-knowledge-checker.cjs          # 源变更时同步
 *   node scripts/sync-knowledge-checker.cjs --check  # 只检查是否漂移，漂移时退出 1
 */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const pluginDir = path.resolve(__dirname, '..')
const source = path.resolve(pluginDir, '..', '..', 'org', 'tools', 'check-knowledge-entry.mjs')
const vendored = path.join(pluginDir, 'check-knowledge-entry.mjs')
const checkOnly = process.argv.includes('--check')
const digest = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const want = digest(source)
const have = fs.existsSync(vendored) ? digest(vendored) : '(missing)'
if (want === have) {
  console.log(`OK knowledge checker in sync: ${want}`)
  process.exit(0)
}
if (checkOnly) {
  console.error(`DRIFT knowledge checker: source=${want}, plugin=${have}`)
  console.error('run: node scripts/sync-knowledge-checker.cjs')
  process.exit(1)
}
fs.copyFileSync(source, vendored)
console.log(`SYNC knowledge checker: ${have} -> ${want}`)
