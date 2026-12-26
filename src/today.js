import { analyzeSession, scrubSecrets } from './analyze.js';
import { collectSessionFiles, parseSessionFile } from './parse/index.js';
import { oneLine, shortenMiddle, shortId, truncate } from './util.js';

export const TODAY_SCHEMA = 'vibe-receipt/today/v1';
const VERDICT_RANK = { verified: 0, review: 1, flagged: 2 };
const BLOCKER_SEVERITIES = new Set(['high', 'medium']);

export function localDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Validate a YYYY-MM-DD date string; returns a Date at local midnight or null. */
export function parseDateArg(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

function sessionTitle(receipt, session) {
  const raw =
    session.title ||
    receipt.session.title ||
    session.userPrompts?.[0]?.text ||
    '';
  const first = oneLine(String(raw)).trim();
  return first ? scrubSecrets(truncate(first, 100)) : '(untitled session)';
}

function summarizeReceipt(receipt, session) {
  const blockers = (receipt.flags || [])
    .filter((f) => BLOCKER_SEVERITIES.has(f.severity))
    .map((f) => ({ id: f.id, severity: f.severity, title: f.title }));
  const claims = { supported: 0, unsupported: 0, contradicted: 0, admitted: 0, unverified: 0 };
  for (const claim of receipt.claims || []) {
    if (claims[claim.status] !== undefined) claims[claim.status] += 1;
  }
  return {
    sessionId: receipt.session.sessionId,
    agent: receipt.session.agent,
    title: sessionTitle(receipt, session),
    cwd: scrubSecrets(receipt.session.cwd || ''),
    startedAt: receipt.session.startedAt,
    endedAt: receipt.session.endedAt,
    verdict: receipt.verdict.status,
    evidenceScore: receipt.verdict.evidenceScore,
    counts: receipt.verdict.counts,
    tests: {
      total: receipt.summary.testRuns.total,
      lastStatus: receipt.summary.testRuns.lastStatus,
    },
    claims,
    blockers,
  };
}

/**
 * Build a daily report from already-parsed sessions.
 * Each entry is { session, receipt? }; receipts are computed with analyzeSession when absent.
 */
export function buildDailyReport(entries, options = {}) {
  const date = options.date || localDateKey(new Date());
  const toolVersion = options.toolVersion || '0.0.0';
  const sessions = entries.map(({ session, receipt }) => {
    const finalReceipt = receipt || analyzeSession(session, { repoState: null, toolVersion });
    return summarizeReceipt(finalReceipt, session);
  });
  sessions.sort((a, b) => {
    const ta = a.startedAt ? Date.parse(a.startedAt) : 0;
    const tb = b.startedAt ? Date.parse(b.startedAt) : 0;
    return ta - tb;
  });
  const totals = {
    sessions: sessions.length,
    verified: sessions.filter((s) => s.verdict === 'verified').length,
    review: sessions.filter((s) => s.verdict === 'review').length,
    flagged: sessions.filter((s) => s.verdict === 'flagged').length,
    blockers: sessions.reduce((sum, s) => sum + s.blockers.length, 0),
  };
  return {
    schema: TODAY_SCHEMA,
    generator: { name: 'vibe-receipt', version: toolVersion },
    date,
    totals,
    sessions,
  };
}

/**
 * Collect and analyze every session whose transcript file was last modified on `dateKey`
 * (a local YYYY-MM-DD date). Git is not inspected: the daily report is transcript-only.
 */
export function collectDailyEntries(options = {}) {
  const dateKey = options.date || localDateKey(new Date());
  const files = collectSessionFiles({
    claudeDir: options.claudeDir,
    codexDir: options.codexDir,
    aiderDirs: options.aiderDirs,
  });
  const entries = [];
  for (const file of files) {
    if (localDateKey(file.mtime) !== dateKey) continue;
    try {
      const session = parseSessionFile(file.path);
      entries.push({ session, file });
    } catch {
      // Unreadable or unrecognized transcripts are skipped; the report still covers the rest.
    }
  }
  return entries;
}

export function maxVerdict(report) {
  let status = 'verified';
  for (const s of report.sessions || []) {
    if (VERDICT_RANK[s.verdict] > VERDICT_RANK[status]) status = s.verdict;
  }
  return status;
}

const VERDICT_LABEL = { verified: 'VERIFIED', review: 'REVIEW', flagged: 'FLAGGED' };
const SEV_LABEL = { high: 'HIGH', medium: 'MED', low: 'LOW', info: 'INFO' };

export function renderTodayText(report) {
  const lines = [];
  lines.push(`DAILY RECEIPT — ${report.date}`);
  const t = report.totals;
  lines.push(
    `${t.sessions} session${t.sessions === 1 ? '' : 's'} · ${t.verified} verified · ${t.review} review · ${t.flagged} flagged · ${t.blockers} blocker${t.blockers === 1 ? '' : 's'}`,
  );
  if (!report.sessions.length) {
    lines.push('');
    lines.push('No Claude Code, Codex or Aider sessions were updated on this date.');
    return lines.join('\n') + '\n';
  }
  lines.push('');
  lines.push('VERDICT   AGENT        SESSION   TESTS  TITLE');
  for (const s of report.sessions) {
    const testStatus = s.tests.total ? s.tests.lastStatus || 'unknown' : '-';
    lines.push(
      `${VERDICT_LABEL[s.verdict].padEnd(9)} ${String(s.agent).padEnd(12)} ${shortId(s.sessionId, 8).padEnd(9)} ${testStatus.padEnd(6)} ${s.title}`,
    );
    for (const b of s.blockers) {
      lines.push(`    ! [${SEV_LABEL[b.severity] || b.severity}] ${b.title}`);
    }
    if (s.cwd) lines.push(`    cwd: ${shortenMiddle(s.cwd, 100)}`);
  }
  return lines.join('\n') + '\n';
}

export function renderTodayMarkdown(report) {
  const t = report.totals;
  const lines = [];
  lines.push(`## Daily receipt — ${report.date}`);
  lines.push('');
  lines.push(
    `${t.sessions} session${t.sessions === 1 ? '' : 's'} · ${t.verified} verified · ${t.review} review · ${t.flagged} flagged · ${t.blockers} blocker${t.blockers === 1 ? '' : 's'}`,
  );
  lines.push('');
  if (!report.sessions.length) {
    lines.push('No Claude Code, Codex or Aider sessions were updated on this date.');
    return lines.join('\n') + '\n';
  }
  lines.push('| Verdict | Agent | Session | Title | Blockers |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const s of report.sessions) {
    const title = String(s.title).replace(/\|/g, '\\|');
    lines.push(
      `| ${VERDICT_LABEL[s.verdict]} | ${s.agent} | \`${shortId(s.sessionId, 8)}\` | ${title} | ${s.blockers.length} |`,
    );
  }
  if (t.blockers) {
    lines.push('');
    lines.push('### Blockers');
    for (const s of report.sessions) {
      if (!s.blockers.length) continue;
      lines.push('');
      lines.push(`**${VERDICT_LABEL[s.verdict]}** \`${shortId(s.sessionId, 8)}\` (${s.agent}) — ${s.title}`);
      for (const b of s.blockers) lines.push(`- [${b.severity}] ${b.title}`);
    }
  }
  lines.push('');
  lines.push('_Transcript-only summary; git working trees were not inspected._');
  return lines.join('\n') + '\n';
}

export function renderTodayJson(report) {
  return JSON.stringify(report, null, 2) + '\n';
}

export function renderToday(report, format) {
  if (format === 'json') return renderTodayJson(report);
  if (format === 'md') return renderTodayMarkdown(report);
  return renderTodayText(report);
}

export function demoEntries(demoFixturePath) {
  const claude = parseSessionFile(demoFixturePath('demo-claude-session.jsonl'));
  claude.sourcePath = '(bundled demo) demo-claude-session.jsonl';
  const codex = parseSessionFile(demoFixturePath('demo-codex-session.jsonl'));
  codex.sourcePath = '(bundled demo) demo-codex-session.jsonl';
  return [{ session: claude }, { session: codex }];
}
