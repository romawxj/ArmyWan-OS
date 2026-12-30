#!/usr/bin/env python3
"""parse_xlsm.py — 用标准库解析 openpyxl 处理不了的 xlsx/xlsm 文件
======================================================

只用 zipfile + xml.etree（Python 标准库），零第三方依赖，流式读取，
可处理超大文件与关系文件受损的工作簿。

用法：
    python3 parse_xlsm.py 模型.xlsm --list                 # 工作表/宏/内部结构总览
    python3 parse_xlsm.py 模型.xlsm --sheet Sheet1 --head 20   # 预览前 20 行
    python3 parse_xlsm.py 模型.xlsm --json --formulas > data.json
    python3 parse_xlsm.py 模型.xlsm --all --outdir 解析结果/    # 每表导出 CSV + JSON
    python3 parse_xlsm.py 模型.xlsm --vba                  # 列出 VBA 宏模块名

安全说明：本工具只读解析，绝不执行、不启用任何宏。
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from xml.etree import ElementTree as ET

NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
NS_REL_DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"

# Excel 内置日期时间格式 id（1900 日期系统）
_BUILTIN_DATE_IDS = set(range(14, 23)) | set(range(27, 37)) | \
    {45, 46, 47} | set(range(50, 59))


def local(tag: str) -> str:
    """去掉 XML 命名空间，返回本地名（WPS/Excel 命名空间不一致时也能用）。"""
    return tag.rsplit("}", 1)[-1]


def local_attrs(el: ET.Element) -> dict:
    return {local(k): v for k, v in el.attrib.items()}


def _stdout_utf8() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass


# ================================================================
# 日期序列号 → datetime（1900 系统，含 1900-02-29 幽灵日期处理）
# ================================================================

def excel_serial_to_datetime(serial: float) -> datetime:
    if serial >= 61:                      # 1900-03-01 之后：基准 1899-12-30
        return datetime(1899, 12, 30) + timedelta(days=serial)
    if serial == 60:                      # 不存在的 1900-02-29，归到 3 月 1 日
        return datetime(1900, 3, 1)
    if serial >= 1:                       # 1..59：基准 1899-12-31
        return datetime(1899, 12, 31) + timedelta(days=serial)
    # 0..1 之间按时间片段处理
    base = datetime(1899, 12, 31)
    return base + timedelta(days=serial)


def _is_date_format(fmt: str) -> bool:
    """判断格式码是否为日期时间（剥离引号字面量、转义与 [..] 前缀后看 ymdhs）。"""
    s = re.sub(r"\[[^\]]*\]", "", fmt)          # [RED]、[$-409] 等
    s = re.sub(r'"[^"]*"', "", s)               # "元" 等字面量
    s = re.sub(r"\\.", "", s)                   # \. 转义
    s = re.sub(r"_\([^)]*\)", "", s)            # _( ... ) 会计占位
    return bool(re.search(r"[ymdhsYMDHS]", s))


# ================================================================
# styles.xml → 每个样式索引是否日期
# ================================================================

def build_date_style_map(zf: zipfile.ZipFile) -> dict:
    """返回 {cellXf索引: 是否日期样式}。"""
    if "xl/styles.xml" not in zf.namelist():
        return {}
    root = ET.fromstring(zf.read("xl/styles.xml"))
    custom = {}
    for el in root.iter():
        if local(el.tag) == "numFmt":
            a = local_attrs(el)
            try:
                custom[int(a["numFmtId"])] = a.get("formatCode", "")
            except (ValueError, TypeError):
                pass
    date_xf = {}
    # cellXfs 下的 xf 才是样式索引
    xfs = []
    for el in root.iter():
        if local(el.tag) == "cellXfs":
            xfs = [child for child in el if local(child.tag) == "xf"]
            break
    for idx, xf in enumerate(xfs):
        a = local_attrs(xf)
        try:
            nid = int(a.get("numFmtId", 0))
        except ValueError:
            nid = 0
        is_date = (nid in _BUILTIN_DATE_IDS) or (
            nid in custom and _is_date_format(custom[nid]))
        date_xf[idx] = is_date
    return date_xf


# ================================================================
# sharedStrings.xml
# ================================================================

def read_shared_strings(zf: zipfile.ZipFile) -> list:
    name = next((n for n in zf.namelist()
                 if n == "xl/sharedStrings.xml"), None)
    if not name:
        return []
    root = ET.fromstring(zf.read(name))
    strings = []
    for si in root:
        parts = [t.text or "" for t in si.iter() if local(t.tag) == "t"]
        strings.append("".join(parts))
    return strings


# ================================================================
# workbook.xml + 关系文件 → 工作表清单
# ================================================================

def read_workbook_info(zf: zipfile.ZipFile):
    wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
    sheets, defined_names = [], {}
    for el in wb_root.iter():
        tag = local(el.tag)
        if tag == "sheet":
            a = local_attrs(el)
            sheets.append({
                "name": a.get("name", ""),
                "sheet_id": a.get("sheetId", ""),
                "state": a.get("state", "visible"),
                "rid": a.get("id", ""),
            })
        elif tag == "definedName":
            a = local_attrs(el)
            defined_names[a.get("name", "?")] = (el.text or "").strip()

    # rId → 部件路径
    rid_map = {}
    rels_name = "xl/_rels/workbook.xml.rels"
    if rels_name in zf.namelist():
        rels = ET.fromstring(zf.read(rels_name))
        for rel in rels.iter():
            a = local_attrs(rel)
            if local(rel.tag) == "Relationship":
                rid_map[a.get("Id", "")] = a.get("Target", "")
        for s in sheets:
            tgt = rid_map.get(s["rid"], "")
            if tgt and not tgt.startswith("/"):
                tgt = "xl/" + tgt.lstrip("./")
            elif tgt.startswith("/"):
                tgt = tgt.lstrip("/")
            s["part"] = tgt
    else:
        # 关系文件缺失/损坏时的回退：按编号顺序猜 worksheet 部件
        parts = sorted(
            (n for n in zf.namelist()
             if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)),
            key=lambda n: int(re.search(r"(\d+)", n).group(1)))
        for i, s in enumerate(sheets):
            s["part"] = parts[i] if i < len(parts) else ""
    return sheets, defined_names


# ================================================================
# 工作表流式解析
# ================================================================

def _col_to_index(ref: str) -> int:
    m = re.match(r"([A-Z]+)", ref or "")
    if not m:
        return 0
    n = 0
    for ch in m.group(1):
        n = n * 26 + (ord(ch) - 64)
    return n


def _convert_cell(v_text, ctype, style_idx, date_styles, shared):
    """返回 python 值。"""
    if ctype == "s":
        try:
            return shared[int(v_text)]
        except (ValueError, TypeError):
            return v_text
    if ctype == "str":
        return v_text
    if ctype == "inlineStr":
        return v_text
    if ctype == "b":
        return v_text in ("1", "true", "TRUE")
    if ctype == "e":
        return v_text                      # #DIV/0! 等错误原样保留
    # 数字
    if v_text in (None, ""):
        return None
    try:
        num = float(v_text)
    except ValueError:
        return v_text
    if date_styles.get(int(style_idx) if style_idx else -1):
        return excel_serial_to_datetime(num)
    if num.is_integer() and abs(num) < 1e15:
        return int(num)
    return num


def iter_sheet(zf: zipfile.ZipFile, part: str, shared, date_styles):
    """流式产出 (行号, {列号: 值}, {列号: 公式}, {列号: 类型})。"""
    with zf.open(part) as f:
        parser = ET.iterparse(f, events=("end",))
        pending: dict = {}
        pending_f: dict = {}
        pending_t: dict = {}
        row_num = 0
        for _, el in parser:
            tag = local(el.tag)
            if tag == "c":
                a = local_attrs(el)
                ref = a.get("r", "")
                col = _col_to_index(ref)
                ctype = a.get("t", "n")
                style = a.get("s")
                f_el = el.find(f"{{{NS_MAIN}}}f") if el.find(f"{{{NS_MAIN}}}f") is not None \
                    else next((ch for ch in el if local(ch.tag) == "f"), None)
                v_el = el.find(f"{{{NS_MAIN}}}v") if el.find(f"{{{NS_MAIN}}}v") is not None \
                    else next((ch for ch in el if local(ch.tag) == "v"), None)
                is_el = next((ch for ch in el if local(ch.tag) == "is"), None)
                if ctype == "inlineStr" and is_el is not None:
                    v_text = "".join(t.text or "" for t in is_el.iter()
                                     if local(t.tag) == "t")
                else:
                    v_text = v_el.text if v_el is not None else None
                pending[col] = _convert_cell(v_text, ctype, style,
                                             date_styles, shared)
                pending_t[col] = ctype
                if f_el is not None and (f_el.text or "").strip():
                    pending_f[col] = f_el.text.strip()
            elif tag == "row":
                row_num += 1
                a = local_attrs(el)
                try:
                    row_num = int(a.get("r", row_num))
                except ValueError:
                    pass
                yield row_num, dict(pending), dict(pending_f), dict(pending_t)
                pending, pending_f, pending_t = {}, {}, {}
                el.clear()


def read_merges(zf: zipfile.ZipFile, part: str) -> list:
    merges = []
    try:
        with zf.open(part) as f:
            parser = ET.iterparse(f, events=("end",))
            for _, el in parser:
                if local(el.tag) == "mergeCell":
                    merges.append(local_attrs(el).get("ref", ""))
                    el.clear()
    except KeyError:
        pass
    return merges


# ================================================================
# VBA：最小 CFB(OLE) 目录遍历 + 原始字节扫描回退
# ================================================================

class _CFB:
    """只做一件事：从 OLE 复合文档中按名字读出流内容 / 列出流名。"""

    def __init__(self, data: bytes):
        if data[:8] != OLE_MAGIC:
            raise ValueError("不是 OLE 复合文档")
        self.data = data
        major = int.from_bytes(data[26:28], "little")
        shift = int.from_bytes(data[30:32], "little")
        self.ssize = 1 << shift
        self.hdr = self.ssize if major == 4 else 512
        self.fat_first = [int.from_bytes(data[76 + i * 4:80 + i * 4], "little")
                          for i in range(109)]
        self.fat_first = [s for s in self.fat_first if s < 0xFFFFFFFE]
        difat_first = int.from_bytes(data[68:72], "little")
        if difat_first < 0xFFFFFFFE:
            sid = difat_first
            while sid < 0xFFFFFFFE and len(self.fat_first) < 10000:
                sec = self._sector(sid)
                ids = [int.from_bytes(sec[i * 4:i * 4 + 4], "little")
                       for i in range(self.ssize // 4)]
                nxt = ids[-1]
                self.fat_first += [s for s in ids[:-1] if s < 0xFFFFFFFE]
                sid = nxt
        self.fat: list = []
        for fs in self.fat_first:
            sec = self._sector(fs)
            self.fat += [int.from_bytes(sec[i * 4:i * 4 + 4], "little")
                         for i in range(self.ssize // 4)]
        self.dir_first = int.from_bytes(data[48:52], "little")
        self.mini_cutoff = int.from_bytes(data[56:60], "little")
        self.minifat_first = int.from_bytes(data[60:64], "little")
        self.minifat_cnt = int.from_bytes(data[64:68], "little")
        self._dir_entries = None
        self._ministream = None

    # ---- 基础 ----
    def _sector(self, sid: int) -> bytes:
        off = self.hdr + sid * self.ssize
        return self.data[off:off + self.ssize]

    def _chain(self, start: int, limit=200000) -> bytes:
        out, sid, seen = [], start, set()
        fat = self.fat
        while sid < 0xFFFFFFFE and sid not in seen and len(seen) < limit:
            seen.add(sid)
            out.append(self._sector(sid))
            sid = fat[sid] if sid < len(fat) else 0xFFFFFFFE
        return b"".join(out)

    # ---- 目录 ----
    @property
    def entries(self):
        if self._dir_entries is None:
            blob = self._chain(self.dir_first)
            self._dir_entries = []
            for i in range(len(blob) // 128):
                e = blob[i * 128:(i + 1) * 128]
                nlen = int.from_bytes(e[64:66], "little")
                name = e[:max(0, nlen - 2)].decode("utf-16-le", "ignore")
                etype = e[66]
                start = int.from_bytes(e[116:120], "little")
                size = int.from_bytes(e[120:128], "little")
                self._dir_entries.append(
                    {"name": name, "type": etype, "start": start, "size": size,
                     "left": int.from_bytes(e[68:72], "little"),
                     "right": int.from_bytes(e[72:76], "little"),
                     "child": int.from_bytes(e[76:80], "little")})
        return self._dir_entries

    def _children(self, idx: int) -> list:
        """中序遍历红黑目录树，收集该节点子树的所有条目。"""
        if idx >= 0xFFFFFFFE or idx >= len(self.entries):
            return []
        out = []
        e = self.entries[idx]
        out += self._children(e["left"])
        out.append(e)
        out += self._children(e["right"])
        return out

    def find(self, path: str):
        """按 'VBA/dir' 这样的路径找条目。"""
        parts = [p for p in path.split("/") if p]
        cur = [self.entries[0]] if self.entries else []
        for depth, want in enumerate(parts):
            kids = []
            for node in cur:
                kids += self._children(node["child"])
            match = next((k for k in kids
                          if k["name"].lower() == want.lower()
                          and k["type"] in (1, 2, 5)), None)
            if match is None:
                return None
            if depth == len(parts) - 1:
                return match
            cur = [match]
        return None

    def list_dir(self, path: str) -> list:
        node = self.find(path)
        if node is None:
            return []
        kids = self._children(node["child"])
        return [{"name": k["name"], "type": ("storage" if k["type"] == 1
                                             else "stream" if k["type"] == 2 else "root"),
                 "size": k["size"]} for k in kids]

    # ---- 读流 ----
    @property
    def ministream(self) -> bytes:
        if self._ministream is None:
            root = self.entries[0]
            self._ministream = self._chain(root["start"])[:root["size"]] \
                if root["size"] else b""
        return self._ministream

    def _minichain(self, start: int, size: int) -> bytes:
        mf_sec = self._chain(self.minifat_first) if self.minifat_cnt else b""
        minifat = [int.from_bytes(mf_sec[i * 4:i * 4 + 4], "little")
                   for i in range(len(mf_sec) // 4)]
        ms = self.ministream
        out, sid, seen = [], start, set()
        while sid < 0xFFFFFFFE and sid not in seen:
            seen.add(sid)
            out.append(ms[sid * 64:(sid + 1) * 64])
            sid = minifat[sid] if sid < len(minifat) else 0xFFFFFFFE
        return b"".join(out)[:size]

    def read(self, path: str) -> bytes:
        node = self.find(path)
        if node is None or node["type"] != 2:
            raise KeyError(path)
        if node["size"] < self.mini_cutoff:
            return self._minichain(node["start"], node["size"])
        return self._chain(node["start"])[:node["size"]]


def _decode_ansi(b: bytes) -> str:
    for enc in ("utf-8", "gbk"):
        try:
            return b.decode(enc)
        except UnicodeDecodeError:
            continue
    return b.decode("latin-1", "ignore")


def parse_vba_project(vba_bin: bytes) -> dict:
    """从 vbaProject.bin 提取宏模块清单（只读，不执行）。"""
    info = {"modules": [], "streams": [], "raw": False}
    try:
        cfb = _CFB(vba_bin)
        # 顶层流名
        info["streams"] = [e["name"] for e in cfb.entries
                           if e["type"] in (1, 2) and e["name"]]
        project = cfb.read("PROJECT")
        text = _decode_ansi(project)
        names, seen = [], set()
        for m in re.finditer(r"^(?:Module|Document|Class)=([^;\r\n&/=]+)",
                             text, re.M):
            n = m.group(1).strip().strip('"')
            if n and n not in seen:
                seen.add(n)
                names.append(n)
        info["modules"] = names
    except Exception:
        # 回退：直接在原始字节里扫 Module=/Document= 文本（覆盖流碎片情况）
        info["raw"] = True
        names, seen = [], set()
        for m in re.finditer(rb"(?:Module|Document|Class)=([^;\r\n&/\\\x00]{1,64})",
                             vba_bin):
            n = _decode_ansi(m.group(1)).strip().strip('"')
            if n and "HelpFile" not in n and n not in seen:
                seen.add(n)
                names.append(n)
        info["modules"] = names
    return info


def vba_summary(zf: zipfile.ZipFile) -> dict:
    out = {"has_vba": False, "modules": [], "note": ""}
    vba_name = next((n for n in zf.namelist()
                     if n.lower() == "xl/vbaproject.bin"), None)
    if not vba_name:
        return out
    out["has_vba"] = True
    info = parse_vba_project(zf.read(vba_name))
    out["modules"] = info["modules"]
    out["note"] = "（原始字节扫描）" if info["raw"] else ""
    return out


# ================================================================
# 顶层读取与导出
# ================================================================

def open_workbook(path: Path) -> zipfile.ZipFile:
    try:
        return zipfile.ZipFile(path)
    except zipfile.BadZipFile:
        with open(path, "rb") as fh:
            head = fh.read(8)
        if head == OLE_MAGIC:
            try:
                cfb = _CFB(path.read_bytes())
                names = {e["name"] for e in cfb.entries}
                if "EncryptedPackage" in names:
                    raise SystemExit(
                        "[X] 该文件是【加密的 OOXML】（设置了打开密码）。"
                        "请用 Excel/WPS 打开后另存为不带密码的 .xlsx/.xlsm 再解析。")
            except SystemExit:
                raise
            except Exception:
                pass
            raise SystemExit(
                "[X] 该文件是 OLE 二进制格式（旧版 .xls 或加密文件），"
                "不是 zip 容器。请先用 Excel/WPS 另存为 .xlsx/.xlsm。")
        raise SystemExit(f"[X] 不是有效的 xlsx/xlsm（zip）文件：{path}")


def collect_workbook(path: Path, formulas: bool) -> dict:
    with open_workbook(path) as zf:
        names = zf.namelist()
        shared = read_shared_strings(zf)
        date_styles = build_date_style_map(zf)
        sheets, defined = read_workbook_info(zf)
        vba = vba_summary(zf)
        result = {
            "file": path.name,
            "size_bytes": path.stat().st_size,
            "sheets": [],
            "defined_names": defined,
            "vba": vba,
            "zip_entries": [
                {"name": i.filename, "size": i.file_size} for i in zf.infolist()
            ],
        }
        for s in sheets:
            part = s.get("part", "")
            if not part or part not in names:
                result["sheets"].append({"name": s["name"], "error": "工作表部件缺失或无法定位"})
                continue
            rows, frows = [], []
            max_col = 0
            for _rn, vals, fmls, _t in iter_sheet(zf, part, shared, date_styles):
                width = (max(vals, default=0), max(fmls, default=0))
                max_col = max(max_col, *width)
                rows.append([vals.get(i) for i in range(1, max(vals, default=0) + 1)])
                if formulas:
                    frows.append([fmls.get(i) for i in range(1, max(width) + 1)])
            # 行宽不一时补齐
            for r in rows:
                r += [None] * (max_col - len(r))
            if formulas:
                for r in frows:
                    r += [None] * (max_col - len(r))
            sheet_out = {
                "name": s["name"], "state": s["state"], "part": part,
                "max_row": len(rows), "max_col": max_col,
                "merged_cells": read_merges(zf, part),
                "rows": rows,
            }
            if formulas:
                sheet_out["formulas"] = frows
            result["sheets"].append(sheet_out)
    return result


def _fmt_cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, datetime):
        s = v.isoformat(sep=" ")
        return s[:-9] if s.endswith(" 00:00:00") else s
    if hasattr(v, "strftime"):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def export_all(wb_data: dict, outdir: Path) -> None:
    outdir.mkdir(parents=True, exist_ok=True)
    for sh in wb_data["sheets"]:
        if "error" in sh:
            print(f"  ! 跳过工作表「{sh['name']}」：{sh['error']}")
            continue
        safe = re.sub(r'[\\/:*?"<>|]', "_", sh["name"])
        csv_path = outdir / f"{Path(wb_data['file']).stem}_{safe}.csv"
        with open(csv_path, "w", newline="", encoding="utf-8-sig") as f:
            w = csv.writer(f)
            for row in sh["rows"]:
                w.writerow([_fmt_cell(v) for v in row])
        print(f"  → {csv_path.name}（{sh['max_row']} 行）")
    jpath = outdir / f"{Path(wb_data['file']).stem}.json"
    jpath.write_text(json.dumps(wb_data, ensure_ascii=False, default=str,
                                indent=1), encoding="utf-8")
    print(f"  → {jpath.name}（含元数据与宏清单）")


def main() -> int:
    _stdout_utf8()
    p = argparse.ArgumentParser(
        description="零依赖解析 xlsx/xlsm（含宏、大文件、关系受损文件）")
    p.add_argument("file")
    p.add_argument("--list", action="store_true", help="总览：工作表/定义名称/宏/内部部件")
    p.add_argument("--sheet", action="append", help="按名称或序号选择工作表（可多次）")
    p.add_argument("--head", type=int, default=None, help="每表只看前 N 行")
    p.add_argument("--json", action="store_true", help="以 JSON 输出全部数据")
    p.add_argument("--formulas", action="store_true", help="JSON 中附带公式文本")
    p.add_argument("--all", action="store_true", help="导出：每表 CSV + 汇总 JSON")
    p.add_argument("--outdir", default="解析结果")
    p.add_argument("--vba", action="store_true", help="列出 VBA 宏模块名")
    args = p.parse_args()

    path = Path(args.file)
    if not path.exists():
        raise SystemExit(f"[X] 文件不存在：{path}")
    if not (args.list or args.json or args.all or args.vba or args.sheet
            or args.head):
        args.list = True

    wb = collect_workbook(path, formulas=args.formulas)

    if args.vba:
        v = wb["vba"]
        if not v["has_vba"]:
            print("该文件不包含 VBA 宏（无 vbaProject.bin）。")
        else:
            print(f"VBA 宏模块 {len(v['modules'])} 个 {v['note']}：")
            for m in v["modules"]:
                print(f"  - {m}")
            print("安全提示：以上仅为模块名。解析全程只读，宏不会被执行。")

    if args.list:
        print(f"文件：{path.name}（{path.stat().st_size:,} bytes）")
        print(f"工作表 {len(wb['sheets'])} 个：")
        for i, sh in enumerate(wb["sheets"], 1):
            if "error" in sh:
                print(f"  {i}. {sh['name']}  [错误] {sh['error']}")
            else:
                print(f"  {i}. {sh['name']}（{sh['state']}）  "
                      f"{sh['max_row']} 行 × {sh['max_col']} 列，"
                      f"合并单元格 {len(sh['merged_cells'])} 处")
        if wb["defined_names"]:
            print(f"定义名称 {len(wb['defined_names'])} 个：")
            for k, v in list(wb["defined_names"].items())[:10]:
                print(f"  - {k} = {v}")
        v = wb["vba"]
        print("VBA 宏：" + ("包含 vbaProject.bin" if v["has_vba"] else "无"))
        if v["has_vba"]:
            print(f"  模块 {len(v['modules'])} 个 {v['note']}：{', '.join(v['modules']) or '（未识别出名称）'}")
        print(f"zip 内部部件 {len(wb['zip_entries'])} 个"
              f"（可用 --json 查看）。")
        print("下一步：--sheet <名称> --head 20 预览；--all 导出 CSV+JSON。")

    if args.sheet or args.json or args.head:
        sel = wb["sheets"]
        if args.sheet:
            picked = []
            for want in args.sheet:
                if want.isdigit():
                    k = int(want) - 1
                    if 0 <= k < len(sel):
                        picked.append(sel[k])
                else:
                    picked += [s for s in sel if s["name"] == want]
            sel = picked or sel
        if args.json:
            payload = dict(wb)
            payload["sheets"] = [
                s for s in sel
            ]
            if args.head:
                for s in payload["sheets"]:
                    if "rows" in s:
                        s["rows"] = s["rows"][:args.head]
            print(json.dumps(payload, ensure_ascii=False, default=str,
                             indent=1))
        elif args.head:
            for s in sel:
                if "error" in s:
                    print(f"工作表「{s['name']}」：{s['error']}")
                    continue
                print(f"—— {s['name']}（前 {min(args.head, s['max_row'])} 行，"
                      f"共 {s['max_row']} 行）——")
                for row in s["rows"][:args.head]:
                    print("\t".join(_fmt_cell(v)[:24] for v in row))

    if args.all:
        print(f"导出到 {args.outdir}/：")
        export_all(wb, Path(args.outdir))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BrokenPipeError:
        # 下游命令（如 | head）提前关闭管道：正常情况，安静退出
        import os
        os._exit(0)
