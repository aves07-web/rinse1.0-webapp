process.env.RINSE_NO_AUTOSTART = '1';

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { INITIAL_ERP_STATE } from '../src/data/seedData';
import type { ErpState } from '../src/types/erp';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(input: string): Buffer {
  const cleaned = input.replace(/=+$/g, '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpCode(secretBase32: string, timestampMs = Date.now()): string {
  const counter = Math.floor(timestampMs / 30_000);
  const key = decodeBase32(secretBase32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binCode =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binCode % 1_000_000).padStart(6, '0');
}

function makeTempDataDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
  fn: () => Promise<T | null | false> | T | null | false,
  timeoutMs = 6000,
  intervalMs = 150
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await delay(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function devHeaders(token?: string | null, withJson = true): Record<string, string> {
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

describe('Rinse Developer Role & Automated Maintenance Mode', async () => {
  const { startServer } = await import('../server');
  const tempDirs: string[] = [];

  after(() => {
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  });

  it('supports protected one-time setup, blocks invalid/duplicate setup, enforces password login & rate limiting, and verifies optional TOTP MFA', async () => {
    const dataDir = makeTempDataDir('rinse-dev-auth-');
    tempDirs.push(dataDir);

    const started = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      skipFrontend: true,
      devRateLimitMaxAttempts: 3,
      devLockoutDurationMs: 5000,
    });
    const baseUrl = `http://127.0.0.1:${started.port}`;

    try {
      // 1. Unconfigured status requires setup
      const statusBefore = await fetch(`${baseUrl}/api/dev/auth/status`).then((r) => r.json());
      assert.equal(statusBefore.configured, false);
      assert.equal(statusBefore.setupRequired, true);

      // 2. Setup fails with wrong Owner credentials
      const badSetup = await fetch(`${baseUrl}/api/dev/auth/setup`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({
          ownerUserId: 'Ankonbabu',
          ownerPassword: 'wrong-owner-password',
          password: 'StrongDevPassword#2026',
        }),
      });
      assert.equal(badSetup.status, 403);

      // 3. Setup succeeds with valid active Owner credentials (from seedData)
      const ownerAccount = INITIAL_ERP_STATE.users.find((u) => u.role === 'Owner');
      assert.ok(ownerAccount, 'Expected default Owner account in seed state');
      const goodSetup = await fetch(`${baseUrl}/api/dev/auth/setup`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({
          ownerUserId: ownerAccount.id,
          ownerPassword: ownerAccount.password,
          password: 'StrongDevPassword#2026',
        }),
      });
      assert.equal(goodSetup.status, 200);

      // 4. Subsequent setup attempt is permanently locked (403)
      const secondSetup = await fetch(`${baseUrl}/api/dev/auth/setup`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({
          ownerUserId: ownerAccount.id,
          ownerPassword: ownerAccount.password,
          password: 'AnotherPassword#9999',
        }),
      });
      assert.equal(secondSetup.status, 403);

      // 5. Invalid password rejected with 401
      const wrongPass = await fetch(`${baseUrl}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: 'WrongPassword!' }),
      });
      assert.equal(wrongPass.status, 401);

      // 6. Valid login returns session token and Developer role
      const validLoginRes = await fetch(`${baseUrl}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: 'StrongDevPassword#2026' }),
      });
      assert.equal(validLoginRes.status, 200);
      const validLogin = (await validLoginRes.json()) as {
        sessionToken: string;
        session: { userId: string; role: string; mfaEnabled: boolean };
      };
      assert.ok(validLogin.sessionToken);
      assert.equal(validLogin.session.userId, 'Dev');
      assert.equal(validLogin.session.role, 'Developer');
      assert.equal(validLogin.session.mfaEnabled, false);

      // 7. Enable TOTP MFA & test MFA challenge flow
      const enrollRes = await fetch(`${baseUrl}/api/dev/security/mfa/enroll`, {
        method: 'POST',
        headers: devHeaders(validLogin.sessionToken),
        body: JSON.stringify({}),
      }).then((r) => r.json() as Promise<{ secret: string; otpauthUrl: string }>);
      assert.ok(enrollRes.secret);
      assert.ok(enrollRes.otpauthUrl.startsWith('otpauth://totp/'));

      const totpCode = generateTotpCode(enrollRes.secret);
      const confirmRes = await fetch(`${baseUrl}/api/dev/security/mfa/confirm`, {
        method: 'POST',
        headers: devHeaders(validLogin.sessionToken),
        body: JSON.stringify({ code: totpCode }),
      }).then((r) => r.json() as Promise<{ ok: boolean; recoveryCodes: string[] }>);
      assert.equal(confirmRes.ok, true);
      assert.ok(confirmRes.recoveryCodes.length >= 4);

      // Next login returns mfaRequired challenge
      const mfaLoginRes = await fetch(`${baseUrl}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: 'StrongDevPassword#2026' }),
      }).then((r) => r.json() as Promise<{ mfaRequired: boolean; challengeToken: string }>);
      assert.equal(mfaLoginRes.mfaRequired, true);
      assert.ok(mfaLoginRes.challengeToken);

      // Rejects bad MFA code
      const badMfa = await fetch(`${baseUrl}/api/dev/auth/verify-mfa`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ challengeToken: mfaLoginRes.challengeToken, code: '000000' }),
      });
      assert.equal(badMfa.status, 401);

      // Accepts recovery code when TOTP code was already used in same 30s window
      const recoveryLogin = await fetch(`${baseUrl}/api/dev/auth/verify-mfa`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({
          challengeToken: mfaLoginRes.challengeToken,
          code: confirmRes.recoveryCodes[0],
        }),
      });
      assert.equal(recoveryLogin.status, 200);
      const recoveryBody = (await recoveryLogin.json()) as {
        sessionToken: string;
        session: { mfaEnabled: boolean };
      };
      assert.equal(recoveryBody.session.mfaEnabled, true);

      // 8. Rate limiting triggers 429 lockout after repeated failures
      for (let i = 0; i < 3; i += 1) {
        await fetch(`${baseUrl}/api/dev/auth/login`, {
          method: 'POST',
          headers: devHeaders(),
          body: JSON.stringify({ userId: 'Dev', password: 'bad-password' }),
        });
      }
      const lockedRes = await fetch(`${baseUrl}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: 'StrongDevPassword#2026' }),
      });
      assert.equal(lockedRes.status, 429);
      assert.ok(lockedRes.headers.get('retry-after'));
    } finally {
      await started.close();
    }
  });

  it('enforces Developer role invisibility, RBAC privilege escalation blocking, Maintenance API 503 blocking, WebSocket filtering, auto-timers, restart persistence, data preservation, and immutable audit log', async () => {
    const dataDir = makeTempDataDir('rinse-maint-flow-');
    tempDirs.push(dataDir);
    const devPass = 'EnvProvisionedSecret#2026!';

    const started = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      skipFrontend: true,
      devInitialPassword: devPass,
    });
    const baseUrl = `http://127.0.0.1:${started.port}`;
    const wsBaseUrl = `ws://127.0.0.1:${started.port}/ws`;

    let devToken = '';

    try {
      // 1. Unauthenticated / normal user CANNOT access /api/dev/* or audit logs
      const unauthMaint = await fetch(`${baseUrl}/api/dev/maintenance`);
      assert.equal(unauthMaint.status, 401);
      const unauthAudit = await fetch(`${baseUrl}/api/dev/audit-logs`);
      assert.equal(unauthAudit.status, 401);

      // 2. Developer authenticates
      const loginJson = await fetch(`${baseUrl}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: devPass }),
      }).then((r) => r.json() as Promise<{ sessionToken: string }>);
      devToken = loginJson.sessionToken;
      assert.ok(devToken);

      // 3. Seed realistic business data + confirm Developer does NOT appear in operational users or BlackBox
      const initialOperationalState = (await fetch(`${baseUrl}/api/state`).then((r) =>
        r.json()
      )) as ErpState;
      assert.equal(
        initialOperationalState.users.some(
          (u) => u.id.toLowerCase() === 'dev' || String(u.role).toLowerCase() === 'developer'
        ),
        false
      );

      const customState: ErpState = {
        ...initialOperationalState,
        settings: {
          ...initialOperationalState.settings,
          companyName: 'Rinse Precision Test',
        },
        orders: [
          {
            id: 'ORD-KEEP-999',
            customerId: initialOperationalState.customers[0]?.id || 'CUS-0001',
            customerName: 'Preserved Test Customer',
            createdAt: new Date().toISOString(),
            expectedDeliveryAt: new Date(Date.now() + 86400_000).toISOString(),
            deliveryOptionId: initialOperationalState.deliveryOptions[0]?.id || 'del-reg',
            deliveryOptionName: initialOperationalState.deliveryOptions[0]?.name || 'Regular',
            stage: 'Received',
            physicallyReceived: true,
            stageHistory: [],
            lines: [],
            exceptions: [],
            orderDiscount: 0,
            additionalCharge: 0,
            addAdditionalToOrder: false,
            totalAmount: 1500,
            paidAmount: 500,
            notes: 'Must survive maintenance mode intact',
          },
        ],
      };

      const saveStateRes = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: customState,
          baseRevision: initialOperationalState.syncRevision,
          updatedBy: 'Ankonbabu',
        }),
      });
      assert.equal(saveStateRes.status, 200);

      // 4. Reject privilege escalation trying to add Dev / Developer into operational users list
      const escalationAttempt = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: {
            ...customState,
            users: [
              ...customState.users,
              {
                id: 'hacker',
                displayName: 'Fake Dev',
                password: '123',
                role: 'Developer' as unknown as ErpState['users'][number]['role'],
                active: true,
                createdAt: new Date().toISOString(),
              },
            ],
          },
          updatedBy: 'staff1',
        }),
      });
      assert.equal(escalationAttempt.status, 403);

      // 5. Connect normal WS client & Developer WS client
      const normalMessages: Array<Record<string, unknown>> = [];
      const devMessages: Array<Record<string, unknown>> = [];

      const normalWs = new WebSocket(wsBaseUrl);
      const devWs = new WebSocket(`${wsBaseUrl}?devToken=${encodeURIComponent(devToken)}`);

      normalWs.on('message', (buf) => {
        normalMessages.push(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      devWs.on('message', (buf) => {
        devMessages.push(JSON.parse(buf.toString()) as Record<string, unknown>);
      });

      await Promise.all([
        new Promise<void>((res) => normalWs.once('open', () => res())),
        new Promise<void>((res) => devWs.once('open', () => res())),
      ]);

      // Attempt to identify as Dev over WS presence — must be silently ignored
      normalWs.send(
        JSON.stringify({
          type: 'presence:identify',
          clientId: 'spoof-client',
          userId: 'Dev',
          displayName: 'Dev',
          role: 'Developer',
        })
      );
      await delay(100);
      const stateAfterSpoof = (await fetch(`${baseUrl}/api/state`).then((r) =>
        r.json()
      )) as ErpState;
      assert.equal(
        stateAfterSpoof.blackBox.some((b) => b.user === 'Dev' || b.role === ('Developer' as never)),
        false
      );
      assert.equal(
        normalMessages.some(
          (m) =>
            m.type === 'presence:update' &&
            Array.isArray(m.onlineUsers) &&
            (m.onlineUsers as Array<{ role?: string; userId?: string }>).some(
              (u) => u.userId === 'Dev' || u.role === 'Developer'
            )
        ),
        false
      );

      // 6. Activate Maintenance Mode with private internalNotes & custom category + message
      const startMaintRes = await fetch(`${baseUrl}/api/dev/maintenance/start`, {
        method: 'POST',
        headers: devHeaders(devToken),
        body: JSON.stringify({
          category: 'Custom Maintenance',
          customCategoryLabel: 'Database Index Upgrade',
          publicMessage: 'Upgrading database indexes. Back in a moment.',
          internalNotes: 'SECRET_TICKET_JIRA_4092_DO_NOT_LEAK',
          durationMinutes: 30,
        }),
      });
      assert.equal(startMaintRes.status, 200);

      // Wait for WS broadcast of maintenance:update
      await waitFor(() =>
        normalMessages.find(
          (m) =>
            m.type === 'maintenance:update' &&
            (m.maintenance as { active?: boolean } | undefined)?.active === true
        )
      );

      // 7. Operational endpoints return 503 for non-Developer callers
      const blockedGetState = await fetch(`${baseUrl}/api/state`);
      assert.equal(blockedGetState.status, 503);
      const blockedBodyText = await blockedGetState.text();
      assert.equal(blockedBodyText.includes('SECRET_TICKET_JIRA_4092_DO_NOT_LEAK'), false);
      assert.equal(blockedBodyText.includes('"Dev"'), false);

      const blockedPutState = await fetch(`${baseUrl}/api/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: customState }),
      });
      assert.equal(blockedPutState.status, 503);

      const blockedBackup = await fetch(`${baseUrl}/api/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(blockedBackup.status, 503);

      const blockedBackupsList = await fetch(`${baseUrl}/api/backups`);
      assert.equal(blockedBackupsList.status, 503);

      const blockedRestore = await fetch(`${baseUrl}/api/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(blockedRestore.status, 503);

      const blockedCalendar = await fetch(`${baseUrl}/api/calendar/tasks.ics`);
      assert.equal(blockedCalendar.status, 503);

      // 8. Public /api/maintenance/status returns 200 sanitized payload without internalNotes or Dev info
      const pubMaintRes = await fetch(`${baseUrl}/api/maintenance/status`);
      assert.equal(pubMaintRes.status, 200);
      const pubMaintText = await pubMaintRes.text();
      const pubMaint = JSON.parse(pubMaintText) as {
        active: boolean;
        displayReason: string;
        publicMessage: string;
        estimatedEndAt: string | null;
      };
      assert.equal(pubMaint.active, true);
      assert.equal(pubMaint.displayReason, 'Database Index Upgrade');
      assert.equal(pubMaint.publicMessage, 'Upgrading database indexes. Back in a moment.');
      assert.equal(pubMaintText.includes('SECRET_TICKET_JIRA_4092_DO_NOT_LEAK'), false);
      assert.equal(pubMaintText.includes('internalNotes'), false);

      // 9. New non-Developer WS connection during maintenance does NOT receive sync:init business state
      const blockedWsMessages: Array<Record<string, unknown>> = [];
      const blockedWs = new WebSocket(wsBaseUrl);
      blockedWs.on('message', (buf) => {
        blockedWsMessages.push(JSON.parse(buf.toString()) as Record<string, unknown>);
      });
      await new Promise<void>((res) => blockedWs.once('open', () => res()));
      await waitFor(() => blockedWsMessages.find((m) => m.type === 'maintenance:update'));
      assert.equal(
        blockedWsMessages.some((m) => m.type === 'sync:init' || Boolean(m.state)),
        false
      );

      // 10. Authenticated Developer bypasses maintenance blocks on /api/state and receives state:updated over WS
      const devGetState = await fetch(`${baseUrl}/api/state`, {
        headers: devHeaders(devToken, false),
      });
      assert.equal(devGetState.status, 200);

      // Live message edit via PATCH reflects immediately
      const patchRes = await fetch(`${baseUrl}/api/dev/maintenance`, {
        method: 'PATCH',
        headers: devHeaders(devToken),
        body: JSON.stringify({
          publicMessage: 'Live updated maintenance banner.',
          category: 'Security Update',
        }),
      });
      assert.equal(patchRes.status, 200);
      const pubAfterPatch = await fetch(`${baseUrl}/api/maintenance/status`).then((r) => r.json());
      assert.equal(pubAfterPatch.publicMessage, 'Live updated maintenance banner.');
      assert.equal(pubAfterPatch.displayReason, 'Security Update');

      // 11. Manual STOP restores normal APIs immediately
      const stopRes = await fetch(`${baseUrl}/api/dev/maintenance/stop`, {
        method: 'POST',
        headers: devHeaders(devToken),
        body: JSON.stringify({}),
      });
      assert.equal(stopRes.status, 200);
      const restoredStateRes = await fetch(`${baseUrl}/api/state`);
      assert.equal(restoredStateRes.status, 200);
      await waitFor(() =>
        blockedWsMessages.find(
          (m) =>
            m.type === 'maintenance:update' &&
            (m.maintenance as { active?: boolean } | undefined)?.active === false
        )
      );

      // 12. Scheduled future start transitions scheduled -> active -> off automatically on server clock
      const scheduledStartIso = new Date(Date.now() + 1500).toISOString();
      const schedRes = await fetch(`${baseUrl}/api/dev/maintenance/schedule`, {
        method: 'POST',
        headers: devHeaders(devToken),
        body: JSON.stringify({
          scheduledStartAt: scheduledStartIso,
          category: 'Performance Optimization',
          durationMinutes: 0.05, // 3 seconds active duration
          publicMessage: 'Scheduled quick optimization.',
        }),
      });
      assert.equal(schedRes.status, 200);

      const schedStatus = await fetch(`${baseUrl}/api/maintenance/status`).then((r) => r.json());
      assert.equal(schedStatus.mode, 'scheduled');
      assert.equal(schedStatus.active, false);
      // Still operational while only scheduled
      assert.equal((await fetch(`${baseUrl}/api/state`)).status, 200);

      // Wait until server timer activates scheduled maintenance
      await waitFor(async () => {
        const s = await fetch(`${baseUrl}/api/maintenance/status`).then((r) => r.json());
        return s.mode === 'active' ? s : false;
      }, 8000, 100);
      assert.equal((await fetch(`${baseUrl}/api/state`)).status, 503);

      // Wait until server timer auto-expires active maintenance back to off
      await waitFor(async () => {
        const s = await fetch(`${baseUrl}/api/maintenance/status`).then((r) => r.json());
        return s.mode === 'off' ? s : false;
      }, 8000, 100);
      assert.equal((await fetch(`${baseUrl}/api/state`)).status, 200);

      // 13. Enable maintenance with indefinite manual stop and restart server to verify persistence
      await fetch(`${baseUrl}/api/dev/maintenance/start`, {
        method: 'POST',
        headers: devHeaders(devToken),
        body: JSON.stringify({
          category: 'Backup & Data Migration',
          publicMessage: 'Persisting across server reboot.',
          durationMinutes: 20,
        }),
      });

      normalWs.close();
      devWs.close();
      blockedWs.close();
    } finally {
      await started.close();
    }

    // 14. Restart Server 2 pointing to the exact same dataDir
    const restarted = await startServer({
      port: 0,
      host: '127.0.0.1',
      dataDir,
      skipFrontend: true,
      devInitialPassword: devPass,
    });
    const baseUrl2 = `http://127.0.0.1:${restarted.port}`;

    try {
      // Maintenance stays active immediately after reboot!
      const rebootMaint = await fetch(`${baseUrl2}/api/maintenance/status`).then((r) => r.json());
      assert.equal(rebootMaint.active, true);
      assert.equal(rebootMaint.displayReason, 'Backup & Data Migration');
      assert.equal(rebootMaint.publicMessage, 'Persisting across server reboot.');
      assert.ok(rebootMaint.estimatedEndAt);
      assert.equal((await fetch(`${baseUrl2}/api/state`)).status, 503);

      // Re-login as Developer after reboot and stop maintenance
      const login2 = await fetch(`${baseUrl2}/api/dev/auth/login`, {
        method: 'POST',
        headers: devHeaders(),
        body: JSON.stringify({ userId: 'Dev', password: devPass }),
      }).then((r) => r.json() as Promise<{ sessionToken: string }>);

      await fetch(`${baseUrl2}/api/dev/maintenance/stop`, {
        method: 'POST',
        headers: devHeaders(login2.sessionToken),
        body: JSON.stringify({}),
      });

      // Verify business data preserved intact
      const recoveredState = (await fetch(`${baseUrl2}/api/state`).then((r) =>
        r.json()
      )) as ErpState;
      assert.equal(recoveredState.settings.companyName, 'Rinse Precision Test');
      assert.equal(recoveredState.orders.length, 1);
      assert.equal(recoveredState.orders[0].id, 'ORD-KEEP-999');
      assert.equal(recoveredState.orders[0].totalAmount, 1500);

      // Verify security audit log entries & SHA-256 hash chain integrity
      const auditData = (await fetch(`${baseUrl2}/api/dev/audit-logs?limit=200`, {
        headers: devHeaders(login2.sessionToken, false),
      }).then((r) => r.json())) as {
        valid: boolean;
        brokenAtSeq: number | null;
        totalEntries: number;
        entries: Array<{ eventType: string }>;
      };
      assert.equal(auditData.valid, true);
      assert.equal(auditData.brokenAtSeq, null);
      assert.ok(auditData.totalEntries >= 6);
      assert.ok(auditData.entries.some((e) => e.eventType === 'MAINTENANCE_STARTED'));
      assert.ok(auditData.entries.some((e) => e.eventType === 'MAINTENANCE_SCHEDULED'));
      assert.ok(auditData.entries.some((e) => e.eventType === 'FORBIDDEN_ROLE_ASSIGNMENT_ATTEMPT'));
      assert.ok(auditData.entries.some((e) => e.eventType === 'UNAUTHORIZED_DEV_ROUTE_ACCESS'));
    } finally {
      await restarted.close();
    }
  });
});
