import { createClient, PostgrestError } from '@supabase/supabase-js';
import type { Database } from './types';
import { logger } from '@/utils/logger';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

const isAuthError = (error: unknown): boolean => {
  const pgErr = error as PostgrestError;
  return (
    pgErr?.code === '42501' ||
    pgErr?.message?.includes('permission denied') ||
    (typeof pgErr?.message === 'string' &&
      (pgErr.message.includes('JWT') ||
        pgErr.message.includes('expired') ||
        pgErr.message.includes('invalid token')))
  );
};

const isAuthEndpoint = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.pathname.includes('/auth/v1/');
  } catch {
    return false;
  }
};

const isCriticalExamEndpoint = (url: string): boolean => {
  try {
    const u = new URL(url);
    return (
      u.pathname.includes('/rest/v1/rpc/submit_exam_attempt') ||
      u.pathname.includes('/rest/v1/rpc/get_exam_review_questions') ||
      u.pathname.includes('/rest/v1/exam_attempt_drafts')
    );
  } catch {
    return false;
  }
};

const isLightweightReadRequest = (url: string, options?: RequestInit): boolean => {
  const method = (options?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  try {
    const u = new URL(url);
    return u.searchParams.has('limit');
  } catch {
    return false;
  }
};

const isRpcEndpoint = (url: string): boolean => {
  try {
    const u = new URL(url);
    return u.pathname.includes('/rest/v1/rpc/');
  } catch {
    return false;
  }
};

const handleAuthFailure = (reason: string) => {
  logger.log(`[Supabase] Auth event: ${reason} — handled by AuthContext`);
};

// ── Circuit Breaker to prevent request spam when Supabase is unreachable ──
type CircuitState = 'closed' | 'open' | 'half-open';
interface CircuitBreaker {
  state: CircuitState;
  failCount: number;
  lastFailTime: number;
  nextRetryTime: number;
}

const MAX_FAILURES_BEFORE_OPEN = 12;
const OPEN_RESET_MS = 10_000;
const FAILURE_WINDOW_MS = 30_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const RPC_REQUEST_TIMEOUT_MS = 35_000;

const circuit: CircuitBreaker = {
  state: 'closed',
  failCount: 0,
  lastFailTime: 0,
  nextRetryTime: 0,
};

import { isNetworkError } from '@/utils/networkErrors';

const recordFailure = () => {
  const now = Date.now();
  if (circuit.state === 'half-open') {
    circuit.state = 'open';
    circuit.lastFailTime = now;
    circuit.nextRetryTime = now + OPEN_RESET_MS;
    logger.warn(
      `[Supabase] Circuit Breaker re-OPENED after probe failure. ` +
      `Pausing non-critical requests for ${OPEN_RESET_MS / 1000}s.`
    );
    return;
  }
  if (now - circuit.lastFailTime > FAILURE_WINDOW_MS) circuit.failCount = 0;
  circuit.failCount++;
  circuit.lastFailTime = now;
  if (circuit.failCount >= MAX_FAILURES_BEFORE_OPEN && circuit.state === 'closed') {
    circuit.state = 'open';
    circuit.nextRetryTime = now + OPEN_RESET_MS;
    logger.warn(
      `[Supabase] Circuit Breaker OPEN after ${circuit.failCount} failures. ` +
      `Pausing heavy requests for ${OPEN_RESET_MS / 1000}s. ` +
      `Possible causes: CORS misconfiguration, 504 Gateway Timeout, or no internet.`
    );
  }
};

const recordSuccess = () => {
  circuit.failCount = 0;
  if (circuit.state !== 'closed') {
    circuit.state = 'closed';
    logger.log('[Supabase] Circuit Breaker CLOSED — connection restored.');
  }
};

const canMakeRequest = (url: string, options?: RequestInit): boolean => {
  const now = Date.now();
  if (circuit.state === 'closed') return true;
  if (circuit.state === 'open') {
    if (now >= circuit.nextRetryTime) {
      circuit.state = 'half-open';
      logger.log('[Supabase] Circuit Breaker HALF-OPEN — testing connectivity...');
      return true;
    }
    if (isAuthEndpoint(url) || isCriticalExamEndpoint(url) || isLightweightReadRequest(url, options)) {
      return true;
    }
    return false;
  }
  return true;
};

const makeCorsSafeError = (err: unknown): Error => {
  if (err instanceof TypeError && isNetworkError(err)) {
    const hint =
      '\n💡 نصيحة: تأكد من إضافة http://localhost:3000 إلى قائمة CORS Origins في إعدادات Supabase.' +
      '\n   المسار في Dashboard: Authentication → URL Configuration أو Settings → API.' +
      '\n   أو تحقق من أن مشروع Supabase يعمل حالياً (قد يكون هناك 504 مؤقتاً).';
    const newErr = new Error(err.message + hint);
    (newErr as any).isCorsOrNetwork = true;
    return newErr;
  }
  return err as Error;
};

import { profiler } from '@/utils/performanceProfiler';

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    storageKey: 'school_auth_token',
    storage: window.localStorage,
    flowType: 'pkce',
  },
  realtime: {
    params: {
      eventsPerSecond: 10,
    }
  },
  global: {
    headers: {
      'x-client-info': 'school-app'
    },
    fetch: async (url, options = {}) => {
      const urlString = typeof url === 'string' ? url : (url as Request)?.url || '';
      if (!canMakeRequest(urlString, options)) {
        const retryIn = Math.max(0, Math.ceil((circuit.nextRetryTime - Date.now()) / 1000));
        logger.debug(`[Supabase] Request blocked by Circuit Breaker (${retryIn}s left): ${urlString}`);
        throw new Error(`Supabase temporarily unavailable. Retry in ${retryIn}s.`);
      }

      let endpointLabel = urlString;
      try {
        const parsedUrl = new URL(urlString);
        endpointLabel = decodeURIComponent(parsedUrl.pathname + parsedUrl.search);
      } catch {
        endpointLabel = urlString;
      }

      // ✅ Race-Condition Protection: اضمن إرسال access_token دائماً إذا كان مخزناً ومكتبة Supabase في طور الـ Initialization
      if (!isAuthEndpoint(urlString)) {
        try {
          const raw = localStorage.getItem('school_auth_token');
          if (raw) {
            const parsed = JSON.parse(raw);
            const token = parsed?.currentSession?.access_token || parsed?.access_token;
            if (token) {
              const headersObj = new Headers(options.headers || {});
              const currentAuth = headersObj.get('Authorization') || headersObj.get('authorization');
              if (!currentAuth || currentAuth === `Bearer ${SUPABASE_ANON_KEY}`) {
                headersObj.set('Authorization', `Bearer ${token}`);
                options.headers = headersObj;
              }
            }
          }
        } catch { /* ignore */ }
      }

      const traceId = import.meta.env.DEV ? profiler.startRequest(endpointLabel, urlString, (options as any)?.method || 'GET') : '';
      if (import.meta.env.DEV) profiler.markDbStart(traceId);

      const controller = new AbortController();
      const externalSignal = options.signal;
      let isTimeout = false;
      const abortFromCaller = () => {
        try {
          controller.abort(externalSignal?.reason);
        } catch {
          controller.abort();
        }
      };

      if (externalSignal?.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal?.addEventListener('abort', abortFromCaller, { once: true });
      }

      const timeoutMs = isRpcEndpoint(urlString) ? RPC_REQUEST_TIMEOUT_MS : DEFAULT_REQUEST_TIMEOUT_MS;
      const timeoutId = window.setTimeout(() => {
        isTimeout = true;
        controller.abort(new Error(`Request timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        if (res.status < 500) {
          recordSuccess();
        }

        if (import.meta.env.DEV) {
          profiler.markDbEnd(traceId, res.status);
          try {
            const clonedForProfile = res.clone();
            clonedForProfile.text().then((text) => {
              let count = 0;
              try {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed)) count = parsed.length;
                else if (parsed && typeof parsed === 'object') count = 1;
              } catch {
                count = 0;
              }
              profiler.markResponseParsed(traceId, new Blob([text]).size, count);
            }).catch(() => {
              profiler.markResponseParsed(traceId, 0, 0);
            });
          } catch {
            profiler.markResponseParsed(traceId, 0, 0);
          }
        }

        if (res.status === 400 && isAuthEndpoint(url)) {
          try {
            const cloned = res.clone();
            const contentType = cloned.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              const body = await cloned.json();
              if (
                body?.error === 'invalid_grant' ||
                body?.error === 'invalid_request' ||
                body?.error_description?.includes('refresh_token') ||
                body?.msg?.includes('refresh_token') ||
                (typeof body?.message === 'string' && body.message.includes('refresh'))
              ) {
                handleAuthFailure(`refresh token 400: ${JSON.stringify(body)}`);
              }
            }
          } catch {
            // response body unreadable — skip auth failure detection
          }
        }

        if (res.status === 502 || res.status === 503 || res.status === 504) {
          recordFailure();
        }

        if (res.status === 401 || (res.status === 403 && isAuthEndpoint(url))) {
          try {
            const contentType = res.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
              const cloned = res.clone();
              const body = await cloned.json();
              if (
                body?.message?.includes('JWT') ||
                body?.message?.includes('token') ||
                body?.error === 'invalid_token' ||
                body?.error === 'unauthorized' ||
                res.status === 403
              ) {
                const { data } = await supabase.auth.getSession();
                if (!data.session) {
                  handleAuthFailure(`${res.status} received with no session`);
                } else {
                  console.warn(`[Supabase] ${res.status} received but session still present — will let TOKEN_REFRESH_FAILED handle cleanup`);
                }
              }
            }
          } catch {
            // response body unreadable — skip auth failure detection
          }
        }
        return res;
      } catch (err: any) {
        const isAbort = err?.name === 'AbortError' || (typeof err?.message === 'string' && err.message.toLowerCase().includes('abort'));
        const isClientAbort = isAbort && !isTimeout;

        if (isClientAbort) {
          // Intentional abort / cancellation from React Query or caller — do not treat as network failure
          throw err;
        }

        if (isNetworkError(err) || isTimeout) {
          recordFailure();
          throw makeCorsSafeError(err);
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
        externalSignal?.removeEventListener('abort', abortFromCaller);
      }
    },
  },
  db: {
    schema: 'public'
  }
});

export { isAuthError };
