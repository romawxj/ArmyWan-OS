/**
 * 交付物的静态 HTML 报告。
 *
 * `corps_deliver` 判「行」时调用这里，把任务目录中的 Markdown 一起排版成一个
 * `report.html`：目录、全文搜索、折叠文件夹、深浅色、复制代码和打印都已内置，
 * 文件不引用 CDN、字体服务或远程脚本。原始 `.md` 保持原样，HTML 只是同目录的
 * 可读视图；以后换模板时，用 `scripts/render-report.cjs` 从 Markdown 重建即可。
 */

import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import { Marked } from 'marked'

/** 每周调度日志：由 report.js 统一对外暴露，实现见 weekly-log.js。 */
export { collectWeeklyLog, writeWeeklyLog, weeklyMarkdown, WEEKLY_STATES } from './weekly-log.js'

/** 自动生成的入口文件名。 */
export const REPORT_FILENAME = 'report.html'

/** 生成器与页面模板的版本号，便于把旧任务按新模板重建。 */
export const REPORT_VERSION = '1.0'

const SKIP_NAMES = new Set(['.git', '.hg', '.svn', 'node_modules', '.DS_Store', 'Thumbs.db'])
const DOT_DOC_RE = /^(?:README)?\.md$/i
const HTML_TAG = /^<\/?(?:br|b|strong|i|em|mark|kbd|sub|sup)\s*\/?>$/i

const INLINE_ESCAPES = /[&<>"']/g
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(value) {
  return String(value ?? '').replace(INLINE_ESCAPES, ch => ESCAPES[ch])
}

function safeUrl(value, { image = false } = {}) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (raw.startsWith('#')) return raw
  if (/^https?:\/\//i.test(raw) || /^mailto:/i.test(raw)) return raw
  if (/^data:/i.test(raw)) {
    return image && /^data:image\/(?:png|jpe?g|gif|webp);/i.test(raw) ? raw : ''
  }
  if (/^\/\//.test(raw)) return ''
  // 放过相对路径、页内锚点和 Windows 的相对反斜线路径；拦掉 javascript: 等协议。
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return ''
  return raw
}

const markdown = new Marked({ gfm: true, breaks: false })
markdown.use({
  renderer: {
    html(token) {
      const raw = String(token.text ?? '').trim()
      // 军团文档里常见的 <br>、<b> 保留；其余原始标签转成可见文字，不让正文注入脚本。
      if (HTML_TAG.test(raw)) return raw
      return escapeHtml(token.text)
    },
    link(token) {
      const label = token.tokens && this.parser
        ? this.parser.parseInline(token.tokens)
        : escapeHtml(token.text || token.href)
      const href = safeUrl(token.href)
      if (!href) return label
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : ''
      const external = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : ''
      return `<a href="${escapeHtml(href)}"${title}${external}>${label}</a>`
    },
    image(token) {
      const src = safeUrl(token.href, { image: true })
      const alt = escapeHtml(token.text || '')
      if (!src) return alt
      const title = token.title ? ` title="${escapeHtml(token.title)}"` : ''
      return `<img src="${escapeHtml(src)}" alt="${alt}"${title} loading="lazy">`
    },
  },
})

function firstHeading(text) {
  const match = String(text).match(/^[ \t]*#[ \t]+(.+?)[ \t]*#*[ \t]*$/m)
  if (!match) return ''
  return match[1]
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]/g, '')
    .replace(/<[^>]+>/g, '')
    .trim()
}

function stripFirstHeading(html) {
  return html.replace(/^\s*<h1[^>]*>[\s\S]*?<\/h1>\s*/i, '')
}

function charCount(text) {
  return [...String(text).replace(/\s+/g, '')].length
}

function humanSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function naturalCompare(a, b) {
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })
}

async function walk(root, dir = root, found = []) {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_NAMES.has(entry.name)) continue
    if (entry.name === REPORT_FILENAME) continue
    if (DOT_DOC_RE.test(entry.name) && entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walk(root, full, found)
    else if (entry.isFile()) found.push(full)
  }
  return found
}

/**
 * 读取一个交付目录，但**不**写文件。
 *
 * @param {string} rootDir
 * @returns {Promise<{documents: object[], attachments: object[]}>}
 */
export async function collectReportSource(rootDir) {
  const root = resolve(String(rootDir))
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error(`report: not a directory: ${root}`)
  const files = await walk(root)
  const documents = []
  const attachments = []
  for (const full of files) {
    const rel = relative(root, full).split(sep).join('/')
    const ext = extname(full).toLowerCase()
    if (ext === '.md') {
      const source = await readFile(full, 'utf8')
      const fallback = basename(full, extname(full))
      const title = firstHeading(source) || fallback
      const rendered = stripFirstHeading(String(markdown.parse(source)))
      documents.push({
        path: rel,
        name: basename(full),
        title,
        chars: charCount(source),
        html: rendered,
        search: `${rel} ${title} ${source}`.toLocaleLowerCase(),
        isCard: basename(full) === '交付卡.md',
      })
    } else {
      const fileInfo = await stat(full)
      attachments.push({ path: rel, name: basename(full), bytes: fileInfo.size, size: humanSize(fileInfo.size) })
    }
  }
  documents.sort((a, b) => Number(b.isCard) - Number(a.isCard) || naturalCompare(a.path, b.path))
  documents.forEach((doc, index) => { doc.index = index })
  attachments.sort((a, b) => naturalCompare(a.path, b.path))
  return { documents, attachments }
}

function countDocs(node) {
  let total = node.docs.length
  for (const child of node.dirs.values()) total += countDocs(child)
  return total
}

function buildTree(documents) {
  const root = { docs: [], dirs: new Map() }
  for (const doc of documents) {
    const parts = doc.path.split('/')
    let node = root
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { docs: [], dirs: new Map() })
      node = node.dirs.get(part)
    }
    node.docs.push(doc)
  }
  return root
}

function docButton(doc) {
  return `<button class="doc-button" type="button" data-doc="${doc.index}" title="${escapeHtml(doc.path)}">`
    + `<span class="doc-number">${String(doc.index + 1).padStart(2, '0')}</span>`
    + `<span class="doc-button-text"><span class="doc-button-title">${escapeHtml(doc.title)}</span>`
    + `<span class="doc-button-path">${escapeHtml(doc.path)}</span></span></button>`
}

function renderTree(node, depth = 0) {
  const chunks = []
  if (node.docs.length) chunks.push(`<div class="doc-list">${node.docs.map(docButton).join('')}</div>`)
  for (const [name, child] of node.dirs) {
    chunks.push(`<details class="folder"${depth === 0 ? ' open' : ''}>`
      + `<summary><span class="folder-name">${escapeHtml(name)}</span><span class="folder-count">${countDocs(child)}</span></summary>`
      + `<div class="folder-body">${renderTree(child, depth + 1)}</div></details>`)
  }
  return chunks.join('')
}

function attachmentList(attachments) {
  if (!attachments.length) return ''
  return `<section class="attachments" aria-label="附件">`
    + `<h2>附件</h2><ul>${attachments.map(file =>
      `<li><a href="${escapeHtml(safeUrl(file.path))}" target="_blank" rel="noopener noreferrer">${escapeHtml(file.name)}</a>`
      + `<span>${escapeHtml(file.size)}</span></li>`).join('')}</ul></section>`
}

function jsonForScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
}

const CSS = String.raw`
:root{color-scheme:light;--bg:#f1eee7;--surface:#fffdf9;--surface-2:#f8f5ee;--surface-3:#f0ede5;--ink:#1d2729;--muted:#657074;--line:#e4ded2;--accent:#0c776b;--accent-strong:#075f58;--accent-soft:#e2f2ee;--gold:#a56d2a;--gold-soft:#fbf0df;--focus:#d99039;--shadow:0 20px 60px rgba(54,45,27,.09);--topbar:rgba(255,253,249,.88);--code-bg:#172529;--code-ink:#e7eff1;--sans:"Segoe UI","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif;--serif:"Iowan Old Style","Noto Serif SC","Songti SC",Georgia,serif;--mono:"Cascadia Code","SFMono-Regular",Consolas,monospace}
html[data-theme="dark"]{color-scheme:dark;--bg:#0c1415;--surface:#111c1d;--surface-2:#162425;--surface-3:#1e3031;--ink:#e4eeec;--muted:#98abaa;--line:#293b3c;--accent:#5fd1c2;--accent-strong:#86e4d7;--accent-soft:#173a37;--gold:#e6b36b;--gold-soft:#352a1d;--focus:#e6b36b;--shadow:0 24px 70px rgba(0,0,0,.28);--topbar:rgba(17,28,29,.88);--code-bg:#081113;--code-ink:#dce8e9}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.72;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
button,input{font:inherit}
button{cursor:pointer}
a{color:var(--accent-strong);text-decoration-thickness:.075em;text-underline-offset:.18em}
a:hover{color:var(--accent)}
:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
[hidden]{display:none!important}
.skip-link{position:fixed;left:16px;top:-70px;z-index:100;background:var(--ink);color:var(--surface);padding:9px 14px;border-radius:8px;text-decoration:none}
.skip-link:focus{top:12px}
.progress{position:fixed;top:0;left:0;z-index:90;height:3px;width:0;background:linear-gradient(90deg,var(--accent),var(--gold))}
.layout{display:grid;grid-template-columns:286px minmax(0,1fr);min-height:100vh}
.sidebar{position:sticky;top:0;height:100vh;overflow:auto;padding:27px 15px 24px;background:var(--surface);border-right:1px solid var(--line);z-index:50}
.brand{display:flex;align-items:center;gap:11px;padding:0 8px 22px}
.brand-mark{display:grid;place-items:center;width:38px;height:38px;border-radius:12px;background:var(--accent);color:#fff;font-family:var(--serif);font-weight:700;font-size:20px;line-height:1;box-shadow:0 8px 18px rgba(12,119,107,.25)}
.brand-text strong{display:block;letter-spacing:.14em;font-size:.69rem;color:var(--accent-strong);font-weight:750}
.brand-text span{display:block;margin-top:2px;font-family:var(--serif);font-size:1.04rem;font-weight:650}
.search-box{position:relative;margin:0 3px 8px}
.search-box svg{position:absolute;left:11px;top:50%;transform:translateY(-50%);width:16px;height:16px;color:var(--muted);pointer-events:none}
.search-box input{width:100%;border:1px solid var(--line);border-radius:11px;background:var(--surface-2);color:var(--ink);padding:9px 12px 9px 34px;font-size:.86rem;outline:none}
.search-box input::placeholder{color:var(--muted)}
.search-box input:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.sidebar-note{display:flex;justify-content:space-between;gap:8px;padding:0 5px 10px;color:var(--muted);font-size:.72rem}
.sidebar-note kbd{font:inherit;border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:0 4px;background:var(--surface-2)}
.sidebar-actions{display:flex;gap:5px;padding:0 4px 12px}
.tiny-button{border:1px solid var(--line);border-radius:7px;background:transparent;color:var(--muted);padding:3px 8px;font-size:.7rem}
.tiny-button:hover{color:var(--accent-strong);border-color:var(--accent);background:var(--accent-soft)}
.nav-tree{border-top:1px solid var(--line);padding-top:7px}
.folder{margin:2px 0 8px}
.folder>summary{display:flex;align-items:center;gap:7px;list-style:none;padding:7px 5px;border-radius:7px;color:var(--muted);font-size:.74rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;user-select:none}
.folder>summary::-webkit-details-marker{display:none}
.folder>summary:before{content:"";width:5px;height:5px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);transition:transform .15s ease;margin-right:1px}
.folder[open]>summary:before{transform:rotate(45deg)}
.folder-count{margin-left:auto;min-width:22px;text-align:center;border-radius:20px;background:var(--surface-3);padding:1px 7px;font-size:.68rem;letter-spacing:0}
.doc-button{display:flex;gap:10px;align-items:flex-start;width:100%;border:0;border-left:2px solid transparent;border-radius:0 9px 9px 0;background:transparent;color:var(--ink);text-align:left;padding:9px 9px 9px 8px;margin:1px 0;transition:background .12s ease,color .12s ease}
.doc-button:hover{background:var(--surface-2)}
.doc-button.active{background:var(--accent-soft);border-left-color:var(--accent);color:var(--accent-strong)}
.doc-number{font-family:var(--mono);font-size:.65rem;color:var(--muted);padding-top:3px;min-width:18px}
.doc-button.active .doc-number{color:var(--accent)}
.doc-button-text{display:block;min-width:0}
.doc-button-title{display:block;font-size:.85rem;font-weight:600;line-height:1.45;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.doc-button-path{display:block;margin-top:2px;font-family:var(--mono);font-size:.65rem;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.attachments{margin:25px 5px 0;border-top:1px solid var(--line);padding-top:17px}
.attachments h2{font-size:.71rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:0 0 8px}
.attachments ul{list-style:none;padding:0;margin:0}
.attachments li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;font-size:.77rem}
.attachments li a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.attachments li span{color:var(--muted);font-size:.68rem;white-space:nowrap}
.sidebar-foot{margin:24px 6px 0;color:var(--muted);font-size:.67rem;line-height:1.55}
.sidebar-scrim{display:none}
.main-shell{min-width:0}
.topbar{position:sticky;top:0;z-index:40;display:flex;align-items:center;gap:12px;min-height:62px;padding:0 28px;border-bottom:1px solid var(--line);background:var(--topbar);backdrop-filter:blur(14px)}
.menu-toggle{display:none;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);width:34px;height:34px;font-size:1.1rem;line-height:1}
.crumb{display:flex;align-items:center;gap:8px;min-width:0;font-size:.78rem;color:var(--muted)}
.crumb-label{white-space:nowrap}
.crumb-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink);font-weight:600}
.topbar-actions{display:flex;align-items:center;gap:7px;margin-left:auto}
.icon-button{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);border-radius:9px;background:var(--surface);color:var(--muted);padding:5px 10px;font-size:.74rem}
.icon-button:hover{color:var(--accent-strong);border-color:var(--accent);background:var(--accent-soft)}
.content{width:min(1020px,100%);margin:0 auto;padding:30px 30px 80px}
.hero{position:relative;overflow:hidden;margin-bottom:25px;padding:36px 41px 33px;border:1px solid var(--line);border-radius:24px;background:var(--surface);box-shadow:var(--shadow)}
.hero:after{content:"";position:absolute;right:-125px;top:-175px;width:470px;height:470px;border-radius:50%;background:radial-gradient(circle at 35% 60%,var(--accent-soft),transparent 65%);pointer-events:none}
.hero>*{position:relative;z-index:1}
.hero-top{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:15px}
.eyebrow{font-family:var(--mono);font-size:.69rem;letter-spacing:.13em;font-weight:650;color:var(--accent-strong)}
.version-pill{margin-left:auto;border:1px solid var(--line);border-radius:20px;background:var(--surface-2);padding:3px 9px;color:var(--muted);font-family:var(--mono);font-size:.65rem}
.hero h1{max-width:770px;margin:0 0 11px;font-family:var(--serif);font-size:clamp(2rem,4.2vw,3.3rem);font-weight:650;letter-spacing:-.045em;line-height:1.16}
.hero-sub{max-width:680px;margin:0;color:var(--muted);font-size:.93rem;line-height:1.75}
.hero-stats{display:flex;align-items:baseline;gap:20px;flex-wrap:wrap;margin-top:23px;padding-top:17px;border-top:1px solid var(--line)}
.hero-stat strong{font-family:var(--serif);font-size:1.55rem;font-weight:650;color:var(--accent-strong);line-height:1}
.hero-stat span{margin-left:5px;color:var(--muted);font-size:.73rem}
.report-shell{position:relative}
.js article.doc{display:none}
.js article.doc.active{display:block;animation:appear .18s ease both}
@keyframes appear{from{opacity:.25;transform:translateY(4px)}to{opacity:1;transform:none}}
article.doc{padding:41px 47px 45px;border:1px solid var(--line);border-radius:24px;background:var(--surface);box-shadow:var(--shadow);scroll-margin-top:95px}
.doc-topline{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.doc-topline .path{font-family:var(--mono);font-size:.67rem;color:var(--muted);background:var(--surface-2);border-radius:6px;padding:3px 7px;overflow-wrap:anywhere}
.doc-index{margin-left:auto;font-family:var(--mono);font-size:.68rem;color:var(--muted)}
.doc-title{margin:0 0 8px;font-family:var(--serif);font-size:clamp(1.75rem,3.2vw,2.35rem);font-weight:650;letter-spacing:-.035em;line-height:1.25}
.doc-meta{display:flex;flex-wrap:wrap;gap:7px 15px;margin-bottom:27px;padding-bottom:21px;border-bottom:1px solid var(--line);color:var(--muted);font-size:.74rem}
.doc-toc{margin:0 0 26px;padding:12px 16px;border:1px solid var(--line);border-radius:14px;background:var(--surface-2);font-size:.85rem}
.doc-toc>summary{font-weight:650;color:var(--ink);cursor:pointer}
.doc-toc ol{margin:10px 0 1px;padding-left:1.3em}
.doc-toc li{margin:3px 0}
.doc-toc li a{text-decoration:none}
.doc-toc li a:hover{text-decoration:underline}
.doc-toc .toc-pad{margin-left:1.25em}
.md{overflow-wrap:anywhere;word-break:break-word;font-size:.97rem;line-height:1.86}
.md>:first-child{margin-top:0}
.md>:last-child{margin-bottom:0}
.md p{margin:.82em 0}
.md h1,.md h2,.md h3,.md h4,.md h5,.md h6{font-family:var(--serif);font-weight:650;line-height:1.38;color:var(--ink);scroll-margin-top:91px}
.md h2{margin:2.05em 0 .7em;padding-bottom:.42em;border-bottom:1px solid var(--line);font-size:1.5rem;letter-spacing:-.025em}
.md h3{margin:1.65em 0 .55em;font-size:1.19rem}
.md h4{margin:1.4em 0 .45em;font-size:1.015rem}
.md h5,.md h6{font-family:var(--sans);font-size:.92rem;letter-spacing:.03em}
.md h2 .atx,.md h3 .atx{font-family:var(--mono);font-size:.68em;font-weight:400;color:var(--muted);text-decoration:none;opacity:0;margin-left:.35em;transition:opacity .12s}
.md h2:hover .atx,.md h3:hover .atx,.md h2 .atx:focus,.md h3 .atx:focus{opacity:.8}
.md blockquote{margin:1.25em 0;padding:5px 18px 5px 18px;border-left:3px solid var(--accent);border-radius:0 10px 10px 0;background:var(--accent-soft);color:var(--ink)}
.md blockquote p{margin:.62em 0}
.md ul,.md ol{padding-left:1.5em;margin:.7em 0}
.md li{margin:.3em 0;padding-left:.12em}
.md li::marker{color:var(--accent);font-weight:650}
.md li>p{margin:.3em 0}
.md input[type="checkbox"]{accent-color:var(--accent);margin-right:.4em}
.md a{overflow-wrap:anywhere}
.md a[target="_blank"]:after{content:" ↗";font-size:.76em;text-decoration:none}
.md strong{font-weight:700;color:var(--ink)}
.md mark{padding:1px 4px;border-radius:4px;background:var(--gold-soft);color:var(--ink)}
.md kbd{border:1px solid var(--line);border-bottom-width:2px;border-radius:4px;padding:1px 5px;background:var(--surface-2);font-family:var(--mono);font-size:.83em}
.md hr{margin:2.2em 0;border:0;border-top:1px solid var(--line)}
.md img{display:block;max-width:100%;height:auto;border-radius:10px}
:not(pre)>code{border:1px solid var(--line);border-radius:5px;background:var(--surface-3);padding:.12em .36em;font-family:var(--mono);font-size:.87em}
.md pre{position:relative;overflow:auto;margin:1.25em 0;padding:19px 19px 18px;border-radius:13px;background:var(--code-bg);color:var(--code-ink);font-family:var(--mono);font-size:.83rem;line-height:1.65;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
.md pre code{border:0;background:transparent;padding:0;color:inherit;font-size:inherit}
.copy-button{position:absolute;top:9px;right:9px;border:1px solid rgba(255,255,255,.18);border-radius:7px;background:rgba(255,255,255,.07);color:var(--code-ink);font:inherit;font-family:var(--sans);font-size:.68rem;padding:3px 8px;opacity:0;transition:opacity .12s}
.md pre:hover .copy-button,.copy-button:focus{opacity:1}
.copy-button.ok{color:#9de2b3}
.table-wrap{max-width:100%;overflow-x:auto;margin:1.35em 0;border:1px solid var(--line);border-radius:13px;background:var(--surface)}
.md table{width:100%;min-width:500px;border-collapse:collapse;font-size:.88rem;line-height:1.65}
.md thead{background:var(--surface-2)}
.md th{padding:10px 13px;border-bottom:1px solid var(--line);color:var(--ink);font-weight:700;text-align:left;vertical-align:bottom}
.md td{padding:9px 13px;border-bottom:1px solid var(--line);vertical-align:top}
.md tbody tr:last-child td{border-bottom:0}
.md tbody tr:nth-child(even){background:var(--surface-2)}
.md tbody tr:hover{background:var(--accent-soft)}
.doc-end{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:38px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:.72rem}
.doc-end a{text-decoration:none}
.page-footer{margin:22px 3px 0;color:var(--muted);font-size:.7rem;text-align:center}
.empty-state{padding:44px 24px;border:1px dashed var(--line);border-radius:18px;text-align:center;color:var(--muted);background:var(--surface)}
.sidebar-empty{display:none;padding:12px 6px;color:var(--muted);font-size:.8rem}
html.js .sidebar-empty.visible{display:block}
@media(max-width:1040px){
 .layout{grid-template-columns:1fr}
 .sidebar{position:fixed;left:0;top:0;bottom:0;width:min(88vw,330px);transform:translateX(-105%);transition:transform .2s ease;box-shadow:12px 0 50px rgba(0,0,0,.18)}
 body.nav-open .sidebar{transform:none}
 .sidebar-scrim{display:block;position:fixed;inset:0;z-index:49;background:rgba(8,18,20,.4);opacity:0;pointer-events:none;transition:opacity .2s ease}
 body.nav-open .sidebar-scrim{opacity:1;pointer-events:auto}
 .menu-toggle{display:inline-flex}
 .topbar{padding:0 20px}
 .content{padding:24px 22px 70px}
}
@media(max-width:620px){
 .topbar{min-height:55px;padding:0 14px;gap:8px}
 .crumb-label,.icon-button .label{display:none}
 .icon-button{padding:5px 8px}
 .content{padding:15px 12px 55px}
 .hero{padding:26px 21px 24px;border-radius:18px}
 .hero-top{gap:6px;margin-bottom:12px}
 .version-pill{display:none}
 .hero h1{font-size:2.05rem}
 .hero-sub{font-size:.86rem}
 .hero-stats{gap:11px 15px;margin-top:18px}
 .hero-stat strong{font-size:1.35rem}
 article.doc{padding:27px 19px 31px;border-radius:18px}
 .doc-title{font-size:1.68rem}
 .doc-index{display:none}
 .doc-toc{font-size:.81rem}
 .md{font-size:.93rem;line-height:1.8}
 .md h2{font-size:1.3rem}
 .md h3{font-size:1.09rem}
 .md table{min-width:520px;font-size:.83rem}
 .md th,.md td{padding:8px 10px}
 .md pre{font-size:.77rem;padding:16px 14px}
 .copy-button{opacity:.86}
}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
@media print{
 @page{margin:16mm}
 html{background:#fff;color:#111}
 body{background:#fff;color:#111;font-size:11pt}
 .sidebar,.sidebar-scrim,.topbar,.progress,.skip-link,.copy-button,.doc-end a{display:none!important}
 .layout{display:block}
 .content{width:auto;max-width:none;padding:0}
 .hero{box-shadow:none;border:0;border-bottom:1px solid #ddd;border-radius:0;padding:0 0 15px;margin-bottom:22px;background:#fff}
 .hero:after{display:none}
 .hero h1{font-size:28pt}
 .hero-sub,.doc-meta,.doc-topline,.attachments li span{color:#555}
 article.doc{display:block!important;border:0;border-radius:0;box-shadow:none;padding:0;page-break-before:always}
 article.doc:first-of-type{page-break-before:auto}
 .doc-title{font-size:22pt}
 .md{font-size:10.5pt;line-height:1.65}
 .md pre{background:#f3f3f3;color:#111;box-shadow:none;white-space:pre-wrap}
 .md pre code{color:#111}
 .table-wrap{overflow:visible;break-inside:auto}
 .md table{min-width:0;font-size:9pt}
 .md thead{display:table-header-group}
 .md tr{break-inside:avoid}
 .doc-toc{break-inside:avoid}
}
`

const CLIENT_JS = String.raw`
(function () {
  var boot = document.getElementById('report-data');
  if (!boot) return;
  var data;
  try { data = JSON.parse(boot.textContent); } catch (_) { return; }
  var root = document.documentElement;
  var body = document.body;
  var docs = Array.prototype.slice.call(document.querySelectorAll('article.doc'));
  var buttons = Array.prototype.slice.call(document.querySelectorAll('.doc-button'));
  var query = document.getElementById('searchInput');
  var empty = document.getElementById('sidebarEmpty');
  var crumb = document.getElementById('crumbTitle');
  var docTitle = document.getElementById('topbarDocTitle');
  var progress = document.getElementById('progress');
  var current = 0;

  function addText(parent, tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  function decorate() {
    docs.forEach(function (article, index) {
      var inner = article.querySelector('.md');
      if (!inner) return;
      var headings = Array.prototype.slice.call(inner.querySelectorAll('h2, h3'));
      headings.forEach(function (heading, n) {
        var id = 'doc-' + index + '-h-' + n;
        heading.id = id;
        var anchor = document.createElement('a');
        anchor.className = 'atx';
        anchor.href = '#' + id;
        anchor.textContent = '#';
        anchor.setAttribute('aria-label', '这一节的链接');
        heading.appendChild(anchor);
      });
      if (headings.length) {
        var toc = document.createElement('details');
        toc.className = 'doc-toc';
        if (headings.length <= 8) toc.open = true;
        var sum = document.createElement('summary');
        sum.textContent = '本页目录 · ' + headings.length + ' 节';
        toc.appendChild(sum);
        var list = document.createElement('ol');
        headings.forEach(function (heading) {
          var li = document.createElement('li');
          if (heading.tagName === 'H3') li.className = 'toc-pad';
          var a = document.createElement('a');
          a.href = '#' + heading.id;
          a.textContent = heading.textContent.replace(/#$/, '').trim();
          li.appendChild(a);
          list.appendChild(li);
        });
        toc.appendChild(list);
        inner.parentNode.insertBefore(toc, inner);
      }
      Array.prototype.slice.call(inner.querySelectorAll('table')).forEach(function (table) {
        if (table.parentNode && table.parentNode.classList && table.parentNode.classList.contains('table-wrap')) return;
        var wrap = document.createElement('div');
        wrap.className = 'table-wrap';
        wrap.setAttribute('tabindex', '0');
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', '可横向滚动的数据表');
        table.parentNode.insertBefore(wrap, table);
        wrap.appendChild(table);
      });
      Array.prototype.slice.call(inner.querySelectorAll('pre')).forEach(function (pre) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'copy-button';
        button.textContent = '复制';
        button.addEventListener('click', function () {
          var code = pre.querySelector('code') || pre;
          var text = code.innerText;
          var done = function (ok) {
            button.textContent = ok ? '已复制' : '复制失败';
            button.classList.toggle('ok', ok);
            window.setTimeout(function () { button.textContent = '复制'; button.classList.remove('ok'); }, 1400);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallbackCopy(text, done); });
          } else { fallbackCopy(text, done); }
        });
        pre.appendChild(button);
      });
    });
  }

  function fallbackCopy(text, done) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      done(!!ok);
    } catch (_) { done(false); }
  }

  function desiredDoc() {
    var match = /^doc-(\d+)/.exec(location.hash.replace(/^#/, ''));
    if (!match) return 0;
    var n = Number(match[1]);
    return n >= 0 && n < docs.length ? n : 0;
  }

  function selectDoc(index, options) {
    options = options || {};
    if (!docs.length) return;
    current = Math.max(0, Math.min(index, docs.length - 1));
    docs.forEach(function (article, n) { article.classList.toggle('active', n === current); });
    buttons.forEach(function (button, n) {
      var on = Number(button.getAttribute('data-doc')) === current;
      button.classList.toggle('active', on);
      if (on) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
    });
    var item = data.docs[current];
    if (item) {
      if (crumb) crumb.textContent = item.title;
      if (docTitle) docTitle.textContent = item.title;
      document.title = item.title + ' · ' + data.title;
    }
    if (options.scroll) {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
    }
    if (options.updateHash) {
      try { history.replaceState(null, '', '#doc-' + current); } catch (_) { location.hash = 'doc-' + current; }
    }
    body.classList.remove('nav-open');
  }

  function setFolderOpen(open) {
    Array.prototype.slice.call(document.querySelectorAll('details.folder')).forEach(function (detail) { detail.open = open; });
  }

  function filterDocs() {
    var raw = query ? query.value.trim().toLocaleLowerCase() : '';
    var visible = 0;
    var matched = {};
    buttons.forEach(function (button) {
      var index = Number(button.getAttribute('data-doc'));
      var hay = data.docs[index] && data.docs[index].search || '';
      var ok = !raw || hay.indexOf(raw) !== -1;
      button.hidden = !ok;
      if (ok) { visible += 1; matched[index] = true; }
    });
    Array.prototype.slice.call(document.querySelectorAll('details.folder')).forEach(function (detail) {
      var has = Array.prototype.some.call(detail.querySelectorAll('.doc-button'), function (b) { return !b.hidden; });
      detail.hidden = !has;
      if (raw && has) detail.open = true;
    });
    if (empty) {
      empty.classList.toggle('visible', visible === 0);
      empty.textContent = visible === 0 ? '没有找到匹配的文档，试试别的关键词。' : '';
    }
    if (!matched[current]) {
      var first = buttons.find(function (b) { return !b.hidden; });
      if (first) selectDoc(Number(first.getAttribute('data-doc')), { updateHash: true });
    }
  }

  function updateThemeButton() {
    var button = document.getElementById('themeToggle');
    if (!button) return;
    var dark = root.getAttribute('data-theme') === 'dark';
    button.textContent = dark ? '☀ 浅色' : '☾ 深色';
    button.setAttribute('aria-label', dark ? '切到浅色主题' : '切到深色主题');
  }

  function scrollProgress() {
    if (!progress) return;
    var height = document.documentElement.scrollHeight - window.innerHeight;
    var value = height > 0 ? Math.max(0, Math.min(1, window.scrollY / height)) : 1;
    progress.style.width = (value * 100).toFixed(1) + '%';
  }

  decorate();
  buttons.forEach(function (button) {
    button.addEventListener('click', function () {
      selectDoc(Number(button.getAttribute('data-doc')), { updateHash: true, scroll: true });
      body.classList.remove('nav-open');
    });
  });
  var menu = document.getElementById('menuToggle');
  if (menu) menu.addEventListener('click', function () { body.classList.toggle('nav-open'); });
  var scrim = document.getElementById('sidebarScrim');
  if (scrim) scrim.addEventListener('click', function () { body.classList.remove('nav-open'); });
  var expand = document.getElementById('expandFolders');
  var collapse = document.getElementById('collapseFolders');
  if (expand) expand.addEventListener('click', function () { setFolderOpen(true); });
  if (collapse) collapse.addEventListener('click', function () { setFolderOpen(false); });
  if (query) query.addEventListener('input', filterDocs);
  document.addEventListener('keydown', function (event) {
    var typing = event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA');
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (query) query.focus();
    } else if (event.key === '/' && !typing) {
      event.preventDefault();
      if (query) query.focus();
    } else if (event.key === 'Escape') {
      if (body.classList.contains('nav-open')) body.classList.remove('nav-open');
      if (query && document.activeElement === query) {
        query.value = '';
        filterDocs();
        query.blur();
      }
    }
  });
  var themeButton = document.getElementById('themeToggle');
  if (themeButton) themeButton.addEventListener('click', function () {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('armywan.report.theme', next); } catch (_) {}
    updateThemeButton();
  });
  var printButton = document.getElementById('printReport');
  if (printButton) printButton.addEventListener('click', function () { window.print(); });
  window.addEventListener('hashchange', function () {
    var target = desiredDoc();
    if (target !== current) selectDoc(target, { updateHash: false });
    var headingId = location.hash.replace(/^#/, '');
    var heading = headingId && document.getElementById(headingId);
    if (heading) heading.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  window.addEventListener('scroll', scrollProgress, { passive: true });
  window.addEventListener('resize', scrollProgress);
  // A link to another Markdown document in the same report opens its section in place.
  docs.forEach(function (article, docIndex) {
    var inner = article.querySelector('.md');
    if (!inner) return;
    inner.addEventListener('click', function (event) {
      var a = event.target.closest && event.target.closest('a[href]');
      if (!a) return;
      var raw = a.getAttribute('href') || '';
      if (/^[a-z]+:/i.test(raw) || raw.charAt(0) === '#') return;
      var clean = raw.split('#')[0].replace(/\\/g, '/').replace(/^\.\//, '');
      var here = data.docs[docIndex] && data.docs[docIndex].path || '';
      var prefix = here.indexOf('/') !== -1 ? here.slice(0, here.lastIndexOf('/') + 1) : '';
      var target = data.docs.findIndex(function (item) {
        return item.path === clean || item.path === prefix + clean || item.path.endsWith('/' + clean);
      });
      if (target !== -1) {
        event.preventDefault();
        selectDoc(target, { updateHash: true, scroll: true });
      }
    });
  });
  selectDoc(desiredDoc(), { updateHash: false });
  updateThemeButton();
  scrollProgress();
})();
`

/**
 * 把一个目录中的 Markdown 生成单文件 HTML。原文件不变，只写 `report.html`。
 *
 * @param {object} options
 * @param {string} options.rootDir 任务目录或交付目录。
 * @param {string} [options.title] 页面大标题；默认用目录名。
 * @param {string} [options.subtitle] 大标题下的说明。
 * @param {string} [options.outputName] 输出文件名（只能在同一目录里）。
 * @returns {Promise<{file:string,title:string,documents:object[],attachments:object[],bytes:number}>}
 */
export async function renderReport({ rootDir, title, subtitle, outputName = REPORT_FILENAME }) {
  const root = resolve(String(rootDir))
  const filename = String(outputName)
  if (basename(filename) !== filename || !filename.toLowerCase().endsWith('.html')) {
    throw new Error(`report: outputName must be a plain .html filename: ${filename}`)
  }
  const { documents, attachments } = await collectReportSource(root)
  const reportTitle = title || `${basename(root)} · 交付报告`
  const reportSubtitle = subtitle || '由原始 Markdown 排版而成；保留表格、代码、引用与折叠目录。单文件自包含，可离线打开、随包发送或打印成 PDF。'
  const totalChars = documents.reduce((sum, doc) => sum + doc.chars, 0)
  const folders = new Set(documents.map(doc => doc.path.split('/').slice(0, -1).join('/')).filter(Boolean)).size
  const treeHtml = renderTree(buildTree(documents))
  const docsHtml = documents.length
    ? documents.map(doc => `<article class="doc${doc.index === 0 ? ' active' : ''}" id="doc-${doc.index}" data-doc="${doc.index}" data-path="${escapeHtml(doc.path)}">`
        + `<div class="doc-topline"><span class="eyebrow">交付文档</span><span class="path">${escapeHtml(doc.path)}</span><span class="doc-index">${String(doc.index + 1).padStart(2, '0')} / ${String(documents.length).padStart(2, '0')}</span></div>`
        + `<h2 class="doc-title">${escapeHtml(doc.title)}</h2>`
        + `<div class="doc-meta"><span>约 ${doc.chars.toLocaleString('zh-CN')} 字</span><span>预计阅读 ${Math.max(1, Math.round(doc.chars / 420))} 分钟</span><span>${escapeHtml(doc.path.split('/').slice(0, -1).join('/') || '根目录')}</span></div>`
        + `<div class="md">${doc.html}</div>`
        + `<div class="doc-end"><span>来源：${escapeHtml(doc.path)} · 原文保持不变</span><a href="#doc-${doc.index}">回到本文顶部 ↑</a></div></article>`).join('\n')
    : '<div class="empty-state">这个目录里暂时没有 Markdown 文档。放入 .md 文件后重新运行生成器即可。</div>'
  const searchDocs = documents.map(doc => ({ index: doc.index, title: doc.title, path: doc.path, search: doc.search }))
  const json = jsonForScript({ title: reportTitle, docs: searchDocs })
  const generatedBy = `ArmyWan · corps_deliver${documents.length ? ` · ${documents.length} 篇文档` : ''}`
  const html = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(reportTitle)}</title>
<script>document.documentElement.classList.add('js');(function(){try{var t=localStorage.getItem('armywan.report.theme');if(!t)t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';document.documentElement.setAttribute('data-theme',t)}catch(_){}})();</script>
<style>${CSS}</style>
</head>
<body>
<a class="skip-link" href="#content">跳到正文</a>
<div class="progress" id="progress" aria-hidden="true"></div>
<div class="sidebar-scrim" id="sidebarScrim"></div>
<div class="layout">
  <aside class="sidebar" id="sidebar" aria-label="交付物目录">
    <div class="brand"><span class="brand-mark" aria-hidden="true">军</span><span class="brand-text"><strong>ARMYWAN</strong><span>数字军团 · 交付报告</span></span></div>
    <div class="search-box">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-4-4"></path></svg>
      <input id="searchInput" type="search" placeholder="搜索标题与正文…" aria-label="搜索交付物" autocomplete="off">
    </div>
    <div class="sidebar-note"><span>全文搜索</span><span><kbd>Ctrl</kbd> <kbd>K</kbd> · <kbd>Esc</kbd></span></div>
    <div class="sidebar-actions"><button class="tiny-button" id="expandFolders" type="button">全部展开</button><button class="tiny-button" id="collapseFolders" type="button">全部折叠</button></div>
    <nav class="nav-tree" aria-label="文档列表">
      ${treeHtml || '<div class="sidebar-empty visible">暂无文档</div>'}
      <div class="sidebar-empty" id="sidebarEmpty" aria-live="polite"></div>
    </nav>
    ${attachmentList(attachments)}
    <p class="sidebar-foot">原始 Markdown 与 report.html 一起保存在本目录。页面资源全部内嵌，不依赖 CDN，也不会上传数据。</p>
  </aside>
  <div class="main-shell">
    <header class="topbar">
      <button class="menu-toggle" id="menuToggle" type="button" aria-label="打开目录">☰</button>
      <div class="crumb"><span class="crumb-label">交付报告</span><span>/</span><span class="crumb-title" id="topbarDocTitle">${escapeHtml(documents[0]?.title || reportTitle)}</span></div>
      <div class="topbar-actions">
        <button class="icon-button" id="printReport" type="button" title="打印整份报告，可保存为 PDF"><span aria-hidden="true">⎙</span><span class="label">打印</span></button>
        <button class="icon-button" id="themeToggle" type="button" title="切换深浅色">☾ 深色</button>
      </div>
    </header>
    <main class="content" id="content">
      <header class="hero">
        <div class="hero-top"><span class="eyebrow">DELIVERABLE REPORT · ${escapeHtml(REPORT_VERSION)}</span><span class="version-pill">report.html</span></div>
        <h1>${escapeHtml(reportTitle)}</h1>
        <p class="hero-sub">${escapeHtml(reportSubtitle)}</p>
        <div class="hero-stats">
          <div class="hero-stat"><strong>${documents.length}</strong><span>篇文档</span></div>
          <div class="hero-stat"><strong>${folders}</strong><span>个文件夹</span></div>
          <div class="hero-stat"><strong>${Math.max(0, attachments.length)}</strong><span>个附件</span></div>
          <div class="hero-stat"><strong>${totalChars.toLocaleString('zh-CN')}</strong><span>字原文</span></div>
        </div>
      </header>
      <div class="report-shell">${docsHtml}</div>
      <p class="page-footer">${escapeHtml(generatedBy)} · 自包含静态报告 · 模板 ${escapeHtml(REPORT_VERSION)}</p>
    </main>
  </div>
</div>
<script id="report-data" type="application/json">${json}</script>
<script>${CLIENT_JS}</script>
</body>
</html>
`
  const file = join(root, filename)
  await writeFile(file, html, 'utf8')
  return { file, title: reportTitle, documents: searchDocs, attachments, bytes: Buffer.byteLength(html) }
}
