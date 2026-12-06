import type {
  DeveloperMaintenanceStatus,
  DeveloperSessionInfo,
  MaintenanceCategory,
  PublicMaintenanceStatus,
  SecurityAuditEntry,
} from '../types/erp';

export const DEFAULT_MAINTENANCE_MESSAGE =
  'Rinse Web App is currently under maintenance. Please wait while we complete the maintenance. We apologize for the inconvenience.';

export const MAINTENANCE_CATEGORIES: MaintenanceCategory[] = [
  'Server Maintenance',
  'Database Maintenance',
  'Bug Fixing',
  'Software Update',
  'Security Update',
  'Backup & Data Migration',
  'Performance Optimization',
  'Custom Maintenance',
];

function devHeaders(token: string | null, withJson = true): HeadersInit {
  const headers: Record<string, string> = {
    'X-Rinse-Dev-CSRF': '1',
  };
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export type BackendReadiness = 'ready' | 'warming' | 'static';

export async function probeBackendReadiness(): Promise<BackendReadiness> {
  try {
    const res = await fetch('/api/health', {
      credentials: 'include',
      cache: 'no-store',
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      try {
        const data = (await res.json()) as { ok?: boolean };
        if (res.ok && data && data.ok === true) {
          return 'ready';
        }
      } catch {
        // fall through to status inspection
      }
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      return 'warming';
    }
    const text = await res.text().catch(() => '');
    const lower = text.toLowerCase();
    if (
      lower.includes('warmup') ||
      lower.includes('waking') ||
      lower.includes('starting') ||
      lower.includes('please wait')
    ) {
      return 'warming';
    }
    if (res.status === 404 || lower.includes('id="root"') || lower.includes("id='root'")) {
      return 'static';
    }
    return res.status >= 500 ? 'warming' : 'static';
  } catch {
    return 'warming';
  }
}

class BackendUnavailableError extends Error {
  readonly readiness: BackendReadiness;
  readonly httpStatus: number;

  constructor(message: string, readiness: BackendReadiness, httpStatus: number) {
    super(message);
    this.name = 'BackendUnavailableError';
    this.readiness = readiness;
    this.httpStatus = httpStatus;
  }
}

async function fetchDevWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  let lastRes: Response | null = null;
  let lastStatus = 0;

  try {
    const firstRes = await fetch(input, init);
    lastRes = firstRes;
    lastStatus = firstRes.status;
    const ct = (firstRes.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/json')) {
      return firstRes;
    }
    const isProxyOrFallbackResponse =
      firstRes.status === 405 ||
      firstRes.status === 502 ||
      firstRes.status === 503 ||
      firstRes.status === 504 ||
      firstRes.status === 404 ||
      firstRes.status === 200;

    if (!isProxyOrFallbackResponse) {
      return firstRes;
    }
  } catch {
    // Network error while server is restarting/warming — probe readiness below
  }

  const retryDelays = [600, 1000, 1500, 2000, 2500, 3000];
  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    const readiness = await probeBackendReadiness();
    if (readiness === 'static') {
      throw new BackendUnavailableError(
        `Developer authentication requires the Rinse Node backend server (HTTP ${lastStatus || 405} from static host). Please use the active full-stack app URL or restart the server.`,
        'static',
        lastStatus || 405
      );
    }
    if (readiness === 'ready') {
      return fetch(input, init);
    }
    if (attempt < retryDelays.length) {
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
    }
  }

  if (lastRes) return lastRes;
  throw new BackendUnavailableError(
    'Rinse backend server is still starting up. Please wait a few seconds and try again.',
    'warming',
    lastStatus || 503
  );
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('application/json')) {
    if (res.status === 405 || res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        `Developer authentication could not reach the Rinse Node backend server (HTTP ${res.status}). If the app was just started or refreshed, wait a few seconds and retry.`
      );
    }
    throw new Error(`Unexpected server response (${res.status}).`);
  }
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchPublicMaintenanceStatus(): Promise<PublicMaintenanceStatus | null> {
  try {
    const res = await fetch('/api/maintenance/status', {
      credentials: 'include',
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) return null;
    return (await res.json()) as PublicMaintenanceStatus;
  } catch {
    return null;
  }
}

export async function fetchDevAuthStatus(): Promise<{
  configured: boolean;
  setupRequired: boolean;
  maintenance: PublicMaintenanceStatus;
}> {
  const res = await fetchDevWithRetry('/api/dev/auth/status', { credentials: 'include' });
  return parseJsonOrThrow(res);
}

export async function submitDevOneTimeSetup(params: {
  password: string;
  ownerUserId?: string;
  ownerPassword?: string;
  setupToken?: string;
}): Promise<{ ok: boolean }> {
  const res = await fetchDevWithRetry('/api/dev/auth/setup', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(null),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function loginDeveloper(params: {
  userId: string;
  password: string;
}): Promise<
  | { mfaRequired: true; challengeToken: string }
  | { mfaRequired?: false; sessionToken: string; session: DeveloperSessionInfo }
> {
  const res = await fetchDevWithRetry('/api/dev/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(null),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function verifyDeveloperMfa(params: {
  challengeToken: string;
  code: string;
}): Promise<{ sessionToken: string; session: DeveloperSessionInfo }> {
  const res = await fetchDevWithRetry('/api/dev/auth/verify-mfa', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(null),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function fetchDeveloperSession(
  token: string | null
): Promise<{ authenticated: true; session: DeveloperSessionInfo } | { authenticated: false }> {
  try {
    const res = await fetchDevWithRetry('/api/dev/auth/session', {
      credentials: 'include',
      headers: devHeaders(token, false),
    });
    if (!res.ok) return { authenticated: false };
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return { authenticated: false };
    const data = (await res.json()) as { authenticated?: boolean; session?: DeveloperSessionInfo };
    if (data.authenticated && data.session) {
      return { authenticated: true, session: data.session };
    }
    return { authenticated: false };
  } catch {
    return { authenticated: false };
  }
}

export async function logoutDeveloper(token: string | null): Promise<void> {
  try {
    await fetch('/api/dev/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: devHeaders(token, false),
    });
  } catch {
    // ignore network failure on logout
  }
}

export async function fetchDeveloperMaintenance(
  token: string | null
): Promise<DeveloperMaintenanceStatus> {
  const res = await fetchDevWithRetry('/api/dev/maintenance', {
    credentials: 'include',
    headers: devHeaders(token, false),
  });
  return parseJsonOrThrow(res);
}

export async function startMaintenanceImmediate(
  token: string | null,
  params: {
    category: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
  }
): Promise<{ ok: true; status: DeveloperMaintenanceStatus }> {
  const res = await fetchDevWithRetry('/api/dev/maintenance/start', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function scheduleMaintenanceWindow(
  token: string | null,
  params: {
    scheduledStartAt: string;
    category: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
  }
): Promise<{ ok: true; status: DeveloperMaintenanceStatus }> {
  const res = await fetchDevWithRetry('/api/dev/maintenance/schedule', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function updateMaintenanceSettings(
  token: string | null,
  params: {
    category?: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
  }
): Promise<{ ok: true; status: DeveloperMaintenanceStatus }> {
  const res = await fetchDevWithRetry('/api/dev/maintenance', {
    method: 'PATCH',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function stopMaintenanceMode(
  token: string | null
): Promise<{ ok: true; status: DeveloperMaintenanceStatus }> {
  const res = await fetchDevWithRetry('/api/dev/maintenance/stop', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res);
}

export async function fetchSecurityAuditLogs(
  token: string | null,
  limit = 200
): Promise<{
  valid: boolean;
  brokenAtSeq: number | null;
  totalEntries: number;
  entries: SecurityAuditEntry[];
}> {
  const res = await fetchDevWithRetry(`/api/dev/audit-logs?limit=${encodeURIComponent(String(limit))}`, {
    credentials: 'include',
    headers: devHeaders(token, false),
  });
  return parseJsonOrThrow(res);
}

export async function changeDeveloperPassword(
  token: string | null,
  params: { currentPassword: string; newPassword: string }
): Promise<{ ok: true }> {
  const res = await fetchDevWithRetry('/api/dev/security/change-password', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function enrollDeveloperMfa(
  token: string | null
): Promise<{ ok: true; secret: string; otpauthUrl: string }> {
  const res = await fetchDevWithRetry('/api/dev/security/mfa/enroll', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res);
}

export async function confirmDeveloperMfa(
  token: string | null,
  code: string
): Promise<{ ok: true; recoveryCodes: string[] }> {
  const res = await fetchDevWithRetry('/api/dev/security/mfa/confirm', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify({ code }),
  });
  return parseJsonOrThrow(res);
}

export async function disableDeveloperMfa(
  token: string | null,
  password: string
): Promise<{ ok: true }> {
  const res = await fetchDevWithRetry('/api/dev/security/mfa/disable', {
    method: 'POST',
    credentials: 'include',
    headers: devHeaders(token),
    body: JSON.stringify({ password }),
  });
  return parseJsonOrThrow(res);
}
