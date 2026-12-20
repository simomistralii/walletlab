/**
 * Network egress policy.
 *
 * The product promise is "no third-party APIs, no telemetry". A promise in a
 * README is not enforcement, so every request in this app goes through
 * guardedFetch, which refuses any URL whose host is not one of the endpoints the
 * user configured. Redirects are refused for the same reason: a node that
 * answers 302 to an analytics host must not be able to move the wallet's traffic
 * there. Requests with credentials in the URL are refused too, because a URL ends
 * up in history, logs and crash reports.
 */
export class NetworkPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkPolicyError';
  }
}

function originKey(url: URL): string {
  return `${url.protocol}//${url.host}`;
}

export class NetworkPolicy {
  private allowed = new Set<string>();
  private allowedUrls = new Set<string>();

  constructor(urls: string[] = []) {
    this.setAllowed(urls);
  }

  setAllowed(urls: string[]): void {
    this.allowed = new Set();
    this.allowedUrls = new Set();
    for (const raw of urls) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        continue;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
      this.allowed.add(originKey(url));
      this.allowedUrls.add(url.toString());
    }
  }

  list(): string[] {
    return [...this.allowed];
  }

  isAllowed(raw: string): boolean {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    return this.allowed.has(originKey(url));
  }

  assertAllowed(raw: string): void {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new NetworkPolicyError(`refusing a malformed URL: ${raw}`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new NetworkPolicyError(`refusing a non-HTTP endpoint (${url.protocol}): only http(s) RPC nodes are allowed`);
    }
    if (url.username || url.password) {
      throw new NetworkPolicyError('refusing an endpoint URL that contains credentials: a URL is logged, copied and shared');
    }
    if (!this.allowed.has(originKey(url))) {
      throw new NetworkPolicyError(
        `blocked ${url.origin}: not one of your configured RPC endpoints. This wallet never calls an explorer, a hosted provider or any other host.`,
      );
    }
  }
}

export interface GuardedFetchInit extends RequestInit {
  timeoutMs?: number;
}

export function createGuardedFetch(policy: NetworkPolicy, baseFetch: typeof fetch = globalThis.fetch.bind(globalThis)) {
  return async function guardedFetch(input: RequestInfo | URL, init: GuardedFetchInit = {}): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    policy.assertAllowed(url);
    const { timeoutMs, ...rest } = init;
    if (!timeoutMs) return baseFetch(url, { ...rest, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    try {
      return await baseFetch(url, {
        ...rest,
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };
}
