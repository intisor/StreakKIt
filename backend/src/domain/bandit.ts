// domain/bandit.ts: Multi-Armed Bandit (Thompson Sampling) + Mad-Libs Template Matrix
// Implements Duolingo's classic pre-LLM notification optimization engine.

export type BanditArm =
  | 'FRIENDLY_NUDGE'
  | 'STREAK_FEAR'
  | 'EXISTENTIAL_GUILT'
  | 'PASSIVE_AGGRESSIVE'
  | 'URGENT_CONSEQUENCE';

export const ALL_BANDIT_ARMS: BanditArm[] = [
  'FRIENDLY_NUDGE',
  'STREAK_FEAR',
  'EXISTENTIAL_GUILT',
  'PASSIVE_AGGRESSIVE',
  'URGENT_CONSEQUENCE'
];

export interface BanditContextVector {
  ruleName: string;
  currentStreak: number;
  consecutiveIgnoredCount: number;
  hoursUntilExpiry?: number;
  hourOfDay?: number;
  userName?: string;
  freezesAvailable?: number;
}

export interface BanditArmStat {
  arm: BanditArm;
  alpha: number;       // Successes / conversions + prior
  beta: number;        // Failures / ignored + prior
  impressions: number;
  conversions: number;
}

export interface MadLibsSlots {
  emotionalHook: string;
  specificEntity: string;
  urgentConsequence: string;
  actionCta: string;
}

export interface ComposedNotification {
  title: string;
  body: string;
  chosenArm: BanditArm;
  slots: MadLibsSlots;
  contextEscalated: boolean;
  escalationReason?: string;
  sampledTheta: number;
  allThetas: Record<BanditArm, number>;
}

// ---------------------------------------------------------------------------
// 1. Mad-Libs Psychological Matrix (Templates & Structured Slots)
// ---------------------------------------------------------------------------

interface TemplateDefinition {
  titleTemplate: string;
  bodyTemplate: string;
  hooks: string[];
  consequences: string[];
  ctas: string[];
}

const MAD_LIBS_MATRIX: Record<BanditArm, TemplateDefinition> = {
  FRIENDLY_NUDGE: {
    titleTemplate: '{Emotional_Hook}',
    bodyTemplate: 'Ready for a quick 3-minute session of {Specific_Entity}? {Action_CTA}',
    hooks: [
      'Small steps make giant habits! 🌟',
      'Keep the momentum rolling! 🚀',
      'A little practice goes a long way ✨',
      'Time for your daily spark ⚡'
    ],
    consequences: [
      'You are building something great.',
      'Every day counts toward mastery.',
      'Consistency is your superpower.'
    ],
    ctas: [
      'Spend 2 minutes now to keep your streak glowing.',
      'Take 3 minutes today to keep moving forward.',
      'Crush today’s goal in just one tap!'
    ]
  },

  STREAK_FEAR: {
    titleTemplate: '{Emotional_Hook}',
    bodyTemplate: 'Your {Streak_Count}-day {Specific_Entity} streak is on the line! {Urgent_Consequence}',
    hooks: [
      '💔 Your {Streak_Count}-day streak is crying right now.',
      '⚠️ Don’t let {Streak_Count} days of dedication vanish!',
      '🔥 That {Streak_Count}-day flame won’t survive the night.',
      '😱 Are you really going to lose {Streak_Count} days?'
    ],
    consequences: [
      'One quick session saves everything before midnight.',
      'Don’t watch {Streak_Count} days turn back into a 0.',
      'You’ve worked too hard to let it slip away now.',
      'Protect your hard-earned progress in 60 seconds.'
    ],
    ctas: [
      'Save your streak right now.',
      'Open the app and rescue your streak.',
      'Keep the flame alive before it flatlines.'
    ]
  },

  EXISTENTIAL_GUILT: {
    titleTemplate: '{Emotional_Hook}',
    bodyTemplate: '{Urgent_Consequence} {Action_CTA}',
    hooks: [
      'These reminders don’t seem to be working...',
      'You promised yourself you’d stay consistent.',
      'Remember why you started {Specific_Entity}?',
      'Discipline is doing it when you don’t feel like it.'
    ],
    consequences: [
      'It only takes 3 minutes to keep your word to yourself.',
      'A broken habit starts with just one skipped day.',
      'The hardest step is simply showing up today.',
      'You had 24 hours today—can you spare just 2 minutes for yourself?'
    ],
    ctas: [
      'Show up for your future self now.',
      'Don’t give up on your goals tonight.',
      'Log 3 minutes and prove your discipline.'
    ]
  },

  PASSIVE_AGGRESSIVE: {
    titleTemplate: '{Emotional_Hook}',
    bodyTemplate: '{Urgent_Consequence} {Action_CTA}',
    hooks: [
      'Fine. We’ll stop sending these if you don’t care.',
      'I guess {Specific_Entity} wasn’t that important after all...',
      'Duo is deeply disappointed, but not surprised.',
      'Should we just pack up your {Streak_Count}-day streak now?'
    ],
    consequences: [
      'We won’t bother you anymore unless you prove us wrong right now.',
      'It’s okay, not everyone has what it takes for a {Streak_Count}-day streak.',
      'We’ll just sit here in the dark watching your flame turn to cold ash.',
      'No hard feelings. We’ll notify someone who actually wants to practice.'
    ],
    ctas: [
      'Prove us wrong in 60 seconds.',
      'Tap here if you still care.',
      'Save your streak before we give up.'
    ]
  },

  URGENT_CONSEQUENCE: {
    titleTemplate: '{Emotional_Hook}',
    bodyTemplate: '{Urgent_Consequence} {Action_CTA}',
    hooks: [
      '🚨 CARDIAC ARREST: CODE RED.',
      '⏳ The clock is ticking down to midnight.',
      '⚠️ FINAL BOARDING CALL FOR YOUR STREAK.',
      '⏱️ LESS THAN 2 HOURS UNTIL FLATLINE.'
    ],
    consequences: [
      'Only {Hours_Left} remaining before your {Streak_Count}-day habit resets to 0!',
      'Midnight is coming fast. Your streak will be permanently extinguished.',
      'Emergency countdown active: zero excuses remain.'
    ],
    ctas: [
      'Emergency tap to preserve streak!',
      'Rescue it now before it’s gone forever.',
      'Quick 1-minute completion stops the reset.'
    ]
  }
};

// ---------------------------------------------------------------------------
// 2. Thompson Sampling (Beta Distribution Sampling)
// ---------------------------------------------------------------------------

/**
 * Standard Marsaglia-Tsang Gamma random generator for Beta(alpha, beta) sampling.
 * Beta(a, b) = Gamma(a, 1) / (Gamma(a, 1) + Gamma(b, 1))
 */
function sampleGamma(shape: number, scale: number = 1.0, rng: () => number = Math.random): number {
  if (shape < 1) {
    return sampleGamma(shape + 1, scale, rng) * Math.pow(rng(), 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  while (true) {
    let u1 = rng();
    let u2 = rng();
    // Box-Muller standard normal
    let z = Math.sqrt(-2.0 * Math.log(Math.max(1e-12, u1))) * Math.cos(2.0 * Math.PI * u2);
    let v = 1 + c * z;
    if (v <= 0) continue;
    v = v * v * v;
    let u = rng();
    if (u < 1 - 0.0331 * z * z * z * z) {
      return d * v * scale;
    }
    if (Math.log(u) < 0.5 * z * z + d * (1 - v + Math.log(v))) {
      return d * v * scale;
    }
  }
}

export function sampleBeta(alpha: number, beta: number, rng: () => number = Math.random): number {
  const gA = sampleGamma(Math.max(0.1, alpha), 1.0, rng);
  const gB = sampleGamma(Math.max(0.1, beta), 1.0, rng);
  const sum = gA + gB;
  return sum === 0 ? 0.5 : gA / sum;
}

// ---------------------------------------------------------------------------
// 3. Contextual Escalation & Arm Selection Engine
// ---------------------------------------------------------------------------

/**
 * Evaluates contextual multi-armed bandit with Thompson Sampling
 * and Duolingo's classic escalation rule:
 * If friendly nudges are ignored multiple times in a row, escalate to guilt or passive-aggressive.
 */
export function evaluateBanditSelection(
  context: BanditContextVector,
  armStats: Record<BanditArm, { alpha: number; beta: number }>,
  rng: () => number = Math.random
): ComposedNotification {
  const thetas: Record<BanditArm, number> = {} as any;
  let contextEscalated = false;
  let escalationReason = '';

  // 1. Draw raw Thompson samples from Beta(alpha, beta) for each arm
  for (const arm of ALL_BANDIT_ARMS) {
    const stats = armStats[arm] || { alpha: 1.0, beta: 1.0 };
    thetas[arm] = sampleBeta(stats.alpha, stats.beta, rng);
  }

  // 2. Context-Aware Escalation Multipliers
  // Multiplier logic mimicking Duolingo's contextual bandit weighting
  const weights: Record<BanditArm, number> = {
    FRIENDLY_NUDGE: 1.0,
    STREAK_FEAR: 1.0,
    EXISTENTIAL_GUILT: 1.0,
    PASSIVE_AGGRESSIVE: 1.0,
    URGENT_CONSEQUENCE: 1.0
  };

  // Rule A: Consecutive Ignored Escalation
  if (context.consecutiveIgnoredCount >= 3) {
    // Heavily penalize friendly nudges (they proved ineffective 3x)
    weights.FRIENDLY_NUDGE = 0.05;
    // Escalate to existential guilt and reverse psychology
    weights.PASSIVE_AGGRESSIVE = 1.7;
    weights.EXISTENTIAL_GUILT = 1.5;
    contextEscalated = true;
    escalationReason = `Ignored ${context.consecutiveIgnoredCount} consecutive reminders -> Escalated to Passive-Aggressive & Guilt`;
  } else if (context.consecutiveIgnoredCount === 2) {
    weights.FRIENDLY_NUDGE = 0.3;
    weights.STREAK_FEAR = 1.4;
    weights.EXISTENTIAL_GUILT = 1.3;
    contextEscalated = true;
    escalationReason = `Ignored 2 consecutive reminders -> Escalated to Streak Fear & Guilt`;
  }

  // Rule B: Imminent Expiry Escalation
  const hoursLeft = context.hoursUntilExpiry ?? 12;
  if (hoursLeft <= 1.0) {
    weights.URGENT_CONSEQUENCE = 2.2;
    weights.STREAK_FEAR = 1.6;
    contextEscalated = true;
    escalationReason = `Less than 1 hour until streak expiry -> Escalated to Code Red Panic`;
  } else if (hoursLeft <= 2.5) {
    weights.URGENT_CONSEQUENCE = 1.6;
    weights.STREAK_FEAR = 1.3;
  }

  // Rule C: High Streak Loss Aversion Boost
  if (context.currentStreak >= 14) {
    weights.STREAK_FEAR *= 1.4; // Loss aversion scales non-linearly with streak investment
  }

  // 3. Compute weighted scores and pick winning arm
  let bestArm: BanditArm = 'FRIENDLY_NUDGE';
  let bestScore = -1;

  for (const arm of ALL_BANDIT_ARMS) {
    const score = thetas[arm] * weights[arm];
    if (score > bestScore) {
      bestScore = score;
      bestArm = arm;
    }
  }

  // 4. Compose copy via Mad-Libs template matrix
  const tpl = MAD_LIBS_MATRIX[bestArm];
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

  const rawHook = pick(tpl.hooks);
  const rawConsequence = pick(tpl.consequences);
  const rawCta = pick(tpl.ctas);

  const streakStr = String(Math.max(1, context.currentStreak));
  const entityStr = context.ruleName || 'your daily practice';
  const hoursLeftStr = hoursLeft <= 1.0 ? `${Math.round(hoursLeft * 60)} minutes` : `${Math.round(hoursLeft)} hours`;

  const emotionalHook = rawHook
    .replace(/{Streak_Count}/g, streakStr)
    .replace(/{Specific_Entity}/g, entityStr);

  const urgentConsequence = rawConsequence
    .replace(/{Streak_Count}/g, streakStr)
    .replace(/{Specific_Entity}/g, entityStr)
    .replace(/{Hours_Left}/g, hoursLeftStr);

  const actionCta = rawCta
    .replace(/{Streak_Count}/g, streakStr)
    .replace(/{Specific_Entity}/g, entityStr);

  const title = tpl.titleTemplate
    .replace(/{Emotional_Hook}/g, emotionalHook)
    .replace(/{Specific_Entity}/g, entityStr)
    .replace(/{Streak_Count}/g, streakStr);

  const body = tpl.bodyTemplate
    .replace(/{Emotional_Hook}/g, emotionalHook)
    .replace(/{Specific_Entity}/g, entityStr)
    .replace(/{Urgent_Consequence}/g, urgentConsequence)
    .replace(/{Streak_Count}/g, streakStr)
    .replace(/{Hours_Left}/g, hoursLeftStr)
    .replace(/{Action_CTA}/g, actionCta);

  return {
    title,
    body,
    chosenArm: bestArm,
    slots: {
      emotionalHook,
      specificEntity: entityStr,
      urgentConsequence,
      actionCta
    },
    contextEscalated,
    escalationReason: contextEscalated ? escalationReason : undefined,
    sampledTheta: thetas[bestArm],
    allThetas: thetas
  };
}

// ---------------------------------------------------------------------------
// 4. Persistence & Feedback Service
// ---------------------------------------------------------------------------

export class BanditNotificationService {
  constructor(private db: any) {}

  async getArmStats(tenantId: string, userId: string): Promise<Record<BanditArm, BanditArmStat>> {
    const rows = await this.db.query(
      `SELECT arm, alpha, beta, impressions, conversions
       FROM bandit_arm_stats
       WHERE tenant_id = $1 AND user_id = $2`,
      [tenantId, userId]
    );

    const result: Record<BanditArm, BanditArmStat> = {} as any;
    for (const arm of ALL_BANDIT_ARMS) {
      result[arm] = {
        arm,
        alpha: 1.0,
        beta: 1.0,
        impressions: 0,
        conversions: 0
      };
    }

    if (rows && Array.isArray(rows)) {
      for (const row of rows) {
        if (ALL_BANDIT_ARMS.includes(row.arm as BanditArm)) {
          result[row.arm as BanditArm] = {
            arm: row.arm as BanditArm,
            alpha: Number(row.alpha) || 1.0,
            beta: Number(row.beta) || 1.0,
            impressions: Number(row.impressions) || 0,
            conversions: Number(row.conversions) || 0
          };
        }
      }
    }

    return result;
  }

  async selectNotification(
    tenantId: string,
    userId: string,
    context: BanditContextVector
  ): Promise<ComposedNotification> {
    const stats = await this.getArmStats(tenantId, userId);
    const decision = evaluateBanditSelection(context, stats);

    // Increment impressions for chosen arm
    const existing = stats[decision.chosenArm];
    const newImpressions = existing.impressions + 1;
    const nowIso = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO bandit_arm_stats (id, tenant_id, user_id, arm, alpha, beta, impressions, conversions, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT(tenant_id, user_id, arm) DO UPDATE SET
         impressions = bandit_arm_stats.impressions + 1,
         updated_at = $9`,
      [
        `${tenantId}_${userId}_${decision.chosenArm}`,
        tenantId,
        userId,
        decision.chosenArm,
        existing.alpha,
        existing.beta,
        newImpressions,
        existing.conversions,
        nowIso
      ]
    );

    return decision;
  }

  async recordFeedback(
    tenantId: string,
    userId: string,
    arm: BanditArm,
    converted: boolean
  ): Promise<BanditArmStat> {
    const nowIso = new Date().toISOString();
    const stats = await this.getArmStats(tenantId, userId);
    const curr = stats[arm];

    const alphaDelta = converted ? 1.0 : 0.0;
    const betaDelta = converted ? 0.0 : 1.0;
    const convDelta = converted ? 1 : 0;

    await this.db.execute(
      `INSERT INTO bandit_arm_stats (id, tenant_id, user_id, arm, alpha, beta, impressions, conversions, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8)
       ON CONFLICT(tenant_id, user_id, arm) DO UPDATE SET
         alpha = bandit_arm_stats.alpha + $9,
         beta = bandit_arm_stats.beta + $10,
         conversions = bandit_arm_stats.conversions + $7,
         updated_at = $8`,
      [
        `${tenantId}_${userId}_${arm}`,
        tenantId,
        userId,
        arm,
        curr.alpha + alphaDelta,
        curr.beta + betaDelta,
        convDelta,
        nowIso,
        alphaDelta,
        betaDelta
      ]
    );

    return {
      arm,
      alpha: curr.alpha + alphaDelta,
      beta: curr.beta + betaDelta,
      impressions: curr.impressions,
      conversions: curr.conversions + convDelta
    };
  }
}
