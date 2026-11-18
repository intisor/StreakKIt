// tests/bandit.test.ts: Tests for Multi-Armed Bandit & Mad-Libs Notification Matrix
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { getDb } from '../src/config/db.js';
import { seedDatabase } from '../src/db/seed.js';
import { buildServer } from '../src/server.js';
import {
  sampleBeta,
  evaluateBanditSelection,
  BanditContextVector,
  ALL_BANDIT_ARMS
} from '../src/domain/bandit.js';

describe('Multi-Armed Bandit (Thompson Sampling) & Mad-Libs Matrix', () => {
  let app: any;
  const authHeader = { authorization: 'Bearer pk_live_zikfash_123' };

  before(async () => {
    const db = getDb();
    await db.migrate();
    await seedDatabase(db);
    app = await buildServer();
  });

  it('1. Beta distribution sampling produces valid probabilities in (0, 1)', () => {
    for (let i = 0; i < 50; i++) {
      const val = sampleBeta(5.0, 2.0);
      assert.ok(val > 0 && val < 1, `Sample ${val} must be between 0 and 1`);
    }

    // High alpha vs high beta: alpha=50, beta=2 should have higher mean than alpha=2, beta=50
    let sumHighAlpha = 0;
    let sumHighBeta = 0;
    const trials = 100;
    for (let i = 0; i < trials; i++) {
      sumHighAlpha += sampleBeta(20.0, 2.0);
      sumHighBeta += sampleBeta(2.0, 20.0);
    }
    const meanHighAlpha = sumHighAlpha / trials;
    const meanHighBeta = sumHighBeta / trials;
    assert.ok(meanHighAlpha > 0.8, `Expected mean high alpha to be > 0.8, got ${meanHighAlpha}`);
    assert.ok(meanHighBeta < 0.2, `Expected mean high beta to be < 0.2, got ${meanHighBeta}`);
  });

  it('2. Escalates to Passive-Aggressive or Existential Guilt after 3 consecutive ignored notifications', () => {
    const context: BanditContextVector = {
      ruleName: 'Spanish Practice',
      currentStreak: 12,
      consecutiveIgnoredCount: 3,
      hoursUntilExpiry: 6
    };

    const uniformStats: any = {};
    for (const arm of ALL_BANDIT_ARMS) {
      uniformStats[arm] = { alpha: 1.0, beta: 1.0 };
    }

    // Run 50 evaluations with fixed/varying random seeds
    let escalatedCount = 0;
    for (let i = 0; i < 50; i++) {
      const decision = evaluateBanditSelection(context, uniformStats);
      assert.equal(decision.contextEscalated, true);
      assert.ok(decision.escalationReason?.includes('Ignored 3 consecutive reminders'));
      if (decision.chosenArm === 'PASSIVE_AGGRESSIVE' || decision.chosenArm === 'EXISTENTIAL_GUILT') {
        escalatedCount++;
      }
    }

    // Passive-Aggressive and Existential Guilt should dominate when friendly nudges are ignored
    assert.ok(
      escalatedCount >= 35,
      `Expected >= 35/50 escalated arms, got ${escalatedCount}`
    );
  });

  it('3. Mad-Libs slots correctly interpolate entity name, streak count, and remove template brackets', () => {
    const context: BanditContextVector = {
      ruleName: 'Daily Tailoring',
      currentStreak: 21,
      consecutiveIgnoredCount: 0,
      hoursUntilExpiry: 8
    };

    const uniformStats: any = {};
    for (const arm of ALL_BANDIT_ARMS) {
      uniformStats[arm] = { alpha: 2.0, beta: 1.0 };
    }

    const decision = evaluateBanditSelection(context, uniformStats);
    assert.ok(!decision.title.includes('{'), `Title should not contain raw slots: ${decision.title}`);
    assert.ok(!decision.body.includes('{'), `Body should not contain raw slots: ${decision.body}`);
    assert.ok(decision.slots.specificEntity === 'Daily Tailoring');
  });

  it('4. POST /v1/notifications/bandit/select selects copy and records impression', async () => {
    const userId = `bandit_user_${Date.now()}`;

    const res = await app.inject({
      method: 'POST',
      url: '/v1/notifications/bandit/select',
      headers: authHeader,
      payload: {
        userId,
        ruleSlug: 'daily_tailor_log',
        consecutiveIgnoredCount: 3
      }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.notification.title);
    assert.ok(body.notification.body);
    assert.ok(ALL_BANDIT_ARMS.includes(body.notification.arm));
    assert.equal(body.decision.contextEscalated, true);
    assert.ok(body.decision.slots);
  });

  it('5. POST /v1/notifications/bandit/feedback updates Thompson Sampling Beta distributions', async () => {
    const userId = `bandit_fb_${Date.now()}`;

    // 1. Submit conversion feedback for PASSIVE_AGGRESSIVE
    const fbRes1 = await app.inject({
      method: 'POST',
      url: '/v1/notifications/bandit/feedback',
      headers: authHeader,
      payload: {
        userId,
        arm: 'PASSIVE_AGGRESSIVE',
        converted: true
      }
    });
    assert.equal(fbRes1.statusCode, 200);
    const body1 = fbRes1.json();
    assert.equal(body1.success, true);
    assert.equal(body1.armStat.conversions, 1);
    assert.equal(body1.armStat.alpha, 2.0); // 1.0 prior + 1.0 conversion

    // 2. Submit failure feedback for FRIENDLY_NUDGE
    const fbRes2 = await app.inject({
      method: 'POST',
      url: '/v1/notifications/bandit/feedback',
      headers: authHeader,
      payload: {
        userId,
        arm: 'FRIENDLY_NUDGE',
        converted: false
      }
    });
    assert.equal(fbRes2.statusCode, 200);
    const body2 = fbRes2.json();
    assert.equal(body2.armStat.beta, 2.0); // 1.0 prior + 1.0 ignored

    // 3. Inspect GET /v1/notifications/bandit/stats/:userId
    const statsRes = await app.inject({
      method: 'GET',
      url: `/v1/notifications/bandit/stats/${userId}`,
      headers: authHeader
    });
    assert.equal(statsRes.statusCode, 200);
    const stats = statsRes.json();
    assert.equal(stats.arms.PASSIVE_AGGRESSIVE.alpha, 2.0);
    assert.equal(stats.arms.PASSIVE_AGGRESSIVE.conversions, 1);
    assert.equal(stats.arms.FRIENDLY_NUDGE.beta, 2.0);
  });
});
