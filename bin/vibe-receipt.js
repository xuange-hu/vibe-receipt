#!/usr/bin/env node
import { main } from '../src/cli.js';

let code = 1;
try {
  code = main(process.argv.slice(2));
} catch (err) {
  process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
  code = 1;
}
process.exitCode = code;
