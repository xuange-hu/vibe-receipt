import {
  escapeHtml,
  formatClock,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatUsd,
  oneLine,
  truncate,
} from '../util.js';

const VERDICT_LABELS = { verified: 'VERIFIED', review: 'REVIEW', flagged: 'FLAGGED' };
const VERDICT_COPY = {
  verified: 'No high or medium issues found by the deterministic checks.',
  review: 'Some claims or changes still need a human look.',
  flagged: 'At least one high-severity issue needs attention before trusting this session.',
};
const CLAIM_LABELS = {
  supported: 'PASS',
  unsupported: 'NOTE',
  contradicted: 'FAIL',
  unverified: '??',
  admitted: 'OPEN',
};
const CMD_LABELS = { passed: 'PASS', failed: 'FAIL', unknown: '??' };

function e(value) {
  return escapeHtml(value);
}

function safeClass(value, allowed) {
  return allowed.includes(value) ? value : allowed[0];
}

function renderMeta(receipt) {
  const s = receipt.session;
  const rows = [
    ['Agent', `${s.agent}${s.model ? ` (${s.model})` : ''}${s.version ? ` · v${s.version}` : ''}`],
    ['Session', s.sessionId],
    ['Project', s.cwd || '(unknown)'],
    ['Branch', s.gitBranch || '(unknown)'],
    ['Title', s.title || '(untitled session)'],
    [
      'When',
      `${formatDateTime(s.startedAt)} → ${formatClock(s.endedAt)} · ${formatDuration(s.durationMs)}`,
    ],
  ];
  return `<dl class="meta">${rows
    .map(([label, value]) => `<dt>${e(label)}</dt><dd>${e(value)}</dd>`)
    .join('')}</dl>`;
}

function renderStats(receipt) {
  const sum = receipt.summary;
  const filesSub =
    sum.additions !== null || sum.deletions !== null
      ? `+${formatNumber(sum.additions ?? 0)} / −${formatNumber(sum.deletions ?? 0)} lines on disk`
      : 'no git line stats';
  const testSub = sum.testRuns.total
    ? `last: ${sum.testRuns.lastStatus}`
    : 'no test command found';
  const tokens = sum.tokens;
  const tokenValue = tokens.input || tokens.output ? `${formatNumber(tokens.input + tokens.output)}` : '—';
  const tokenSub =
    tokens.input || tokens.output
      ? `${formatNumber(tokens.input)} in / ${formatNumber(tokens.output)} out${tokens.cacheRead ? ` · ${formatNumber(tokens.cacheRead)} cached` : ''}${sum.costUsd !== null ? ` · ${formatUsd(sum.costUsd)} reported` : ''}`
      : sum.costUsd !== null
        ? `${formatUsd(sum.costUsd)} reported by agent`
        : 'not recorded in transcript';
  const cards = [
    ['Prompts', formatNumber(sum.prompts), `${formatNumber(sum.assistantMessages)} assistant messages`],
    ['Tool calls', formatNumber(sum.toolCalls), Object.entries(sum.tools).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none'],
    ['Files touched', formatNumber(sum.filesTouched), filesSub],
    ['Test runs', formatNumber(sum.testRuns.total), testSub],
    ['Tokens', tokenValue, tokenSub],
    ['Duration', formatDuration(receipt.session.durationMs), `${sum.verificationRuns} verification command${sum.verificationRuns === 1 ? '' : 's'}`],
  ];
  return `<section class="stats">${cards
    .map(
      ([label, value, sub]) =>
        `<div class="stat"><div class="stat-label">${e(label)}</div><div class="stat-value">${e(value)}</div><div class="stat-sub">${e(sub)}</div></div>`,
    )
    .join('')}</section>`;
}

function renderFlags(receipt) {
  if (!receipt.flags.length) {
    return `<div class="clean">No issues found by the deterministic checks.</div>`;
  }
  return receipt.flags
    .map((flag) => {
      const sev = safeClass(flag.severity, ['high', 'medium', 'low', 'info']);
      const evidence = flag.evidence.length
        ? `<ul class="evidence">${flag.evidence.map((item) => `<li>${e(item)}</li>`).join('')}</ul>`
        : '';
      const fix = flag.suggestion ? `<div class="fix"><span>Next:</span> ${e(flag.suggestion)}</div>` : '';
      return `<article class="flag ${sev}">
  <div class="flag-head"><span class="sev">${e(flag.severity)}</span><h3>${e(flag.title)}</h3></div>
  ${flag.detail ? `<p>${e(flag.detail)}</p>` : ''}
  ${evidence}
  ${fix}
</article>`;
    })
    .join('\n');
}

function renderClaims(receipt) {
  if (!receipt.claims.length) {
    return `<p class="muted">No verifiable claims (tests, commits, file changes) were detected in assistant messages.</p>`;
  }
  return `<div class="claims">${receipt.claims
    .map((claim) => {
      const status = safeClass(claim.status, ['supported', 'unsupported', 'contradicted', 'unverified', 'admitted']);
      return `<div class="claim">
  <span class="badge claim-${status}">${e(CLAIM_LABELS[claim.status] || '??')}</span>
  <div><div class="claim-text"><span class="claim-type">${e(claim.type)}</span> ${e(truncate(oneLine(claim.sentence), 240))}</div>
  <div class="claim-detail">${e(claim.detail)}</div></div>
</div>`;
    })
    .join('\n')}</div>`;
}

function renderFiles(receipt) {
  if (!receipt.files.length) {
    return `<p class="muted">No file changes were recorded in this session${receipt.summary.repo?.available ? '' : ' (and no repository was inspected)'}.</p>`;
  }
  const rows = receipt.files
    .map((file) => {
      const status = file.diskStatus || (file.touchedBySession ? '·' : '?');
      const added = file.added !== null && file.added !== undefined ? `<span class="add">+${formatNumber(file.added)}</span>` : '<span class="muted">—</span>';
      const deleted = file.deleted !== null && file.deleted !== undefined ? `<span class="del">−${formatNumber(file.deleted)}</span>` : '<span class="muted">—</span>';
      const actions = file.touchedBySession
        ? Object.entries(file.actions)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => `${k}×${n}`)
            .join(' ')
        : 'not touched by session';
      return `<tr>
  <td><span class="status-chip">${e(status)}</span></td>
  <td class="mono path">${e(file.path)}</td>
  <td class="num">${added}</td>
  <td class="num">${deleted}</td>
  <td class="muted small">${e(actions)}</td>
</tr>`;
    })
    .join('\n');
  return `<div class="table-wrap"><table class="files">
<thead><tr><th>Status</th><th>File</th><th class="num">+</th><th class="num">−</th><th>Session actions</th></tr></thead>
<tbody>${rows}</tbody>
</table></div>`;
}

function renderCommands(receipt) {
  if (!receipt.commands.length) {
    return `<p class="muted">No shell commands were recorded in this session.</p>`;
  }
  return `<div class="commands">${receipt.commands
    .map((cmd) => {
      const status = safeClass(cmd.status, ['passed', 'failed', 'unknown']);
      return `<div class="cmd">
  <span class="badge cmd-${status}">${e(CMD_LABELS[cmd.status] || '??')}</span>
  <div><code>${e(truncate(oneLine(cmd.command), 400))}</code>${cmd.description ? `<div class="muted small">${e(cmd.description)}</div>` : ''}</div>
</div>`;
    })
    .join('\n')}</div>`;
}

function renderActivity(receipt) {
  if (!receipt.activity.length) return '';
  const items = receipt.activity
    .map((ev) => {
      const type = safeClass(ev.type, ['prompt', 'tool', 'message']);
      const status = ev.status ? ` <span class="muted small">[${e(ev.status)}]</span>` : '';
      return `<li><span class="time">${e(formatClock(ev.ts))}</span><span class="ev ev-${type}">${e(ev.type)}</span><span class="ev-label">${e(ev.label)}${status}</span></li>`;
    })
    .join('\n');
  return `<details class="activity"><summary>Activity log (${receipt.activity.length} events)</summary><ol>${items}</ol></details>`;
}

const CSS = `
:root{--ink:#1b1a17;--muted:#6f695e;--paper:#fffdf6;--bg:#e8e2d5;--line:#d8d0bf;--red:#b3261e;--amber:#9a5a00;--green:#1f6f43;--blue:#2c5aa0;}
*{box-sizing:border-box;}
html{-webkit-text-size-adjust:100%;}
body{margin:0;padding:36px 16px 64px;background:var(--bg);background-image:radial-gradient(rgba(0,0,0,.06) 1px,transparent 1px);background-size:18px 18px;color:var(--ink);font-family:ui-monospace,"SFMono-Regular","SF Mono","Cascadia Mono",Consolas,"Liberation Mono",Menlo,monospace;font-size:14px;line-height:1.5;}
.paper{position:relative;max-width:900px;margin:0 auto;background:var(--paper);border:1px solid #cfc6b2;border-radius:10px;box-shadow:0 24px 60px rgba(40,30,10,.18),0 2px 0 rgba(255,255,255,.8) inset;padding:34px 38px 28px;background-image:repeating-linear-gradient(0deg,rgba(0,0,0,.012) 0 1px,transparent 1px 4px);}
.head{position:relative;padding-right:180px;min-height:82px;}
.brand{font-size:34px;font-weight:800;letter-spacing:.16em;line-height:1.1;}
.tagline{color:var(--muted);font-size:12px;letter-spacing:.04em;margin-top:6px;}
.barcode{height:26px;margin:16px 0 4px;background:repeating-linear-gradient(90deg,var(--ink) 0 2px,transparent 2px 5px,var(--ink) 5px 6px,transparent 6px 10px,var(--ink) 10px 13px,transparent 13px 15px,var(--ink) 15px 16px,transparent 16px 20px);opacity:.82;}
.stamp{position:absolute;right:0;top:6px;transform:rotate(-5deg);border:3px double currentColor;border-radius:6px;padding:6px 14px;font-size:20px;font-weight:800;letter-spacing:.14em;color:var(--green);}
.stamp.review{color:var(--amber);}
.stamp.flagged{color:var(--red);}
.meta{display:grid;grid-template-columns:96px 1fr;gap:4px 14px;margin:18px 0 0;font-size:12.5px;}
.meta dt{color:var(--muted);text-transform:uppercase;letter-spacing:.1em;font-size:10.5px;padding-top:2px;}
.meta dd{margin:0;word-break:break-word;}
.verdict{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;border:1px solid var(--line);background:#fff;border-radius:8px;padding:14px 16px;margin:22px 0 18px;}
.verdict-main{display:flex;align-items:center;gap:16px;flex-wrap:wrap;}
.score{font-size:34px;font-weight:800;line-height:1;}
.score small{font-size:12px;font-weight:600;color:var(--muted);}
.meter{width:170px;height:8px;border-radius:99px;background:#eee7d8;overflow:hidden;}
.meter span{display:block;height:100%;border-radius:99px;background:var(--green);}
.verdict.review .meter span{background:var(--amber);}
.verdict.flagged .meter span{background:var(--red);}
.verdict-copy{font-size:12.5px;color:var(--muted);max-width:420px;}
.chips{display:flex;gap:6px;flex-wrap:wrap;}
.chip{font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:3px 7px;border-radius:4px;border:1px solid var(--line);color:var(--muted);background:#faf7ef;}
.chip.high{color:var(--red);border-color:#e3b7b3;background:#fdf1ef;}
.chip.medium{color:var(--amber);border-color:#e4c79a;background:#fdf6ea;}
.chip.low{color:var(--blue);border-color:#b9cbe6;background:#f2f6fc;}
.stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;}
.stat{border:1px solid var(--line);border-radius:6px;padding:10px 12px;background:#fff;}
.stat-label{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);}
.stat-value{font-size:22px;font-weight:800;margin-top:2px;line-height:1.2;}
.stat-sub{font-size:11px;color:var(--muted);margin-top:3px;word-break:break-word;}
section{margin-top:0;}
.sec-title{display:flex;align-items:baseline;justify-content:space-between;gap:12px;border-top:2px dashed var(--line);margin-top:28px;padding-top:18px;margin-bottom:12px;}
.sec-title h2{font-size:13px;letter-spacing:.16em;text-transform:uppercase;margin:0;}
.sec-title span{font-size:11px;color:var(--muted);}
.flag{border-left:4px solid var(--amber);background:#fdf8ee;border-radius:0 6px 6px 0;padding:12px 14px;margin:10px 0;}
.flag.high{border-left-color:var(--red);background:#fdf1ef;}
.flag.low{border-left-color:var(--blue);background:#f2f6fc;}
.flag.info{border-left-color:#8d877a;background:#f6f4ee;}
.flag-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.sev{font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#fff;background:var(--amber);padding:2px 6px;border-radius:3px;}
.flag.high .sev{background:var(--red);}
.flag.low .sev{background:var(--blue);}
.flag.info .sev{background:#787263;}
.flag h3{font-size:14px;margin:0;line-height:1.4;}
.flag p{font-size:12.5px;margin:8px 0 0;color:#454137;}
.evidence{margin:8px 0 0;padding:8px 10px;background:#fff;border:1px dashed var(--line);border-radius:4px;font-size:12px;list-style:none;}
.evidence li+li{margin-top:4px;}
.evidence li::before{content:"› ";color:var(--muted);}
.fix{font-size:12px;color:var(--muted);margin-top:8px;}
.fix span{font-weight:700;color:var(--ink);}
.clean{border:1px dashed #a9cdb9;background:#f0f8f3;color:var(--green);padding:12px 14px;border-radius:6px;font-size:13px;font-weight:600;}
.muted{color:var(--muted);}
.small{font-size:11px;}
.claims{padding:0;}
.claim{display:grid;grid-template-columns:74px 1fr;gap:10px;padding:10px 0;border-bottom:1px dotted var(--line);}
.claim:last-child{border-bottom:none;}
.claim-text{font-size:12.5px;word-break:break-word;}
.claim-type{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);border:1px solid var(--line);border-radius:3px;padding:1px 4px;margin-right:4px;}
.claim-detail{font-size:11.5px;color:var(--muted);margin-top:3px;}
.badge{display:inline-block;font-size:10px;font-weight:800;letter-spacing:.06em;text-align:center;padding:2px 6px;border-radius:3px;border:1px solid currentColor;line-height:1.5;white-space:nowrap;}
.claim-supported,.cmd-passed{color:var(--green);background:#f0f8f3;}
.claim-contradicted,.cmd-failed{color:var(--red);background:#fdf1ef;}
.claim-unsupported,.claim-admitted{color:var(--amber);background:#fdf6ea;}
.claim-unverified,.cmd-unknown{color:var(--muted);background:#f7f5ef;}
.table-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;}
table{width:100%;border-collapse:collapse;font-size:12.5px;}
th{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);text-align:left;padding:4px 6px;border-bottom:1px solid var(--line);white-space:nowrap;}
td{padding:7px 6px;border-bottom:1px dotted var(--line);vertical-align:top;}
tr:last-child td{border-bottom:none;}
.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;}
.add{color:var(--green);}
.del{color:var(--red);}
.mono{font-family:inherit;}
.path{word-break:break-word;}
.status-chip{display:inline-block;min-width:24px;text-align:center;font-size:11px;border:1px solid var(--line);border-radius:3px;padding:1px 4px;background:#faf7ef;}
.commands .cmd{display:flex;gap:8px;align-items:flex-start;padding:7px 0;border-bottom:1px dotted var(--line);}
.commands .cmd:last-child{border-bottom:none;}
.cmd code{font-family:inherit;font-size:12px;word-break:break-all;}
.activity{margin-top:26px;border-top:2px dashed var(--line);padding-top:16px;}
.activity summary{cursor:pointer;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);}
.activity ol{list-style:none;margin:12px 0 0;padding:0;font-size:12px;}
.activity li{display:grid;grid-template-columns:72px 64px 1fr;gap:8px;padding:4px 0;border-bottom:1px dotted var(--line);}
.activity .time{color:var(--muted);font-variant-numeric:tabular-nums;}
.ev{font-size:9.5px;text-transform:uppercase;letter-spacing:.06em;text-align:center;border-radius:3px;padding:1px 4px;height:fit-content;border:1px solid var(--line);color:var(--muted);}
.ev-tool{color:var(--blue);border-color:#b9cbe6;background:#f2f6fc;}
.ev-prompt{color:var(--ink);}
.ev-label{word-break:break-word;}
.foot{margin-top:26px;border-top:2px dashed var(--line);padding-top:16px;}
.seal{background:#f4efe2;border:1px dashed var(--line);border-radius:6px;padding:9px 11px;font-size:11.5px;word-break:break-all;}
.seal b{letter-spacing:.08em;}
.footnote{font-size:11px;color:var(--muted);margin-top:10px;line-height:1.6;}
.share-note{margin:12px 0 0;padding:8px 11px;border:1px dashed #9bb4d6;background:#f2f6fc;color:#274a7a;border-radius:5px;font-size:11.5px;line-height:1.5;}
.share-note b{letter-spacing:.1em;}
@media (max-width:720px){
  body{padding:14px 8px 40px;}
  .paper{padding:20px 16px 18px;border-radius:8px;}
  .head{padding-right:0;min-height:0;}
  .brand{font-size:24px;letter-spacing:.12em;}
  .stamp{position:static;display:inline-block;transform:none;margin-top:12px;font-size:16px;}
  .meta{grid-template-columns:1fr;gap:1px;}
  .meta dt{margin-top:7px;}
  .stats{grid-template-columns:repeat(2,minmax(0,1fr));}
  .score{font-size:28px;}
  .claim{grid-template-columns:64px 1fr;}
  .activity li{grid-template-columns:62px 54px 1fr;}
}
@media print{
  body{background:#fff;padding:0;}
  .paper{box-shadow:none;border:none;max-width:none;margin:0;padding:0;}
  .activity{display:none;}
}
`;

export function renderHtml(receipt) {
  const status = safeClass(receipt.verdict.status, ['verified', 'review', 'flagged']);
  const s = receipt.session;
  const c = receipt.verdict.counts;
  const score = receipt.verdict.evidenceScore;
  const title = `Vibe Receipt · ${s.sessionId}`;
  const shareNote = receipt.share?.redacted
    ? `<div class="share-note"><b>SHARE MODE</b> · usernames, absolute paths, emails and secrets are redacted; prompt text is ${receipt.share.promptsIncluded ? 'included (paths still redacted)' : 'hidden'}. The seal below was recomputed for this copy.</div>`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<title>${e(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="paper">
  <header class="head">
    <div class="brand">VIBE RECEIPT</div>
    <div class="tagline">A receipt for what your AI agent actually did</div>
    <div class="stamp ${status}">${e(VERDICT_LABELS[receipt.verdict.status] || 'UNKNOWN')}</div>
  </header>
  <div class="barcode" aria-hidden="true"></div>
  ${shareNote}
  ${renderMeta(receipt)}
  <div class="verdict ${status}">
    <div class="verdict-main">
      <div class="score">${e(score)}<small>/100</small></div>
      <div><div class="meter"><span style="width:${Math.max(0, Math.min(100, score))}%"></span></div>
      <div class="verdict-copy">${e(VERDICT_COPY[receipt.verdict.status] || '')}</div></div>
    </div>
    <div class="chips">
      <span class="chip high">${e(c.high)} high</span>
      <span class="chip medium">${e(c.medium)} medium</span>
      <span class="chip low">${e(c.low)} low</span>
      <span class="chip">${e(c.info)} info</span>
    </div>
  </div>
  ${renderStats(receipt)}
  <section>
    <div class="sec-title"><h2>Flags</h2><span>${e(receipt.flags.length)} finding${receipt.flags.length === 1 ? '' : 's'}</span></div>
    ${renderFlags(receipt)}
  </section>
  <section>
    <div class="sec-title"><h2>Claims vs evidence</h2><span>${e(receipt.claims.length)} claim${receipt.claims.length === 1 ? '' : 's'}</span></div>
    ${renderClaims(receipt)}
  </section>
  <section>
    <div class="sec-title"><h2>Files</h2><span>${e(receipt.summary.filesTouched)} touched by session</span></div>
    ${renderFiles(receipt)}
  </section>
  <section>
    <div class="sec-title"><h2>Commands</h2><span>${e(receipt.commands.length)} recorded</span></div>
    ${renderCommands(receipt)}
  </section>
  ${renderActivity(receipt)}
  <footer class="foot">
    <div class="seal"><b>SEAL</b> ${e(receipt.digest)}</div>
    <div class="footnote">
      Generated locally by ${e(receipt.generator.name)} ${e(receipt.generator.version)} · no network requests · no data left this machine.<br>
      Receipts are heuristic evidence, not proof of correctness. Sessions may contain code, prompts and secrets — review before sharing.
    </div>
  </footer>
</main>
</body>
</html>
`;
}
