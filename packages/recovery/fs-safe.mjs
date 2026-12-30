import fs from 'node:fs';
import path from 'node:path';

/**
 * Recursively remove a private staging directory without following symlinks.
 *
 * Node 24.5.0 on Windows can return successfully from fs.rmSync() without
 * removing a directory whose path contains Chinese characters. The explicit
 * traversal below also verifies the final state, so staging cleanup cannot
 * silently leave stale files behind for a later manifest.
 */
export function removeTree(target) {
  const abs = path.resolve(target);
  const remove = (current) => {
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(current)) remove(path.join(current, name));
      fs.rmdirSync(current);
      return;
    }
    fs.unlinkSync(current);
  };
  remove(abs);
  if (fs.existsSync(abs)) throw new Error(`REMOVE_TREE_INCOMPLETE: ${abs}`);
}
