import { spawn } from 'node:child_process';

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const MAX_CAPTURE = 512 * 1024;

function stripAnsi(value) {
  return String(value ?? '')
    .replace(ANSI, '')
    .replace(/\r/g, '');
}

function preview(value, size = 240) {
  const text = stripAnsi(typeof value === 'string' ? value : JSON.stringify(value))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > size ? `${text.slice(0, size)}…` : text;
}

function summarizeInput(input) {
  if (!input || typeof input !== 'object') {
    return preview(input, 160);
  }
  for (const key of ['path', 'file', 'target', 'batch', 'query', 'command', 'name', 'title']) {
    if (typeof input[key] === 'string' && input[key].trim()) {
      return preview(`${key}=${input[key]}`, 180);
    }
  }
  return preview(input, 180);
}

function renderEvent(event, onLine) {
  if (event?.type === 'text') {
    const text = event.part?.text;
    if (text) {
      onLine({ stream: 'out', text });
    }
    return;
  }
  if (event?.type === 'tool_use') {
    const part = event.part ?? {};
    const tool = String(part.tool ?? 'tool');
    const summary = summarizeInput(part.state?.input);
    onLine({ stream: 'tool', text: `↳ ${tool}${summary ? ` · ${summary}` : ''}` });
    if (part.state?.status === 'error' && part.state?.error) {
      onLine({ stream: 'err', text: preview(part.state.error, 300) });
    }
    return;
  }
  if (event?.type === 'error' || event?.type === 'session_error') {
    onLine({ stream: 'err', text: preview(event.part?.message ?? event.message ?? event, 300) });
  }
}

/**
 * Runs one agent invocation and streams readable lines. Non-zero exits are
 * returned, not thrown, so the import runner can try the next agent or record
 * a per-file failure without losing the log.
 */
export async function runAgentOnce({
  bin,
  args,
  cwd,
  json = false,
  timeoutMs = 10 * 60_000,
  onChild,
  onLine,
  onEvent,
  spawnImpl = spawn,
}) {
  let child;
  try {
    child = spawnImpl(bin, args, {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    return {
      code: -1,
      error: error.message,
      sessionId: null,
      steps: 0,
      toolCalls: 0,
      proposeCalls: 0,
      tokensIn: 0,
      tokensOut: 0,
      tokensCached: 0,
      cost: 0,
      output: '',
    };
  }

  onChild?.(child);
  let stdoutBuffer = '';
  let stderrBuffer = '';
  let output = '';
  let assistantText = '';
  let sessionId = null;
  let toolCalls = 0;
  let proposeCalls = 0;
  let steps = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  let tokensCached = 0;
  let cost = 0;

  const capture = (chunk) => {
    if (output.length < MAX_CAPTURE) {
      output += chunk;
    }
  };

  const consume = (stream, rawLine) => {
    const line = stripAnsi(rawLine).trim();
    if (!line) {
      return;
    }
    if (stream !== 'out' || !json) {
      if (stream === 'out') {
        assistantText += `${line}\n`;
      }
      onLine?.({ stream, text: line });
      return;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      onLine?.({ stream: 'out', text: line });
      return;
    }
    if (event?.type === 'text' && event.part?.text) {
      assistantText += `${event.part.text}\n`;
    }
    if (event?.sessionID) {
      sessionId = event.sessionID;
    }
    if (event?.type === 'tool_use') {
      toolCalls += 1;
      if (/memory_propose/i.test(String(event.part?.tool ?? ''))) {
        proposeCalls += 1;
      }
    }
    if (event?.type === 'step_start') {
      steps += 1;
    }
    if (event?.type === 'step_finish') {
      const tokens = event.part?.tokens ?? {};
      tokensIn += Number(tokens.input) || 0;
      tokensOut += Number(tokens.output) || 0;
      tokensCached += Number(tokens.cache?.read) || 0;
      cost += Number(event.part?.cost) || 0;
    }
    onEvent?.(event);
    renderEvent(event, (line) => onLine?.(line));
  };

  const consumeChunk = (stream, chunk) => {
    capture(chunk);
    if (stream === 'out') {
      stdoutBuffer += chunk;
      let index = stdoutBuffer.indexOf('\n');
      while (index !== -1) {
        const line = stdoutBuffer.slice(0, index);
        stdoutBuffer = stdoutBuffer.slice(index + 1);
        consume('out', line);
        index = stdoutBuffer.indexOf('\n');
      }
    } else {
      stderrBuffer += chunk;
      let index = stderrBuffer.indexOf('\n');
      while (index !== -1) {
        const line = stderrBuffer.slice(0, index);
        stderrBuffer = stderrBuffer.slice(index + 1);
        consume('err', line);
        index = stderrBuffer.indexOf('\n');
      }
    }
  };

  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', (chunk) => consumeChunk('out', chunk));
  child.stderr?.on('data', (chunk) => consumeChunk('err', chunk));

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        if (process.platform === 'win32' && child.pid) {
          const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          });
          killer.on('error', () => {});
        } else {
          child.kill();
        }
      } catch {
        // Already gone.
      }
      done({
        code: -1,
        error: 'agent timed out',
        sessionId,
        steps,
        toolCalls,
        proposeCalls,
        tokensIn,
        tokensOut,
        tokensCached,
        cost,
        output,
        text: assistantText,
      });
    }, timeoutMs);
    timer.unref?.();

    child.on('error', (error) => {
      done({
        code: -1,
        error: error.message,
        sessionId,
        steps,
        toolCalls,
        proposeCalls,
        tokensIn,
        tokensOut,
        tokensCached,
        cost,
        output,
        text: assistantText,
      });
    });

    child.on('close', (code) => {
      if (stdoutBuffer) {
        consume('out', stdoutBuffer);
        stdoutBuffer = '';
      }
      if (stderrBuffer) {
        consume('err', stderrBuffer);
        stderrBuffer = '';
      }
      done({
        code: code ?? -1,
        error: null,
        sessionId,
        steps,
        toolCalls,
        proposeCalls,
        tokensIn,
        tokensOut,
        tokensCached,
        cost,
        output,
        text: assistantText,
      });
    });
  });
}
