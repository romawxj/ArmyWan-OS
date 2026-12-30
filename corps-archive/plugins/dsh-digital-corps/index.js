/**
 * 军团插件入口：@local/dsh-digital-corps
 *
 * 本包承担两件事：
 *
 *  1. **预设**（package.json → dsh.bundle.patch → cordis.patch.yml）：
 *     把 18 个 agent preset 插进宿主——管家 ai-steward、数字员工 digital-worker、
 *     以及 dc-01..dc-17 共 16 个岗位。每个 preset 的插件行包成独立作用域
 *     （cordis:group + isolate:true），与官方 @deepseek-ai/dsh-agent-preset 的写法一致。
 *     预设内容在 presets.js，由 scripts/build_presets.cjs 生成。
 *
 *  2. **派单工具**（dispatch.js）：注册 corps_list / corps_dispatch。
 *     插件行必须由 profile 的补丁层单独挂载一次（corps/patch/01-corps-rows.yml），
 *     因为 bundle 补丁层里的条目不会被实例化。
 *
 * @module @local/dsh-digital-corps
 */

export { name, inject, apply } from './dispatch.js'
export { CORPS_PRESETS, CORPS_HOME, SKILLS_DIR } from './presets.js'

/** 岗位清单：给安装脚本、文档与巡检工具用。 */
import { CORPS_PRESETS } from './presets.js'

export const CORPS_ROSTER = CORPS_PRESETS.map(p => ({
  preset: p.config.id,
  name: p.config.name,
  order: p.config.order,
  description: p.config.description,
}))
