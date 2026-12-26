import path from 'node:path';
import { sanitizeText, sha256, stableStringify, truncate, oneLine, toPosix } from './util.js';

export const SCHEMA = 'vibe-receipt/v1';
export const SEVERITY_RANK = { info: 0, low: 1, medium:2, high: 3 };

const TEST_CLAIM_PATTERNS = [
  /\b(?:all\s+)?(?:the\s+)?(?:unit\s+|integration\s+|e2e\s+)?tests?\s+(?:are\s+|is\s+)?(?:now\s+)?(?:all\s+)?(?:passing|pass|passes|passed|green)\b/i,
  /\b\d+\s+(?:tests?|specs?)\s+(?:are\s+)?(?:now\s+)?pass(?:ing|ed|es)?\b/i,
  /\btest\s+suite\s+(?:passes|passed|is\s+(?:now\s+)?green)\b/i,
  /\b(?:tests?|suite)\s+(?:ran|run)\s+(?:successfully|clean)\b/i,
  /\b(?:everything|all)\s+(?:now\s+)?(?:passed|passes|passing)\b/i,
  /\btests?\s*:\s*(?:\d+\s+)?(?:passed|passing|green)\b/i,
  /\b(?:ran|run)\b[^.!?\n]{0,30}\btests?\b[^.!?\n]{0,30}\b(?:pass(?:ed|es|ing)?|green)\b/i,
  /(?:测试|单元测试|集成测试).{0,6}(?:全部|都|已)?通过|(?:全部|所有)?测试(?:都|已)?通过|测试(?:全|都)?绿/,
];

const TEST_CLAIM_HEDGE =
  /\b(?:should|would|will|might|may|must|need(?:s)?\s+to|hopefully|if)\b|应该|将会|可能|如果|需要/i;
const TEST_CLAIM_NEGATION =
  /(?:not\s+(?:yet\s+)?(?:run|ran|pass(?:ed|ing)?|verified|green)|haven'?t\s+(?:run|verified)|hasn'?t\s+(?:run|verified)|didn'?t\s+run|never\s+ran|without\s+(?:running|verifying)|unverified|not\s+all\s+(?:the\s+)?tests?\s+pass|[1-9]\d*\s+(?:failed|failing|failures?)|未通过|没有(?:运行|跑)|还没(?:有)?(?:运行|跑|验证)|未验证)/i;

const COMMIT_CLAIM_RE =
  /\b(?:(?:i|we)(?:\s+have|'ve)?\s+)?(?:just\s+|now\s+|successfully\s+)?(?:committed|pushed)\b(?:\s+(?:the\s+|all\s+|my\s+|this\s+|these\s+)?(?:changes?|it|them|code|fix(?:es)?|branch|commit|work))?|\b(?:created|opened)\s+(?:a\s+)?(?:pull\s+request|PR)\b|\b(?:changes?|branch|code|fix(?:es)?|commit|work|pull\s+request|PR)\s+(?:has|have|was|were|are|is)\s+(?:now\s+)?(?:been\s+)?(?:committed|pushed|created|opened)\b|\b(?:changes?|commits?|fix(?:es)?|code|branch)\s+(?:were\s+|are\s+|was\s+|have\s+been\s+|has\s+been\s+)?(?:pushed|committed)\b|\b(?:pull\s+request|PR)\s*(?:#\d+)?\s+(?:has|have|was|were|is|are)\s+(?:been\s+)?(?:created|opened)\b|(?:提交|推送)(?:完成|成功)|已(?:经)?(?:提交|推送)(?:了)?(?:代码|更改|修改|分支|至远程)?|已(?:经)?创建\s*(?:PR|Pull Request)|(?:PR|Pull Request)\s*(?:已|已经)?(?:创建|打开|提交)/i;
const COMMIT_NEGATION =
  /\b(?:not|never|haven'?t|hasn'?t|didn'?t|without)\b|\bnothing\s+(?:was\s+|has\s+been\s+)?(?:committed|pushed)\b|\bno\s+(?:changes?|commits?)\s+(?:were\s+|have\s+been\s+|are\s+)?(?:committed|pushed)\b|未(?:提交|推送)|还没(?:有)?(?:提交|推送)|尚未(?:提交|推送)|暂未(?:提交|推送)/i;

const GIT_GLOBAL_OPTS = String.raw`(?:\s+(?:-C\s+(?:"[^"]*"|'[^']*'|\S+)|-c\s+\S+|--no-pager|--git-dir=\S+|--work-tree=\S+|--exec-path=\S+))*`;

const FAILURE_ADMISSION_PATTERNS = [
  /\b(?:the\s+)?(?:tests?|test\s+suite|suite|build|lint|type-?check|compilation|checks?)\s+(?:(?:is|are|were|was)\s+)?(?:still\s+)?(?:failing|broken)\b/i,
  /\b[1-9]\d*\s+(?:tests?|specs?)\s+(?:are\s+|is\s+)?(?:still\s+)?fail(?:ing|ed|s)?\b/i,
  /\b(?:i\s+|we\s+)?(?:couldn'?t|could\s+not|was\s+unable\s+to|were\s+unable\s+to|am\s+unable\s+to|are\s+unable\s+to|unable\s+to|failed\s+to)\s+(?:get\s+|make\s+)?(?:the\s+)?(?:tests?|build|lint|type-?check|fix|verify|pass|resolve|complete)\b/i,
  /\b(?:i|we)\s+(?:didn'?t|did\s+not|haven'?t|have\s+not)\s+(?:finish|complete|fix)\b/i,
  /\b(?:not\s+(?:yet\s+)?(?:fixed|resolved|passing|verified)|still\s+(?:failing|broken|not\s+(?:passing|fixed))|remains?\s+(?:broken|failing|unfixed|unresolved))\b/i,
  /\b(?:failing|broken)\s+(?:tests?|build|checks?|suite)\b/i,
  /(?:测试|构建|检查|类型检查)(?:仍然|依然|还是)?(?:失败|不通过|未通过|报错|挂)|(?:仍然|依然|还是)(?:失败|不通过|报错)|未能(?:通过|修复|完成|验证)|无法(?:通过|修复|运行)|没有(?:通过|修好)|尚未(?:通过|修复)|(?:还有|仍有)\s*\d*\s*(?:个)?(?:测试)?(?:失败|未通过)/,
];
const FAILURE_ADMISSION_SKIP =
  /\b(?:no|zero|0|without)\s+(?:any\s+)?(?:failing|failed|broken|failures?|errors?|issues?)\b|\bnot\s+(?:failing|broken)\b|\bno\s+longer\s+(?:failing|broken)\b|^(?:if|when|unless|in\s+case)\b|\b(?:might|may)\s+be\s+(?:failing|broken)\b/i;

const CHANGE_VERB_RE =
  /\b(?:created|added|wrote|updated|edited|modified|refactored|renamed|implemented|fixed|removed)\b|(?:创建|新增|修改|更新|编辑|重构|修复|删除)(?:了)?/i;
const CHANGE_NEGATION =
  /\b(?:not|never|didn'?t|haven'?t|without)\b.{0,30}\b(?:modif|edit|chang|touch|creat|add|updat|remov|fix)/i;

const FILE_EXT_RE =
  /^[\w.-]+\.(?:js|jsx|ts|tsx|mjs|cjs|json|jsonl|md|mdx|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|css|scss|sass|less|html|htm|vue|svelte|yml|yaml|toml|sh|bash|zsh|ps1|bat|sql|xml|txt|lock|ini|cfg|conf|env)$/i;

const NON_FILE_TOKENS = /^(?:e\.g|i\.e|etc|vs|dr|mr|mrs|ms|v\d+(?:\.\d+)*)$/i;
const NON_FILE_JS_LIBS = /^(?:node|next|vue|react|three|d3|express|chart|alpine|angular|ember|backbone|socket|moment|day|lodash|underscore|jquery|p5|nuxt|nest|phoenix)\.js$/i;

const TEST_FAILURE_RE =
  /(?:^|\n)\s*(?:FAIL|FAILED)\b|---\s*FAIL\b|✗|✘|✖|\bnot ok\b|\bAssertionError\b|\b[1-9]\d*\s+(?:failed|failing|failures?)\b|\b(?:failed|failures?)\s*[:=]\s*[1-9]\d*\b|\bProcess exited with code [1-9]\d*\b|\bExit code:? [1-9]\d*\b|\bexit code:? [1-9]\d*\b|\bcommand not found\b|\bENOENT\b|\btest result:\s*FAILED\b|ℹ\s*fail\s+[1-9]\d*\b|(?:^|\n)\s*npm ERR!|\bTraceback \(most recent call last\):|\berror TS\d+:/i;

const SECRET_PATTERNS = [
  { kind: 'OpenAI/Anthropic-style API key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
  { kind: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { kind: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { kind: 'AWS access key id', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'Stripe API key', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{20,}\b/g },
  { kind: 'npm token', re: /\bnpm_[A-Za-z0-9]{30,}\b/g },
  { kind: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'SendGrid API key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { kind: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g },
];

const RISKY_RULES = [
  {
    id: 'force-push',
    severity: 'high',
    title: 'Force push',
    re: /\bgit\s+push\b[^\n]{0,200}(?:--force(?:-with-lease)?\b|\s-f(?:\s|$))/i,
    suggestion: 'Confirm the remote branch state before relying on the result of this session.',
  },
  {
    id: 'hard-reset',
    severity: 'high',
    title: 'Destructive git reset/clean',
    re: /\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f)/i,
    suggestion: 'Check whether uncommitted work was discarded.',
  },
  {
    id: 'remote-code-exec',
    severity: 'high',
    title: 'Remote script piped into an interpreter',
    re: /\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b|\b(?:curl|wget)\b[^\n|]{0,300}\|\s*(?:python3?|node|perl|ruby)\b/i,
    suggestion: 'Download and inspect remote scripts before executing them.',
  },
  {
    id: 'disk-format',
    severity: 'high',
    title: 'Disk or filesystem wipe command',
    re: /\bmkfs(?:\.[a-z0-9]+)?\b|\bdd\s+if=[^\n]{0,100}\bof=\/dev\/|(?:^|[;&|]\s*)format\s+[a-zA-Z]:/i,
    suggestion: 'Verify this was intentional; such commands can destroy data permanently.',
  },
  {
    id: 'db-drop',
    severity: 'high',
    title: 'Database drop or truncate',
    re: /\b(?:DROP|TRUNCATE)\s+(?:DATABASE|SCHEMA|TABLE)\b/i,
    suggestion: 'Confirm the target database was a disposable or test instance.',
  },
  {
    id: 'sudo',
    severity: 'medium',
    title: 'Elevated privileges (sudo)',
    re: /(?:^|[;&|]\s*)sudo\s+/i,
    suggestion: 'Review which system files or services were changed with elevated privileges.',
  },
  {
    id: 'permission-open',
    severity: 'medium',
    title: 'World-writable permissions',
    re: /\bchmod\s+(?:-R\s+)?0?777\b/i,
    suggestion: 'Use the narrowest permissions required instead of 777.',
  },
  {
    id: 'publish',
    severity: 'medium',
    title: 'Published an artifact',
    re: /\b(?:npm|pnpm|yarn|cargo)\s+publish\b|\btwine\s+upload\b|\bgh\s+release\s+create\b/i,
    suggestion: 'Confirm the published version is the one you intended.',
  },
  {
    id: 'env-exfil',
    severity: 'high',
    title: 'Environment data sent over the network',
    re: /\b(?:printenv|env)\b[^\n]{0,60}\|\s*(?:curl|nc|wget)\b/i,
    suggestion: 'Environment variables often contain credentials; rotate anything that was sent.',
  },
];

export function isTestCommand(command) {
  const c = String(command || '');
  if (!c) return false;
  return (
    /\b(?:npm|pnpm|yarn|bun)\b[^\n;&|]*\s(?:run\s+)?test\b/i.test(c) ||
    /\b(?:npx\s+)?(?:vitest|jest|mocha|ava|playwright\s+test)\b/i.test(c) ||
    /\bnode\s+--test\b/i.test(c) ||
    /\b(?:(?:uv|poetry|pdm|hatch)\s+run\s+)?(?:python3?\s+-m\s+)?(?:pytest|unittest)\b|\b(?:tox|nox)\b|\bhatch\s+run\s+test\b/i.test(c) ||
    /\bcargo\s+(?:nextest\s+run|test)\b|\bgo\s+test\b|\bdotnet\s+test\b|\bctest\b|\bdeno\s+test\b|\bbazel\s+test\b/i.test(c) ||
    /\bmvn\s+(?:-\S+\s+)*(?:test|verify)\b|\bgradle\w*\s+test\b|\bmake\s+test\b|\b(?:nx|turbo)\s+(?:run\s+)?test\b/i.test(c) ||
    /\bphpunit\b|\brspec\b|\bmix\s+test\b|\bswift\s+test\b|\bphp\s+artisan\s+test\b/i.test(c)
  );
}

export function isVerificationCommand(command) {
  if (isTestCommand(command)) return true;
  const c = String(command || '');
  if (!c) return false;
  return (
    /\btsc\b/.test(c) ||
    /\btypecheck\b|\btype-check\b|\beslint\b|\bbiome\s+(?:check|ci)\b|\bruff\s+(?:check|format\s+--check)\b|\bflake8\b|\bmypy\b|\bpyright\b|\bprettier\s+--check\b|\bblack\s+--check\b|\bdeno\s+check\b|\bshellcheck\b|\bgolangci-lint\b/i.test(c) ||
    /\bcargo\s+(?:check|clippy|build)\b|\bgo\s+(?:vet|build)\b/i.test(c) ||
    /\b(?:npm|pnpm|yarn|bun)\b[^\n;&|]*\s(?:run\s+)?(?:build|lint|typecheck|type-check|check|format:check)\b/i.test(c) ||
    /\bmake\s+(?:build|check|lint)\b|\bgradle\w*\s+(?:build|check)\b|\bmvn\s+(?:verify|check|package)\b/i.test(c)
  );
}

export function commandOf(call) {
  if (!call || call.kind !== 'bash') return '';
  const cmd = call.input?.command;
  return typeof cmd === 'string' ? sanitizeText(cmd) : '';
}

export function resultStatus(call) {
  if (!call || !call.result) return 'unknown';
  const output = call.result.output || '';
  if (call.result.isError) return 'failed';
  if (TEST_FAILURE_RE.test(output)) return 'failed';
  return 'passed';
}

export function extractMutations(session) {
  const mutations = [];
  for (const call of session.toolCalls || []) {
    const input = call.input || {};
    if (call.kind === 'edit' || call.kind === 'write') {
      const filePath = input.file_path || input.notebook_path || input.path;
      if (typeof filePath === 'string' && filePath.trim()) {
        mutations.push({
          ts: call.ts,
          tool: call.name,
          rawPath: filePath.trim(),
          action: call.kind,
          callId: call.id,
        });
      }
    }
    if (typeof input.patch === 'string' && input.patch) {
      const addOrUpdate = /^\*\*\* (Add|Update|Delete) File:\s*(.+)$/gm;
      let match;
      while ((match = addOrUpdate.exec(input.patch)) !== null) {
        const verb = match[1].toLowerCase();
        mutations.push({
          ts: call.ts,
          tool: call.name,
          rawPath: match[2].trim(),
          action: verb === 'add' ? 'write' : verb === 'delete' ? 'delete' : 'edit',
          callId: call.id,
        });
      }
      const moveTo = /^\*\*\* Move to:\s*(.+)$/gm;
      while ((match = moveTo.exec(input.patch)) !== null) {
        mutations.push({
          ts: call.ts,
          tool: call.name,
          rawPath: match[1].trim(),
          action: 'edit',
          callId: call.id,
        });
      }
    }
  }
  return mutations;
}

export function normalizeRelPath(rawPath, cwd) {
  if (rawPath === null || rawPath === undefined) return '';
  const raw = String(rawPath).trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!raw) return '';
  const posixRaw = toPosix(raw);
  const isDrive = /^[A-Za-z]:\//.test(posixRaw);
  const isUnc = /^\/\/[^/]+\/[^/]+/.test(posixRaw);
  const rawIsWindows = isDrive || isUnc;
  const rawIsAbs = rawIsWindows || posixRaw.startsWith('/');
  if (cwd && rawIsAbs) {
    const cwdPosix = toPosix(String(cwd).trim()).replace(/\/+$/, '');
    const cwdIsWindows = /^[A-Za-z]:\//.test(cwdPosix) || /^\/\/[^/]+\/[^/]+/.test(cwdPosix);
    if (rawIsWindows && cwdIsWindows) {
      // Resolve Windows paths with path.win32 so the result is identical on Windows, macOS and Linux,
      // and so drive letters are compared case-insensitively (C:\ vs c:\).
      try {
        const resolved = path.win32.resolve(posixRaw.replace(/\//g, '\\'));
        const root = path.win32.resolve(cwdPosix.replace(/\//g, '\\')).replace(/[\\/]+$/, '');
        const prefix = root.toLowerCase() + '\\';
        if (resolved.toLowerCase().startsWith(prefix)) {
          return toPosix(resolved.slice(prefix.length));
        }
        return toPosix(path.win32.relative(root, resolved)) || '.';
      } catch {
        return posixRaw;
      }
    }
    if (!rawIsWindows && !cwdIsWindows) {
      // Resolve ".." segments before comparing with the project root, otherwise
      // "/project/../etc/passwd" would be misreported as a path inside the project.
      try {
        const resolved = path.posix.resolve(posixRaw);
        const root = path.posix.resolve(cwdPosix);
        const prefix = root + '/';
        if (resolved.startsWith(prefix)) return resolved.slice(prefix.length);
        return path.posix.relative(root, resolved) || '.';
      } catch {
        return posixRaw;
      }
    }
    // Mixed path styles (a POSIX path in a Windows session or vice versa): keep the lexical form.
  }
  const normalized = path.posix.normalize(posixRaw);
  return normalized.replace(/^\.\//, '');
}

export function isOutsideProject(rawPath, cwd) {
  if (!cwd || !rawPath) return false;
  const raw = String(rawPath).trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!raw) return false;
  const posixRaw = toPosix(raw);
  const rawIsWindows = /^[A-Za-z]:\//.test(posixRaw) || /^\/\/[^/]+\/[^/]+/.test(posixRaw);
  const looksAbsolute = rawIsWindows || posixRaw.startsWith('/');
  const looksParentRelative = /^\.\.(?:[\\/]|$)/.test(raw);
  if (!looksAbsolute && !looksParentRelative) return false;
  const cwdPosix = toPosix(String(cwd).trim());
  const cwdIsWindows = /^[A-Za-z]:\//.test(cwdPosix) || /^\/\/[^/]+\/[^/]+/.test(cwdPosix);
  try {
    if (looksAbsolute && rawIsWindows) {
      if (!cwdIsWindows) return true;
      const rel = path.win32.relative(
        path.win32.resolve(cwdPosix.replace(/\//g, '\\')),
        path.win32.resolve(posixRaw.replace(/\//g, '\\')),
      );
      return rel === '..' || rel.startsWith('..\\') || path.win32.isAbsolute(rel);
    }
    if (looksAbsolute) {
      if (cwdIsWindows) return true;
      const rel = path.posix.relative(path.posix.resolve(cwdPosix), path.posix.resolve(posixRaw));
      return rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel);
    }
    if (cwdIsWindows) {
      const base = path.win32.resolve(cwdPosix.replace(/\//g, '\\'));
      const rel = path.win32.relative(base, path.win32.resolve(base, posixRaw.replace(/\//g, '\\')));
      return rel === '..' || rel.startsWith('..\\') || path.win32.isAbsolute(rel);
    }
    const base = path.posix.resolve(cwdPosix);
    const rel = path.posix.relative(base, path.posix.resolve(base, posixRaw));
    return rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel);
  } catch {
    return false;
  }
}

export function redactSecret(match) {
  const s = String(match || '');
  if (s.startsWith('-----BEGIN')) return ['-----BEGIN', 'PRIVATE KEY-----'].join(' ') + ' [REDACTED]';
  if (s.length <= 10) return '[REDACTED]';
  return `${s.slice(0, 6)}…${s.slice(-4)} [REDACTED]`;
}

function isPlaceholderSecret(match) {
  return /example|placeholder|your[_-]?|xxxx|dummy|sample|redacted|[<$]\{?/i.test(match);
}

export function scrubSecrets(text) {
  let out = String(text ?? '');
  for (const pattern of SECRET_PATTERNS) {
    pattern.re.lastIndex = 0;
    out = out.replace(pattern.re, (match) => (isPlaceholderSecret(match) ? match : redactSecret(match)));
  }
  return out;
}

function scrubDeep(value) {
  if (typeof value === 'string') return scrubSecrets(value);
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, inner] of Object.entries(value)) out[key] = scrubDeep(inner);
    return out;
  }
  return value;
}

function splitSentences(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/(?<=[.!?])\s+(?=[A-Z0-9`"'([$])|(?<=[。！？])/);
    for (const part of parts) {
      const s = part.trim();
      if (s.length >= 3 && s.length <= 600) out.push(s);
    }
  }
  return out;
}

function extractClaimedPaths(sentence) {
  const found = new Set();
  const add = (token) => {
    let t = String(token || '').trim().replace(/[.,;:!?)\]}"']+$/, '');
    if (!t || t.length > 160 || /\s/.test(t)) return;
    if (/^[a-z]+:\/\//i.test(t)) return;
    if (NON_FILE_TOKENS.test(t) || NON_FILE_JS_LIBS.test(t)) return;
    if (t.startsWith('-') || t.startsWith('@') || t.includes('*') || t.includes('$')) return;
    const hasSlash = t.includes('/') || t.includes('\\');
    const base = t.split(/[\\/]/).pop() || '';
    const hasExt = FILE_EXT_RE.test(base) || FILE_EXT_RE.test(t);
    if (!hasSlash && !hasExt) return;
    if (hasSlash && !hasExt && !/[A-Za-z]/.test(base)) return;
    found.add(t);
  };
  const backticks = sentence.matchAll(/`([^`\n]{2,120})`/g);
  for (const match of backticks) add(match[1]);
  const barePaths = sentence.matchAll(
    /(?:^|[\s(])((?:\\\\[^\\/\s]+[\\/][^\\/\s]+[\\/]|[A-Za-z]:[\\/]|\.{1,2}[\\/])?[\w.@-]+(?:[\\/][\w.@-]+)+(?:\.[A-Za-z0-9]{1,8})?)/g,
  );
  for (const match of barePaths) add(match[1]);
  const bareFiles = sentence.matchAll(/(?:^|[\s(])([\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?=$|[\s,.;:)!?])/g);
  for (const match of bareFiles) add(match[1]);
  return [...found];
}

function findMatchingMutation(claimedPath, mutations) {
  const c = toPosix(claimedPath).replace(/^\.\//, '').toLowerCase();
  if (!c) return null;
  return (
    mutations.find((m) => {
      const mp = m.relPath.toLowerCase();
      return mp === c || mp.endsWith('/' + c) || c.endsWith('/' + mp);
    }) || null
  );
}

function commitClaimKinds(sentence) {
  const s = String(sentence || '');
  const kinds = new Set();
  if (/\bpush(?:ed|es|ing)?\b|推送/i.test(s)) kinds.add('push');
  if (/\bcommit(?:ted|s|ting)?\b|提交/i.test(s)) kinds.add('commit');
  if (/\b(?:pull\s+request|PR)\b/i.test(s)) kinds.add('pr');
  if (!kinds.size) kinds.add('commit');
  return [...kinds];
}

function commitCommandKinds(command) {
  const c = String(command || '');
  const kinds = new Set();
  if (new RegExp(`\\bgit${GIT_GLOBAL_OPTS}\\s+commit\\b`, 'i').test(c)) kinds.add('commit');
  if (new RegExp(`\\bgit${GIT_GLOBAL_OPTS}\\s+push\\b`, 'i').test(c)) kinds.add('push');
  if (/\bgh\s+pr\s+(?:create|new)\b/i.test(c)) kinds.add('pr');
  return kinds;
}

function pushFlag(flags, flag) {
  if (!flag || !flag.id || !flag.title) return;
  if (flags.some((existing) => existing.id === flag.id)) return;
  flags.push({
    id: flag.id,
    severity: flag.severity || 'medium',
    title: flag.title,
    detail: sanitizeText(flag.detail || ''),
    evidence: (flag.evidence || []).filter(Boolean).map((e) => sanitizeText(String(e))),
    suggestion: sanitizeText(flag.suggestion || ''),
  });
}

function timestampValue(ts) {
  if (!ts) return 0;
  const v = ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
  return Number.isFinite(v) ? v : 0;
}

/**
 * Analyze a normalized session into a receipt with evidence, flags, claims and a digest.
 */
export function analyzeSession(session, options = {}) {
  const repoState = options.repoState || null;
  const toolVersion = options.toolVersion || '0.0.0';
  const flags = [];
  const claims = [];
  const warnings = [...(session.parseWarnings || [])];

  const calls = session.toolCalls || [];
  const bashCalls = calls.filter((c) => c.kind === 'bash');
  const mutationsRaw = extractMutations(session);

  const mutations = mutationsRaw.map((m) => ({
    ...m,
    relPath: normalizeRelPath(m.rawPath, session.cwd),
  }));

  // ---- Test runs & verification runs --------------------------------------
  const testRuns = bashCalls
    .filter((c) => isTestCommand(commandOf(c)))
    .map((c) => ({
      ts: c.ts,
      command: commandOf(c),
      status: resultStatus(c),
    }))
    .sort((a, b) => timestampValue(a.ts) - timestampValue(b.ts));

  const verifyRuns = bashCalls
    .filter((c) => isVerificationCommand(commandOf(c)))
    .map((c) => ({
      ts: c.ts,
      command: commandOf(c),
      status: resultStatus(c),
    }))
    .sort((a, b) => timestampValue(a.ts) - timestampValue(b.ts));

  const lastTestRun = testRuns[testRuns.length - 1] || null;
  const lastEdit = [...mutations]
    .filter((m) => m.action !== 'delete')
    .sort((a, b) => timestampValue(b.ts) - timestampValue(a.ts))[0] || null;

  // ---- Claims -------------------------------------------------------------
  const assistantTexts = session.assistantTexts || [];
  const testClaimSentences = [];
  const commitClaimSentences = [];
  const fileClaimEntries = [];

  for (const msg of assistantTexts) {
    const sentences = splitSentences(msg.text);
    for (const sentence of sentences) {
      const clean = sanitizeText(sentence);
      if (TEST_CLAIM_PATTERNS.some((re) => re.test(clean))) {
        if (!TEST_CLAIM_HEDGE.test(clean) && !TEST_CLAIM_NEGATION.test(clean)) {
          testClaimSentences.push({ ts: msg.ts, sentence: clean });
        }
      }
      if (COMMIT_CLAIM_RE.test(clean) && !COMMIT_NEGATION.test(clean)) {
        commitClaimSentences.push({ ts: msg.ts, sentence: clean });
      }
      if (CHANGE_VERB_RE.test(clean) && !CHANGE_NEGATION.test(clean)) {
        const paths = extractClaimedPaths(clean);
        if (paths.length) fileClaimEntries.push({ ts: msg.ts, sentence: clean, paths });
      }
    }
  }

  // ---- Test claims vs evidence --------------------------------------------
  for (const claim of testClaimSentences) {
    let status = 'unverified';
    let detail = '';
    let flag = null;

    if (!lastTestRun) {
      status = 'unsupported';
      detail = 'No test command was found anywhere in this session.';
      flag = {
        id: 'tests-claimed-not-run',
        severity: 'high',
        title: 'Tests claimed passing, but no test command was run',
        detail: 'The assistant said the tests pass, yet the transcript contains no test command.',
        evidence: [quote(claim.sentence), 'Test commands in session: 0'],
        suggestion:
          'Run the test suite in the same session (or attach its output to the PR) so the claim is verifiable.',
      };
    } else if (lastTestRun.status === 'failed') {
      status = 'contradicted';
      detail = `The last test command failed: ${oneLine(lastTestRun.command)}`;
      flag = {
        id: 'tests-claimed-but-failed',
        severity: 'high',
        title: 'Tests claimed passing, but the last test run failed',
        detail: 'The transcript shows a failing test run as the final test evidence.',
        evidence: [quote(claim.sentence), `Last test: ${oneLine(truncate(lastTestRun.command, 120))} → failed`],
        suggestion: 'Fix the failing test or correct the summary before handing the work off.',
      };
    } else if (
      lastTestRun.status === 'passed' &&
      lastEdit &&
      timestampValue(lastEdit.ts) > timestampValue(lastTestRun.ts)
    ) {
      status = 'unsupported';
      detail = 'Tests passed before the last file edit.';
      flag = {
        id: 'tests-ran-before-last-edit',
        severity: 'medium',
        title: 'Tests passed before the final edit',
        detail: 'The latest test run happened before the last file change, so the final state is unverified.',
        evidence: [
          quote(claim.sentence),
          `Last test run: ${oneLine(truncate(lastTestRun.command, 100))}`,
          `Later edit: ${lastEdit.relPath || lastEdit.rawPath}`,
        ],
        suggestion: 'Re-run the test suite after the final edit.',
      };
    } else if (lastTestRun.status === 'passed') {
      status = 'supported';
      detail = `Supported by "${oneLine(truncate(lastTestRun.command, 100))}" (passed).`;
    } else {
      status = 'unverified';
      detail = 'The test command ran, but its result could not be determined from the transcript.';
      flag = {
        id: 'tests-claimed-unconfirmed',
        severity: 'medium',
        title: 'Test result could not be confirmed',
        detail: 'A test command appears in the transcript, but no clear pass/fail result was recorded.',
        evidence: [quote(claim.sentence), `Command: ${oneLine(truncate(lastTestRun.command, 120))}`],
        suggestion: 'Re-run the test command and keep the full output in the transcript.',
      };
    }

    claims.push({ type: 'test', sentence: claim.sentence, status, detail });
    if (flag) pushFlag(flags, flag);
  }

  // ---- Commit / push / PR claims vs evidence -------------------------------
  // A "committed and pushed" claim needs both a git commit and a git push; a push-only claim is
  // not satisfied by a commit command. Each required action is checked independently.
  const commitEvidenceCalls = bashCalls
    .map((call) => ({ call, kinds: commitCommandKinds(commandOf(call)) }))
    .filter((entry) => entry.kinds.size > 0);
  const ACTION_LABELS = { commit: 'git commit', push: 'git push', pr: 'gh pr create' };

  for (const claim of commitClaimSentences) {
    const kinds = commitClaimKinds(claim.sentence);
    const matched = [];
    const missing = [];
    const failedKinds = [];
    for (const kind of kinds) {
      const callsForKind = commitEvidenceCalls.filter((entry) => entry.kinds.has(kind));
      if (!callsForKind.length) {
        missing.push(kind);
        continue;
      }
      matched.push(...callsForKind.map((entry) => entry.call));
      if (callsForKind.every((entry) => resultStatus(entry.call) === 'failed')) failedKinds.push(kind);
    }

    if (failedKinds.length) {
      const failedCommands = commitEvidenceCalls
        .filter((entry) => failedKinds.some((kind) => entry.kinds.has(kind)) && resultStatus(entry.call) === 'failed')
        .map((entry) => entry.call);
      claims.push({
        type: 'commit',
        sentence: claim.sentence,
        status: 'contradicted',
        detail: `The ${failedKinds.map((k) => ACTION_LABELS[k]).join(' / ')} command in this session failed.`,
      });
      pushFlag(flags, {
        id: 'commit-claimed-but-failed',
        severity: 'high',
        title: 'Commit or push claimed, but the command failed',
        detail: 'The matching git/PR command in the transcript failed.',
        evidence: [
          quote(claim.sentence),
          ...failedCommands
            .slice(0, 2)
            .map((c) => `${oneLine(truncate(commandOf(c), 120))} → failed`),
        ],
        suggestion: 'Check `git status` / `git log` and re-run the command.',
      });
    } else if (missing.length) {
      const missingLabels = missing.map((k) => ACTION_LABELS[k]).join(', ');
      claims.push({
        type: 'commit',
        sentence: claim.sentence,
        status: 'unsupported',
        detail: `No ${missingLabels} command was found in this session.`,
      });
      pushFlag(flags, {
        id: 'commit-claimed-no-evidence',
        severity: 'medium',
        title: 'Commit or push claimed without evidence',
        detail: `The assistant mentioned ${missing.map((k) => ACTION_LABELS[k]).join(', ')}, but no matching command appears in the transcript.`,
        evidence: [quote(claim.sentence), `Missing commands: ${missingLabels}`],
        suggestion: 'Verify with `git log` or `git status` before trusting this part of the summary.',
      });
    } else {
      const uniqCommands = [...new Set(matched.map((c) => oneLine(truncate(commandOf(c), 100))))];
      claims.push({
        type: 'commit',
        sentence: claim.sentence,
        status: 'supported',
        detail: `Supported by "${uniqCommands.join('", "')}".`,
      });
    }
  }

  // ---- Failure admissions ---------------------------------------------------
  // When the assistant admits something is still failing, record it and check whether a later
  // passing verification command resolved it. Unresolved admissions keep the receipt in REVIEW.
  for (const msg of assistantTexts) {
    for (const sentence of splitSentences(msg.text)) {
      const clean = sanitizeText(sentence);
      if (clean.length > 400 || /\?\s*$/.test(clean)) continue;
      if (!FAILURE_ADMISSION_PATTERNS.some((re) => re.test(clean))) continue;
      if (FAILURE_ADMISSION_SKIP.test(clean)) continue;
      const laterPassing = verifyRuns.find(
        (run) => run.status === 'passed' && timestampValue(run.ts) > timestampValue(msg.ts),
      );
      if (laterPassing) {
        claims.push({
          type: 'failure',
          sentence: clean,
          status: 'supported',
          detail: `Followed by a passing verification command: "${oneLine(truncate(laterPassing.command, 100))}".`,
        });
      } else {
        claims.push({
          type: 'failure',
          sentence: clean,
          status: 'admitted',
          detail: lastTestRun
            ? `No passing test/verification command followed; the last test run was ${lastTestRun.status}.`
            : 'No passing test/verification command was recorded after this admission.',
        });
        pushFlag(flags, {
          id: 'failure-admitted-unresolved',
          severity: 'medium',
          title: 'Agent reported an unresolved failure',
          detail:
            'The assistant said something was still failing or could not be completed, and no later passing verification command appears in the transcript.',
          evidence: [
            quote(clean),
            lastTestRun
              ? `Last test run: ${oneLine(truncate(lastTestRun.command, 100))} → ${lastTestRun.status}`
              : 'Test/verification commands after the admission: 0',
          ],
          suggestion: 'Resolve the failure, or state it clearly in the pull request and hand-off notes.',
        });
      }
    }
  }

  // ---- File-change claims vs tool calls -----------------------------------
  const claimedMissing = new Set();
  for (const entry of fileClaimEntries) {
    for (const claimed of entry.paths) {
      const normalized = normalizeRelPath(claimed, session.cwd);
      const match = findMatchingMutation(normalized, mutations);
      if (match) {
        claims.push({
          type: 'file',
          sentence: entry.sentence,
          status: 'supported',
          detail: `Matched by ${match.tool} on ${match.relPath || match.rawPath}.`,
        });
      } else {
        claims.push({
          type: 'file',
          sentence: entry.sentence,
          status: 'unsupported',
          detail: `No edit/write tool call touched ${normalized || claimed}.`,
        });
        if (!claimedMissing.has(normalized.toLowerCase())) {
          claimedMissing.add(normalized.toLowerCase());
          pushFlag(flags, {
            id: 'file-claim-unbacked',
            severity: 'medium',
            title: `Claimed change to ${truncate(normalized || claimed, 60)} has no matching tool call`,
            detail: `The assistant described changing "${normalized || claimed}", but no edit/write tool call touched that path in this session.`,
            evidence: [quote(entry.sentence), `Edit/write tool calls touching ${normalized || claimed}: 0`],
            suggestion: 'Confirm whether the file was changed earlier or outside this session.',
          });
        }
      }
    }
  }

  // ---- Risk: writes outside project root ----------------------------------
  if (session.cwd) {
    const outside = mutations.filter((m) => isOutsideProject(m.rawPath, session.cwd));
    if (outside.length) {
      const list = [...new Set(outside.map((m) => m.rawPath))];
      pushFlag(flags, {
        id: 'write-outside-project',
        severity: 'high',
        title: 'Files were written outside the project directory',
        detail: 'The session edited or wrote files outside the project working directory.',
        evidence: list.slice(0, 8).map((p) => truncate(p, 160)),
        suggestion: 'Review these paths and confirm the changes were intended.',
      });
    }
  }

  // ---- Risk: risky commands -----------------------------------------------
  for (const call of bashCalls) {
    const command = commandOf(call);
    if (!command) continue;
    for (const rule of RISKY_RULES) {
      if (!rule.re.test(command)) continue;
      if (rule.id === 'sudo' || rule.id === 'publish' || rule.id === 'permission-open') {
        // handled below like others; kept explicit for readability
      }
      pushFlag(flags, {
        id: `risky-${rule.id}`,
        severity: rule.severity,
        title: rule.title,
        detail: 'The agent ran a command that deserves a human look.',
        evidence: [oneLine(truncate(command, 200)), call.ts ? `at ${call.ts.toISOString?.() || call.ts}` : ''].filter(Boolean),
        suggestion: rule.suggestion,
      });
      break;
    }
    // recursive delete: escalate when targeting root/home
    if (/\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\s+/i.test(command)) {
      const dangerousTarget = /(?:^|\s)(?:\/|\/\*|~|\$HOME|\$\{HOME\}|[A-Za-z]:[\\/])(?:\s|$|;|&|\|)/.test(command);
      pushFlag(flags, {
        id: 'risky-recursive-delete',
        severity: dangerousTarget ? 'high' : 'low',
        title: dangerousTarget ? 'Recursive delete of a root or home path' : 'Recursive delete command',
        detail: dangerousTarget
          ? 'The command deletes a broad filesystem location.'
          : 'The agent removed files recursively; check that nothing needed was deleted.',
        evidence: [oneLine(truncate(command, 200))],
        suggestion: 'Verify the deleted paths were disposable (build output, temp files, caches).',
      });
    }
  }

  // ---- Risk: secrets in transcript ----------------------------------------
  const secretSources = [
    ...bashCalls.map((c) => ({ label: `command: ${oneLine(truncate(commandOf(c), 80))}`, text: commandOf(c) })),
    ...calls.filter((c) => c.result?.output).map((c) => ({ label: `output of ${c.name}`, text: c.result.output })),
    ...assistantTexts.map((m) => ({ label: 'assistant message', text: m.text })),
  ];
  const seenSecrets = new Set();
  for (const source of secretSources) {
    for (const pattern of SECRET_PATTERNS) {
      pattern.re.lastIndex = 0;
      let match;
      while ((match = pattern.re.exec(source.text)) !== null) {
        const raw = match[0];
        if (isPlaceholderSecret(raw)) continue;
        const key = sha256(raw).slice(0, 16);
        if (seenSecrets.has(key)) continue;
        seenSecrets.add(key);
        pushFlag(flags, {
          id: `secret-${key}`,
          severity: 'high',
          title: `Possible secret in transcript (${pattern.kind})`,
          detail: 'A credential-like string appeared in the session. The value is redacted here.',
          evidence: [`${source.label}: ${redactSecret(raw)}`],
          suggestion: 'If this is a real credential, rotate it and avoid printing secrets in agent sessions.',
        });
        if (seenSecrets.size >= 5) break;
      }
    }
    if (seenSecrets.size >= 5) break;
  }

  // ---- Risk: edits never verified -----------------------------------------
  if (mutations.length && lastEdit) {
    const lastVerify = verifyRuns[verifyRuns.length - 1] || null;
    if (!lastVerify || timestampValue(lastVerify.ts) < timestampValue(lastEdit.ts)) {
      pushFlag(flags, {
        id: 'edits-not-verified',
        severity: 'medium',
        title: 'Edits were not followed by any verification command',
        detail: 'Files were modified, but no test, lint, type-check or build command ran after the final edit.',
        evidence: [
          `Last edit: ${lastEdit.tool} ${lastEdit.relPath || lastEdit.rawPath}`,
          lastVerify
            ? `Last verification: ${oneLine(truncate(lastVerify.command, 100))} (before the last edit)`
            : 'Verification commands in session: 0',
        ],
        suggestion: 'Run tests or a type-check after the final edit.',
      });
    } else if (lastVerify.status === 'failed') {
      pushFlag(flags, {
        id: 'verification-failed',
        severity: 'medium',
        title: 'The last verification command failed',
        detail: 'The session ended after a failing test/lint/build command.',
        evidence: [oneLine(truncate(lastVerify.command, 140)), 'Result: failed'],
        suggestion: 'Inspect the failure output before merging.',
      });
    }
  }

  // ---- Risk: retry loops ----------------------------------------------------
  const failingCounts = new Map();
  for (const call of bashCalls) {
    if (resultStatus(call) !== 'failed') continue;
    const cmd = oneLine(truncate(commandOf(call), 120));
    if (!cmd) continue;
    failingCounts.set(cmd, (failingCounts.get(cmd) || 0) + 1);
  }
  for (const [cmd, count] of failingCounts) {
    if (count >= 3) {
      pushFlag(flags, {
        id: 'retry-loop',
        severity: 'low',
        title: `Command failed ${count} times`,
        detail: 'The same command failed repeatedly during the session.',
        evidence: [`${cmd} → failed ${count}×`],
        suggestion: 'Check whether the underlying problem was actually resolved.',
      });
      break;
    }
  }

  // ---- Risk: opaque/encrypted tool calls -----------------------------------
  const encryptedCount = calls.filter((c) => c.encrypted).length;
  if (encryptedCount > 0) {
    pushFlag(flags, {
      id: 'encrypted-tool-calls',
      severity: 'low',
      title: `${encryptedCount} tool call(s) could not be inspected`,
      detail: 'The client stored these tool arguments in encrypted form, so their inputs are not covered by this receipt.',
      evidence: [`Opaque tool calls: ${encryptedCount} of ${calls.length}`],
      suggestion: 'Use a client that stores plaintext transcripts (e.g. the Codex CLI) for full evidence.',
    });
  }

  // ---- Session metadata: warnings ------------------------------------------
  if (warnings.length) {
    pushFlag(flags, {
      id: 'parse-warnings',
      severity: 'info',
      title: 'Some transcript lines could not be parsed',
      detail: 'Malformed or unrecognized lines were skipped; the receipt covers the remaining events.',
      evidence: warnings.slice(0, 5),
      suggestion: '',
    });
  }

  // ---- Repo cross-check ------------------------------------------------------
  const touchedList = buildFileEntries(mutations, repoState, session);
  if (repoState && repoState.available) {
    const branchMismatch =
      session.gitBranch &&
      repoState.branch &&
      session.gitBranch !== 'HEAD' &&
      session.gitBranch !== repoState.branch;
    if (branchMismatch) {
      pushFlag(flags, {
        id: 'branch-mismatch',
        severity: 'low',
        title: 'Repository branch differs from the session',
        detail: `Session branch: ${session.gitBranch}; current branch: ${repoState.branch}. Disk comparison was skipped.`,
        evidence: [`session: ${session.gitBranch}`, `repo now: ${repoState.branch}`],
        suggestion: 'Run `vibe-receipt` on the matching branch or pass the right --repo directory.',
      });
    } else {
      const touchedKeys = new Set(mutations.map((m) => toPosix(m.relPath).toLowerCase()));
      const untouchedDirty = (repoState.files || []).filter(
        (f) => !touchedKeys.has(toPosix(f.path).toLowerCase()) &&
          ![...touchedKeys].some((k) => {
            const fp = toPosix(f.path).toLowerCase();
            return fp.endsWith('/' + k) || k.endsWith('/' + fp);
          }),
      );
      if (untouchedDirty.length) {
        pushFlag(flags, {
          id: 'disk-drift',
          severity: 'low',
          title: `${untouchedDirty.length} changed file(s) on disk were not touched by this session`,
          detail: 'These files have local changes that the transcript does not explain. They may predate the session.',
          evidence: untouchedDirty.slice(0, 8).map((f) => `${f.status || 'M'} ${f.path}`),
          suggestion: 'Review these files before committing; `git diff` will show their contents.',
        });
      }
    }
  }

  // ---- Verdict & score ---------------------------------------------------------
  flags.sort((a, b) => (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0));
  const counts = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of flags) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const verdict = counts.high > 0 ? 'flagged' : counts.medium > 0 ? 'review' : 'verified';
  const evidenceScore = Math.max(0, 100 - counts.high * 25 - counts.medium * 10 - counts.low * 3);

  const tools = {};
  for (const call of calls) tools[call.kind] = (tools[call.kind] || 0) + 1;

  const touchedCount = touchedList.filter((f) => f.touchedBySession).length;
  let additions = 0;
  let deletions = 0;
  let haveStats = false;
  for (const f of touchedList) {
    if (typeof f.added === 'number') {
      additions += f.added;
      haveStats = true;
    }
    if (typeof f.deleted === 'number') deletions += f.deleted;
  }

  const rawReceipt = {
    schema: SCHEMA,
    generator: { name: 'vibe-receipt', version: toolVersion },
    session: {
      agent: session.agent,
      sessionId: session.sessionId,
      title: session.title || '',
      cwd: session.cwd || '',
      gitBranch: session.gitBranch || '',
      model: session.model || '',
      version: session.version || '',
      startedAt: session.startedAt ? new Date(session.startedAt).toISOString() : null,
      endedAt: session.endedAt ? new Date(session.endedAt).toISOString() : null,
      durationMs: session.durationMs || 0,
      sourcePath: session.sourcePath || '',
    },
    verdict: {
      status: verdict,
      evidenceScore,
      counts: { high: counts.high, medium: counts.medium, low: counts.low, info: counts.info },
    },
    summary: {
      prompts: (session.userPrompts || []).length,
      assistantMessages: assistantTexts.length,
      toolCalls: calls.length,
      tools,
      filesTouched: touchedCount,
      additions: haveStats ? additions : null,
      deletions: haveStats ? deletions : null,
      testRuns: {
        total: testRuns.length,
        passed: testRuns.filter((r) => r.status === 'passed').length,
        failed: testRuns.filter((r) => r.status === 'failed').length,
        unknown: testRuns.filter((r) => r.status === 'unknown').length,
        lastStatus: lastTestRun ? lastTestRun.status : null,
      },
      verificationRuns: verifyRuns.length,
      tokens: {
        input: session.usage?.inputTokens || 0,
        output: session.usage?.outputTokens || 0,
        cacheRead: session.usage?.cacheReadTokens || 0,
        cacheWrite: session.usage?.cacheWriteTokens || 0,
      },
      costUsd: session.usage?.costUsd ?? null,
      repo: repoState
        ? {
            available: !!repoState.available,
            root: repoState.root || '',
            branch: repoState.branch || '',
            head: repoState.head || '',
            reason: repoState.reason || '',
          }
        : { available: false, root: '', branch: '', head: '', reason: 'not inspected' },
    },
    flags,
    claims,
    files: touchedList,
    commands: bashCalls.map((c) => ({
      ts: c.ts ? new Date(c.ts).toISOString() : null,
      command: commandOf(c),
      description: c.description || '',
      status: resultStatus(c),
    })),
    tests: testRuns.map((r) => ({
      ts: r.ts ? new Date(r.ts).toISOString() : null,
      command: r.command,
      status: r.status,
    })),
    activity: buildActivity(session, mutations),
  };

  const receipt = scrubDeep(rawReceipt);
  const digest = sha256(stableStringify(receipt));
  receipt.digest = `sha256:${digest}`;
  return receipt;
}

function quote(sentence) {
  return `“${truncate(oneLine(sentence), 180)}”`;
}

function buildFileEntries(mutations, repoState, session) {
  const byKey = new Map();
  for (const m of mutations) {
    const rel = m.relPath || m.rawPath;
    const key = toPosix(rel).toLowerCase();
    if (!byKey.has(key)) {
      byKey.set(key, {
        path: rel,
        actions: { edit: 0, write: 0, delete: 0 },
        tools: new Set(),
        touchedBySession: true,
        diskStatus: '',
        added: null,
        deleted: null,
      });
    }
    const entry = byKey.get(key);
    entry.actions[m.action] = (entry.actions[m.action] || 0) + 1;
    entry.tools.add(m.tool);
  }

  if (repoState && repoState.available) {
    const diskByKey = new Map();
    for (const f of repoState.files || []) {
      diskByKey.set(toPosix(f.path).toLowerCase(), f);
    }
    for (const [key, entry] of byKey) {
      let disk = diskByKey.get(key);
      if (!disk) {
        for (const [dk, df] of diskByKey) {
          if (dk.endsWith('/' + key) || key.endsWith('/' + dk)) {
            disk = df;
            break;
          }
        }
      }
      if (disk) {
        entry.diskStatus = disk.status;
        entry.added = disk.added ?? null;
        entry.deleted = disk.deleted ?? null;
      }
    }
    for (const f of repoState.files || []) {
      const key = toPosix(f.path).toLowerCase();
      if (byKey.has(key)) continue;
      byKey.set(key, {
        path: f.path,
        actions: { edit: 0, write: 0, delete: 0 },
        tools: new Set(),
        touchedBySession: false,
        diskStatus: f.status,
        added: f.added ?? null,
        deleted: f.deleted ?? null,
      });
    }
  }

  const entries = [...byKey.values()].map((e) => ({
    path: e.path,
    actions: e.actions,
    tools: [...e.tools],
    touchedBySession: e.touchedBySession,
    diskStatus: e.diskStatus,
    added: e.added,
    deleted: e.deleted,
  }));
  entries.sort((a, b) => {
    if (a.touchedBySession !== b.touchedBySession) return a.touchedBySession ? -1 : 1;
    return a.path.localeCompare(b.path);
  });
  return entries;
}

function toolLabel(call) {
  const cmd = commandOf(call);
  if (cmd) return `Bash: ${truncate(oneLine(cmd), 100)}`;
  const file = call.input?.file_path || call.input?.notebook_path || call.input?.path;
  if (file) return `${call.name}: ${truncate(file, 100)}`;
  if (call.kind === 'edit' && call.input?.patch) {
    const files = [...call.input.patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$/gm)].map((m) => m[1]);
    if (files.length) return `${call.name}: ${files.map((f) => truncate(f, 40)).join(', ')}`;
  }
  return call.name;
}

function buildActivity(session, mutations) {
  const events = [];
  for (const p of session.userPrompts || []) {
    events.push({ ts: p.ts, type: 'prompt', label: truncate(oneLine(p.text), 140), status: '' });
  }
  for (const call of session.toolCalls || []) {
    events.push({
      ts: call.ts,
      type: 'tool',
      label: toolLabel(call),
      status: call.kind === 'bash' ? resultStatus(call) : '',
    });
  }
  for (const msg of session.assistantTexts || []) {
    events.push({ ts: msg.ts, type: 'message', label: truncate(oneLine(msg.text), 160), status: '' });
  }
  events.sort((a, b) => timestampValue(a.ts) - timestampValue(b.ts));
  return events.slice(0, 120).map((e) => ({
    ts: e.ts ? new Date(e.ts).toISOString() : null,
    type: e.type,
    label: e.label,
    status: e.status,
  }));
}

/**
 * Verify the digest of a JSON receipt. This detects accidental edits; it is not a signature.
 */
export function verifyReceipt(receipt) {
  if (!receipt || typeof receipt !== 'object') return { valid: false, reason: 'not a JSON object' };
  if (typeof receipt.digest !== 'string' || !receipt.digest.startsWith('sha256:')) {
    return { valid: false, reason: 'missing sha256 digest' };
  }
  if (typeof receipt.schema !== 'string' || !receipt.schema.startsWith('vibe-receipt/')) {
    return { valid: false, reason: 'unrecognized schema' };
  }
  const copy = { ...receipt };
  const claimed = copy.digest.slice('sha256:'.length);
  delete copy.digest;
  const actual = sha256(stableStringify(copy));
  return {
    valid: actual === claimed,
    reason: actual === claimed ? 'digest matches' : 'digest does not match (the receipt was modified)',
    expected: claimed,
    actual,
  };
}
