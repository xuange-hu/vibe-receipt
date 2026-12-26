import {
  formatClock,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatUsd,
  oneLine,
  shortenMiddle,
  truncate,
} from '../util.js';

const COLORS = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

const CLAIM_LABELS = {
  supported: 'PASS',
  unsupported: 'NOTE',
  contradicted: 'FAIL',
  unverified: '??',
  admitted: 'OPEN',
};

const STATUS_LABELS = { passed: 'PASS', failed: 'FAIL', unknown: '??' };

function wrapText(text, width, indent = '') {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (Array.from(candidate).length > width && current) {
      lines.push(indent + current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(indent + current);
  return lines.length ? lines : [indent];
}

function centered(text, innerWidth) {
  const len = Array.from(text).length;
  if (len >= innerWidth) return Array.from(text).slice(0, innerWidth).join('');
  const left = Math.floor((innerWidth - len) / 2);
  const right = innerWidth - len - left;
  return ' '.repeat(left) + text + ' '.repeat(right);
}

export function renderText(receipt, options = {}) {
  const color = options.color === true;
  const paint = (code, value) => (color ? `${code}${value}${COLORS.reset}` : value);
  const lines = [];
  const width = 74;
  const rule = '─'.repeat(width);

  const verdictLabel = receipt.verdict.status.toUpperCase();
  const verdictColor =
    receipt.verdict.status === 'flagged'
      ? COLORS.red
      : receipt.verdict.status === 'review'
        ? COLORS.yellow
        : COLORS.green;

  lines.push(`┌${rule}┐`);
  lines.push(`│${paint(COLORS.bold, centered('VIBE RECEIPT', width))}│`);
  lines.push(`│${centered('A receipt for what your AI agent actually did', width)}│`);
  lines.push(`└${rule}┘`);

  const s = receipt.session;
  const meta = [
    ['Agent', `${s.agent}${s.model ? ` (${s.model})` : ''}`],
    ['Session', s.sessionId],
    ['Project', shortenMiddle(s.cwd || '(unknown)', 56)],
    ['Branch', s.gitBranch || '(unknown)'],
    ['Title', truncate(oneLine(s.title || '(untitled)'), 56)],
    [
      'When',
      `${formatDateTime(s.startedAt)} → ${formatClock(s.endedAt)} (${formatDuration(s.durationMs)})`,
    ],
    ['Source', shortenMiddle(s.sourcePath || '', 56)],
  ];
  for (const [label, value] of meta) {
    lines.push(`  ${paint(COLORS.gray, label.padEnd(9))}${value}`);
  }
  if (receipt.share?.redacted) {
    lines.push(
      `  ${paint(COLORS.gray, `SHARE MODE · usernames, absolute paths and secrets redacted · prompts ${receipt.share.promptsIncluded ? 'included' : 'hidden'}`)}`,
    );
  }

  lines.push('');
  const score = receipt.verdict.evidenceScore;
  lines.push(
    `  ${paint(COLORS.bold, 'VERDICT')}   ${paint(verdictColor + COLORS.bold, verdictLabel)}  ·  evidence score ${score}/100`,
  );
  const c = receipt.verdict.counts;
  lines.push(
    `  ${paint(
      COLORS.gray,
      `flags: ${c.high} high · ${c.medium} medium · ${c.low} low · ${c.info} info`,
    )}`,
  );
  lines.push('');
  lines.push(`  ${paint(COLORS.gray, rule)}`);

  const sum = receipt.summary;
  lines.push(`  ${paint(COLORS.bold, 'LINE ITEMS')}`);
  lines.push(
    `  ${formatNumber(sum.prompts)} prompt${sum.prompts === 1 ? '' : 's'} · ${formatNumber(sum.assistantMessages)} assistant message${sum.assistantMessages === 1 ? '' : 's'} · ${formatNumber(sum.toolCalls)} tool call${sum.toolCalls === 1 ? '' : 's'}`,
  );
  const toolParts = Object.entries(sum.tools)
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${count} ${kind}`);
  if (toolParts.length) lines.push(`  ${paint(COLORS.gray, toolParts.join(' · '))}`);

  let filesLine = `${formatNumber(sum.filesTouched)} file${sum.filesTouched === 1 ? '' : 's'} touched by the session`;
  if (sum.additions !== null || sum.deletions !== null) {
    filesLine += ` (+${formatNumber(sum.additions ?? 0)} −${formatNumber(sum.deletions ?? 0)} on disk)`;
  }
  lines.push(`  ${filesLine}`);

  const tr = sum.testRuns;
  lines.push(
    `  ${tr.total} test run${tr.total === 1 ? '' : 's'}${tr.total ? ` (last: ${tr.lastStatus})` : ''} · ${sum.verificationRuns} verification command${sum.verificationRuns === 1 ? '' : 's'}`,
  );

  const tokens = sum.tokens;
  const hasTokens = tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite;
  if (hasTokens || sum.costUsd !== null) {
    const parts = [];
    if (hasTokens) {
      parts.push(`tokens ${formatNumber(tokens.input)} in / ${formatNumber(tokens.output)} out`);
      if (tokens.cacheRead) parts.push(`${formatNumber(tokens.cacheRead)} cached`);
    }
    if (sum.costUsd !== null) parts.push(`cost ${formatUsd(sum.costUsd)} (reported by agent)`);
    lines.push(`  ${parts.join(' · ')}`);
  }
  if (sum.repo?.available) {
    lines.push(
      `  ${paint(COLORS.gray, `repo: ${shortenMiddle(sum.repo.root, 50)} (${sum.repo.branch} @ ${sum.repo.head || 'no commits'})`)}`,
    );
  } else if (sum.repo?.reason) {
    lines.push(`  ${paint(COLORS.gray, `repo cross-check skipped: ${sum.repo.reason}`)}`);
  }

  if (receipt.flags.length) {
    lines.push('');
    lines.push(`  ${paint(COLORS.bold, `FLAGS (${receipt.flags.length})`)}`);
    for (const flag of receipt.flags) {
      const flagColor =
        flag.severity === 'high'
          ? COLORS.red
          : flag.severity === 'medium'
            ? COLORS.yellow
            : flag.severity === 'low'
              ? COLORS.blue
              : COLORS.gray;
      lines.push(`  ${paint(flagColor + COLORS.bold, `[${flag.severity.toUpperCase()}]`)} ${flag.title}`);
      if (flag.detail) {
        for (const line of wrapText(flag.detail, width - 4, '    ')) lines.push(line);
      }
      for (const ev of flag.evidence) {
        lines.push(`    ${paint(COLORS.gray, '›')} ${truncate(oneLine(ev), width - 8)}`);
      }
      if (flag.suggestion) {
        const wrapped = wrapText(oneLine(flag.suggestion), width - 8, '');
        wrapped.forEach((line, index) => {
          lines.push(`    ${index === 0 ? '→' : ' '} ${paint(COLORS.gray, line)}`);
        });
      }
    }
  } else {
    lines.push('');
    lines.push(`  ${paint(COLORS.green, 'No issues found by the deterministic checks.')}`);
  }

  lines.push('');
  lines.push(`  ${paint(COLORS.gray, rule)}`);
  lines.push(`  ${paint(COLORS.bold, 'FILES')}`);
  if (receipt.files.length) {
    for (const file of receipt.files) {
      const status = file.diskStatus || (file.touchedBySession ? '·' : '?');
      const stat =
        file.added !== null || file.deleted !== null
          ? `+${file.added ?? 0} −${file.deleted ?? 0}`
          : '';
      const actions = file.touchedBySession
        ? Object.entries(file.actions)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${k}×${n}`)
            .join(' ')
        : 'not touched by session';
      lines.push(
        `  ${status.padEnd(3)} ${truncate(file.path, 38).padEnd(38)} ${stat.padEnd(12)} ${paint(COLORS.gray, actions)}`,
      );
    }
  } else {
    lines.push(`  ${paint(COLORS.gray, 'No file changes recorded.')}`);
  }

  if (receipt.commands.length) {
    lines.push('');
    lines.push(`  ${paint(COLORS.bold, `COMMANDS (${receipt.commands.length})`)}`);
    for (const cmd of receipt.commands) {
      const label = STATUS_LABELS[cmd.status] || '??';
      const cmdColor =
        cmd.status === 'passed' ? COLORS.green : cmd.status === 'failed' ? COLORS.red : COLORS.gray;
      lines.push(`  ${paint(cmdColor, `[${label}]`)} ${truncate(oneLine(cmd.command), width - 12)}`);
    }
  }

  if (receipt.claims.length) {
    lines.push('');
    lines.push(`  ${paint(COLORS.bold, `CLAIMS (${receipt.claims.length})`)}`);
    for (const claim of receipt.claims) {
      const label = CLAIM_LABELS[claim.status] || '??';
      const claimColor =
        claim.status === 'supported'
          ? COLORS.green
          : claim.status === 'contradicted'
            ? COLORS.red
            : claim.status === 'unsupported' || claim.status === 'admitted'
              ? COLORS.yellow
              : COLORS.gray;
      lines.push(
        `  ${paint(claimColor, `[${label}]`)} ${claim.type.toUpperCase()}  “${truncate(oneLine(claim.sentence), width - 22)}”`,
      );
      if (claim.detail) lines.push(`         ${paint(COLORS.gray, truncate(oneLine(claim.detail), width - 12))}`);
    }
  }

  lines.push('');
  lines.push(`  ${paint(COLORS.gray, rule)}`);
  lines.push(`  ${paint(COLORS.gray, 'Seal')}   ${receipt.digest}`);
  lines.push(
    `  ${paint(COLORS.gray, `Generated locally by ${receipt.generator.name} ${receipt.generator.version} · no data left this machine`)}`,
  );
  lines.push(
    `  ${paint(COLORS.gray, 'Receipts are heuristic evidence, not proof of correctness. Review before sharing.')}`,
  );

  return lines.join('\n') + '\n';
}
