/**
 * Spaces out requests to chatgpt.com: a minimum gap that doubles after a 429 and
 * eases back once the answers have been calm for a while.
 */

const LONGEST_GAP_MS = 16_000;
const SMALLEST_BACKOFF_MS = 1_000;
const CALM_REQUESTS = 20;

export class RequestPacer {
  private gap: number;
  private lastAt = 0;
  private calm = 0;
  private started = false;

  constructor(
    private readonly floor: number,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {
    this.gap = floor;
  }

  /** Waits until the next request may go out. The very first one goes at once. */
  async takeTurn(): Promise<void> {
    if (this.started) {
      const remaining = this.lastAt + this.gap - Date.now();
      if (remaining > 0) await this.sleep(remaining);
    }
    this.started = true;
    this.lastAt = Date.now();
  }

  /** Learns from the status of an answer. */
  observe(status: number): void {
    if (status === 429) {
      this.gap = Math.min(LONGEST_GAP_MS, Math.max(this.gap * 2, SMALLEST_BACKOFF_MS));
      this.calm = 0;
      return;
    }
    this.calm += 1;
    if (this.calm >= CALM_REQUESTS && this.gap > this.floor) {
      this.gap = Math.max(this.floor, this.gap / 2);
      this.calm = 0;
    }
  }

  /** `fetcher`, with each call waiting its turn and reporting its status. */
  wrap(fetcher: (url: string, init?: RequestInit) => Promise<Response>) {
    return async (url: string, init?: RequestInit): Promise<Response> => {
      await this.takeTurn();
      const response = await fetcher(url, init);
      this.observe(response.status);
      return response;
    };
  }
}
