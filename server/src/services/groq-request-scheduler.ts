export type GroqRequestPriority = 'interactive' | 'commentary';

export interface GroqSchedulerDiagnostics {
  activeRequests: number;
  queueDepth: number;
  queuedCommentary: number;
  requestStartsLastMinute?: number;
  commentaryStartsLastMinute?: number;
  queueWaitMs?: number;
  requestDurationMs?: number;
  timeoutMs?: number;
}

export class GroqQueueError extends Error {
  constructor(
    readonly code: 'provider-queue-full' | 'provider-queue-timeout',
    readonly diagnostics: GroqSchedulerDiagnostics,
  ) {
    super(code);
    this.name = 'GroqQueueError';
  }
}

export interface GroqRequestSchedulerOptions {
  maxConcurrency?: number;
  maxCommentaryConcurrency?: number;
  maxPending?: number;
  maxCommentaryPending?: number;
  commentaryPauseThreshold?: number;
  maxRequestsPerMinute?: number;
  maxCommentaryRequestsPerMinute?: number;
  maxQueueWaitMs?: number;
}

interface ScheduleOptions {
  priority: GroqRequestPriority;
  timeoutMs: number;
  maxRetries: number;
  retryDecision: (error: unknown, attempt: number) => {
    delayMs: number;
    blockAllRequests?: boolean;
    retry?: boolean;
  } | null;
}

interface ScheduledRequest {
  priority: GroqRequestPriority;
  timeoutMs: number;
  maxRetries: number;
  retryDecision: ScheduleOptions['retryDecision'];
  attempt: number;
  enqueuedAt: number;
  availableAt: number;
  queueDeadlineAt: number;
  run: (timeoutMs: number, diagnostics: GroqSchedulerDiagnostics) => Promise<void>;
  reject: (error: unknown) => void;
}

const MINUTE_MS = 60_000;

export class GroqRequestScheduler {
  private readonly maxConcurrency: number;
  private readonly maxCommentaryConcurrency: number;
  private readonly maxPending: number;
  private readonly maxCommentaryPending: number;
  private readonly commentaryPauseThreshold: number;
  private readonly maxRequestsPerMinute: number;
  private readonly maxCommentaryRequestsPerMinute: number;
  private readonly maxQueueWaitMs: number;
  private readonly pending: ScheduledRequest[] = [];
  private readonly requestStarts: number[] = [];
  private readonly commentaryStarts: number[] = [];
  private active = 0;
  private activeCommentary = 0;
  private blockedUntil = 0;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: GroqRequestSchedulerOptions = {}) {
    this.maxConcurrency = options.maxConcurrency ?? 2;
    this.maxCommentaryConcurrency = options.maxCommentaryConcurrency ?? 1;
    this.maxPending = options.maxPending ?? 32;
    this.maxCommentaryPending = options.maxCommentaryPending ?? 8;
    this.commentaryPauseThreshold = options.commentaryPauseThreshold ?? 4;
    this.maxRequestsPerMinute = options.maxRequestsPerMinute ?? 8;
    this.maxCommentaryRequestsPerMinute = options.maxCommentaryRequestsPerMinute
      ?? Math.max(1, this.maxRequestsPerMinute - 2);
    this.maxQueueWaitMs = options.maxQueueWaitMs ?? 10_000;
  }

  get diagnostics(): GroqSchedulerDiagnostics {
    this.trimRequestStarts(Date.now());
    return {
      activeRequests: this.active,
      queueDepth: this.pending.length,
      queuedCommentary: this.pending.filter((request) => request.priority === 'commentary').length,
      requestStartsLastMinute: this.requestStarts.length,
      commentaryStartsLastMinute: this.commentaryStarts.length,
    };
  }

  get canAcceptCommentary(): boolean {
    this.trimRequestStarts(Date.now());
    const commentaryPending = this.diagnostics.queuedCommentary;
    const interactiveReserve = Math.max(2, Math.floor(this.maxPending / 4));
    return this.activeCommentary < this.maxCommentaryConcurrency
      && this.commentaryStarts.length < this.maxCommentaryRequestsPerMinute
      && commentaryPending < Math.min(this.maxCommentaryPending, this.commentaryPauseThreshold)
      && this.pending.length < this.maxPending - interactiveReserve;
  }

  schedule<T>(
    options: ScheduleOptions,
    run: (timeoutMs: number, diagnostics: GroqSchedulerDiagnostics) => Promise<T>,
  ): Promise<T> {
    const commentaryCount = this.diagnostics.queuedCommentary;
    if (
      this.pending.length >= this.maxPending
      || (options.priority === 'commentary' && commentaryCount >= this.maxCommentaryPending)
    ) {
      return Promise.reject(new GroqQueueError('provider-queue-full', this.diagnostics));
    }

    return new Promise<T>((resolve, reject) => {
      const now = Date.now();
      const request: ScheduledRequest = {
        ...options,
        attempt: 0,
        enqueuedAt: now,
        availableAt: now,
        queueDeadlineAt: now + this.maxQueueWaitMs,
        run: async (timeoutMs, diagnostics) => resolve(await run(timeoutMs, diagnostics)),
        reject,
      };
      this.pending.push(request);
      this.pump();
    });
  }

  private pump(): void {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = undefined;
    }

    const now = Date.now();
    this.expireRequests(now);
    this.trimRequestStarts(now);

    while (this.active < this.maxConcurrency) {
      const request = this.takeReadyRequest(now);
      if (!request) break;
      this.active += 1;
      if (request.priority === 'commentary') {
        this.activeCommentary += 1;
        this.commentaryStarts.push(now);
      }
      this.requestStarts.push(now);
      void this.execute(request);
    }

    this.scheduleNextWake(now);
  }

  private takeReadyRequest(now: number): ScheduledRequest | undefined {
    if (now < this.blockedUntil || this.requestStarts.length >= this.maxRequestsPerMinute) {
      return undefined;
    }

    const index = this.pending
      .map((request, position) => ({ request, position }))
      .filter(({ request }) => request.availableAt <= now && this.canStartPriority(request.priority))
      .sort((left, right) => {
        const priorityOrder = left.request.priority === right.request.priority
          ? 0
          : left.request.priority === 'interactive' ? -1 : 1;
        return priorityOrder || left.request.availableAt - right.request.availableAt;
      })[0]?.position;

    if (index === undefined) return undefined;
    return this.pending.splice(index, 1)[0];
  }

  private canRunPriority(priority: GroqRequestPriority): boolean {
    return priority !== 'commentary' || this.activeCommentary < this.maxCommentaryConcurrency;
  }

  private canStartPriority(priority: GroqRequestPriority): boolean {
    return this.canRunPriority(priority)
      && (priority !== 'commentary'
        || this.commentaryStarts.length < this.maxCommentaryRequestsPerMinute);
  }

  private async execute(request: ScheduledRequest): Promise<void> {
    const startedAt = Date.now();
    const diagnostics: GroqSchedulerDiagnostics = {
      ...this.diagnostics,
      queueWaitMs: Math.max(0, startedAt - request.enqueuedAt),
      timeoutMs: request.timeoutMs,
    };

    try {
      if (startedAt >= request.queueDeadlineAt) {
        throw new GroqQueueError('provider-queue-timeout', diagnostics);
      }
      await request.run(request.timeoutMs, diagnostics);
    } catch (error) {
      const decision = request.retryDecision(error, request.attempt);
      if (decision?.blockAllRequests) {
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + decision.delayMs);
      }

      if (
        decision
        && decision.retry !== false
        && request.attempt < request.maxRetries
        && decision.delayMs <= this.maxQueueWaitMs
      ) {
        const retryAt = Date.now() + decision.delayMs;
        request.attempt += 1;
        request.enqueuedAt = retryAt;
        request.availableAt = retryAt;
        request.queueDeadlineAt = retryAt + this.maxQueueWaitMs;
        this.pending.push(request);
      } else {
        request.reject(error);
      }
    } finally {
      this.active -= 1;
      if (request.priority === 'commentary') this.activeCommentary -= 1;
      this.pump();
    }
  }

  private expireRequests(now: number): void {
    for (let index = this.pending.length - 1; index >= 0; index -= 1) {
      const request = this.pending[index];
      if (!request) continue;
      if (request.queueDeadlineAt <= now) {
        this.pending.splice(index, 1);
        request.reject(new GroqQueueError('provider-queue-timeout', {
          ...this.diagnostics,
          queueWaitMs: Math.max(0, now - request.enqueuedAt),
          timeoutMs: request.timeoutMs,
        }));
      }
    }
  }

  private trimRequestStarts(now: number): void {
    this.trimStarts(this.requestStarts, now);
    this.trimStarts(this.commentaryStarts, now);
  }

  private trimStarts(starts: number[], now: number): void {
    while (starts.length > 0) {
      const firstStart = starts[0];
      if (firstStart === undefined || now - firstStart < MINUTE_MS) break;
      starts.shift();
    }
  }

  private scheduleNextWake(now: number): void {
    if (this.pending.length === 0) return;

    const nextDeadline = Math.min(...this.pending.map((request) => request.queueDeadlineAt));
    const eligible = this.pending.filter((request) => this.canStartPriority(request.priority));
    let wakeAt = nextDeadline;

    if (this.active < this.maxConcurrency) {
      const hasInteractiveRequest = this.pending.some(
        (request) => request.priority === 'interactive',
      );
      const commentaryCanRunWithoutRateLimit = this.pending.some(
        (request) => request.priority === 'commentary'
          && this.canRunPriority(request.priority),
      );
      const totalRateLimitAt = this.requestStarts.length >= this.maxRequestsPerMinute
        ? (this.requestStarts[0] ?? Number.POSITIVE_INFINITY) + MINUTE_MS
        : now;
      const commentaryRateLimitAt = this.commentaryStarts.length >= this.maxCommentaryRequestsPerMinute
        ? (this.commentaryStarts[0] ?? Number.POSITIVE_INFINITY) + MINUTE_MS
        : now;

      if (eligible.length > 0) {
        const availableAt = Math.min(...eligible.map((request) => request.availableAt));
        wakeAt = Math.min(
          wakeAt,
          Math.max(availableAt, this.blockedUntil, totalRateLimitAt),
        );
      } else if (hasInteractiveRequest) {
        wakeAt = Math.min(wakeAt, Math.max(totalRateLimitAt, this.blockedUntil));
      } else if (
        commentaryCanRunWithoutRateLimit
        && this.commentaryStarts.length >= this.maxCommentaryRequestsPerMinute
      ) {
        wakeAt = Math.min(
          wakeAt,
          Math.max(totalRateLimitAt, commentaryRateLimitAt, this.blockedUntil),
        );
      }
    }

    const delay = Math.max(1, wakeAt - now);
    this.wakeTimer = setTimeout(() => this.pump(), delay);
    this.wakeTimer.unref?.();
  }
}

export const groqRequestScheduler = new GroqRequestScheduler()
