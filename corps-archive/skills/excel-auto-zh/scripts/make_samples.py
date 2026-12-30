#!/usr/bin/env python3
"""make_samples.py — 一键生成 3 套二手车业务样例报表
=====================================================
付费版独占内容：把 templates/ 下的报表模板（销售月报 / 库存车龄分析 /
成本利润核算）批量渲染成可直接用 Excel 或 WPS 打开的 .xlsx 成品，
用于快速了解本技能的输出效果，也可作为你自己报表的起点。

用法：
    python3 make_samples.py --output-dir ./样例输出

依赖：pip install openpyxl（与 create_report.py 相同）
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATES = HERE.parent / "templates"

# 模板文件 → 输出文件名
SAMPLES = {
    "销售月报.spec.json": "二手车销售月报.xlsx",
    "库存车龄分析.spec.json": "库存车龄与资金占用分析.xlsx",
    "成本利润核算.spec.json": "单车成本利润核算表.xlsx",
}


def main() -> int:
    ap = argparse.ArgumentParser(
        description="一键生成 3 套二手车业务样例报表（销售月报 / 库存车龄 / 成本利润）")
    ap.add_argument("--output-dir", default="样例输出",
                    help="输出目录，默认 ./样例输出")
    ap.add_argument("--engine", default=None,
                    help="create_report.py 路径，默认取同目录下的脚本")
    a = ap.parse_args()

    out_dir = Path(a.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    engine = Path(a.engine) if a.engine else (HERE / "create_report.py")
    if not engine.exists():
        print(f"[X] 找不到报表引擎：{engine}", file=sys.stderr)
        return 2
    if not TEMPLATES.exists():
        print(f"[X] 找不到模板目录：{TEMPLATES}", file=sys.stderr)
        return 2

    ok = 0
    for spec_name, out_name in SAMPLES.items():
        spec = TEMPLATES / spec_name
        if not spec.exists():
            print(f"[!] 跳过（缺模板）：{spec}")
            continue
        cmd = [sys.executable, str(engine), "from-json", str(spec),
               "--output", str(out_dir / out_name)]
        r = subprocess.run(cmd, capture_output=True, text=True)
        sys.stdout.write(r.stdout)
        if r.returncode != 0:
            sys.stderr.write(r.stderr)
        else:
            ok += 1

    print(f"\n[OK] 完成：{ok}/{len(SAMPLES)} 份样例已生成到 {out_dir.resolve()}")
    print("     双击打开即可查看三色规则（蓝色=可改输入 / 黑色=公式 / 绿色=跨表引用）。")
    return 0 if ok == len(SAMPLES) else 1


if __name__ == "__main__":
    sys.exit(main())
