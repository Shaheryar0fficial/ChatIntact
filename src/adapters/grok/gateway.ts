/** The WebSocket gateway Grok Bots answer through: a hello, then JSON-RPC 2.0. */

const OPEN_TIMEOUT_MS = 15_000;
const REQUEST_TIMEOUT_MS = 30_000;
const HELLO = {
  protocol_version: '1.0.0',
  kind: 'bot_client',
  capabilities: ['grok-bot-render-cards'],
};

/** The gateway said no, in its own words when it gave any. */
export class BotGatewayError extends Error {
  readonly reason: string | undefined;

  constructor(message: string, reason?: string) {
    super(message);
    this.name = 'BotGatewayError';
    this.reason = reason;
  }
}

/** The part of a WebSocket this code uses. */
export interface BotSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: string, listener: (event: unknown) => void): void;
}

export type OpenBotSocket = (url: string) => BotSocket;

/** An open gateway connection. */
export interface BotConnection {
  request(method: string, params: unknown): Promise<unknown>;
  command(name: string, args: unknown, agentId?: string): Promise<unknown>;
  close(): void;
}

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

function frameOf(event: unknown): Record<string, unknown> | null {
  const data = (event as { data?: unknown } | null | undefined)?.data;
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

function reasonOf(error: unknown): string {
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return JSON.stringify(error) ?? String(error);
}

class Connection implements BotConnection {
  private nextId = 1;
  private closed = false;
  private readonly waiting = new Map<string, Waiting>();

  constructor(private readonly socket: BotSocket) {
    socket.addEventListener('close', () => {
      this.failWaiting(new BotGatewayError('Grok Bot: the connection closed'));
    });
    socket.addEventListener('message', (event) => this.answer(event));
  }

  static async open(openSocket: OpenBotSocket, origin: string): Promise<Connection> {
    let socket: BotSocket;
    try {
      socket = openSocket(`${origin.replace(/^http/, 'ws')}/ws/bot/`);
    } catch (error) {
      throw new BotGatewayError(`Grok Bot: no connection (${String(error)})`);
    }
    const connection = new Connection(socket);
    await connection.hello();
    return connection;
  }

  private hello(): Promise<void> {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        this.socket.close();
        finish(new BotGatewayError('Grok Bot: no answer'));
      }, OPEN_TIMEOUT_MS);
      const finish = (error?: BotGatewayError) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      this.socket.addEventListener('open', () => {
        this.socket.send(JSON.stringify(HELLO));
      });
      this.socket.addEventListener('error', () => {
        this.socket.close();
        finish(new BotGatewayError('Grok Bot: no connection'));
      });
      this.socket.addEventListener('close', () => {
        if (!done) this.socket.close();
        finish(new BotGatewayError('Grok Bot: the connection closed'));
      });
      this.socket.addEventListener('message', (event) => {
        const frame = frameOf(event);
        if (!frame || done) return;
        if (Object.prototype.hasOwnProperty.call(frame, 'connection_id')) finish();
      });
    });
  }

  private answer(event: unknown): void {
    const frame = frameOf(event);
    if (!frame || typeof frame.id !== 'string') return;
    const waiting = this.waiting.get(frame.id);
    if (!waiting) return;
    this.waiting.delete(frame.id);
    clearTimeout(waiting.timer);
    if (frame.error === null || frame.error === undefined) {
      waiting.resolve(frame.result);
      return;
    }
    const reason = reasonOf(frame.error);
    waiting.reject(new BotGatewayError(`Grok Bot refused the call: ${reason}`, reason));
  }

  private failWaiting(error: Error): void {
    this.closed = true;
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const entry of waiting) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(this.connectionClosed());
    const id = `x${this.nextId}`;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new BotGatewayError(`Grok Bot: no answer to ${method}`));
      }, REQUEST_TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  command(name: string, args: unknown, agentId = ''): Promise<unknown> {
    return this.request('bot.command', { agentId, name, args });
  }

  private connectionClosed(): BotGatewayError {
    return new BotGatewayError('Grok Bot: the connection closed');
  }

  close(): void {
    this.failWaiting(this.connectionClosed());
    this.socket.close();
  }
}

/** Opens a connection, runs `use`, and closes it whatever happens. */
export function withBotConnection<T>(
  openSocket: OpenBotSocket,
  origin: string,
  use: (connection: BotConnection) => Promise<T>,
): Promise<T> {
  return Connection.open(openSocket, origin).then(async (connection) => {
    try {
      return await use(connection);
    } finally {
      connection.close();
    }
  });
}
