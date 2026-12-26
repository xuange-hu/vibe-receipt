export { main, parseArgs, getVersion, demoFixturePath, CliError } from './cli.js';
export {
  analyzeSession,
  verifyReceipt,
  extractMutations,
  normalizeRelPath,
  isOutsideProject,
  isTestCommand,
  isVerificationCommand,
  resultStatus,
  redactSecret,
  SCHEMA,
} from './analyze.js';
export { redactReceiptForShare, redactShareText } from './share.js';
export { inspectRepo } from './git.js';
export {
  parseClaudeSession,
  parseCodexSession,
  parseAiderSession,
  parseSessionFile,
  detectFormat,
  listSessions,
  findLatestSessionForCwd,
  encodeClaudeProjectDir,
} from './parse/index.js';
export {
  buildDailyReport,
  collectDailyEntries,
  renderToday,
  renderTodayText,
  renderTodayMarkdown,
  renderTodayJson,
  localDateKey,
  parseDateArg,
  TODAY_SCHEMA,
} from './today.js';
export { renderText } from './render/text.js';
export { renderHtml } from './render/html.js';
export { renderMarkdown } from './render/markdown.js';
export { sanitizeText, escapeHtml, stableStringify, sha256 } from './util.js';
