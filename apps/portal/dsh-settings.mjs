import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { discoverDshBuiltinSkills, resolveDshInstallDir } from './dsh-builtin-skills.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MCP_MODULE = '@deepseek-ai/dsh-mcp-client';
const PROVIDER_ROW = 'llm-pi-ai';
const DEFAULT_MODEL_ROW = 'agent-default-model';
const PRESET_MODULE = '@deepseek-ai/dsh-agent-preset';
const QWEN_PLUGIN_ID = 'dsh-qwen-image-generate';
const QWEN_PACKAGE = '@dsh-gis/dsh-qwen-image-generate';
export const API_PROTOCOLS = ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'];
export const MCP_TRANSPORTS = ['stdio', 'streamable-http'];
// Fallback mirrors the installed dsh-qwen-image-generate 1.7.0 source. When the
// package is present we read its plain exported constants, so a newer release
// can expose new models without editing the portal.
const QWEN_MEDIA_FALLBACK = {
  imageModels: ['qwen-image-3.0-pro', 'qwen-image-2.0-pro', 'qwen-image-2.0', 'wan2.7-image', 'wan2.7-image-pro'],
  videoModels: ['wan3.0-video', 'wan3.0-video-prime', 'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v', 'happyhorse-1.1-r2v', 'happywan', 'happywan-prime', 'happywan-prime-us'],
  videoResolutions: ['480P', '720P', '1080P'],
  videoModelResolutions: { happywan: ['480P', '720P', '1080P'], 'happywan-prime': ['480P', '720P', '1080P', '4K'], 'happywan-prime-us': ['480P', '720P', '1080P', '4K'] },
  videoModelDurationRange: { happywan: [2, 45], 'happywan-prime': [2, 45], 'happywan-prime-us': [2, 45] },
  defaults: {
    apiKeyEnv: 'DASHSCOPE_API_KEY', model: 'wan2.7-image-pro', videoModel: 'wan3.0-video', videoResolution: '720P', videoRatio: '16:9', videoDuration: 5, size: '1024*1024',
    baseUrl: 'https://token-plan.maas.qianwenaiapi.com/api/v1/services/aigc/multimodal-generation/generation',
    videoBaseUrl: 'https://token-plan.maas.qianwenaiapi.com/api/v1/services/aigc/video-generation/video-synthesis',
  },
};
const HAPPYWAN_MODELS = new Set(['happywan', 'happywan-prime', 'happywan-prime-us']);

export class DshSettingsError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'DshSettingsError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

export function createDshSettings(options = {}) {
  const dshHome = path.resolve(options.dshHome ?? process.env.DSH_HOME ?? path.join(os.homedir(), '.dsh'));
  const archiveRoot = path.resolve(options.archiveRoot ?? path.join(REPO_ROOT, 'corps-archive'));
  const profileDir = path.join(dshHome, 'profiles', 'desktop');
  const patchPath = path.join(profileDir, 'cordis.patch.yml');
  const packagePath = path.join(profileDir, 'package.json');
  const backupDir = path.join(profileDir, '.armywan-backups');
  const credentialsPath = path.join(dshHome, '.credentials.yaml');
  const skillsRoot = path.join(dshHome, 'skills');
  const nodeModulesDir = path.join(profileDir, 'node_modules');
  const dshInstallDir = options.dshInstallDir === null ? '' : (options.dshInstallDir ?? resolveDshInstallDir());
  const now = typeof options.now === 'function' ? options.now : () => new Date();

  function requireProfile() {
    if (!fs.existsSync(profileDir) || !fs.existsSync(packagePath)) {
      throw new DshSettingsError(404, 'DSH_PROFILE_MISSING', `未找到 DSH profile：${profileDir}`);
    }
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
    } catch (error) {
      throw new DshSettingsError(409, 'DSH_PROFILE_UNREADABLE', `profile package.json 无法解析：${error.message}`);
    }
    return { pkg, packageText: fs.readFileSync(packagePath, 'utf8') };
  }

  function parseYamlDoc(text, label) {
    const document = YAML.parseDocument(text, { logLevel: 'silent', uniqueKeys: false });
    if (document.errors.length) {
      throw new DshSettingsError(409, 'DSH_YAML_UNREADABLE', `${label} 无法解析：${document.errors[0].message}`);
    }
    return document;
  }

  function loadPatch() {
    const { pkg } = requireProfile();
    const exists = fs.existsSync(patchPath);
    const text = exists ? fs.readFileSync(patchPath, 'utf8') : '[]\n';
    const doc = parseYamlDoc(text, 'cordis.patch.yml');
    if (!YAML.isSeq(doc.contents)) {
      throw new DshSettingsError(409, 'DSH_PATCH_SHAPE', 'cordis.patch.yml 顶层应为 YAML 列表；为避免破坏配置，本页没有修改它。');
    }
    return { pkg, exists, text, doc, seq: doc.contents };
  }

  function scalar(value) {
    return YAML.isScalar(value) || value === null || value === undefined || typeof value !== 'object' ? value?.value ?? value : undefined;
  }

  function nodePlain(node) {
    if (node === undefined) return undefined;
    try {
      if (typeof node.toJSON === 'function') return node.toJSON();
      return node;
    } catch {
      return undefined;
    }
  }

  function mapGet(map, key) {
    if (!YAML.isMap(map)) return undefined;
    return nodePlain(map.get(key, true));
  }

  function rowId(row) {
    const value = mapGet(row, 'id');
    return value === undefined || value === null ? '' : String(value);
  }

  function rowName(row) {
    const value = mapGet(row, 'name');
    return value === undefined || value === null ? '' : String(value);
  }

  function itemByRowId(seq, id) {
    return seq.items.find((item) => YAML.isMap(item) && rowId(item) === id);
  }

  // DSH patch files can contain top-level rows or groups of rows under `insert`.
  // Read both without changing the original YAML nodes (and without exposing
  // bundled row configuration), so plugin-provided models and presets are found.
  function patchRows(patch) {
    const rows = [];
    const collect = (item) => {
      if (!YAML.isMap(item)) return;
      if (item.has('insert')) {
        const inserted = item.get('insert', true);
        if (YAML.isSeq(inserted)) {
          for (const child of inserted.items) collect(child);
          return;
        }
      }
      rows.push(item);
    };
    for (const item of patch.seq.items) collect(item);
    return rows;
  }

  function itemByPatchRowId(patch, id) {
    return patchRows(patch).find((item) => rowId(item) === id);
  }

  function patchLocked() {
    return new DshSettingsError(409, 'DSH_PATCH_CHANGED', '检测到 cordis.patch.yml 刚刚被其他程序修改。请刷新后重试，本页没有覆盖外部改动。');
  }

  function stamp() {
    return now().toISOString().replace(/[:.]/g, '-');
  }

  function pruneBackups(prefix, keep) {
    try {
      const files = fs.readdirSync(backupDir).filter((name) => name.startsWith(prefix)).map((name) => {
        const full = path.join(backupDir, name);
        return { full, mtime: fs.statSync(full).mtimeMs };
      }).sort((a, b) => b.mtime - a.mtime);
      for (const file of files.slice(keep)) {
        if (path.dirname(path.resolve(file.full)) === path.resolve(backupDir)) fs.rmSync(file.full, { force: true });
      }
    } catch {
      // 备份清理失败不影响配置写入
    }
  }

  function savePatch(patch, label) {
    const current = fs.existsSync(patchPath) ? fs.readFileSync(patchPath, 'utf8') : null;
    if (patch.exists ? current !== patch.text : current !== null) throw patchLocked();
    const next = patch.doc.toString();
    let backup = null;
    fs.mkdirSync(backupDir, { recursive: true });
    if (patch.exists) {
      backup = `${label}-${stamp()}.yml`;
      const backupPath = path.join(backupDir, backup);
      fs.copyFileSync(patchPath, backupPath);
      pruneBackups(`${label}-`, 10);
    }
    const temp = `${patchPath}.armywan-${process.pid}-${Date.now()}.tmp`;
    let mode = 0o600;
    try { mode = fs.statSync(patchPath).mode & 0o777; } catch {}
    try {
      fs.writeFileSync(temp, next, { encoding: 'utf8', mode });
      fs.renameSync(temp, patchPath);
    } catch (error) {
      try { fs.rmSync(temp, { force: true }); } catch {}
      throw new DshSettingsError(500, 'DSH_PATCH_WRITE_FAILED', `写入 profile 失败：${error.message}`);
    }
    return backup;
  }

  function readCatalog() {
    const catalogPath = path.join(archiveRoot, 'catalog.json');
    if (!fs.existsSync(catalogPath)) return { skills: [], plugins: [] };
    try {
      const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      return { skills: Array.isArray(catalog.skills) ? catalog.skills : [], plugins: Array.isArray(catalog.plugins) ? catalog.plugins : [] };
    } catch {
      return { skills: [], plugins: [] };
    }
  }

  function fileHash(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  }

  function treeFiles(root) {
    const files = new Map();
    function walk(relative = '') {
      const here = relative ? path.join(root, relative) : root;
      const entries = fs.readdirSync(here, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const rel = relative ? path.join(relative, entry.name) : entry.name;
        if (entry.isDirectory()) walk(rel);
        else if (entry.isFile()) files.set(rel.split(path.sep).join('/'), fileHash(path.join(here, entry.name)));
      }
    }
    walk();
    return files;
  }

  function sameTree(a, b) {
    const fa = treeFiles(a);
    const fb = treeFiles(b);
    if (fa.size !== fb.size) return false;
    for (const [name, hash] of fa) if (fb.get(name) !== hash) return false;
    return true;
  }

  function copyTree(source, target, skip = new Set(['.git', 'node_modules'])) {
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) throw new DshSettingsError(409, 'ARCHIVE_UNSAFE', `归档含有符号链接，已停止复制：${source}`);
    if (stat.isDirectory()) {
      fs.mkdirSync(target, { recursive: true });
      for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        if (skip.has(entry.name)) continue;
        copyTree(path.join(source, entry.name), path.join(target, entry.name), skip);
      }
    } else if (stat.isFile()) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    }
  }

  // 归档中有些开发插件把原机路径脱敏为 <CORPS_HOME>。这些字面量若原样复制进
  // profile，生成好的 cordis.patch.yml 和模块顶层常量并不会因为设置了环境变量
  // 就自动恢复，因此不把这种快照当成可运行的一键安装包。
  function placeholderUsage(root) {
    const files = [];
    const needle = Buffer.from('<CORPS_HOME>');
    const visit = (dir, relative = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const nextRelative = relative ? path.join(relative, entry.name) : entry.name;
        const absolute = path.join(dir, entry.name);
        const stat = fs.lstatSync(absolute);
        if (stat.isSymbolicLink()) throw new DshSettingsError(409, 'ARCHIVE_UNSAFE', `归档含有符号链接，已停止读取：${absolute}`);
        if (stat.isDirectory()) visit(absolute, nextRelative);
        else if (stat.isFile() && fs.readFileSync(absolute).includes(needle)) files.push(nextRelative.split(path.sep).join('/'));
      }
    };
    visit(root);
    return files;
  }

  function safeArchivePath(value) {
    if (typeof value !== 'string' || !value) throw new DshSettingsError(404, 'ARCHIVE_PATH_MISSING', '归档条目缺少路径');
    const resolved = path.resolve(archiveRoot, value);
    const relative = path.relative(archiveRoot, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new DshSettingsError(409, 'ARCHIVE_UNSAFE', '归档路径越界');
    return resolved;
  }

  // catalog.json 的 archive_dir 以仓库相对路径 corps-archive/... 记录。
  function catalogArchivePath(value) {
    const normalized = String(value || '').replace(/\\/g, '/').replace(/^\.\//, '');
    return safeArchivePath(normalized.startsWith('corps-archive/') ? normalized.slice('corps-archive/'.length) : normalized);
  }

  /* ---------------- credentials ---------------- */
  function credentialsDoc(createIfMissing) {
    let text = '';
    if (fs.existsSync(credentialsPath)) {
      text = fs.readFileSync(credentialsPath, 'utf8');
    } else if (!createIfMissing) {
      return null;
    }
    let doc;
    if (!text.trim()) {
      if (!createIfMissing) return null;
      doc = new YAML.Document({ version: 1, records: {}, refs: {} });
    } else {
      doc = parseYamlDoc(text, '.credentials.yaml');
    }
    if (!YAML.isMap(doc.contents)) {
      if (!createIfMissing) return null;
      throw new DshSettingsError(409, 'DSH_CREDENTIALS_SHAPE', '凭据库顶层不是 YAML 映射；本页没有修改它。');
    }
    return { text, doc };
  }

  function credentialRecords() {
    const document = credentialsDoc(false);
    if (!document) return { exists: false, refs: new Map(), records: [] };
    const refsNode = document.doc.get('refs', true);
    const recordsNode = document.doc.get('records', true);
    const refs = new Map();
    if (YAML.isMap(refsNode)) {
      for (const item of refsNode.items) {
        const name = String(nodePlain(item.key) ?? '');
        const value = nodePlain(item.value);
        if (name && value !== undefined && value !== null) refs.set(name, String(value));
      }
    }
    let records = [];
    if (YAML.isMap(recordsNode)) {
      records = recordsNode.items.map((item) => {
        const name = String(nodePlain(item.key) ?? '');
        let kind = '';
        try {
          if (YAML.isMap(item.value)) {
            // DSH 的授权记录把类型写在记录顶层（kind: grant），payload 里是具体凭据字段。
            // 旧测试数据曾有 payload.kind；仅在顶层缺失时回退读取，绝不把 payload 值带到页面。
            const record = nodePlain(item.value) ?? {};
            const payloadNode = item.value.get('payload', true);
            const payload = YAML.isMap(payloadNode) ? nodePlain(payloadNode) ?? {} : {};
            kind = String(record.kind ?? payload.kind ?? '');
          }
        } catch {}
        return { name, kind };
      }).filter((entry) => entry.name);
    }
    return { exists: true, refs, records };
  }

  function ensureCredentialsWritable() {
    let document = credentialsDoc(true);
    if (!document) {
      document = { text: '', doc: new YAML.Document({ version: 1, records: {}, refs: {} }) };
    }
    for (const key of ['version', 'records', 'refs']) {
      if (!YAML.isMap(document.doc.get(key, true))) {
        if (key === 'version') document.doc.set('version', 1);
        else document.doc.set(key, document.doc.createNode({}));
      }
    }
    return document;
  }

  function writeCredentials(document, originalText) {
    const next = document.doc.toString();
    const temp = `${credentialsPath}.armywan-${process.pid}-${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temp, next, { encoding: 'utf8', mode: 0o600 });
      // 写前再核对：若发现并发变化，不覆盖。
      const current = fs.existsSync(credentialsPath) ? fs.readFileSync(credentialsPath, 'utf8') : null;
      if (current !== originalText) {
        try { fs.rmSync(temp, { force: true }); } catch {}
        throw new DshSettingsError(409, 'DSH_CREDENTIALS_CHANGED', '检测到 .credentials.yaml 刚刚被其他程序修改。请刷新后重试。');
      }
      fs.renameSync(temp, credentialsPath);
      try { fs.chmodSync(credentialsPath, 0o600); } catch {}
    } catch (error) {
      if (error instanceof DshSettingsError) throw error;
      try { fs.rmSync(temp, { force: true }); } catch {}
      throw new DshSettingsError(500, 'DSH_CREDENTIALS_WRITE_FAILED', `写入本机凭据库失败：${error.message}`);
    }
  }

  function maskSecret(value) {
    const chars = Array.from(value);
    if (chars.length <= 10) return '•'.repeat(10);
    return `${chars.slice(0, 4).join('')}…${chars.slice(-4).join('')}`;
  }

  function setCredential(name, input) {
    if (!/^[A-Z][A-Z0-9_]{1,127}$/.test(name)) throw new DshSettingsError(400, 'DSH_CREDENTIAL_NAME', '密钥名称需为 2–128 位大写字母、数字或下划线，且以字母开头。');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DshSettingsError(400, 'DSH_CREDENTIAL_BODY', '请提交 JSON 对象。');
    if (typeof input.value !== 'string') throw new DshSettingsError(400, 'DSH_CREDENTIAL_VALUE', '请填写 API Key（字符串）。');
    const value = input.value.trim();
    if (!value) throw new DshSettingsError(400, 'DSH_CREDENTIAL_VALUE', 'API Key 不能为空。');
    if (value.length > 8192 || /[\r\n\0]/.test(value)) throw new DshSettingsError(400, 'DSH_CREDENTIAL_VALUE', 'API Key 格式无效或过长。');
    const originalText = fs.existsSync(credentialsPath) ? fs.readFileSync(credentialsPath, 'utf8') : '';
    const document = ensureCredentialsWritable();
    document.doc.get('refs', true).set(name, value);
    writeCredentials(document, originalText);
    return { name, configured: true, preview: maskSecret(value) };
  }

  function deleteCredential(name) {
    if (!/^[A-Z][A-Z0-9_]{1,127}$/.test(name)) throw new DshSettingsError(400, 'DSH_CREDENTIAL_NAME', '密钥名称格式不正确。');
    if (!fs.existsSync(credentialsPath)) return { name, deleted: false };
    const document = credentialsDoc(true);
    if (!document) return { name, deleted: false };
    const refs = document.doc.get('refs', true);
    if (!YAML.isMap(refs) || !refs.has(name)) return { name, deleted: false };
    refs.delete(name);
    writeCredentials(document, document.text);
    return { name, deleted: true };
  }

  /* ---------------- providers / default model ---------------- */
  function providerRow(patch, create) {
    let row = itemByRowId(patch.seq, PROVIDER_ROW);
    if (!row) {
      if (!create) return null;
      row = patch.doc.createNode({ id: PROVIDER_ROW, name: '@deepseek-ai/dsh-llm-pi-ai', config: {} });
      patch.seq.items.push(row);
    }
    if (!YAML.isMap(row)) throw new DshSettingsError(409, 'DSH_PROVIDER_SHAPE', 'llm-pi-ai 行格式异常，本页没有修改它。');
    let config = row.get('config', true);
    if (!YAML.isMap(config)) {
      if (!create) return { row, config: null, providers: null };
      config = patch.doc.createNode({});
      row.set('config', config);
      config = row.get('config', true);
    }
    let providers = config.get('providers', true);
    if (!YAML.isMap(providers)) {
      if (!create) return { row, config, providers: null };
      config.set('providers', patch.doc.createNode({}));
      providers = config.get('providers', true);
    }
    return { row, config, providers };
  }

  function listProviders(patch) {
    const result = [];
    const holder = providerRow(patch, false);
    if (!holder || !holder.providers) return result;
    for (const item of holder.providers.items) {
      const id = String(nodePlain(item.key) ?? '');
      const value = nodePlain(item.value);
      if (!id || !value || typeof value !== 'object') continue;
      result.push({
        id,
        baseURL: typeof value.baseURL === 'string' ? value.baseURL : '',
        api: typeof value.api === 'string' ? value.api : '',
        apiKeyEnv: typeof value.apiKeyEnv === 'string' ? value.apiKeyEnv : '',
        apiInherited: !(typeof value.api === 'string' && value.api),
        baseURLInherited: !(typeof value.baseURL === 'string' && value.baseURL),
        extraKeys: Object.keys(value).filter((key) => !['baseURL', 'api', 'apiKeyEnv', 'models'].includes(key)),
        models: Array.isArray(value.models) ? value.models.map((model) => ({ id: String(model?.id ?? ''), name: typeof model?.name === 'string' ? model.name : '', contextWindow: typeof model?.contextWindow === 'number' ? model.contextWindow : null, maxTokens: typeof model?.maxTokens === 'number' ? model.maxTokens : null })).filter((model) => model.id) : [],
      });
    }
    return result;
  }

  function normalizeProvider(id, input) {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new DshSettingsError(400, 'DSH_PROVIDER_ID', 'Provider ID 需以小写字母开头，只含小写字母、数字和连字符（最多 48 位）。');
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DshSettingsError(400, 'DSH_PROVIDER_BODY', '请提交 Provider 配置。');
    // 与 DSH 的 PiAiProviderProfile 对齐：api 与 baseURL 都可省略，省略时继承 pi-ai 内置目录。
    // 显式填写时才校验；未知模型若不在内置目录里，仍需要自己提供明确协议与地址。
    const api = typeof input.api === 'string' ? input.api.trim() : '';
    if (api && !API_PROTOCOLS.includes(api)) throw new DshSettingsError(400, 'DSH_PROVIDER_API', `API 协议必须是：${API_PROTOCOLS.join(' / ')}。也可留空继承内置目录，但不能填写未知协议。`);
    const rawBaseURL = typeof input.baseURL === 'string' ? input.baseURL.trim() : '';
    let baseURL = '';
    if (rawBaseURL) {
      if (rawBaseURL.length > 512 || /[\s\u0000-\u001f]/.test(rawBaseURL)) throw new DshSettingsError(400, 'DSH_PROVIDER_URL', 'Base URL 格式不正确。');
      let url;
      try { url = new URL(rawBaseURL); } catch { throw new DshSettingsError(400, 'DSH_PROVIDER_URL', 'Base URL 不是有效的网址。'); }
      if (!['http:', 'https:'].includes(url.protocol)) throw new DshSettingsError(400, 'DSH_PROVIDER_URL', 'Base URL 只支持 http 或 https。');
      if (url.username || url.password) throw new DshSettingsError(400, 'DSH_PROVIDER_URL', '不要把账号或密钥写在 Base URL 中；请使用下方的 API Key 引用。');
      if (url.hash) throw new DshSettingsError(400, 'DSH_PROVIDER_URL', 'Base URL 不应包含 # 片段。');
      baseURL = rawBaseURL.replace(/\/+$/, '') || rawBaseURL;
    }
    const apiKeyEnv = typeof input.apiKeyEnv === 'string' ? input.apiKeyEnv.trim() : '';
    if (apiKeyEnv && !/^[A-Z][A-Z0-9_]{1,127}$/.test(apiKeyEnv)) throw new DshSettingsError(400, 'DSH_PROVIDER_KEY_ENV', 'API Key 引用名需为 2–128 位大写字母、数字或下划线，且以字母开头；本地免密钥服务可留空。');
    if (!Array.isArray(input.models) || input.models.length < 1) throw new DshSettingsError(400, 'DSH_PROVIDER_MODELS', '至少填写一个模型 ID。');
    if (input.models.length > 100) throw new DshSettingsError(400, 'DSH_PROVIDER_MODELS', '一个 Provider 最多填写 100 个模型 ID。');
    const models = [];
    const seen = new Set();
    for (const raw of input.models) {
      const modelId = typeof raw === 'string' ? raw.trim() : (raw && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id.trim() : '');
      if (!modelId || modelId.length > 128 || /\s/.test(modelId)) throw new DshSettingsError(400, 'DSH_PROVIDER_MODELS', `模型 ID 格式不正确：${String(modelId).slice(0, 40)}`);
      if (seen.has(modelId)) continue;
      seen.add(modelId);
      models.push(modelId);
    }
    return { baseURL, api, apiKeyEnv, models };
  }

  function saveProvider(id, input) {
    const normalized = normalizeProvider(id, input);
    const patch = loadPatch();
    const holder = providerRow(patch, true);
    const existingNode = holder.providers.get(id, true);
    const existing = nodePlain(existingNode);
    if (existingNode !== undefined && (!existing || typeof existing !== 'object' || Array.isArray(existing))) {
      throw new DshSettingsError(409, 'DSH_PROVIDER_SHAPE', `Provider ${id} 的现有配置不是映射，本页没有修改它。`);
    }
    const mergedModels = normalized.models.map((modelId) => {
      const previous = Array.isArray(existing?.models) ? existing.models.find((model) => model && String(model.id) === modelId) : null;
      return previous && typeof previous === 'object' ? { ...previous, id: modelId } : { id: modelId };
    });
    if (existing) {
      const node = holder.providers.get(id, true);
      if (normalized.baseURL) node.set('baseURL', normalized.baseURL);
      else node.delete('baseURL');
      if (normalized.api) node.set('api', normalized.api);
      else node.delete('api');
      if (normalized.apiKeyEnv) node.set('apiKeyEnv', normalized.apiKeyEnv);
      else node.delete('apiKeyEnv');
      node.set('models', patch.doc.createNode(mergedModels));
    } else {
      const entry = {
        ...(normalized.baseURL ? { baseURL: normalized.baseURL } : {}),
        ...(normalized.api ? { api: normalized.api } : {}),
        ...(normalized.apiKeyEnv ? { apiKeyEnv: normalized.apiKeyEnv } : {}),
        models: mergedModels,
      };
      holder.providers.set(id, patch.doc.createNode(entry));
    }
    const backup = savePatch(patch, 'providers');
    return { id, created: !existing, configured: false, backup, apiInherited: !normalized.api, baseURLInherited: !normalized.baseURL };
  }

  function deleteProvider(id) {
    if (!/^[a-z][a-z0-9-]{0,47}$/.test(id)) throw new DshSettingsError(400, 'DSH_PROVIDER_ID', 'Provider ID 格式不正确。');
    const patch = loadPatch();
    const holder = providerRow(patch, false);
    if (!holder || !holder.providers || !holder.providers.has(id)) throw new DshSettingsError(404, 'DSH_PROVIDER_NOT_FOUND', `没有名为 ${id} 的 Provider。`);
    const defaultRow = itemByRowId(patch.seq, DEFAULT_MODEL_ROW);
    const defaultProvider = defaultRow && YAML.isMap(defaultRow) && YAML.isMap(defaultRow.get('config', true)) ? String(mapGet(defaultRow.get('config', true), 'provider') ?? '') : '';
    if (defaultProvider === id) throw new DshSettingsError(409, 'DSH_PROVIDER_IN_USE', '这个 Provider 正被默认模型使用。请先把默认模型切换到其他 Provider，再删除。');
    holder.providers.delete(id);
    const backup = savePatch(patch, 'providers');
    return { id, deleted: true, backup };
  }

  function saveDefaultModel(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DshSettingsError(400, 'DSH_DEFAULT_MODEL_BODY', '请提交默认模型。');
    const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
    const model = typeof input.model === 'string' ? input.model.trim() : '';
    if (!provider || !model) throw new DshSettingsError(400, 'DSH_DEFAULT_MODEL', '请选择 Provider 和模型。');
    const patch = loadPatch();
    const holder = providerRow(patch, false);
    if (!holder || !holder.providers || !holder.providers.has(provider)) throw new DshSettingsError(400, 'DSH_DEFAULT_PROVIDER', '所选 Provider 不存在；请刷新页面后重试。');
    const providerValue = nodePlain(holder.providers.get(provider, true));
    const models = Array.isArray(providerValue?.models) ? providerValue.models.map((entry) => String(entry?.id ?? '')) : [];
    if (!models.includes(model)) throw new DshSettingsError(400, 'DSH_DEFAULT_MODEL_NOT_FOUND', '该模型不在所选 Provider 的模型列表中。');
    let row = itemByRowId(patch.seq, DEFAULT_MODEL_ROW);
    if (!row) {
      row = patch.doc.createNode({ id: DEFAULT_MODEL_ROW, name: '@deepseek-ai/dsh-agent-default-model', config: { provider, model } });
      patch.seq.items.push(row);
    } else {
      let config = row.get('config', true);
      if (!YAML.isMap(config)) {
        config = patch.doc.createNode({});
        row.set('config', config);
        config = row.get('config', true);
      }
      config.set('provider', provider);
      config.set('model', model);
    }
    const backup = savePatch(patch, 'default-model');
    return { provider, model, backup };
  }

  /* ---------------- MCP ---------------- */
  function bundleMcpRows(pkg, warnings) {
    const result = [];
    const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles.filter((name) => typeof name === 'string') : [];
    for (const bundleName of bundles) {
      const dir = path.join(nodeModulesDir, ...bundleName.split('/'));
      const bundlePatch = path.join(dir, 'cordis.patch.yml');
      if (!fs.existsSync(bundlePatch)) continue;
      try {
        const doc = parseYamlDoc(fs.readFileSync(bundlePatch, 'utf8'), `${bundleName}/cordis.patch.yml`);
        if (!YAML.isSeq(doc.contents)) continue;
        const collect = (row) => {
          if (YAML.isMap(row) && rowName(row) === MCP_MODULE) {
            const plain = nodePlain(row);
            if (plain && plain.id) result.push(plain);
          }
        };
        for (const item of doc.contents.items) {
          if (!YAML.isMap(item)) continue;
          if (item.has('insert')) {
            const inserted = item.get('insert', true);
            if (YAML.isSeq(inserted)) for (const row of inserted.items) collect(row);
          } else collect(item);
        }
      } catch (error) {
        warnings.push(`无法读取 ${bundleName} 的 MCP 声明：${error.message}`);
      }
    }
    return result;
  }

  function mcpEntryFromRow(row, source) {
    const config = row.config && typeof row.config === 'object' && !Array.isArray(row.config) ? row.config : {};
    const id = String(row.id ?? '');
    const transport = typeof config.transport === 'string' ? config.transport : (config.url ? 'streamable-http' : 'stdio');
    return {
      id,
      serverName: typeof config.serverName === 'string' ? config.serverName : id,
      transport,
      command: typeof config.command === 'string' ? config.command : '',
      args: Array.isArray(config.args) ? config.args.map((arg) => typeof arg === 'string' ? arg : String(nodePlain(arg) ?? '')) : [],
      cwd: typeof config.cwd === 'string' ? config.cwd : '',
      url: typeof config.url === 'string' ? config.url : '',
      envKeys: config.env && typeof config.env === 'object' && !Array.isArray(config.env) ? Object.keys(config.env) : [],
      enabled: row.disabled !== true,
      fromBundle: Boolean(source?.fromBundle),
      overridden: Boolean(source?.overridden),
      isCustom: Boolean(source?.userOwned && id.startsWith('custom-mcp-')),
      editable: Boolean(source?.userOwned && id.startsWith('custom-mcp-')),
    };
  }

  function collectMcp(pkg, patch) {
    const warnings = [];
    const effective = new Map();
    for (const row of bundleMcpRows(pkg, warnings)) {
      const id = String(row.id ?? '');
      if (id) effective.set(id, { row: { ...row }, fromBundle: true, overridden: false, userOwned: false });
    }
    const userInserted = [];
    for (const item of patch.seq.items) {
      if (!YAML.isMap(item)) continue;
      if (item.has('insert')) {
        const inserted = item.get('insert', true);
        if (YAML.isSeq(inserted)) {
          for (const rowNode of inserted.items) {
            if (YAML.isMap(rowNode) && rowName(rowNode) === MCP_MODULE) {
              const row = nodePlain(rowNode);
              if (row?.id) userInserted.push(row);
            }
          }
        }
        continue;
      }
      const id = rowId(item);
      if (!id) continue;
      const name = rowName(item);
      if (!name) {
        const existing = effective.get(id);
        if (!existing) continue;
        const override = nodePlain(item) ?? {};
        const merged = { ...existing.row };
        if (override.disabled !== undefined) merged.disabled = override.disabled;
        if (override.config !== undefined) merged.config = override.config;
        effective.set(id, { ...existing, row: merged, overridden: true });
      } else if (name === MCP_MODULE) {
        effective.set(id, { row: { ...(nodePlain(item) ?? {}) }, fromBundle: false, overridden: false, userOwned: true });
      }
    }
    for (const row of userInserted) {
      effective.set(String(row.id), { row: { ...row }, fromBundle: false, overridden: false, userOwned: true });
    }
    return { entries: [...effective.values()].map(({ row, ...source }) => mcpEntryFromRow(row, source)), warnings };
  }

  function normalizeMcpInput(input, { existing = null } = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new DshSettingsError(400, 'DSH_MCP_BODY', '请提交 MCP 配置。');
    const serverName = typeof input.serverName === 'string' ? input.serverName.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(serverName)) throw new DshSettingsError(400, 'DSH_MCP_NAME', '服务名需为 1–32 位字母、数字、下划线或连字符。');
    const transport = input.transport;
    if (!MCP_TRANSPORTS.includes(transport)) throw new DshSettingsError(400, 'DSH_MCP_TRANSPORT', '传输方式只能是 stdio 或 streamable-http。');
    if (transport === 'stdio') {
      const command = typeof input.command === 'string' ? input.command.trim() : '';
      if (!command || command.length > 1024 || /[\r\n\0]/.test(command)) throw new DshSettingsError(400, 'DSH_MCP_COMMAND', 'stdio 模式需要填写可执行文件或命令（单行）。');
      let args = [];
      if (Array.isArray(input.args)) args = input.args;
      else if (typeof input.args === 'string') args = input.args.split(/\r?\n/);
      else if (input.args !== undefined) throw new DshSettingsError(400, 'DSH_MCP_ARGS', 'args 必须是字符串数组。');
      if (args.length > 64) throw new DshSettingsError(400, 'DSH_MCP_ARGS', '启动参数最多 64 项。');
      const normalizedArgs = args.map((arg) => { if (typeof arg !== 'string') throw new DshSettingsError(400, 'DSH_MCP_ARGS', '启动参数必须是字符串。'); if (arg.length > 2048 || /[\r\n\0]/.test(arg)) throw new DshSettingsError(400, 'DSH_MCP_ARGS', '单个启动参数过长或含换行。'); return arg; }).filter((arg) => arg.length > 0);
      const cwd = typeof input.cwd === 'string' ? input.cwd.trim() : '';
      if (cwd && (cwd.length > 1024 || /[\r\n\0]/.test(cwd))) throw new DshSettingsError(400, 'DSH_MCP_CWD', '工作目录格式不正确。');
      let env = existing?.env && typeof existing.env === 'object' && !Array.isArray(existing.env) ? { ...existing.env } : {};
      let envProvided = false;
      if (input.envPairs !== undefined && input.envPairs !== null) {
        const lines = Array.isArray(input.envPairs) ? input.envPairs : (typeof input.envPairs === 'string' ? input.envPairs.split(/\r?\n/) : null);
        if (!lines) throw new DshSettingsError(400, 'DSH_MCP_ENV', '环境变量请按每行一个传递。');
        const cleaned = lines.map((line) => typeof line === 'string' ? line.trim() : '').filter(Boolean);
        if (cleaned.length > 40) throw new DshSettingsError(400, 'DSH_MCP_ENV', '环境变量最多 40 项。');
        if (cleaned.length) {
          env = {};
          envProvided = true;
          for (const line of cleaned) {
            const at = line.indexOf('=');
            if (at < 1) throw new DshSettingsError(400, 'DSH_MCP_ENV', '环境变量格式应为 KEY=VALUE，每行一项。');
            const key = line.slice(0, at).trim();
            const value = line.slice(at + 1).trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new DshSettingsError(400, 'DSH_MCP_ENV', `环境变量名无效：${key.slice(0, 40)}`);
            if (value.length > 4096 || /[\r\n\0]/.test(value)) throw new DshSettingsError(400, 'DSH_MCP_ENV', `环境变量 ${key} 的值格式不正确。`);
            env[key] = value;
          }
        }
      }
      const config = { serverName, transport: 'stdio', command, ...(normalizedArgs.length ? { args: normalizedArgs } : {}), ...(cwd ? { cwd } : {}), ...(Object.keys(env).length ? { env } : {}), failOnStartupError: false, reconnect: { enabled: true } };
      return { serverName, transport, config, envProvided };
    }
    const rawUrl = typeof input.url === 'string' ? input.url.trim() : '';
    if (!rawUrl || rawUrl.length > 2048 || /[\s\u0000-\u001f]/.test(rawUrl)) throw new DshSettingsError(400, 'DSH_MCP_URL', '请填写有效的 HTTP 服务网址。');
    let url;
    try { url = new URL(rawUrl); } catch { throw new DshSettingsError(400, 'DSH_MCP_URL', 'MCP 网址不是有效的 URL。'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new DshSettingsError(400, 'DSH_MCP_URL', 'MCP 网址只支持 http 或 https。');
    if (url.username || url.password) throw new DshSettingsError(400, 'DSH_MCP_URL', '不要把账号或密钥写进 MCP 网址。');
    return { serverName, transport: 'streamable-http', config: { serverName, transport: 'streamable-http', url: rawUrl, failOnStartupError: false, reconnect: { enabled: true } }, envProvided: false };
  }

  function nextCustomMcpId(serverName, entries) {
    const ids = new Set(entries.map((entry) => entry.id));
    const stem = `custom-mcp-${serverName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'server'}`;
    let candidate = stem;
    let suffix = 2;
    while (ids.has(candidate)) candidate = `${stem}-${suffix++}`;
    return candidate;
  }

  function saveMcp(input, existingId = null) {
    const patch = loadPatch();
    const collected = collectMcp(patch.pkg, patch).entries;
    let id = existingId;
    let index = -1;
    let existingRow = null;
    if (existingId) {
      if (!existingId.startsWith('custom-mcp-')) throw new DshSettingsError(403, 'DSH_MCP_PROTECTED', '本页只允许编辑自己创建的 custom-mcp-* 条目，不会改动内置 MCP。');
      index = patch.seq.items.findIndex((item) => YAML.isMap(item) && rowId(item) === existingId);
      if (index < 0) throw new DshSettingsError(404, 'DSH_MCP_NOT_FOUND', '没有找到这个自定义 MCP。');
      const item = patch.seq.items[index];
      if (rowName(item) !== MCP_MODULE) throw new DshSettingsError(403, 'DSH_MCP_PROTECTED', '本页只允许编辑自己创建的 custom-mcp-* 条目。');
      existingRow = nodePlain(item);
    }
    const normalized = normalizeMcpInput(input, { existing: existingRow?.config });
    if (collected.some((entry) => entry.id !== id && entry.serverName === normalized.serverName)) throw new DshSettingsError(409, 'DSH_MCP_NAME_CONFLICT', `MCP 服务名 ${normalized.serverName} 已存在，请换一个服务名。`);
    if (!existingId) id = nextCustomMcpId(normalized.serverName, collected);
    const row = { id, name: MCP_MODULE, disabled: existingRow?.disabled === true, config: normalized.config };
    if (existingId) patch.seq.items[index] = patch.doc.createNode(row);
    else patch.seq.items.push(patch.doc.createNode(row));
    const backup = savePatch(patch, 'mcp');
    return { id, serverName: normalized.serverName, created: !existingId, backup };
  }

  function deleteMcp(id) {
    if (!id.startsWith('custom-mcp-')) throw new DshSettingsError(403, 'DSH_MCP_PROTECTED', '本页只允许删除自己创建的 custom-mcp-* 条目，内置 MCP 只能停用。');
    const patch = loadPatch();
    const index = patch.seq.items.findIndex((item) => YAML.isMap(item) && rowId(item) === id && rowName(item) === MCP_MODULE);
    if (index < 0) throw new DshSettingsError(404, 'DSH_MCP_NOT_FOUND', '没有找到这个自定义 MCP。');
    patch.seq.items.splice(index, 1);
    const backup = savePatch(patch, 'mcp');
    return { id, deleted: true, backup };
  }

  function setMcpEnabled(id, input) {
    if (!input || typeof input !== 'object' || typeof input.enabled !== 'boolean') throw new DshSettingsError(400, 'DSH_MCP_ENABLED', '请提交 enabled: true 或 false。');
    const patch = loadPatch();
    const collected = collectMcp(patch.pkg, patch);
    if (!collected.entries.some((entry) => entry.id === id)) throw new DshSettingsError(404, 'DSH_MCP_NOT_FOUND', `没有找到 MCP 条目 ${id}。`);
    let row = patch.seq.items.find((item) => YAML.isMap(item) && rowId(item) === id && (rowName(item) === MCP_MODULE || !rowName(item)));
    if (row) {
      row.set('disabled', !input.enabled);
    } else {
      patch.seq.items.push(patch.doc.createNode({ id, disabled: !input.enabled }));
    }
    const backup = savePatch(patch, 'mcp');
    return { id, enabled: input.enabled, backup };
  }

  /* ---------------- skills ---------------- */
  function skillMetaText(content, fallbackName) {
    const text = typeof content === 'string' ? content : '';
    let name = fallbackName;
    let description = '';
    const match = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (match) {
      try {
        const data = YAML.parse(match[1], { logLevel: 'silent' });
        if (data && typeof data === 'object') {
          if (typeof data.name === 'string' && data.name.trim()) name = data.name.trim();
          if (typeof data.description === 'string') description = data.description.replace(/\s+/g, ' ').trim();
        }
      } catch {}
    }
    if (!description) {
      const line = text.split(/\r?\n/).find((entry) => entry.trim() && !entry.startsWith('#') && !entry.startsWith('---'));
      if (line) description = line.trim().slice(0, 300);
    }
    return { name, description };
  }

  function skillMeta(file, fallbackName) {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch {}
    return skillMetaText(text, fallbackName);
  }

  function installedSkillDirs(root) {
    const result = new Map();
    if (!fs.existsSync(root)) return result;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const file = path.join(root, entry.name, 'SKILL.md');
      if (fs.existsSync(file)) result.set(entry.name, file);
    }
    return result;
  }

  function listSkills(pkg, warnings = []) {
    const catalog = readCatalog();
    const skills = [];
    const globalSkills = installedSkillDirs(skillsRoot);
    const archiveIds = new Set(catalog.skills.map((skill) => String(skill.id)));
    for (const skill of catalog.skills) {
      const id = String(skill.id);
      let archiveDir;
      try { archiveDir = catalogArchivePath(skill.archive_dir || path.join('skills', id)); } catch { continue; }
      if (!fs.existsSync(path.join(archiveDir, 'SKILL.md'))) continue;
      const target = path.join(skillsRoot, id);
      const file = path.join(target, 'SKILL.md');
      const installed = fs.existsSync(file);
      let status = 'not-installed';
      if (installed) status = fs.existsSync(target) && sameTree(archiveDir, target) ? 'installed' : 'modified';
      skills.push({ key: `archive:${id}`, id, name: String(skill.name || id), description: String(skill.description || ''), origin: 'archive', source: String(skill.source || ''), sourceUrl: String(skill.source_url || ''), archivePath: String(skill.archive_dir || ''), installed, status, installable: status === 'not-installed' });
    }
    for (const [id, file] of globalSkills) {
      if (archiveIds.has(id)) continue;
      const meta = skillMeta(file, id);
      skills.push({ key: `global:${id}`, id: meta.name || id, name: meta.name || id, description: meta.description, origin: 'global', source: '本机 DSH 全局技能', sourceUrl: '', archivePath: '', installed: true, status: 'installed', installable: false });
    }
    const builtin = discoverDshBuiltinSkills({ installDir: dshInstallDir, profilePackage: pkg, nodeModulesDir });
    warnings.push(...builtin.warnings);
    for (const entry of builtin.entries) {
      const meta = typeof entry.text === 'string'
        ? skillMetaText(entry.text, entry.fallbackName)
        : { name: entry.name || entry.fallbackName, description: entry.description || '' };
      const source = entry.sourceKind === 'runtime-market'
        ? 'dshmarket 运行时注册（从已启用插件源码静态识别，未执行插件代码）'
        : `DSH 安装包内置 · ${entry.packageName}/${entry.relativePath}`;
      skills.push({
        key: entry.key,
        id: entry.id || meta.name || entry.fallbackName,
        name: meta.name || entry.fallbackName,
        description: meta.description,
        origin: 'builtin',
        source,
        sourceUrl: '',
        archivePath: '',
        installed: true,
        status: 'builtin',
        installable: false,
      });
    }
    const packageNames = new Set([...Object.keys(pkg?.dependencies ?? {}), ...(Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles.filter((name) => typeof name === 'string') : [])]);
    const seenBundled = new Set();
    for (const packageName of packageNames) {
      const dir = path.join(nodeModulesDir, ...packageName.split('/'));
      if (!fs.existsSync(dir)) continue;
      const candidates = [];
      if (fs.existsSync(path.join(dir, 'SKILL.md'))) candidates.push(path.join(dir, 'SKILL.md'));
      const sub = path.join(dir, 'skills');
      if (fs.existsSync(sub) && fs.statSync(sub).isDirectory()) {
        for (const entry of fs.readdirSync(sub, { withFileTypes: true })) {
          if (entry.isDirectory() && fs.existsSync(path.join(sub, entry.name, 'SKILL.md'))) candidates.push(path.join(sub, entry.name, 'SKILL.md'));
        }
      }
      for (const file of candidates) {
        const real = path.resolve(file);
        if (seenBundled.has(real.toLowerCase())) continue;
        seenBundled.add(real.toLowerCase());
        const fallback = path.basename(path.dirname(file)) === 'skills' ? path.basename(path.dirname(path.dirname(file))) : path.basename(dir);
        const id = path.basename(path.dirname(file)) === 'skills' ? path.basename(path.dirname(dir)) : packageName;
        const meta = skillMeta(file, id);
        skills.push({ key: `bundled:${packageName}:${file}`, id: meta.name || fallback, name: meta.name || fallback, description: meta.description, origin: 'bundled', source: `${packageName} 随插件附带`, sourceUrl: '', archivePath: '', installed: true, status: 'bundled', installable: false });
      }
    }
    for (const dir of [path.join(os.homedir(), '.agents', 'skills'), path.join(os.homedir(), '.codex', 'skills')]) {
      if (!fs.existsSync(dir)) continue;
      const codex = dir.includes(`${path.sep}.codex${path.sep}`);
      const entries = fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (codex && entry.isDirectory() && entry.name === '.system') {
          return fs.readdirSync(path.join(dir, entry.name), { withFileTypes: true }).map((child) => ({
            name: child.name, isDirectory: () => child.isDirectory(), nested: entry.name,
          }));
        }
        return [{ name: entry.name, isDirectory: () => entry.isDirectory(), nested: '' }];
      });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const file = path.join(dir, entry.nested, entry.name, 'SKILL.md');
        if (!fs.existsSync(file)) continue;
        const meta = skillMeta(file, entry.name);
        const label = entry.nested ? `${entry.nested}/${entry.name}` : entry.name;
        skills.push({ key: `external:${file}`, id: meta.name || label, name: meta.name || entry.name, description: meta.description, origin: codex ? 'codex' : 'agents', source: codex ? '本机 Codex 技能目录（只读展示）' : '本机 .agents 技能目录（只读展示）', sourceUrl: '', archivePath: '', installed: true, status: 'external', installable: false });
      }
    }
    return skills;
  }

  function installSkill(id) {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(id)) throw new DshSettingsError(400, 'DSH_SKILL_ID', 'Skill ID 格式不正确。');
    const skill = readCatalog().skills.find((entry) => String(entry.id) === id);
    if (!skill) throw new DshSettingsError(404, 'DSH_SKILL_NOT_FOUND', '军团技能归档中没有这个 Skill。');
    const source = catalogArchivePath(skill.archive_dir || path.join('skills', id));
    if (!fs.existsSync(path.join(source, 'SKILL.md'))) throw new DshSettingsError(404, 'DSH_SKILL_ARCHIVE_MISSING', '技能归档缺少 SKILL.md。');
    const target = path.join(skillsRoot, id);
    if (fs.existsSync(path.join(target, 'SKILL.md'))) {
      if (sameTree(source, target)) return { id, installed: true, changed: false, target: `~/.dsh/skills/${id}/SKILL.md` };
      throw new DshSettingsError(409, 'DSH_SKILL_CONFLICT', '这个技能已经安装，且本地内容与归档不同。为避免覆盖你的修改，本页不覆盖已安装技能。');
    }
    if (fs.existsSync(target)) throw new DshSettingsError(409, 'DSH_SKILL_CONFLICT', `目标目录已存在但没有 SKILL.md：${target}`);
    fs.mkdirSync(skillsRoot, { recursive: true });
    const stage = path.join(skillsRoot, `.armywan-stage-${id}-${process.pid}-${Date.now()}`);
    try {
      copyTree(source, stage);
      fs.renameSync(stage, target);
    } catch (error) {
      try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
      if (error instanceof DshSettingsError) throw error;
      throw new DshSettingsError(500, 'DSH_SKILL_INSTALL_FAILED', `安装 Skill 失败：${error.message}`);
    }
    return { id, installed: true, changed: true, target: `~/.dsh/skills/${id}/SKILL.md` };
  }

  /* ---------------- plugins ---------------- */
  function readPackageInfo(dir, name) {
    const file = path.join(dir, 'package.json');
    if (!fs.existsSync(file)) return null;
    try {
      const info = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { info, file };
    } catch {
      return null;
    }
  }

  function listPlugins(pkg, packageText) {
    let profilePkg = pkg;
    try { profilePkg = JSON.parse(packageText); } catch {}
    const dependencies = profilePkg?.dependencies && typeof profilePkg.dependencies === 'object' ? profilePkg.dependencies : {};
    const bundles = Array.isArray(profilePkg?.dsh?.profile?.bundles) ? profilePkg.dsh.profile.bundles.filter((name) => typeof name === 'string') : [];
    const bundleSet = new Set(bundles);
    const names = new Set([...Object.keys(dependencies), ...bundles]);
    const installed = [...names].sort().map((name) => {
      const dir = path.join(nodeModulesDir, ...name.split('/'));
      const found = readPackageInfo(dir, name);
      const builtin = name.startsWith('@deepseek-ai/');
      return { name, title: typeof found?.info?.displayName === 'string' ? found.info.displayName : '', version: String(found?.info?.version ?? (builtin ? '' : dependencies[name] ?? '')), description: typeof found?.info?.description === 'string' ? found.info.description : '', builtin, kind: builtin ? '内置' : '第三方', installed: Boolean(found), enabled: bundleSet.has(name), path: name };
    });
    const catalog = readCatalog().plugins;
    const archived = [];
    for (const plugin of catalog) {
      const packageName = String(plugin.package_name || '');
      const dependencyDir = packageName ? path.join(nodeModulesDir, ...packageName.split('/')) : '';
      const physical = Boolean(dependencyDir && readPackageInfo(dependencyDir, packageName));
      const registered = Boolean(packageName) && (Object.hasOwn(dependencies, packageName) || bundleSet.has(packageName));
      const isInstalled = physical && registered;
      let status = 'missing';
      let placeholderFiles = [];
      if (isInstalled) {
        try {
          const archiveDir = catalogArchivePath(plugin.archive_dir || path.join('plugins', plugin.id));
          status = sameTree(archiveDir, dependencyDir) ? 'same' : 'modified';
        } catch { status = 'modified'; }
      } else if (physical || registered) status = 'incomplete';
      try { placeholderFiles = placeholderUsage(catalogArchivePath(plugin.archive_dir || path.join('plugins', plugin.id))); } catch {}
      archived.push({ id: String(plugin.id), packageName, name: String(plugin.name || packageName), title: String(plugin.title || ''), version: String(plugin.version || ''), description: String(plugin.description || ''), archivePath: String(plugin.archive_dir || ''), status, installed: isInstalled, installable: status === 'missing' && placeholderFiles.length === 0, enabled: bundleSet.has(packageName), requiresMaterialization: placeholderFiles.length > 0, placeholderFiles: placeholderFiles.length, placeholderPaths: placeholderFiles });
    }
    return { installed, archived };
  }

  function listAgentPresets(patch) {
    const seen = new Set();
    const rows = [];
    for (const row of patchRows(patch)) {
      if (rowName(row) !== PRESET_MODULE) continue;
      const id = rowId(row);
      const config = row.get('config', true);
      const configId = String(mapGet(config, 'id') ?? '');
      if (!id || seen.has(id)) continue;
      const name = String(mapGet(config, 'name') ?? id);
      const description = String(mapGet(config, 'description') ?? '');
      const rawOrder = mapGet(config, 'order');
      const numericOrder = rawOrder === null || rawOrder === undefined || rawOrder === '' ? NaN : Number(rawOrder);
      seen.add(id);
      rows.push({
        id, configId: configId || id, name, description,
        order: Number.isFinite(numericOrder) ? numericOrder : null,
        enabled: !Boolean(mapGet(row, 'disabled')),
      });
    }
    return rows.sort((a, b) => (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  }

  function extractStringArray(source, name) {
    const match = source.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`));
    if (!match) return null;
    const values = [...match[1].matchAll(/['"]([A-Za-z0-9][A-Za-z0-9._-]{0,80})['"]/g)].map((entry) => entry[1]);
    return values.length ? [...new Set(values)] : null;
  }

  function extractScalar(source, name) {
    const match = source.match(new RegExp(`export\\s+const\\s+${name}\\s*=\\s*(?:'([^']*)'|"([^"]*)"|(-?\\d+(?:\\.\\d+)?))`));
    if (!match) return undefined;
    if (match[3] !== undefined) return Number(match[3]);
    return match[1] ?? match[2] ?? undefined;
  }

  function extractLiteralObject(source, name) {
    const start = source.indexOf(`export const ${name}`);
    if (start < 0) return null;
    const open = source.indexOf('{', start);
    if (open < 0) return null;
    let depth = 0;
    let end = -1;
    for (let index = open; index < source.length; index += 1) {
      if (source[index] === '{') depth += 1;
      else if (source[index] === '}') {
        depth -= 1;
        if (depth === 0) { end = index; break; }
      }
    }
    if (end < 0) return null;
    const body = source.slice(open + 1, end);
    const result = {};
    const entries = /(?:'([^']+)'|"([^"]+)"|([A-Za-z0-9_$-]+))\s*:\s*\[([^\]]*)\]/g;
    for (const match of body.matchAll(entries)) {
      const key = match[1] ?? match[2] ?? match[3];
      const values = [];
      for (const value of match[4].matchAll(/'([^']+)'|"([^"]+)"|(-?\d+(?:\.\d+)?)/g)) {
        values.push(value[3] !== undefined ? Number(value[3]) : (value[1] ?? value[2]));
      }
      if (values.length) result[key] = values;
    }
    return Object.keys(result).length ? result : null;
  }

  function readQwenCatalog(pluginDir) {
    const catalog = structuredClone(QWEN_MEDIA_FALLBACK);
    let catalogSource = 'built-in-fallback';
    try {
      const source = fs.readFileSync(path.join(pluginDir, 'src', 'config.js'), 'utf8');
      const imageModels = extractStringArray(source, 'KNOWN_MODELS');
      const videoModels = extractStringArray(source, 'KNOWN_VIDEO_MODELS');
      const videoResolutions = extractStringArray(source, 'VIDEO_RESOLUTIONS');
      const videoModelResolutions = extractLiteralObject(source, 'VIDEO_MODEL_RESOLUTIONS');
      const videoModelDurationRange = extractLiteralObject(source, 'VIDEO_MODEL_DURATION_RANGE');
      if (imageModels) catalog.imageModels = imageModels;
      if (videoModels) catalog.videoModels = videoModels;
      if (videoResolutions) catalog.videoResolutions = videoResolutions;
      if (videoModelResolutions) catalog.videoModelResolutions = videoModelResolutions;
      if (videoModelDurationRange) {
        catalog.videoModelDurationRange = Object.fromEntries(Object.entries(videoModelDurationRange).filter((entry) => Array.isArray(entry[1]) && entry[1].length === 2 && entry[1].every(Number.isFinite)));
      }
      const scalarMap = { apiKeyEnv: 'DEFAULT_API_KEY_ENV', model: 'DEFAULT_MODEL', videoModel: 'DEFAULT_VIDEO_MODEL', videoResolution: 'DEFAULT_VIDEO_RESOLUTION', videoRatio: 'DEFAULT_VIDEO_RATIO', videoDuration: 'DEFAULT_VIDEO_DURATION', size: 'DEFAULT_SIZE', baseUrl: 'DEFAULT_BASE_URL', videoBaseUrl: 'DEFAULT_VIDEO_BASE_URL' };
      for (const [key, exportName] of Object.entries(scalarMap)) {
        const value = extractScalar(source, exportName);
        if (value !== undefined && value !== '') catalog.defaults[key] = value;
      }
      catalogSource = 'installed-source';
    } catch {
      // A missing or unexpectedly shaped package falls back to the pinned catalog;
      // reading configuration never executes package code.
    }
    return { ...catalog, catalogSource };
  }

  function videoEndpointStatus(model, videoBaseUrl) {
    let host = '';
    try { host = new URL(videoBaseUrl).hostname.toLowerCase(); } catch {}
    if (host === 'dashscope.aliyuncs.com') return HAPPYWAN_MODELS.has(model) ? 'current-endpoint' : 'needs-other-endpoint';
    if (host.includes('token-plan')) return HAPPYWAN_MODELS.has(model) ? 'needs-other-endpoint' : 'current-endpoint';
    return 'unverified';
  }

  function listMedia(patch, refs) {
    const rows = patchRows(patch).filter((row) => rowId(row) === QWEN_PLUGIN_ID || rowName(row) === QWEN_PACKAGE);
    const plugins = [];
    const models = [];
    const warnings = [];
    for (const row of rows) {
      const packageName = rowName(row) === QWEN_PACKAGE ? QWEN_PACKAGE : rowName(row);
      if (packageName !== QWEN_PACKAGE) {
        warnings.push(`媒体插件 ${rowId(row)} 使用未识别的包 ${packageName || '（空）'}，未纳入声明目录。`);
        continue;
      }
      const config = mapGet(row, 'config');
      const sourceConfig = config && typeof config === 'object' && !Array.isArray(config) ? config : {};
      const pluginDir = path.join(nodeModulesDir, ...packageName.split('/'));
      const info = readPackageInfo(pluginDir, packageName);
      const catalog = readQwenCatalog(pluginDir);
      const defaults = catalog.defaults;
      const textConfig = (key, fallback = '') => typeof sourceConfig[key] === 'string' && sourceConfig[key].trim() ? sourceConfig[key].trim() : fallback;
      const numberConfig = (key, fallback) => {
        const value = Number(sourceConfig[key]);
        return Number.isFinite(value) && value > 0 ? value : fallback;
      };
      const apiKeyEnv = textConfig('apiKeyEnv', defaults.apiKeyEnv);
      const credentialStatus = apiKeyEnv ? (refs.has(apiKeyEnv) ? 'configured' : 'reference-missing') : 'not-required';
      const defaultImageModel = textConfig('defaultModel', defaults.model);
      const defaultVideoModel = textConfig('defaultVideoModel', defaults.videoModel);
      const baseUrl = textConfig('baseUrl', defaults.baseUrl);
      const videoBaseUrl = textConfig('videoBaseUrl', defaults.videoBaseUrl);
      const videoDefaults = {
        resolution: textConfig('defaultVideoResolution', defaults.videoResolution),
        ratio: textConfig('defaultVideoRatio', defaults.videoRatio),
        duration: numberConfig('defaultVideoDuration', defaults.videoDuration),
      };
      const plugin = {
        id: rowId(row) || QWEN_PLUGIN_ID, packageName,
        title: typeof info?.info?.displayName === 'string' && info.info.displayName ? info.info.displayName : 'Qwen 图像 / 视频生成',
        description: typeof info?.info?.description === 'string' ? info.info.description : '',
        version: String(info?.info?.version ?? ''), installed: Boolean(info), enabled: !Boolean(mapGet(row, 'disabled')),
        catalogSource: catalog.catalogSource, apiKeyEnv, credentialStatus,
        baseUrl, videoBaseUrl, defaultImageModel, defaultVideoModel,
        imageSize: textConfig('defaultSize', defaults.size), videoDefaults,
        outputDir: textConfig('outputDir', ''),
        counts: { image: catalog.imageModels.length, video: catalog.videoModels.length, total: catalog.imageModels.length + catalog.videoModels.length },
      };
      plugins.push(plugin);
      for (const id of catalog.imageModels) {
        models.push({ id, category: 'image', pluginId: plugin.id, packageName, default: id === defaultImageModel });
      }
      for (const id of catalog.videoModels) {
        const resolutions = Array.isArray(catalog.videoModelResolutions[id]) && catalog.videoModelResolutions[id].length ? catalog.videoModelResolutions[id] : catalog.videoResolutions;
        const range = Array.isArray(catalog.videoModelDurationRange[id]) && catalog.videoModelDurationRange[id].length === 2 ? catalog.videoModelDurationRange[id] : [2, 30];
        models.push({ id, category: 'video', pluginId: plugin.id, packageName, default: id === defaultVideoModel, resolutions: [...resolutions], durationRange: [...range], endpointStatus: videoEndpointStatus(id, videoBaseUrl) });
      }
      if (!info) warnings.push(`媒体插件 ${plugin.id} 已写入 profile，但本机 node_modules 中未找到 ${packageName}；使用内置目录回退展示。`);
      if (credentialStatus === 'reference-missing') warnings.push(`媒体插件 ${plugin.id} 需要凭据引用 ${apiKeyEnv}，但 .credentials.yaml 中没有读到它；DSH 也可能从启动环境读取，本页未做生成探测，不能据此断言不可调用。`);
      if (!catalog.imageModels.includes(defaultImageModel)) warnings.push(`媒体插件 ${plugin.id} 的默认图像模型 ${defaultImageModel} 不在声明目录中。`);
      if (!catalog.videoModels.includes(defaultVideoModel)) warnings.push(`媒体插件 ${plugin.id} 的默认视频模型 ${defaultVideoModel} 不在声明目录中。`);
      const incompatible = models.filter((entry) => entry.pluginId === plugin.id && entry.category === 'video' && entry.endpointStatus === 'needs-other-endpoint').length;
      if (incompatible) warnings.push(`媒体插件 ${plugin.id} 声明了 ${incompatible} 个视频模型与当前视频端点不匹配；切换端点前不能把它们当作可直接调用。`);
    }
    return { plugins, models, warnings };
  }

  function installPlugin(id) {
    if (!/^[a-z0-9][a-z0-9-]{0,96}$/.test(id)) throw new DshSettingsError(400, 'DSH_PLUGIN_ID', '插件 ID 格式不正确。');
    const plugin = readCatalog().plugins.find((entry) => String(entry.id) === id);
    if (!plugin) throw new DshSettingsError(404, 'DSH_PLUGIN_NOT_FOUND', '军团插件归档中没有这个插件。');
    const source = catalogArchivePath(plugin.archive_dir || path.join('plugins', id));
    const infoPack = readPackageInfo(source, plugin.package_name);
    if (!infoPack?.info?.name) throw new DshSettingsError(404, 'DSH_PLUGIN_ARCHIVE_MISSING', '插件归档缺少有效的 package.json。');
    const packageName = String(infoPack.info.name);
    if (plugin.package_name && packageName !== plugin.package_name) throw new DshSettingsError(409, 'DSH_PLUGIN_ARCHIVE_INVALID', '插件归档 package.json 与目录索引不一致。');
    if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(packageName)) throw new DshSettingsError(409, 'DSH_PLUGIN_ARCHIVE_INVALID', '插件包名格式无效。');
    const placeholderFiles = placeholderUsage(source);
    if (placeholderFiles.length) throw new DshSettingsError(409, 'DSH_PLUGIN_PLACEHOLDER_PATHS', `归档插件含 <CORPS_HOME> 占位路径（${placeholderFiles.length} 个文件：${placeholderFiles.slice(0, 4).join('、')}${placeholderFiles.length > 4 ? ' 等' : ''}）。直接复制后无法保证运行，本页没有安装、也没有改动 profile；请从原开发目录安装，或先准备已替换路径的归档快照。`);
    const loaded = requireProfile();
    const originalText = loaded.packageText;
    const pkg = JSON.parse(originalText);
    const dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : (pkg.dependencies = {});
    const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : (pkg.dsh = pkg.dsh || {}, pkg.dsh.profile = pkg.dsh.profile || {}, pkg.dsh.profile.bundles = []);
    const target = path.join(nodeModulesDir, ...packageName.split('/'));
    const physical = fs.existsSync(target);
    if (physical || Object.hasOwn(dependencies, packageName) || bundles.includes(packageName)) {
      if (physical && (Object.hasOwn(dependencies, packageName) || bundles.includes(packageName))) return { id, packageName, installed: true, changed: false };
      throw new DshSettingsError(409, 'DSH_PLUGIN_INCOMPLETE', 'profile 中已存在同名插件的残留文件或登记。为避免覆盖，本页没有改动；请先在 DSH 中核对。');
    }
    fs.mkdirSync(nodeModulesDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    const backup = `package-${stamp()}.json`;
    fs.writeFileSync(path.join(backupDir, backup), originalText, 'utf8');
    pruneBackups('package-', 10);
    const stage = path.join(nodeModulesDir, `.armywan-stage-${Date.now()}-${process.pid}`);
    let moved = false;
    try {
      copyTree(source, stage);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(stage, target);
      moved = true;
      const current = fs.existsSync(packagePath) ? fs.readFileSync(packagePath, 'utf8') : null;
      if (current !== originalText) throw new DshSettingsError(409, 'DSH_PROFILE_CHANGED', '检测到 package.json 刚刚被其他程序修改。请刷新后重试。');
      dependencies[packageName] = String(infoPack.info.version || plugin.version || '0.0.0');
      if ((fs.existsSync(path.join(source, 'cordis.patch.yml')) || plugin.has_cordis_patch) && !bundles.includes(packageName)) bundles.push(packageName);
      const temp = `${packagePath}.armywan-${process.pid}-${Date.now()}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
      fs.renameSync(temp, packagePath);
    } catch (error) {
      try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
      if (moved) {
        const relative = path.relative(nodeModulesDir, target);
        if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
          try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
        }
      }
      if (error instanceof DshSettingsError) throw error;
      throw new DshSettingsError(500, 'DSH_PLUGIN_INSTALL_FAILED', `安装插件到 profile 失败：${error.message}`);
    }
    return { id, packageName, installed: true, changed: true, backup, restartRequired: true };
  }

  /* ---------------- profile snapshot (Git archive of local runtime state) ---------------- */
  // 把本机 profile 的“非密钥配置”导出进仓库 corps-archive/profile-snapshot/：
  // cordis.patch.yml、package.json、pnpm-workspace.yaml、cordis.yml 与 .credentials.yaml 的
  // 引用名单。凭据值、账号授权记录、会话、日志、缓存、node_modules 一律不进 Git。
  const SNAPSHOT_DIR_NAME = 'profile-snapshot';
  const SNAPSHOT_FILES = ['cordis.patch.yml', 'package.json', 'pnpm-workspace.yaml', 'cordis.yml'];
  const SNAPSHOT_SKIP_SEGMENTS = new Set(['node_modules', '.git', '.armywan-backups', 'backups']);

  function snapshotRoot() {
    return path.join(archiveRoot, SNAPSHOT_DIR_NAME);
  }

  // 快照目录是 archiveRoot（默认仓库内 corps-archive/），但测试夹具会把它指到系统临时目录；
  // 守卫只要求目标落在快照根内，防止名称越界写盘。
  function withinSnapshot(candidate) {
    const relative = path.relative(snapshotRoot(), candidate);
    return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
  }

  function snapshotSecretFindings(text) {
    const findings = [];
    const patterns = [
      ['sk-sp-', /sk-sp-[A-Za-z0-9_-]{8,}/g],
      ['sk-32hex', /\bsk-[0-9a-f]{32}\b/g],
      ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g],
      ['bearer-token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi],
      ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
      ['pem-private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
      // 只匹配“用户名:密码@”形态；不能匹配 https://host/path，否则合法端点会被误判。
      ['url-basic-auth', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s@]+@[a-z0-9.-]+\//gi],
    ];
    for (const [label, pattern] of patterns) {
      const hits = [...text.matchAll(pattern)];
      if (hits.length) findings.push(`${label}×${hits.length}`);
    }
    return findings;
  }

  // Git 归档不能记录本机用户名路径。用可识别的占位符替换 Windows 用户目录
  // （盘符:/Users/<用户名> 的 Windows 用户目录），其余路径段保留供人工改用。
  function sanitizeSnapshotText(text) {
    return text
      .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s"'`]+/gi, '<USER_HOME>')
      // 开发期根目录同样不进入 Git；保留其他路径段，恢复前需替换为真实仓库位置。
      .replace(/[A-Za-z]:[\\/]+数字军团[\\/]+ArmyWan/gi, '<CORPS_HOME>');
  }

  function credentialRefNames() {
    try {
      const document = parseYamlDoc(fs.readFileSync(credentialsPath, 'utf8'), '凭据库');
      const refs = document.toJS()?.refs;
      return refs && typeof refs === 'object' && !Array.isArray(refs) ? Object.keys(refs).sort() : [];
    } catch {
      return [];
    }
  }

  function buildSnapshotBundle() {
    const files = [];
    const missing = [];
    for (const name of SNAPSHOT_FILES) {
      const absolute = path.join(profileDir, name);
      if (!fs.existsSync(absolute)) { missing.push(name); continue; }
      const text = sanitizeSnapshotText(fs.readFileSync(absolute, 'utf8'));
      const findings = snapshotSecretFindings(text);
      if (findings.length) {
        throw new DshSettingsError(409, 'SNAPSHOT_SECRET_SUSPECTED', `profile 的 ${name} 里疑似出现密钥形态的值（${findings.join('、')}）。快照不会写入这类内容；请先改用凭据引用再导出。`);
      }
      files.push({ name, text });
    }
    const refNames = credentialRefNames();
    files.push({
      name: 'credentials.refs.txt',
      text: `# 本机 .credentials.yaml 的引用名单（只有名字，没有任何值）。\n# 值必须留在本机凭据库，恢复时由创始人重新录入。\n${refNames.join('\n')}\n`,
    });
    return { files, missing, refCount: refNames.length };
  }

  function snapshotDiffState() {
    const root = snapshotRoot();
    if (!fs.existsSync(root)) return { exists: false, changed: [], unchanged: [], added: [], removed: [], lastSnapshotAt: null };
    const bundle = buildSnapshotBundle();
    const disk = new Map();
    const walk = (dir, rel = '') => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (SNAPSHOT_SKIP_SEGMENTS.has(entry.name)) continue;
        const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(absolute, nextRel);
        else if (entry.isFile()) disk.set(nextRel, fileHash(absolute));
      }
    };
    walk(root);
    const live = new Map(bundle.files.map((file) => [file.name, crypto.createHash('sha256').update(file.text, 'utf8').digest('hex')]));
    const changed = [];
    const unchanged = [];
    const added = [];
    for (const [name, hash] of live) {
      if (!disk.has(name)) added.push(name);
      else if (disk.get(name) !== hash) changed.push(name);
      else unchanged.push(name);
    }
    // MANIFEST.md 由 saveProfileSnapshot 写入，本身不参与“与本机配置”的差异计算；单独统计为 removed 会误导。
    const removed = [...disk.keys()].filter((name) => !live.has(name) && name !== 'MANIFEST.md');
    let lastSnapshotAt = null;
    try { lastSnapshotAt = fs.statSync(path.join(root, 'MANIFEST.md')).mtime.toISOString(); } catch {}
    return { exists: true, changed, unchanged, added, removed, lastSnapshotAt, fileCount: live.size };
  }

  function saveProfileSnapshot() {
    const bundle = buildSnapshotBundle();
    const before = snapshotDiffState();
    if (!bundle.files.length) throw new DshSettingsError(409, 'SNAPSHOT_EMPTY', 'profile 目录里没有任何可导出的配置文件。');
    const root = snapshotRoot();
    fs.mkdirSync(root, { recursive: true });
    const written = [];
    for (const file of bundle.files) {
      const target = path.join(root, file.name);
      if (!withinSnapshot(target)) throw new DshSettingsError(409, 'SNAPSHOT_PATH_OUTSIDE_REPO', '快照目标越出归档目录，已停止。');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.text, 'utf8');
      written.push(file.name);
    }
    const manifest = [
      '# Profile 快照清单',
      '',
      `- 来源：本机 DSH profile \`profiles/desktop\`（个人目录路径已替换为 \`<USER_HOME>\`）`,
      `- 导出时间：${now().toISOString()}`,
      `- 文件：${written.join('、')}`,
      `- 凭据引用：${bundle.refCount} 个（仅名称，无值）`,
      ...(bundle.missing.length ? [`- 本机缺失未导出：${bundle.missing.join('、')}`] : []),
      '',
      '本快照只包含 profile 的非密钥配置，供换机或重装后对照恢复。它不含 API Key 值、账号授权记录、会话、日志、缓存和 node_modules；个人目录路径已替换为 `<USER_HOME>`。第三方 npm 依赖需按 package.json 重新安装，含 `<CORPS_HOME>` 或 `<USER_HOME>` 占位的 patch 仍需人工物化。',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(root, 'MANIFEST.md'), manifest, 'utf8');
    return {
      written,
      missing: bundle.missing,
      refCount: bundle.refCount,
      previousChanged: before.changed.length + before.added.length + before.removed.length,
      gitHint: '用 git add corps-archive/profile-snapshot && git commit 提交；门户不会自动改写 Git 历史。',
    };
  }

  /* ---------------- aggregate state ---------------- */
  function getState() {
    const warnings = [];
    let profile = null;
    let patch = null;
    try {
      const loaded = requireProfile();
      profile = loaded.pkg;
      patch = loadPatch();
    } catch (error) {
      warnings.push(error.message);
    }
    let credentials = { exists: false, refs: new Map(), records: [] };
    try { credentials = credentialRecords(); } catch (error) { warnings.push(error.message); }
    const providers = patch ? listProviders(patch) : [];
    let defaultModel = { provider: '', model: '' };
    if (patch) {
      const row = itemByPatchRowId(patch, DEFAULT_MODEL_ROW);
      if (row && YAML.isMap(row) && YAML.isMap(row.get('config', true))) {
        defaultModel = { provider: String(mapGet(row.get('config', true), 'provider') ?? ''), model: String(mapGet(row.get('config', true), 'model') ?? '') };
      }
    }
    const mcp = patch && profile ? collectMcp(profile, patch) : { entries: [], warnings: [] };
    warnings.push(...mcp.warnings);
    const presets = patch ? listAgentPresets(patch) : [];
    const media = patch ? listMedia(patch, credentials.refs) : { plugins: [], models: [], warnings: [] };
    warnings.push(...media.warnings);
    const skills = profile ? listSkills(profile, warnings) : [];
    const plugins = profile && patch ? listPlugins(profile, patch.text) : { installed: [], archived: [] };
    const accountRecords = credentials.records.map((entry) => ({ name: entry.name, kind: entry.kind }));
    let snapshot = null;
    try { snapshot = snapshotDiffState(); } catch (error) { warnings.push(`profile 快照比对失败：${error.message}`); }
    const consumersOf = (name) => [
      ...providers.filter((provider) => provider.apiKeyEnv === name).map((provider) => ({ kind: 'provider', id: provider.id })),
      ...mcp.entries.filter((entry) => {
        if (entry.envKeys.includes(name)) return true;
        const commandLine = [entry.command, ...(entry.args || [])].join(' ');
        return new RegExp(`process\\.env\\.${name}\\b`).test(commandLine);
      }).map((entry) => ({ kind: 'mcp', id: entry.id })),
      ...media.plugins.filter((plugin) => plugin.apiKeyEnv === name).map((plugin) => ({ kind: 'media', id: plugin.id })),
    ];
    return {
      generatedAt: now().toISOString(),
      home: dshHome,
      profile: profile ? {
        name: String(profile.name ?? 'dsh-profile-desktop'),
        dir: profileDir,
        packageFile: packagePath,
        patchFile: patchPath,
        backupDir,
        version: String(profile.version ?? ''),
        bundleCount: Array.isArray(profile?.dsh?.profile?.bundles) ? profile.dsh.profile.bundles.length : 0,
        dependencyCount: profile?.dependencies && typeof profile.dependencies === 'object' ? Object.keys(profile.dependencies).length : 0,
      } : null,
      backend: {
        credentialsFile: credentialsPath,
        credentialsExists: credentials.exists,
        archiveRoot,
        dshGuiUrl: process.env.DSH_WEB_URL || 'http://127.0.0.1:56880',
        protocols: API_PROTOCOLS,
        transports: MCP_TRANSPORTS,
        persistentTarget: 'DSH 官方本地 profile、凭据引用与技能目录',
      },
      credentials: [...credentials.refs.entries()].map(([name, value]) => ({ name, preview: maskSecret(value), usedBy: consumersOf(name) })).sort((a, b) => a.name.localeCompare(b.name)),
      accountRecords,
      providers,
      defaultModel,
      presets,
      media,
      mcp: mcp.entries,
      skills,
      plugins,
      snapshot,
      warnings,
    };
  }

  function matchesArchive(id) {
    const skill = readCatalog().skills.find((entry) => String(entry.id) === id);
    if (!skill) return false;
    try { return sameTree(catalogArchivePath(skill.archive_dir || path.join('skills', id)), path.join(skillsRoot, id)); } catch { return false; }
  }

  return {
    dshHome, profileDir, archiveRoot, credentialsPath, patchPath, packagePath, skillsRoot,
    getState, setCredential, deleteCredential, saveProvider, deleteProvider, saveDefaultModel,
    saveMcp, deleteMcp, setMcpEnabled, installSkill, installPlugin, matchesArchive,
    saveProfileSnapshot, snapshotDiffState,
  };
}
