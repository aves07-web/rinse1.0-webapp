import assert from 'node:assert/strict';
import {
  BOOTSTRAPPED_ADMIN_EMAILS,
  isBootstrappedAdminEmail,
} from '../firebase';

function runTests(): void {
  assert.deepEqual(
    [...BOOTSTRAPPED_ADMIN_EMAILS].sort(),
    ['easywashjsr01@gmail.com', 'itsdevilsaddress@gmail.com']
  );

  // Both verified admin emails succeed (case-insensitive + trimmed)
  assert.equal(isBootstrappedAdminEmail('itsdevilsaddress@gmail.com', true), true);
  assert.equal(isBootstrappedAdminEmail('easywashjsr01@gmail.com', true), true);
  assert.equal(isBootstrappedAdminEmail('  ItsDevilsAddress@Gmail.com ', true), true);
  assert.equal(isBootstrappedAdminEmail('  EASYWASHJSR01@GMAIL.COM ', true), true);

  // Unverified, missing, or null verification flags MUST fail
  assert.equal(isBootstrappedAdminEmail('itsdevilsaddress@gmail.com', false), false);
  assert.equal(isBootstrappedAdminEmail('easywashjsr01@gmail.com', false), false);
  assert.equal(isBootstrappedAdminEmail('itsdevilsaddress@gmail.com', undefined), false);
  assert.equal(isBootstrappedAdminEmail('easywashjsr01@gmail.com', null), false);

  // No other email is granted bootstrapped admin access
  assert.equal(isBootstrappedAdminEmail('other@gmail.com', true), false);
  assert.equal(isBootstrappedAdminEmail('easywashjsr02@gmail.com', true), false);
  assert.equal(isBootstrappedAdminEmail('easywashjsr01@gmail.com.evil.com', true), false);
  assert.equal(isBootstrappedAdminEmail('', true), false);
  assert.equal(isBootstrappedAdminEmail(null, true), false);

  console.log('adminAccess.test.ts: all assertions passed');
}

runTests();
