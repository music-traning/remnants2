import type {
  CombatCommand,
  CombatStatus,
  EnemyIntent,
  EnemyIntentType,
  EnemyV2,
  MemoryItemV2,
  PlayerV2,
  RngFn,
} from '../types/gameV2';
import {
  CRIT_DEF_BREAK_TURNS,
  CRIT_LIFESTEAL_RATIO,
  CURSE_REFLECT_MULTIPLIER,
  CURSE_TO_ATK_MULTIPLIER,
  EVADE_CRIT_STACK_MAX,
  EVADE_CRIT_STACK_STEP,
  GUARD_RECOVERY_HP_RATIO,
  GUARD_RECOVERY_MP_RATIO,
  HIT_MP_DRAIN_CRIT,
  HIT_MP_DRAIN_NORMAL,
  REMNANT_OVERDRIVE_REFLECT_MULTIPLIER,
  RES_ECHO_CHANCE,
  RES_FORTRESS_HEAL_RATIO,
  RES_KARMA_REFLECT_MULTIPLIER,
  calculateCritChance,
  calculateCurseSlipDamage,
  calculateEffectiveHealAmount,
  calculateEffectiveSpellMpCost,
  calculateEffectiveStats,
  calculateEvadeChance,
  calculateEvadeFallbackCounterDamage,
  calculateGuardReflectDamage,
  calculateIncomingDamage,
  calculateMagicDamage,
  calculatePhysicalDamage,
  calculatePredictedDamage,
  canTriggerPassiveThisTurn,
  getActivePassive,
  getActivePassives,
  getActiveResonances,
  getUnsealedMemories,
  hasActiveResonance,
  isMemorySealed,
} from './combatCalculatorV2';

export const INTENT_MULTIPLIERS: Record<EnemyIntentType, number> = {
  ATTACK: 1.0,
  HEAVY_ATTACK: 2.2,
  CORRUPT_SLOT: 0,
  DRAIN_EN: 0.6,
  CHARGE: 0,
  GLITCH_PULSE: 0,
};

export const GLITCH_PULSE_MIN_DEPTH = 20;
export const GUARD_MP_RECOVERY_RATIO = 0.1;
export const DRAIN_EN_RATIO = 0.1;
export const CORRUPT_SLOT_DURATION_TURNS = 2;

export interface CombatLogEntry {
  turn: number;
  actor: 'PLAYER' | 'ENEMY' | 'SYSTEM';
  type: string;
  value?: number;
  passiveId?: string;
  detail?: string;
}

export interface CombatState {
  turn: number;
  depth: number;
  currentStep: number;
  status: CombatStatus;
  player: PlayerV2;
  enemy: EnemyV2;
  guardNextAmpActive: boolean;
  glitchDebuffTurns: number;
  curseAtkBonus: number; // CURSE_TO_ATK による当ターン EffATK 加算
  evadeCritBonus: number; // EVADE_CRIT_STACK による累積クリ率（最大 +0.40）
  tempDisableNegatives: boolean;
  tempMaxHpPenaltyRatio: number;
  returnSpellRequested?: boolean;
  turnTriggeredPassives: Record<string, number>;
  damageTakenEventCount: number;
  curseTickEventCount: number;
  logs: CombatLogEntry[];
}

function cloneMemory(m: MemoryItemV2): MemoryItemV2 {
  return {
    ...m,
    statModifiers: { ...m.statModifiers },
    attachedSpell: m.attachedSpell ? { ...m.attachedSpell } : undefined,
    passive: m.passive ? { ...m.passive } : undefined,
    flavorText: { ...m.flavorText },
  };
}

function clonePlayer(p: PlayerV2): PlayerV2 {
  return {
    ...p,
    installedMemories: p.installedMemories.map(cloneMemory),
    inventory: p.inventory.map(cloneMemory),
    buffs: { ...p.buffs },
  };
}

function cloneEnemy(e: EnemyV2): EnemyV2 {
  return {
    ...e,
    nextIntent: { ...e.nextIntent },
  };
}

function clearSealsOnPlayer(player: PlayerV2): PlayerV2 {
  return {
    ...player,
    installedMemories: player.installedMemories.map((m) => ({
      ...cloneMemory(m),
      isSealedUntilTurn: undefined,
    })),
    inventory: player.inventory.map((m) => ({
      ...cloneMemory(m),
      isSealedUntilTurn: undefined,
    })),
  };
}

/**
 * 戦闘終了・逃走・帰還・全滅時に一時的な戦闘中状態（スロット封印・防御チャージ・
 * 一時デバフ・痛覚転倒ATK・回避クリ累積）を確実にリセットする純粋関数。
 */
export function clearTemporaryCombatEffects(player: PlayerV2): PlayerV2 {
  return clearSealsOnPlayer(player);
}

export function cleanupCombatState(state: CombatState): CombatState {
  return {
    ...state,
    player: clearSealsOnPlayer(state.player),
    guardNextAmpActive: false,
    glitchDebuffTurns: 0,
    curseAtkBonus: 0,
    evadeCritBonus: 0,
    turnTriggeredPassives: {},
  };
}

function recordPassiveTrigger(
  tracker: Record<string, number>,
  passiveId: string,
): void {
  tracker[passiveId] = (tracker[passiveId] ?? 0) + 1;
}

export const BOSS_INTENT_ROTATION: readonly EnemyIntentType[] = [
  'ATTACK',
  'CHARGE',
  'HEAVY_ATTACK',
  'CORRUPT_SLOT',
  'GLITCH_PULSE',
  'DRAIN_EN',
  'CHARGE',
  'HEAVY_ATTACK',
];

/**
 * 敵の次の予兆（インテント）を決定する。
 * - 直前が CHARGE の場合、次ターン確定で HEAVY_ATTACK
 * - 深度30ボスは CHARGE→HEAVY_ATTACK / CORRUPT_SLOT / GLITCH_PULSE をメリハリ良くローテーション
 * - 通常敵の GLITCH_PULSE は深度20以降限定
 */
export function determineNextIntent(
  enemy: EnemyV2,
  depth: number,
  playerEffDef: number,
  rng: RngFn,
  previousIntentType?: EnemyIntentType,
): EnemyIntent {
  let type: EnemyIntentType;

  if (previousIntentType === 'CHARGE') {
    type = 'HEAVY_ATTACK';
  } else if (enemy.isBoss) {
    const idx = Math.max(0, enemy.patternIndex) % BOSS_INTENT_ROTATION.length;
    type = BOSS_INTENT_ROTATION[idx] ?? 'ATTACK';
  } else {
    const pool: EnemyIntentType[] = [
      'ATTACK',
      'ATTACK',
      'CHARGE',
      'DRAIN_EN',
      'CORRUPT_SLOT',
      'HEAVY_ATTACK',
    ];
    if (depth >= GLITCH_PULSE_MIN_DEPTH) {
      pool.push('GLITCH_PULSE', 'GLITCH_PULSE');
    }
    const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
    type = pool[index] ?? 'ATTACK';
  }

  const multiplier = INTENT_MULTIPLIERS[type];
  const predictedDamage = calculatePredictedDamage(
    enemy.attack,
    multiplier,
    playerEffDef,
  );

  return {
    type,
    multiplier,
    predictedDamage,
  };
}

export interface CreateCombatOptions {
  tempDisableNegatives?: boolean;
  tempMaxHpPenaltyRatio?: number;
}

/**
 * 戦闘状態を初期化する。
 */
export function createCombatState(
  player: PlayerV2,
  enemy: EnemyV2,
  depth: number,
  currentStep = 0,
  rng?: RngFn,
  options: CreateCombatOptions = {},
): CombatState {
  const clonedPlayer = clonePlayer(player);
  const clonedEnemy = cloneEnemy(enemy);
  const tempDisableNegatives = options.tempDisableNegatives ?? false;
  const tempMaxHpPenaltyRatio = options.tempMaxHpPenaltyRatio ?? 0;

  const effStats = calculateEffectiveStats(clonedPlayer, {
    currentTurn: 1,
    currentStep,
    tempDisableNegatives,
    tempMaxHpPenaltyRatio,
  });

  if (rng) {
    clonedEnemy.nextIntent = determineNextIntent(
      clonedEnemy,
      depth,
      effStats.defense,
      rng,
    );
  } else {
    clonedEnemy.nextIntent = {
      ...clonedEnemy.nextIntent,
      predictedDamage: calculatePredictedDamage(
        clonedEnemy.attack,
        clonedEnemy.nextIntent.multiplier,
        effStats.defense,
      ),
    };
  }

  return {
    turn: 1,
    depth,
    currentStep,
    status: 'ONGOING',
    player: clonedPlayer,
    enemy: clonedEnemy,
    guardNextAmpActive: false,
    glitchDebuffTurns: 0,
    curseAtkBonus: 0,
    evadeCritBonus: 0,
    tempDisableNegatives,
    tempMaxHpPenaltyRatio,
    returnSpellRequested: false,
    turnTriggeredPassives: {},
    damageTakenEventCount: 0,
    curseTickEventCount: 0,
    logs: [],
  };
}

/**
 * 1ターン分の戦闘を実行する純粋関数。
 * 元の CombatState は一切破壊しない。
 */
export function executeCombatTurn(
  state: CombatState,
  command: CombatCommand,
  rng: RngFn,
): CombatState {
  if (state.status !== 'ONGOING') {
    return state;
  }

  const currentTurn = state.turn;
  const player = clonePlayer(state.player);
  const enemy = cloneEnemy(state.enemy);
  const logs: CombatLogEntry[] = [...state.logs];
  const turnTriggeredPassives: Record<string, number> = {};
  let damageTakenEventCount = state.damageTakenEventCount;
  let curseTickEventCount = state.curseTickEventCount;
  let status: CombatStatus = 'ONGOING';
  let returnSpellRequested = false;

  // 1. 封印期限切れの記憶を解除
  for (const memory of player.installedMemories) {
    if (
      memory.isSealedUntilTurn !== undefined &&
      currentTurn > memory.isSealedUntilTurn
    ) {
      memory.isSealedUntilTurn = undefined;
      logs.push({
        turn: currentTurn,
        actor: 'SYSTEM',
        type: 'MEMORY_UNSEALED',
        detail: memory.id,
      });
    }
  }

  let glitchDebuffTurns = state.glitchDebuffTurns;
  let glitchDebuffAppliedThisTurn = false;
  const enemyWasVulnerableBeforeTurn = enemy.vulnerableTurns > 0;
  let enemyVulnAppliedThisTurn = false;
  let nextTurnCurseAtkBonus = 0;
  let evadeCritBonus = state.evadeCritBonus;

  const computeStats = () =>
    calculateEffectiveStats(player, {
      currentTurn,
      currentStep: state.currentStep,
      glitchDebuffActive: glitchDebuffTurns > 0,
      curseBonusAttack: state.curseAtkBonus,
      tempDisableNegatives: state.tempDisableNegatives,
      tempMaxHpPenaltyRatio: state.tempMaxHpPenaltyRatio,
    });

  // 2. 呪いスリップダメージ（ON_CURSE_TICK: ON_DAMAGE_TAKEN を発火させない）
  const activePassivesAtStart = getActivePassives(
    player.installedMemories,
    currentTurn,
  );
  const activeResonancesAtStart = getActiveResonances(
    player.installedMemories,
    currentTurn,
  );

  const curseDamage = calculateCurseSlipDamage(
    player.installedMemories,
    currentTurn,
  );
  if (curseDamage > 0) {
    player.currentHP = Math.max(0, player.currentHP - curseDamage);
    curseTickEventCount += 1;
    logs.push({
      turn: currentTurn,
      actor: 'SYSTEM',
      type: 'ON_CURSE_TICK',
      value: curseDamage,
    });

    if (player.currentHP <= 0) {
      return cleanupCombatState({
        ...state,
        status: 'DEFEAT',
        player,
        enemy,
        turnTriggeredPassives,
        damageTakenEventCount,
        curseTickEventCount,
        logs,
      });
    }

    // CURSE_TO_ATK（痛覚の転倒 / ON_CURSE_TICK）: 自傷ダメージの150%を次ターン EffATK に加算
    const curseToAtk = getActivePassive(activePassivesAtStart, 'CURSE_TO_ATK');
    if (
      curseToAtk &&
      canTriggerPassiveThisTurn(curseToAtk, turnTriggeredPassives)
    ) {
      nextTurnCurseAtkBonus = Math.floor(curseDamage * CURSE_TO_ATK_MULTIPLIER);
      recordPassiveTrigger(turnTriggeredPassives, curseToAtk.id);
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'CURSE_TO_ATK',
        value: nextTurnCurseAtkBonus,
        passiveId: curseToAtk.id,
      });
    }

    // CURSE_REFLECT（呪詛の伝播 / ON_CURSE_TICK）: 自傷ダメージの200%を敵へ固定ダメージ
    const curseReflect = getActivePassive(
      activePassivesAtStart,
      'CURSE_REFLECT',
    );
    if (
      curseReflect &&
      canTriggerPassiveThisTurn(curseReflect, turnTriggeredPassives)
    ) {
      const reflectDmg = Math.floor(curseDamage * CURSE_REFLECT_MULTIPLIER);
      if (reflectDmg > 0) {
        enemy.hp = Math.max(0, enemy.hp - reflectDmg);
        recordPassiveTrigger(turnTriggeredPassives, curseReflect.id);
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'CURSE_REFLECT',
          value: reflectDmg,
          passiveId: curseReflect.id,
        });
      }
    }

    // RES_KARMA（業の器 / 呪い記憶3つ以上）: 呪いスリップの3倍を毎ターン敵へ反射
    if (
      hasActiveResonance(activeResonancesAtStart, 'RES_KARMA') &&
      enemy.hp > 0
    ) {
      const karmaDmg = Math.floor(curseDamage * RES_KARMA_REFLECT_MULTIPLIER);
      if (karmaDmg > 0) {
        enemy.hp = Math.max(0, enemy.hp - karmaDmg);
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'RES_KARMA_REFLECT',
          value: karmaDmg,
          detail: 'RES_KARMA',
        });
      }
    }

    // REMNANT_OVERDRIVE（『俺が失った記憶』固有パッシブ）: 呪い自傷100%を敵へ固定反射
    const overdrivePassive = getActivePassive(
      activePassivesAtStart,
      'REMNANT_OVERDRIVE',
    );
    if (
      overdrivePassive &&
      enemy.hp > 0 &&
      canTriggerPassiveThisTurn(overdrivePassive, turnTriggeredPassives)
    ) {
      const overdriveDmg = Math.floor(
        curseDamage * REMNANT_OVERDRIVE_REFLECT_MULTIPLIER,
      );
      if (overdriveDmg > 0) {
        enemy.hp = Math.max(0, enemy.hp - overdriveDmg);
        recordPassiveTrigger(turnTriggeredPassives, overdrivePassive.id);
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'REMNANT_OVERDRIVE_REFLECT',
          value: overdriveDmg,
          passiveId: overdrivePassive.id,
        });
      }
    }

    if (enemy.hp <= 0) {
      return cleanupCombatState({
        ...state,
        status: 'VICTORY',
        player,
        enemy,
        turnTriggeredPassives,
        damageTakenEventCount,
        curseTickEventCount,
        logs,
      });
    }
  }

  const isGuarding = command.type === 'GUARD';
  const guardNextAmpForThisTurn = state.guardNextAmpActive;
  let nextTurnGuardAmp = false;

  const effStatsBeforePlayerAction = computeStats();
  const activePassives = getActivePassives(
    player.installedMemories,
    currentTurn,
  );
  const activeResonances = getActiveResonances(
    player.installedMemories,
    currentTurn,
  );

  // 通常攻撃実行ヘルパー（FIGHT と RES_ECHO 追撃で共有）
  const performPhysicalStrike = (isEchoFollowup: boolean) => {
    const stats = computeStats();
    const curPassives = getActivePassives(player.installedMemories, currentTurn);
    const curResonances = getActiveResonances(
      player.installedMemories,
      currentTurn,
    );

    const critChance = calculateCritChance(
      stats.speed,
      enemy.speed,
      evadeCritBonus,
    );
    const isCritical = rng() < critChance;

    const dmgResult = calculatePhysicalDamage({
      attackerAttack: stats.attack,
      enemyDefense: enemy.defense,
      enemyVulnerableTurns: enemy.vulnerableTurns,
      installedMemories: player.installedMemories,
      currentTurn,
      depth: state.depth,
      playerCurrentHP: player.currentHP,
      playerMaxHP: stats.maxHP,
      playerCurrentMP: player.currentMP,
      playerMaxMP: stats.maxMP,
      playerCurrentEn: player.currentEn,
      isCritical,
      activeResonances: curResonances,
      guardNextAmpActive: !isEchoFollowup && guardNextAmpForThisTurn,
      turnTriggeredPassives,
      rng,
    });

    if (dmgResult.enConsumedBySacrifice > 0) {
      player.currentEn = Math.max(
        0,
        player.currentEn - dmgResult.enConsumedBySacrifice,
      );
    }
    if (dmgResult.mpConsumedByOverflow > 0) {
      player.currentMP = Math.max(
        0,
        player.currentMP - dmgResult.mpConsumedByOverflow,
      );
    }

    for (const pid of dmgResult.triggeredPassiveIds) {
      recordPassiveTrigger(turnTriggeredPassives, pid);
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'PASSIVE_TRIGGER',
        passiveId: pid,
      });
    }

    enemy.hp = Math.max(0, enemy.hp - dmgResult.finalDamage);
    logs.push({
      turn: currentTurn,
      actor: 'PLAYER',
      type: isEchoFollowup
        ? 'RES_ECHO_FOLLOWUP'
        : isCritical
          ? 'PLAYER_CRITICAL_ATTACK'
          : 'PLAYER_ATTACK',
      value: dmgResult.finalDamage,
    });

    // ON_CRITICAL パッシブ群
    if (isCritical) {
      const critBreak = getActivePassive(curPassives, 'CRIT_DEF_BREAK');
      if (
        critBreak &&
        canTriggerPassiveThisTurn(critBreak, turnTriggeredPassives)
      ) {
        enemy.vulnerableTurns = Math.max(
          enemy.vulnerableTurns,
          CRIT_DEF_BREAK_TURNS,
        );
        enemyVulnAppliedThisTurn = true;
        recordPassiveTrigger(turnTriggeredPassives, critBreak.id);
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'CRIT_DEF_BREAK',
          value: CRIT_DEF_BREAK_TURNS,
          passiveId: critBreak.id,
        });
      }

      const critLife = getActivePassive(curPassives, 'CRIT_LIFESTEAL');
      if (
        critLife &&
        canTriggerPassiveThisTurn(critLife, turnTriggeredPassives)
      ) {
        const rawHeal = Math.floor(dmgResult.finalDamage * CRIT_LIFESTEAL_RATIO);
        const effHeal = calculateEffectiveHealAmount(
          rawHeal,
          curPassives,
          curResonances,
          false,
        );
        if (effHeal > 0) {
          player.currentHP = Math.min(stats.maxHP, player.currentHP + effHeal);
          recordPassiveTrigger(turnTriggeredPassives, critLife.id);
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'CRIT_LIFESTEAL',
            value: effHeal,
            passiveId: critLife.id,
          });
        }
      }
    }

    // ON_AFTER_ATTACK: HIT_MP_DRAIN（魔力還流）
    const hitMpDrain = getActivePassive(curPassives, 'HIT_MP_DRAIN');
    if (
      hitMpDrain &&
      canTriggerPassiveThisTurn(hitMpDrain, turnTriggeredPassives)
    ) {
      const mpGain = isCritical ? HIT_MP_DRAIN_CRIT : HIT_MP_DRAIN_NORMAL;
      player.currentMP = Math.min(stats.maxMP, player.currentMP + mpGain);
      recordPassiveTrigger(turnTriggeredPassives, hitMpDrain.id);
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'HIT_MP_DRAIN',
        value: mpGain,
        passiveId: hitMpDrain.id,
      });
    }

    if (enemy.hp <= 0) {
      status = 'VICTORY';
    }
  };

  // 3. プレイヤーのコマンド実行
  if (command.type === 'RUN') {
    if (enemy.isBoss || enemy.cannotEscape) {
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'RUN_FAILED_BOSS',
      });
    } else {
      const escapeChance = Math.min(
        0.85,
        Math.max(
          0.25,
          0.5 + (effStatsBeforePlayerAction.speed - enemy.speed) * 0.01,
        ),
      );
      if (rng() < escapeChance) {
        status = 'ESCAPED';
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'ESCAPED',
        });
        return cleanupCombatState({
          ...state,
          status,
          player,
          enemy,
          guardNextAmpActive: false,
          turnTriggeredPassives,
          damageTakenEventCount,
          curseTickEventCount,
          logs,
        });
      }
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'RUN_FAILED',
      });
    }
  } else if (command.type === 'GUARD') {
    // GUARD_RECOVERY（鉄壁の瞑想 / ON_GUARD）: MP 10%->25% + HP最大値8%回復
    const guardRecovery = getActivePassive(activePassives, 'GUARD_RECOVERY');
    const useGuardRecovery = Boolean(
      guardRecovery &&
        canTriggerPassiveThisTurn(guardRecovery, turnTriggeredPassives),
    );

    const mpRatio = useGuardRecovery
      ? GUARD_RECOVERY_MP_RATIO
      : GUARD_MP_RECOVERY_RATIO;
    const mpRecovered = Math.floor(effStatsBeforePlayerAction.maxMP * mpRatio);
    player.currentMP = Math.min(
      effStatsBeforePlayerAction.maxMP,
      player.currentMP + mpRecovered,
    );
    logs.push({
      turn: currentTurn,
      actor: 'PLAYER',
      type: 'GUARD',
      value: mpRecovered,
    });

    if (useGuardRecovery && guardRecovery) {
      const rawHpHeal = Math.floor(
        effStatsBeforePlayerAction.maxHP * GUARD_RECOVERY_HP_RATIO,
      );
      const effHpHeal = calculateEffectiveHealAmount(
        rawHpHeal,
        activePassives,
        activeResonances,
        false,
      );
      player.currentHP = Math.min(
        effStatsBeforePlayerAction.maxHP,
        player.currentHP + effHpHeal,
      );
      recordPassiveTrigger(turnTriggeredPassives, guardRecovery.id);
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'GUARD_RECOVERY',
        value: effHpHeal,
        passiveId: guardRecovery.id,
      });
    }

    // RES_FORTRESS（不壊の檻）: 「耐える」使用時 HP15%回復＋スロット封印を1つ解除
    if (hasActiveResonance(activeResonances, 'RES_FORTRESS')) {
      const rawFortressHeal = Math.floor(
        effStatsBeforePlayerAction.maxHP * RES_FORTRESS_HEAL_RATIO,
      );
      const effFortressHeal = calculateEffectiveHealAmount(
        rawFortressHeal,
        activePassives,
        activeResonances,
        false,
      );
      player.currentHP = Math.min(
        effStatsBeforePlayerAction.maxHP,
        player.currentHP + effFortressHeal,
      );

      let unsealedId: string | undefined;
      for (const mem of player.installedMemories) {
        if (isMemorySealed(mem, currentTurn)) {
          mem.isSealedUntilTurn = undefined;
          unsealedId = mem.id;
          break;
        }
      }
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'RES_FORTRESS_GUARD',
        value: effFortressHeal,
        detail: unsealedId ?? 'no_seal',
      });
    }

    // GUARD_NEXT_AMP（溜め込む憎悪）: 次ターン攻撃に AddBucket +0.60
    const guardNextAmpPassive = getActivePassive(
      activePassives,
      'GUARD_NEXT_AMP',
    );
    if (
      guardNextAmpPassive &&
      canTriggerPassiveThisTurn(guardNextAmpPassive, turnTriggeredPassives)
    ) {
      nextTurnGuardAmp = true;
      recordPassiveTrigger(turnTriggeredPassives, guardNextAmpPassive.id);
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'PASSIVE_TRIGGER',
        passiveId: guardNextAmpPassive.id,
      });
    }
  } else if (command.type === 'FIGHT') {
    performPhysicalStrike(false);
  } else if (command.type === 'MAGIC') {
    const unsealed = getUnsealedMemories(
      player.installedMemories,
      currentTurn,
    );
    const sourceMemory = unsealed.find(
      (m) =>
        m.attachedSpell?.id === command.spellId &&
        (command.sourceMemoryId === undefined ||
          m.id === command.sourceMemoryId),
    );

    if (!sourceMemory || !sourceMemory.attachedSpell) {
      logs.push({
        turn: currentTurn,
        actor: 'PLAYER',
        type: 'MAGIC_UNAVAILABLE',
        detail: command.spellId,
      });
    } else {
      const spell = sourceMemory.attachedSpell;
      const effectiveMpCost = calculateEffectiveSpellMpCost(
        spell,
        activePassives,
      );

      if (player.currentMP < effectiveMpCost) {
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'MAGIC_INSUFFICIENT_MP',
          detail: command.spellId,
        });
      } else if (spell.type === 'Return') {
        // 帰還の道標: 1潜行1回・MP50消費・Heatリセット・半額帰還は exploreEngine.castReturnSpell が処理
        returnSpellRequested = true;
        status = 'ESCAPED';
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'PLAYER_RETURN_SPELL',
          detail: spell.id,
        });
      } else {
        // RES_ECHO（多重詠唱の残響）: 魔法使用時30%でMP消費0＋同ターン通常攻撃を自動追撃
        const echoTriggered =
          hasActiveResonance(activeResonances, 'RES_ECHO') &&
          rng() < RES_ECHO_CHANCE;

        if (!echoTriggered) {
          player.currentMP -= effectiveMpCost;
        } else {
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'RES_ECHO_FREE_CAST',
            detail: 'RES_ECHO',
          });
        }

        if (spell.type === 'MagicAttack') {
          const magicDmg = calculateMagicDamage({
            memoryCost: sourceMemory.cost,
            playerLevel: player.level,
            playerMaxMP: effStatsBeforePlayerAction.maxMP,
            enemyVulnerableTurns: enemy.vulnerableTurns,
            addBucket: guardNextAmpForThisTurn ? 0.6 : 0,
            powerMultiplier: spell.powerMultiplier,
            activePassives,
          });
          enemy.hp = Math.max(0, enemy.hp - magicDmg);
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'PLAYER_MAGIC_ATTACK',
            value: magicDmg,
            detail: spell.id,
          });
          if (enemy.hp <= 0) {
            status = 'VICTORY';
          }
        } else if (spell.type === 'Heal') {
          const rawHeal = Math.max(
            1,
            Math.floor(
              (sourceMemory.cost * 30 + player.level * 5) *
                spell.powerMultiplier,
            ),
          );
          const healAmount = calculateEffectiveHealAmount(
            rawHeal,
            activePassives,
            activeResonances,
            true,
          );
          player.currentHP = Math.min(
            effStatsBeforePlayerAction.maxHP,
            player.currentHP + healAmount,
          );
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'PLAYER_HEAL',
            value: healAmount,
            detail: spell.id,
          });
        } else if (spell.type === 'AtkUp') {
          player.buffs.attackExpiresAtStep = state.currentStep + 10;
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'PLAYER_BUFF_ATK',
            detail: spell.id,
          });
        } else if (spell.type === 'DefUp') {
          player.buffs.defenseExpiresAtStep = state.currentStep + 10;
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'PLAYER_BUFF_DEF',
            detail: spell.id,
          });
        } else if (spell.type === 'SpdUp') {
          player.buffs.speedExpiresAtStep = state.currentStep + 10;
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'PLAYER_BUFF_SPD',
            detail: spell.id,
          });
        }

        // RES_ECHO 発動かつ敵生存時は通常攻撃を自動追撃
        if (echoTriggered && status === 'ONGOING') {
          performPhysicalStrike(true);
        }
      }
    }
  }

  // 4. 敵の行動（戦闘継続中のみ）
  const executedIntent = enemy.nextIntent;
  if (status === 'ONGOING') {
    const effStatsForEnemyTurn = computeStats();
    const activePassivesForEnemyTurn = getActivePassives(
      player.installedMemories,
      currentTurn,
    );

    if (executedIntent.type === 'CHARGE') {
      logs.push({
        turn: currentTurn,
        actor: 'ENEMY',
        type: 'ENEMY_CHARGE',
      });
    } else if (executedIntent.type === 'CORRUPT_SLOT') {
      const unsealedIndices: number[] = [];
      player.installedMemories.forEach((m, idx) => {
        if (m.isSealedUntilTurn === undefined || currentTurn > m.isSealedUntilTurn) {
          unsealedIndices.push(idx);
        }
      });

      if (unsealedIndices.length > 0) {
        let targetIndex: number;
        if (
          executedIntent.targetSlotIndex !== undefined &&
          unsealedIndices.includes(executedIntent.targetSlotIndex)
        ) {
          targetIndex = executedIntent.targetSlotIndex;
        } else {
          const pick = Math.min(
            unsealedIndices.length - 1,
            Math.floor(rng() * unsealedIndices.length),
          );
          targetIndex = unsealedIndices[pick]!;
        }
        const targetMemory = player.installedMemories[targetIndex]!;
        targetMemory.isSealedUntilTurn =
          currentTurn + CORRUPT_SLOT_DURATION_TURNS;
        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: 'ENEMY_CORRUPT_SLOT',
          value: targetIndex,
          detail: targetMemory.id,
        });
      } else {
        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: 'ENEMY_CORRUPT_SLOT_NO_TARGET',
        });
      }
    } else if (executedIntent.type === 'GLITCH_PULSE') {
      if (rng() < 0.5) {
        const ratioScale = isGuarding ? 0.5 : 1.0;
        const hpLoss = Math.floor(player.currentHP * 0.15 * ratioScale);
        const mpLoss = Math.floor(player.currentMP * 0.2 * ratioScale);
        player.currentHP = Math.max(1, player.currentHP - hpLoss);
        player.currentMP = Math.max(0, player.currentMP - mpLoss);
        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: 'ENEMY_GLITCH_PULSE_DRAIN',
          value: hpLoss,
          detail: `mp:${mpLoss}`,
        });
      } else {
        glitchDebuffTurns = 2;
        glitchDebuffAppliedThisTurn = true;
        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: 'ENEMY_GLITCH_PULSE_DEBUFF',
          value: 2,
        });
      }
    } else {
      // ATTACK / HEAVY_ATTACK / DRAIN_EN
      const evadeChance = calculateEvadeChance(effStatsForEnemyTurn.speed);
      const evaded = !isGuarding && rng() < evadeChance;

      if (evaded) {
        logs.push({
          turn: currentTurn,
          actor: 'PLAYER',
          type: 'PLAYER_EVADED',
        });

        // EVADE_CRIT_STACK（残像の加速 / ON_EVADE）: 回避ごとに戦闘中クリ率+10%（最大+40%）
        const evadeCritPassive = getActivePassive(
          activePassivesForEnemyTurn,
          'EVADE_CRIT_STACK',
        );
        if (
          evadeCritPassive &&
          canTriggerPassiveThisTurn(evadeCritPassive, turnTriggeredPassives)
        ) {
          evadeCritBonus = Math.min(
            EVADE_CRIT_STACK_MAX,
            Number((evadeCritBonus + EVADE_CRIT_STACK_STEP).toFixed(4)),
          );
          recordPassiveTrigger(turnTriggeredPassives, evadeCritPassive.id);
          logs.push({
            turn: currentTurn,
            actor: 'PLAYER',
            type: 'EVADE_CRIT_STACK',
            value: Math.round(evadeCritBonus * 100),
            passiveId: evadeCritPassive.id,
          });
        }

        // EVADE_AUTO_CAST（反射神経の残滓 / ON_EVADE）
        const evadePassive = getActivePassive(
          activePassivesForEnemyTurn,
          'EVADE_AUTO_CAST',
        );
        if (
          evadePassive &&
          canTriggerPassiveThisTurn(evadePassive, turnTriggeredPassives)
        ) {
          recordPassiveTrigger(turnTriggeredPassives, evadePassive.id);
          const unsealed = getUnsealedMemories(
            player.installedMemories,
            currentTurn,
          );
          const magicMemory = unsealed.find(
            (m) => m.attachedSpell?.type === 'MagicAttack',
          );

          let counterDamage: number;
          if (magicMemory && magicMemory.attachedSpell) {
            counterDamage = calculateMagicDamage({
              memoryCost: magicMemory.cost,
              playerLevel: player.level,
              playerMaxMP: effStatsForEnemyTurn.maxMP,
              enemyVulnerableTurns: enemy.vulnerableTurns,
              powerMultiplier: magicMemory.attachedSpell.powerMultiplier,
              activePassives: activePassivesForEnemyTurn,
            });
            logs.push({
              turn: currentTurn,
              actor: 'PLAYER',
              type: 'EVADE_AUTO_CAST_SPELL',
              value: counterDamage,
              passiveId: evadePassive.id,
              detail: magicMemory.attachedSpell.id,
            });
          } else {
            counterDamage = calculateEvadeFallbackCounterDamage(
              effStatsForEnemyTurn.attack,
            );
            logs.push({
              turn: currentTurn,
              actor: 'PLAYER',
              type: 'EVADE_AUTO_CAST_COUNTER',
              value: counterDamage,
              passiveId: evadePassive.id,
            });
          }

          enemy.hp = Math.max(0, enemy.hp - counterDamage);
          if (enemy.hp <= 0) {
            status = 'VICTORY';
          }
        }
      } else {
        const incoming = calculateIncomingDamage(
          enemy.attack,
          executedIntent.multiplier,
          effStatsForEnemyTurn.defense,
          isGuarding,
        );
        player.currentHP = Math.max(0, player.currentHP - incoming.finalDamage);
        damageTakenEventCount += 1;

        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: `ENEMY_${executedIntent.type}`,
          value: incoming.finalDamage,
        });

        if (executedIntent.type === 'DRAIN_EN') {
          if (isGuarding) {
            logs.push({
              turn: currentTurn,
              actor: 'PLAYER',
              type: 'DRAIN_EN_BLOCKED',
            });
          } else {
            const drained = Math.floor(player.currentEn * DRAIN_EN_RATIO);
            player.currentEn = Math.max(0, player.currentEn - drained);
            logs.push({
              turn: currentTurn,
              actor: 'ENEMY',
              type: 'ENEMY_DRAINED_EN',
              value: drained,
            });
          }
        }

        if (isGuarding && incoming.mitigatedDamage > 0) {
          const reflectPassive = getActivePassive(
            activePassivesForEnemyTurn,
            'GUARD_REFLECT',
          );
          if (
            reflectPassive &&
            canTriggerPassiveThisTurn(reflectPassive, turnTriggeredPassives)
          ) {
            const reflectDmg = calculateGuardReflectDamage(
              incoming.mitigatedDamage,
            );
            if (reflectDmg > 0) {
              recordPassiveTrigger(turnTriggeredPassives, reflectPassive.id);
              enemy.hp = Math.max(0, enemy.hp - reflectDmg);
              logs.push({
                turn: currentTurn,
                actor: 'PLAYER',
                type: 'GUARD_REFLECT',
                value: reflectDmg,
                passiveId: reflectPassive.id,
              });
            }
          }
        }
      }

      if (executedIntent.type === 'HEAVY_ATTACK') {
        enemy.vulnerableTurns = Math.max(enemy.vulnerableTurns, 1);
        enemyVulnAppliedThisTurn = true;
        logs.push({
          turn: currentTurn,
          actor: 'ENEMY',
          type: 'ENEMY_BECAME_VULNERABLE',
          value: 1,
        });
      }
    }
  }

  // 5. 勝敗判定
  if (player.currentHP <= 0) {
    status = 'DEFEAT';
  } else if (enemy.hp <= 0) {
    status = 'VICTORY';
  }

  // 6. ターン終了時の状態更新
  if (status === 'ONGOING') {
    if (enemyWasVulnerableBeforeTurn && !enemyVulnAppliedThisTurn) {
      enemy.vulnerableTurns = Math.max(0, enemy.vulnerableTurns - 1);
    }
    if (glitchDebuffTurns > 0 && !glitchDebuffAppliedThisTurn) {
      glitchDebuffTurns = Math.max(0, glitchDebuffTurns - 1);
    }

    const nextTurn = currentTurn + 1;
    enemy.patternIndex += 1;
    const effStatsNext = calculateEffectiveStats(player, {
      currentTurn: nextTurn,
      currentStep: state.currentStep,
      glitchDebuffActive: glitchDebuffTurns > 0,
      curseBonusAttack: nextTurnCurseAtkBonus,
      tempDisableNegatives: state.tempDisableNegatives,
      tempMaxHpPenaltyRatio: state.tempMaxHpPenaltyRatio,
    });
    enemy.nextIntent = determineNextIntent(
      enemy,
      state.depth,
      effStatsNext.defense,
      rng,
      executedIntent.type,
    );

    return {
      ...state,
      turn: nextTurn,
      status,
      player,
      enemy,
      guardNextAmpActive: nextTurnGuardAmp,
      glitchDebuffTurns,
      curseAtkBonus: nextTurnCurseAtkBonus,
      evadeCritBonus,
      returnSpellRequested,
      turnTriggeredPassives,
      damageTakenEventCount,
      curseTickEventCount,
      logs,
    };
  }

  return cleanupCombatState({
    ...state,
    status,
    player,
    enemy,
    guardNextAmpActive: nextTurnGuardAmp,
    glitchDebuffTurns,
    curseAtkBonus: nextTurnCurseAtkBonus,
    evadeCritBonus,
    returnSpellRequested,
    turnTriggeredPassives,
    damageTakenEventCount,
    curseTickEventCount,
    logs,
  });
}
