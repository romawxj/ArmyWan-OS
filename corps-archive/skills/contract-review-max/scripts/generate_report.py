# -*- coding: utf-8 -*-
"""
合同审查报告 Word 生成脚本
根据审查报告 JSON 数据，生成排版规范的 .docx 文档，供用户下载。

排版规范（硬约束）：
- 大标题：黑体四号（14磅），居中
- 一级标题：黑体五号（10.5磅），左空两个汉字（首行缩进21磅），行间距1.2倍
- 正文内容：宋体五号（10.5磅），所有自然段左空两个汉字（首行缩进21磅），行间距1.1倍
- 表格：带表序+表题（如"表1  合同问题与修改清单"），表序表题置于表格上方居中；表格内文字宋体五号，行间距1倍

用法：
    python scripts/generate_report.py --report 报告数据.json --output 合同审查报告.docx
    python scripts/generate_report.py --template            # 输出 JSON 数据模板

依赖：python-docx（未安装时请先运行 pip install python-docx）
"""
import argparse
import datetime
import json
import os
import sys

try:
    from docx import Document
    from docx.shared import Pt
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.oxml.ns import qn
except ImportError:
    print("缺少依赖：python-docx，请先执行：pip install python-docx")
    sys.exit(1)

FONT_HEITI = "黑体"   # SimHei
FONT_SONGTI = "宋体"  # SimSun

# 字号（磅）
SIZE_TITLE = 14    # 四号：大标题
SIZE_H1 = 10.5     # 五号：一级标题
SIZE_BODY = 10.5   # 五号：正文
SIZE_TABLE = 10.5  # 五号：表格内容

# 行间距（倍数）
LINE_TITLE = 1.2   # 大标题
LINE_H1 = 1.2      # 一级标题
LINE_BODY = 1.1    # 正文
LINE_CAPTION = 1.0 # 表序+表题
LINE_TABLE = 1.0   # 表格内文字

TEMPLATE = {
    "contract_name": "×××合同",
    "parties": "甲方：×××；乙方：×××",
    "contract_type": "×××",
    "reviewer": "×",
    "review_date": "2026年8月27日",
    "basis": "国家法律法规、单位制度规范（知识库）、行业惯例",
    "verdict": "通过 / 修改后通过 / 不通过",
    "conclusion": "（总体结论说明，一段话概括定级依据）",
    "issues": [
        {
            "no": 1,
            "dimension": "合法性与合规性",
            "location": "第×条第×款",
            "problem": "（问题描述）",
            "nature": "必须修改",
            "suggestion": "（具体修改建议）"
        },
        {
            "no": 2,
            "dimension": "金额数据准确性",
            "location": "第×条第×款",
            "problem": "（问题描述）",
            "nature": "建议修改",
            "suggestion": "（具体修改建议）"
        }
    ],
    "risks": "（其他风险提示与说明，无则填写'无'）"
}


def set_run(run, font_name, size_pt, bold=False):
    """设置文字字体（含中文字体）、字号、加粗。"""
    run.font.name = font_name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font_name)
    run.font.size = Pt(size_pt)
    run.font.bold = bold


def add_para(doc, text, font_name, size_pt, align=None, indent_pt=0, bold=False, line_mult=LINE_BODY):
    """添加段落：line_mult 为行间距倍数；align 为对齐方式；indent_pt 为首行缩进（磅）。"""
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.line_spacing = line_mult
    if align is not None:
        pf.alignment = align
    if indent_pt > 0:
        pf.first_line_indent = Pt(indent_pt)
    run = p.add_run(text)
    set_run(run, font_name, size_pt, bold)
    return p


def add_table_caption(doc, caption):
    """添加表序+表题段落：宋体五号加粗，居中，置于表格上方，行间距1倍。"""
    add_para(doc, caption, FONT_SONGTI, SIZE_TABLE,
             align=WD_ALIGN_PARAGRAPH.CENTER, bold=True, line_mult=LINE_CAPTION)


def fill_cell(cell, text, bold=False, align=WD_ALIGN_PARAGRAPH.LEFT):
    """填充表格单元格：宋体五号、行间距1倍。先清空单元格内容再写入，避免残留空段落。"""
    cell._tc.clear_content()
    p = cell.add_paragraph()
    pf = p.paragraph_format
    pf.line_spacing = LINE_TABLE
    pf.alignment = align
    run = p.add_run(text)
    set_run(run, FONT_SONGTI, SIZE_TABLE, bold)


def build_table(doc, headers, rows, col_aligns=None):
    """创建带表头的表格，返回表格对象。"""
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, h in enumerate(headers):
        fill_cell(table.rows[0].cells[i], h, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
    for row in rows:
        cells = table.add_row().cells
        for i, val in enumerate(row):
            align = (col_aligns[i] if col_aligns else WD_ALIGN_PARAGRAPH.LEFT)
            fill_cell(cells[i], str(val), align=align)
    return table


def build_report(data, output):
    doc = Document()

    # 页面基本设置（A4，常规页边距）
    sec = doc.sections[0]
    sec.page_width = Pt(595.3)   # A4 宽
    sec.page_height = Pt(841.9)  # A4 高
    sec.left_margin = Pt(79.4)   # 2.8cm
    sec.right_margin = Pt(73.7)  # 2.6cm
    sec.top_margin = Pt(104.9)   # 3.7cm
    sec.bottom_margin = Pt(99.2) # 3.5cm

    # 大标题：黑体四号，居中
    add_para(doc, "合同审查报告", FONT_HEITI, SIZE_TITLE,
             align=WD_ALIGN_PARAGRAPH.CENTER, line_mult=LINE_TITLE)

    # 一、合同基本信息（表1）
    add_para(doc, "一、合同基本信息", FONT_HEITI, SIZE_H1,
             indent_pt=SIZE_H1 * 2, line_mult=LINE_H1)
    add_table_caption(doc, "表1  合同基本信息")
    info_rows = [
        ("合同名称", data.get("contract_name", "×")),
        ("合同双方", data.get("parties", "×")),
        ("合同类型", data.get("contract_type", "×")),
        ("审查人", data.get("reviewer", "×")),
        ("审查日期", data.get("review_date", "×")),
        ("审查依据", data.get("basis", "×")),
    ]
    build_table(doc, ["项目", "内容"], info_rows,
                col_aligns=[WD_ALIGN_PARAGRAPH.CENTER, WD_ALIGN_PARAGRAPH.LEFT])

    # 二、总体结论
    add_para(doc, "二、总体结论", FONT_HEITI, SIZE_H1,
             indent_pt=SIZE_H1 * 2, line_mult=LINE_H1)
    verdict = data.get("verdict", "×")
    add_para(doc, "总体评价：%s" % verdict, FONT_SONGTI, SIZE_BODY,
             indent_pt=SIZE_BODY * 2, bold=True)
    conclusion = data.get("conclusion", "").strip()
    if conclusion:
        add_para(doc, conclusion, FONT_SONGTI, SIZE_BODY, indent_pt=SIZE_BODY * 2)

    # 三、合同问题与修改清单（表2）
    add_para(doc, "三、合同问题与修改清单", FONT_HEITI, SIZE_H1,
             indent_pt=SIZE_H1 * 2, line_mult=LINE_H1)
    add_table_caption(doc, "表2  合同问题与修改清单")
    issues = data.get("issues") or []
    issue_rows = [
        (str(it.get("no", i + 1)),
         it.get("dimension", "×"),
         it.get("location", "×"),
         it.get("problem", "×"),
         it.get("nature", "×"),
         it.get("suggestion", "×"))
        for i, it in enumerate(issues)
    ]
    if not issue_rows:
        issue_rows = [("1", "×", "×", "未发现问题", "×", "×")]
    build_table(
        doc,
        ["序号", "审查维度", "条款/位置", "问题描述", "问题性质", "修改建议"],
        issue_rows,
        col_aligns=[
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.LEFT,
            WD_ALIGN_PARAGRAPH.CENTER,
            WD_ALIGN_PARAGRAPH.LEFT,
        ],
    )

    # 四、风险提示与说明
    add_para(doc, "四、风险提示与说明", FONT_HEITI, SIZE_H1,
             indent_pt=SIZE_H1 * 2, line_mult=LINE_H1)
    risks = data.get("risks", "").strip() or "无"
    add_para(doc, risks, FONT_SONGTI, SIZE_BODY, indent_pt=SIZE_BODY * 2)

    doc.save(output)
    print("已生成：%s" % output)


def main():
    parser = argparse.ArgumentParser(description="合同审查报告 Word 生成脚本")
    parser.add_argument("--report", help="审查报告 JSON 数据文件路径")
    parser.add_argument("--output", help="输出 docx 文件路径（默认：合同审查报告_日期.docx）")
    parser.add_argument("--template", action="store_true", help="输出 JSON 数据模板")
    args = parser.parse_args()

    if args.template:
        print(json.dumps(TEMPLATE, ensure_ascii=False, indent=2))
        return

    if not args.report:
        parser.print_help()
        sys.exit(1)

    if not os.path.exists(args.report):
        print("找不到报告数据文件：%s" % args.report)
        sys.exit(1)

    with open(args.report, encoding="utf-8") as f:
        data = json.load(f)

    output = args.output or "合同审查报告_%s.docx" % datetime.date.today().strftime("%Y%m%d")
    build_report(data, output)


if __name__ == "__main__":
    main()
