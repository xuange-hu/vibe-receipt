import { formatDateTime, formatDuration, formatNumber, formatUsd, oneLine, truncate } from '../util.js';

// Escape raw HTML in untrusted transcript strings so the Markdown cannot inject markup
// when rendered by a permissive viewer (GitHub strips it, but other renderers may not).
function mdText(value) {
  return oneLine(String(value ?? ''))
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cell(value) {
  return mdText(value).replace(/\|/g, '\\|');
}

function code(value) {
  const s = oneLine(String(value ?? ''));
  const fence = s.includes('`') ? '``' : '`';
  return `${fence}${s}${fence}`;
}

const VERDICT_LABEL = {
  verified: 'VERIFIED',
  review: 'REVIEW',
  flagged: 'FLAGGED',
};

export function renderMarkdown(receipt) {
  const out = [];
  const s = receipt.session;
  const sum = receipt.summary;
  out.push(`## Vibe Receipt — ${VERDICT_LABEL[receipt.verdict.status]} (${receipt.verdict.evidenceScore}/100)`);
  out.push('');
  out.push(`> A receipt for what the AI agent actually did. Generated locally by ${receipt.generator.name} ${receipt.generator.version}.`);
  if (receipt.share?.redacted) {
    out.push(
      `> **Share mode:** usernames, absolute paths, emails and secrets were redacted; prompt text is ${receipt.share.promptsIncluded ? 'included (paths still redacted)' : 'hidden'}. The seal was recomputed for this redacted copy.`,
    );
  }
  out.push('');
  out.push('| Field | Value |');
  out.push('| --- | --- |');
  out.push(`| Agent | ${cell(s.agent)}${s.model ? ` (${cell(s.model)})` : ''} |`);
  out.push(`| Session | ${cell(s.sessionId)} |`);
  out.push(`| Project | ${cell(s.cwd || 'unknown')} |`);
  out.push(`| Branch | ${cell(s.gitBranch || 'unknown')} |`);
  out.push(`| When | ${cell(formatDateTime(s.startedAt))} · ${formatDuration(s.durationMs)} |`);
  out.push(`| Title | ${cell(truncate(oneLine(s.title || '(untitled)'), 120))} |`);
  out.push('');
  out.push('### Summary');
  out.push('');
  out.push(`- Prompts: ${sum.prompts} · Assistant messages: ${sum.assistantMessages} · Tool calls: ${sum.toolCalls}`);
  const tools = Object.entries(sum.tools)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}×${v}`)
    .join(', ');
  if (tools) out.push(`- Tools: ${tools}`);
  out.push(
    `- Files touched: ${sum.filesTouched}${sum.additions !== null ? ` (+${sum.additions} −${sum.deletions})` : ''}`,
  );
  out.push(
    `- Test runs: ${sum.testRuns.total} (last: ${sum.testRuns.lastStatus || 'n/a'}) · Verification commands: ${sum.verificationRuns}`,
  );
  const tokens = sum.tokens;
  if (tokens.input || tokens.output) {
    out.push(
      `- Tokens: ${formatNumber(tokens.input)} in / ${formatNumber(tokens.output)} out${sum.costUsd !== null ? ` · reported cost ${formatUsd(sum.costUsd)}` : ''}`,
    );
  }
  out.push('');

  if (receipt.flags.length) {
    out.push(`### Flags (${receipt.flags.length})`);
    out.push('');
    for (const flag of receipt.flags) {
      out.push(`- **${flag.severity.toUpperCase()}** — ${mdText(flag.title)}`);
      if (flag.detail) out.push(`  - ${mdText(flag.detail)}`);
      for (const ev of flag.evidence) out.push(`  - Evidence: ${code(truncate(ev, 200))}`);
      if (flag.suggestion) out.push(`  - Suggestion: ${mdText(flag.suggestion)}`);
    }
    out.push('');
  } else {
    out.push('### Flags');
    out.push('');
    out.push('No issues found by the deterministic checks.');
    out.push('');
  }

  if (receipt.files.length) {
    out.push('### Files');
    out.push('');
    out.push('| Status | File | +/− | Session actions |');
    out.push('| --- | --- | --- | --- |');
    for (const file of receipt.files) {
      const stat = file.added !== null || file.deleted !== null ? `+${file.added ?? 0} −${file.deleted ?? 0}` : '—';
      const actions = file.touchedBySession
        ? Object.entries(file.actions)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${k}×${n}`)
            .join(' ')
        : 'not touched by session';
      out.push(`| ${cell(file.diskStatus || '·')} | ${cell(file.path)} | ${cell(stat)} | ${cell(actions)} |`);
    }
    out.push('');
  }

  if (receipt.commands.length) {
    out.push('### Commands');
    out.push('');
    out.push('| Result | Command |');
    out.push('| --- | --- |');
    for (const cmd of receipt.commands) {
      const label = cmd.status === 'passed' ? 'PASS' : cmd.status === 'failed' ? 'FAIL' : '??';
      out.push(`| ${label} | ${cell(code(truncate(cmd.command, 160)))} |`);
    }
    out.push('');
  }

  if (receipt.claims.length) {
    out.push('### Claims vs evidence');
    out.push('');
    out.push('| Status | Type | Claim | Evidence |');
    out.push('| --- | --- | --- | --- |');
    for (const claim of receipt.claims) {
      const label = claim.status.toUpperCase();
      out.push(
        `| ${label} | ${cell(claim.type)} | ${cell(code(truncate(claim.sentence, 160)))} | ${cell(claim.detail)} |`,
      );
    }
    out.push('');
  }

  out.push('---');
  out.push('');
  out.push(`Seal: \`${receipt.digest}\``);
  out.push('');
  out.push('_Receipts are heuristic evidence, not proof of correctness. Review before sharing._');
  out.push('');
  return out.join('\n');
}
