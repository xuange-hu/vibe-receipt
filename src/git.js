import { spawnSync } from 'node:child_process';

function runGit(args, cwd) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 10000,
    windowsHide: true,
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return {
    ok: result.status === 0,
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function parseStatusZ(stdout) {
  const files = [];
  const tokens = stdout.split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token || token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = token.slice(3);
    if (xy.includes('R') || xy.includes('C')) i += 1; // skip original path token
    let display = 'M';
    if (xy === '??') display = '??';
    else if (xy.includes('A')) display = 'A';
    else if (xy.includes('D')) display = 'D';
    else if (xy.includes('R')) display = 'R';
    else if (xy.includes('C')) display = 'C';
    else if (xy.includes('U')) display = 'U';
    files.push({ path: filePath, status: display, added: null, deleted: null });
  }
  return files;
}

function parseNumstat(stdout) {
  const stats = new Map();
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [a, d, ...rest] = parts;
    const filePath = rest.join('\t');
    if (a === '-' || d === '-') {
      stats.set(filePath, { added: null, deleted: null, binary: true });
    } else {
      stats.set(filePath, { added: Number(a) || 0, deleted: Number(d) || 0, binary: false });
    }
  }
  return stats;
}

/**
 * Inspect the working tree of a git repository (read-only).
 * Never throws: failures are reported via `available: false` and `reason`.
 */
export function inspectRepo(repoDir) {
  const base = { available: false, root: '', branch: '', head: '', files: [], reason: '' };
  if (!repoDir) {
    base.reason = 'no repository directory';
    return base;
  }
  try {
    const top = runGit(['rev-parse', '--show-toplevel'], repoDir);
    if (!top.ok) {
      base.reason = 'not a git repository';
      return base;
    }
    const root = top.stdout.trim();
    const branchRes = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
    const branch = branchRes.ok ? branchRes.stdout.trim() : 'HEAD';
    const headRes = runGit(['rev-parse', '--short', 'HEAD'], root);
    const head = headRes.ok ? headRes.stdout.trim() : '';

    const statusRes = runGit(['--no-optional-locks', 'status', '--porcelain', '-z'], root);
    const files = statusRes.ok ? parseStatusZ(statusRes.stdout) : [];

    const diffArgs = ['--no-optional-locks', 'diff', '--no-renames', '--numstat'];
    const primary = head
      ? runGit([...diffArgs, 'HEAD'], root)
      : runGit(diffArgs, root);
    const stats = new Map();
    if (primary.ok) {
      for (const [k, v] of parseNumstat(primary.stdout)) stats.set(k, v);
    }
    if (!head) {
      const staged = runGit(['--no-optional-locks', 'diff', '--cached', '--no-renames', '--numstat'], root);
      if (staged.ok) {
        for (const [k, v] of parseNumstat(staged.stdout)) stats.set(k, v);
      }
    }

    for (const f of files) {
      const s = stats.get(f.path);
      if (s) {
        f.added = s.added;
        f.deleted = s.deleted;
      }
    }

    return { available: true, root, branch, head, files, reason: '' };
  } catch (err) {
    base.reason = err && err.code === 'ENOENT' ? 'git executable not found' : String(err?.message || err);
    return base;
  }
}
