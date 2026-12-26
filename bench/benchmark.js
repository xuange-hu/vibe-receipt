#!/usr/bin/env node
// Zero-dependency benchmark: streaming parse of a large transcript + session listing on a large store.
// Usage: node bench/benchmark.js [--mb=60] [--sessions=2000] [--per-project=70]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeSession } from '../src/analyze.js';
import { findLatestSessionForCwd, listSessions, parseSessionFile } from '../src/parse/index.js';

function numericArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  if (!hit) return fallback;
  const value = Number(hit.slice(prefix.length));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const targetMb = numericArg('mb', 60);
const sessionCount = numericArg('sessions', 2000);
const perProject = numericArg('per-project', 70);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-receipt-bench-'));

function mb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function heapMb() {
  return process.memoryUsage().heapUsed / (1024 * 1024);
}

function generateSession(file, targetBytes) {
  const fd = fs.openSync(file, 'w');
  const base = Date.parse('2026-12-23T09:00:00.000Z');
  const ts = (i) => new Date(base + i * 1000).toISOString();
  const header =
    JSON.stringify({
      type: 'summary',
      summary: 'Benchmark session',
    }) +
    '\n' +
    JSON.stringify({
      type: 'user',
      uuid: 'u-0',
      sessionId: 'bench-session',
      cwd: '/home/demo/bench-app',
      gitBranch: 'main',
      version: '2.1.336',
      timestamp: ts(0),
      message: { role: 'user', content: 'Run the test suite and report the result.' },
    }) +
    '\n';
  fs.writeSync(fd, header);
  let bytes = Buffer.byteLength(header);

  const output =
    Array.from({ length: 120 }, (_, i) => `ok ${i + 1} - case ${i + 1} passes in ${(i % 7) + 1}.2ms`).join('\n') +
    '\n';
  let i = 0;
  let batch = '';
  while (bytes < targetBytes) {
    i += 1;
    const assistant =
      JSON.stringify({
        type: 'assistant',
        uuid: `a-${i}`,
        sessionId: 'bench-session',
        cwd: '/home/demo/bench-app',
        gitBranch: 'main',
        timestamp: ts(i * 2),
        message: {
          id: `msg_${i}`,
          role: 'assistant',
          model: 'claude-sonnet-4-5-20250929',
          content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: 'npm test -- --run', description: 'Run tests' } }],
          usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 500 },
        },
      }) + '\n';
    const result =
      JSON.stringify({
        type: 'user',
        uuid: `u-${i}`,
        sessionId: 'bench-session',
        cwd: '/home/demo/bench-app',
        timestamp: ts(i * 2 + 1),
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: `toolu_${i}`, content: output, is_error: false }],
        },
      }) + '\n';
    batch += assistant + result;
    if (i % 200 === 0) {
      batch +=
        JSON.stringify({
          type: 'assistant',
          uuid: `at-${i}`,
          sessionId: 'bench-session',
          cwd: '/home/demo/bench-app',
          timestamp: ts(i * 2 + 1),
          message: { id: `msg_t_${i}`, role: 'assistant', content: [{ type: 'text', text: `Checked the test output (${i} runs).` }] },
        }) + '\n';
    }
    if (i % 25 === 0) {
      fs.writeSync(fd, batch);
      bytes += Buffer.byteLength(batch);
      batch = '';
    }
  }
  if (batch) fs.writeSync(fd, batch);
  fs.closeSync(fd);
  return { iterations: i, size: fs.statSync(file).size };
}

function generateStore(claudeDir, codexDir) {
  fs.mkdirSync(codexDir, { recursive: true });
  const projects = Math.ceil(sessionCount / perProject);
  const base = Date.now();
  let created = 0;
  for (let p = 0; p < projects; p += 1) {
    const dir = path.join(claudeDir, `-home-demo-project-${p}`);
    fs.mkdirSync(dir, { recursive: true });
    for (let s = 0; s < perProject && created < sessionCount; s += 1) {
      const cwd = p === 0 && s === 0 ? '/home/demo/target-app' : `/home/demo/project-${p}`;
      const line = JSON.stringify({
        type: 'user',
        sessionId: `s-${p}-${s}`,
        cwd,
        timestamp: '2026-12-23T09:00:00.000Z',
        message: { role: 'user', content: 'hello' },
      });
      const file = path.join(dir, `session-${s}.jsonl`);
      fs.writeFileSync(file, `${line}\n`);
      // The target session is the oldest file, so the cwd lookup has to scan the whole store.
      const when = new Date(base - (sessionCount - created) * 1000);
      fs.utimesSync(file, when, when);
      created += 1;
    }
  }
  return created;
}

try {
  console.log(`vibe-receipt benchmark · Node ${process.version} · ${process.platform}/${process.arch} · ${os.cpus()[0]?.model || 'unknown CPU'}`);
  console.log('');

  // 1. Large transcript: streaming parse + analysis.
  const sessionFile = path.join(root, 'large-session.jsonl');
  const genStart = performance.now();
  const gen = generateSession(sessionFile, targetMb * 1024 * 1024);
  const genMs = performance.now() - genStart;
  console.log(`Synthetic Claude transcript: ${mb(gen.size)} · ${gen.iterations} tool calls · generated in ${genMs.toFixed(0)} ms`);

  const heapBefore = heapMb();
  const parseStart = performance.now();
  const session = parseSessionFile(sessionFile);
  const parseMs = performance.now() - parseStart;
  const heapAfterParse = heapMb();
  const analyzeStart = performance.now();
  const receipt = analyzeSession(session, { toolVersion: 'bench' });
  const analyzeMs = performance.now() - analyzeStart;
  const heapAfterAnalyze = heapMb();

  console.log(`  parseSessionFile: ${parseMs.toFixed(0)} ms (${(gen.size / (1024 * 1024) / (parseMs / 1000)).toFixed(1)} MB/s) · heap +${(heapAfterParse - heapBefore).toFixed(1)} MB`);
  console.log(`  analyzeSession:   ${analyzeMs.toFixed(0)} ms · heap after analyze ${heapAfterAnalyze.toFixed(1)} MB · tool calls ${receipt.summary.toolCalls} · test runs ${receipt.summary.testRuns.total} · verdict ${receipt.verdict.status}`);

  // 2. Large session store: listSessions + findLatestSessionForCwd.
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex-empty');
  const storeStart = performance.now();
  const created = generateStore(claudeDir, codexDir);
  const storeMs = performance.now() - storeStart;
  console.log('');
  console.log(`Synthetic session store: ${created} sessions across ${Math.ceil(sessionCount / perProject)} project dirs · generated in ${storeMs.toFixed(0)} ms`);

  const listStart = performance.now();
  const listed = listSessions({ claudeDir, codexDir, limit: 20 });
  const listMs = performance.now() - listStart;
  console.log(`  listSessions(limit=20): ${listMs.toFixed(1)} ms · returned ${listed.length} (newest: ${listed[0]?.sessionId || 'n/a'})`);

  const typicalStart = performance.now();
  const typical = findLatestSessionForCwd('/home/demo/project-28', { claudeDir, codexDir });
  const typicalMs = performance.now() - typicalStart;
  console.log(`  findLatestSessionForCwd (recent project): ${typicalMs.toFixed(1)} ms · found ${typical?.sessionId || 'none'}`);

  const findStart = performance.now();
  const found = findLatestSessionForCwd('/home/demo/target-app', { claudeDir, codexDir });
  const findMs = performance.now() - findStart;
  console.log(`  findLatestSessionForCwd (match is the oldest of ${created}): ${findMs.toFixed(1)} ms · found ${found?.sessionId || 'none'}`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
