import { spawnSync } from 'node:child_process';

export class BaselineError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'BaselineError';
    this.code = code;
    this.details = details;
  }
}

function git(root, args) {
  return spawnSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024
  });
}

export function resolveCommit(root, ref) {
  const r = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (r.status !== 0 || !r.stdout.trim()) {
    throw new BaselineError('BASELINE_REF_UNRESOLVED', `Cannot resolve git ref ${ref} in ${root}`, { ref, stderr: (r.stderr || '').trim() });
  }
  return r.stdout.trim();
}

/**
 * Fail closed unless the candidate already contains the latest main commit.
 * A stale feature branch, an orphan history, or an unknown ref must not merge.
 */
export function evaluateMergeBaseline({ root, main = 'main', head = 'HEAD' } = {}) {
  if (!root) throw new BaselineError('BASELINE_ROOT_REQUIRED', 'root is required');
  let headCommit;
  let mainCommit;
  try {
    headCommit = resolveCommit(root, head);
    mainCommit = resolveCommit(root, main);
  } catch (error) {
    if (error instanceof BaselineError) return { ok: false, code: error.code, main, head, message: error.message, details: error.details };
    throw error;
  }
  const merged = git(root, ['merge-base', headCommit, mainCommit]);
  const mergeBase = merged.status === 0 ? merged.stdout.trim() : null;
  const ancestry = git(root, ['merge-base', '--is-ancestor', mainCommit, headCommit]);
  const ok = ancestry.status === 0 && mergeBase === mainCommit;
  return {
    ok,
    code: ok ? 'BASELINE_CURRENT' : 'BASELINE_STALE',
    main,
    head,
    main_commit: mainCommit,
    head_commit: headCommit,
    merge_base: mergeBase,
    main_is_ancestor_of_head: ancestry.status === 0,
    message: ok
      ? 'Candidate contains the latest main commit; baseline check passed.'
      : 'Candidate does not contain the latest main commit. Rebase or merge main and rerun the full gate before merging.'
  };
}
