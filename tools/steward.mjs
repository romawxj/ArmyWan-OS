#!/usr/bin/env node
import { createManualWorkOrder, DEFAULT_WORK_ORDER_ROOT } from '../packages/manual-delivery/index.mjs';

const HELP = `管家（手工发布模式）

你只需要把想做的事用一句话或一段话写下来，不需要填写任何账号信息。

  node tools/steward.mjs "我想把我们的产品卖到海外，先做一轮内容试投"

默认把工作单保存在本机 work-orders/ 目录（不提交 Git）。没有参数或加 --help
会再次显示这份帮助。工作单只记录需求和手工发布边界，不代表已经登录、上传或发布。`;

const args = process.argv.slice(2);
if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  console.log(HELP);
  process.exit(0);
}

try {
  const brief = args.join(' ').trim();
  const order = createManualWorkOrder({ brief });
  console.log(`工作单已记录：${order.work_order_id}`);
  console.log('模式：你本人手工发布；账号信息：不需要提供。');
  console.log('系统外部动作：0（没有登录、上传、发布或付费）。');
  console.log(`本机工作单：${order.files.work_order}`);
  console.log(`手工发布清单：${order.files.publish_checklist}`);
  console.log('');
  console.log('下一步：把这句话和真实产品资料一起发给管家——');
  console.log(`管家，按工作单 ${order.work_order_id} 开始干活。先给我首版可评审内容，我手工发布。`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (error?.code === 'BRIEF_REQUIRED' && DEFAULT_WORK_ORDER_ROOT) console.error(HELP);
  process.exitCode = 1;
}
