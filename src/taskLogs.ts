import type { TaskLogEvent } from '../shared/types';

export const MAX_LOG_LINES = 500;
export const MAX_LOG_CHARACTERS = 64_000;
const MAX_LOG_SEGMENTS = 1_000;

const lineBreaks = (text: string) => text.match(/\n/g)?.length ?? 0;

// Mutable, bounded buffers stay outside React state. A snapshot is copied only
// for the task that the user is viewing, at the console's refresh interval.
export class TaskLogBuffer {
  private logs: TaskLogEvent[] = [];
  private characters = 0;
  private breaks = 0;
  private endedWithCarriageReturn = false;
  private previousStream: TaskLogEvent['stream'] | undefined;
  truncated = false;
  revision = 0;

  append(log: TaskLogEvent) {
    this.truncated ||= log.truncated ?? false;
    let text = log.chunk;
    if (this.previousStream === log.stream && this.endedWithCarriageReturn && text.startsWith('\n')) text = text.slice(1);
    this.previousStream = log.stream;
    this.endedWithCarriageReturn = log.chunk.endsWith('\r');
    text = text.replace(/\r\n?/g, '\n');
    if (!text) return;
    const last = this.logs.at(-1);
    if (last?.stream === log.stream) last.chunk += text;
    else this.logs.push({ ...log, chunk: text });
    this.characters += text.length;
    this.breaks += lineBreaks(text);
    this.revision += 1;

    const lines = () => this.breaks + (this.logs.at(-1)?.chunk.endsWith('\n') ? 0 : 1);
    while (this.logs.length && lines() > MAX_LOG_LINES) {
      const first = this.logs[0];
      const newline = first.chunk.indexOf('\n');
      this.removePrefix(newline < 0 ? first.chunk.length : newline + 1);
    }
    while (this.logs.length && (this.characters > MAX_LOG_CHARACTERS || this.logs.length > MAX_LOG_SEGMENTS)) {
      const count = this.logs.length > MAX_LOG_SEGMENTS ? this.logs[0].chunk.length
        : Math.min(this.characters - MAX_LOG_CHARACTERS, this.logs[0].chunk.length);
      this.removePrefix(count);
    }
  }

  private removePrefix(count: number) {
    const first = this.logs[0];
    // Avoid leaving a dangling UTF-16 low surrogate after trimming a long line.
    if (count < first.chunk.length && /[\uDC00-\uDFFF]/.test(first.chunk[count])) count += 1;
    const removed = first.chunk.slice(0, count);
    this.characters -= removed.length;
    this.breaks -= lineBreaks(removed);
    if (count >= first.chunk.length) this.logs.shift();
    else first.chunk = first.chunk.slice(count);
    this.truncated = true;
  }

  snapshot() {
    return { logs: this.logs.map((log) => ({ ...log })), truncated: this.truncated, revision: this.revision };
  }
}
