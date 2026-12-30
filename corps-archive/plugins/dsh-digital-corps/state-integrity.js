/**
 * GG-02：运行状态的 HMAC 回执。
 *
 * state.json 在 .git/corps 下仍然可被同机文件写入者碰到；所以不能只靠
 * 它“在工作树外”。每次落账都附带覆盖整份状态文档的 HMAC-SHA256，
 * 签名密钥位于 DSH profile 的私有数据目录（不在仓库或员工工作树内）。
 * 读取时先验签再交给业务门禁；手改 reviews/approvals 等任一字段都会
 * 以 state integrity verification failed 拒绝，而不是带着伪造结论继续。
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const STATE_INTEGRITY_ALGORITHM = 'hmac-sha256'

export function stateKeyPath() {
  if (process.env.DSH_CORPS_STATE_KEY_FILE) return resolve(process.env.DSH_CORPS_STATE_KEY_FILE)
  // The desktop host does not reliably export DSH_PROFILE_DIR to in-process
  // plugin code (it is available to tool subprocesses). Falling back directly
  // to ~/.dsh would look for the key one directory above the real desktop
  // profile and reject an otherwise valid signed ledger. Keep an explicitly
  // selected profile first; otherwise use the desktop profile under DSH_HOME.
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const profile = process.env.DSH_PROFILE_DIR || join(home, 'profiles', 'desktop')
  return join(profile, '.dsh-digital-corps', 'state-signing.key')
}

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
}

function payloadOf(state) {
  const { _integrity: _ignored, ...payload } = state
  return payload
}

function macOf(state, key) {
  return createHmac('sha256', key).update(canonical(payloadOf(state)), 'utf8').digest('hex')
}

function keyIdOf(key) {
  return createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 16)
}

async function readExistingKey() {
  const path = stateKeyPath()
  let key
  try {
    key = (await readFile(path, 'utf8')).trim()
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new Error(`corps runtime: state integrity key missing at ${path}; refusing to trust an unsigned/tampered state`)
    }
    throw error
  }
  if (key.length < 32) throw new Error(`corps runtime: state integrity key is invalid at ${path}`)
  return key
}

async function loadOrCreateKey() {
  try {
    return await readExistingKey()
  } catch (error) {
    if (!String(error?.message || error).includes('state integrity key missing')) throw error
  }
  const path = stateKeyPath()
  await mkdir(dirname(path), { recursive: true })
  const key = randomBytes(32).toString('base64url')
  try {
    await writeFile(path, key + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    return key
  } catch (error) {
    if (error?.code === 'EEXIST') return readExistingKey()
    throw error
  }
}

/** 用 profile 私有密钥签名整份状态。已有 _integrity 不参与 MAC，重新落账时更新。 */
export async function sealStateDocument(state) {
  const key = await loadOrCreateKey()
  return {
    ...payloadOf(state),
    _integrity: { algorithm: STATE_INTEGRITY_ALGORITHM, key_id: keyIdOf(key), mac: macOf(state, key) },
  }
}

/** 无密钥或 MAC 不符一律拒绝；不自动生成密钥把被篡改的文档重新签成合法。 */
export async function verifyStateDocument(state) {
  const seal = state?._integrity
  const failure = 'corps runtime: state integrity verification failed; refusing hand-edited state'
  if (!seal || seal.algorithm !== STATE_INTEGRITY_ALGORITHM || typeof seal.mac !== 'string') throw new Error(failure)
  let key
  try {
    key = await readExistingKey()
  } catch (error) {
    throw new Error(`${failure}: ${error?.message || String(error)}`)
  }
  if (seal.key_id && seal.key_id !== keyIdOf(key)) throw new Error(`${failure}: signing key does not match`)
  const expected = macOf(state, key)
  const left = Buffer.from(expected, 'utf8')
  const right = Buffer.from(seal.mac, 'utf8')
  if (left.length !== right.length || !timingSafeEqual(left, right)) throw new Error(failure)
  return true
}
