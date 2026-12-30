#!/usr/bin/env python3
"""
数据报表自动化生成脚本

功能：
1. 读取 CSV / Excel 数据
2. 计算数值列汇总指标（计数、求和、均值、最大、最小、中位数）
3. 支持按指定维度做分组聚合（求和/均值）
4. 输出带表格 + 内嵌 SVG 柱状图的 HTML 报表

用法：
    python generate_report.py <数据文件> --out report.html [--group 分组列] [--metric 指标列]

依赖：
    pandas, openpyxl（读 Excel 时需要）
    安装：pip install pandas openpyxl
"""

import argparse
import sys
from pathlib import Path


def load_data(path: str):
    """按扩展名读取 CSV 或 Excel，返回 pandas DataFrame。"""
    try:
        import pandas as pd
    except ImportError:
        sys.exit("缺少 pandas 依赖，请先运行：pip install pandas openpyxl")

    p = Path(path)
    if not p.exists():
        sys.exit(f"文件不存在：{path}")

    if p.suffix.lower() == ".csv":
        return pd.read_csv(p)
    elif p.suffix.lower() in (".xlsx", ".xls"):
        return pd.read_excel(p)
    else:
        sys.exit(f"不支持的文件类型：{p.suffix}（仅支持 .csv / .xlsx / .xls）")


def numeric_columns(df):
    return [c for c in df.columns if str(df[c].dtype) in ("int64", "float64", "Int64", "Float64")]


def summarize(df, cols):
    rows = []
    for c in cols:
        s = df[c]
        rows.append({
            "指标列": c,
            "计数": int(s.notna().sum()),
            "缺失": int(s.isna().sum()),
            "求和": round(float(s.sum()), 2),
            "均值": round(float(s.mean()), 2),
            "中位数": round(float(s.median()), 2),
            "最大": round(float(s.max()), 2),
            "最小": round(float(s.min()), 2),
        })
    return rows


def group_summary(df, group_col, metric_col, agg="sum"):
    if group_col not in df.columns:
        sys.exit(f"分组列不存在：{group_col}（实际列：{list(df.columns)}）")
    if metric_col not in df.columns:
        sys.exit(f"指标列不存在：{metric_col}（实际列：{list(df.columns)}）")
    g = df.groupby(group_col)[metric_col].agg(["sum", "mean", "count"]).reset_index()
    g.columns = [group_col, f"{metric_col}_求和", f"{metric_col}_均值", "记录数"]
    return g


def bar_chart_svg(labels, values, title):
    """生成简单柱状图 SVG，数值归一化到 0-100。"""
    if not values:
        return "<p>无数据</p>"
    vmax = max(values) or 1
    bars = []
    h = 220
    bw = 560 / max(len(values), 1)
    for i, (lab, v) in enumerate(zip(labels, values)):
        bh = (v / vmax) * (h - 60)
        x = 20 + i * bw + 10
        y = h - 30 - bh
        bars.append(
            f'<rect x="{x:.0f}" y="{y:.0f}" width="{bw - 20:.0f}" height="{bh:.0f}" fill="#4f7cff"/>'
            f'<text x="{x:.0f}" y="{h - 10:.0f}" font-size="11" transform="rotate(-20 {x:.0f} {h - 10:.0f})">{lab}</text>'
            f'<text x="{x:.0f}" y="{y - 5:.0f}" font-size="10">{v}</text>'
        )
    return f'<svg width="680" height="{h + 20}" xmlns="http://www.w3.org/2000/svg"><text x="10" y="20" font-size="14" font-weight="bold">{title}</text>{bars}</svg>'


def to_html(summary_rows, group_rows, chart, source, group_col, metric_col):
    def table(rows):
        if not rows:
            return "<p>无数据</p>"
        cols = list(rows[0].keys())
        head = "".join(f"<th>{c}</th>" for c in cols)
        body = "".join(
            "<tr>" + "".join(f"<td>{v}</td>" for v in r.values()) + "</tr>" for r in rows
        )
        return f"<table border='1' cellspacing='0' cellpadding='6' style='border-collapse:collapse'><tr>{head}</tr>{body}</table>"

    group_html = ""
    if group_rows is not None and not group_rows.empty:
        group_html = f"<h3>分组统计（按「{group_col}」聚合「{metric_col}」）</h3>" + table(group_rows.to_dict("records"))

    return f"""<!DOCTYPE html>
<html lang="zh">
<head><meta charset="utf-8"><title>数据报表</title></head>
<body style="font-family: sans-serif; margin: 24px;">
<h1>数据自动化报表</h1>
<p>数据源：{source}　总行数：见下</p>
<h2>一、汇总指标</h2>
{table(summary_rows)}
<h2>二、可视化</h2>
{chart}
{group_html}
</body></html>"""


def main():
    ap = argparse.ArgumentParser(description="数据报表自动化生成")
    ap.add_argument("data", help="数据文件路径（.csv/.xlsx/.xls）")
    ap.add_argument("--out", default="report.html", help="输出 HTML 路径")
    ap.add_argument("--group", default=None, help="分组列名")
    ap.add_argument("--metric", default=None, help="聚合指标列名")
    args = ap.parse_args()

    df = load_data(args.data)
    print(f"读取成功，共 {len(df)} 行，{len(df.columns)} 列")
    print(f"列名：{list(df.columns)}")

    num_cols = numeric_columns(df)
    if not num_cols:
        sys.exit("未检测到数值列，无法做汇总统计")

    summary_rows = summarize(df, num_cols)

    group_rows = None
    chart = "<p>未指定分组，跳过图表</p>"
    metric_col = args.metric or (num_cols[0] if num_cols else None)
    if args.group:
        if not metric_col:
            sys.exit("指定 --group 时必须指定 --metric")
        group_rows = group_summary(df, args.group, metric_col)
        labels = group_rows[args.group].astype(str).tolist()
        values = group_rows[f"{metric_col}_求和"].round(2).tolist()
        chart = bar_chart_svg(labels, values, f"{metric_col} 按 {args.group} 求和")

    html = to_html(summary_rows, group_rows, chart, args.data, args.group, metric_col)
    Path(args.out).write_text(html, encoding="utf-8")
    print(f"报表已生成：{args.out}")


if __name__ == "__main__":
    main()
