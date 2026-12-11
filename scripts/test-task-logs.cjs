const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const file = path.resolve(__dirname, '../src/taskLogs.ts');
const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const context = { exports: {} };
vm.runInNewContext(output, context, { filename: file });
const { TaskLogBuffer, MAX_LOG_LINES, MAX_LOG_CHARACTERS } = context.exports;
const log = (chunk, stream = 'stdout') => ({ taskId: 'fixture', chunk, stream, timestamp: '2026-11-09T00:00:00Z' });

const burst = new TaskLogBuffer();
burst.append(log(Array.from({ length: 10_000 }, (_, i) => `line-${i}\n`).join('')));
const snapshot = burst.snapshot();
const text = snapshot.logs.map((event) => event.chunk).join('');
assert.equal(text.trimEnd().split('\n').length, MAX_LOG_LINES);
assert.ok(text.startsWith('line-9500\n'));
assert.ok(text.endsWith('line-9999\n'));
assert.equal(snapshot.truncated, true);
burst.append(log('next\n'));
assert.ok(snapshot.logs[0].chunk.endsWith('line-9999\n'), 'published snapshots must stay immutable');

const partial = new TaskLogBuffer();
partial.append(log('a\r'));
partial.append(log('\nb\r\nc'));
assert.equal(partial.snapshot().logs.map((event) => event.chunk).join(''), 'a\nb\nc');
const long = new TaskLogBuffer();
long.append(log('🦀'.repeat(100_000)));
const longText = long.snapshot().logs.map((event) => event.chunk).join('');
assert.ok(longText.length <= MAX_LOG_CHARACTERS);
assert.ok(!/^[\uDC00-\uDFFF]/.test(longText));
const streams = new TaskLogBuffer();
for (let i = 0; i < 10_000; i += 1) streams.append(log('x', i % 2 ? 'stderr' : 'stdout'));
assert.ok(streams.snapshot().logs.length <= 1000);
const nativeDrop = new TaskLogBuffer();
nativeDrop.append({ ...log('latest\n'), truncated: true });
assert.equal(nativeDrop.snapshot().truncated, true);
console.log('PASS: 日志行数、字符数、流片段上限、跨块换行、Unicode 与原生截断提示');
