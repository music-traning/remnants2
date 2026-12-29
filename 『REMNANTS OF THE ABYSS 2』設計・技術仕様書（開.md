『REMNANTS OF THE ABYSS 2』設計・技術仕様書（開発ハンドオフ）1. プロジェクト概要と基本方針コンセプト1作目『REMNANTS OF THE ABYSS』（8bit風ダークファンタジー・記憶装備テキストRPG）の正当続編。1作目の強みである「他人の死に際の記憶を脳にインストールする設定」「破戒僧の毒舌メモ」「AIのPoCバグ空間を匂わせるメタ構造」「全256種の日英フレーバーテキスト」を継承し、現代的ローグライト／ハクスラの中毒構造へ刷新する。   技術スタック・アーキテクチャ原則Frontend: React 19 + TypeScript + Vite 8 + Vitest 5（1作目踏襲）対応言語: 日本語 / 英語（完全バイリンガル、プレースホルダは {param} 記法に統一）UI / Sound: 黒背景・白枠・レトロ8bit風UI、ワイヤーフレームSVG、Web Audio API 8bit効果音、状態別BGM純粋関数エンジン分離（最重要）: 1作目で useGameLoop.ts に集中していた戦闘・探索ロジックを、React非依存の純粋関数（combatEngine.ts / exploreEngine.ts）へ完全分離する。乱数関数 rng: () => number を引数注入し、Vitestによる決定論的な単体テストを必須とする。   1作目から必ず改修する3つの構造課題デスルーラ逆転現象の解消: 全滅の方が『業の取り立て』より軽い問題を、「脳内キャッシュ（仮インベントリ）」導入で解消する。深度連動ドロップの導入: 全深度均等抽選を廃止し、深度と連続潜行（Heat）でレアリティ・パッシブ付与率が上昇するテーブルへ変更する。呪い解除と数値殴り合いの刷新: 「耐える」「敵の予兆」「トリガー型パッシブ」を導入し、呪いの扱いを「剥離（呪い維持で外す）」と「浄化（呪い消去）」に明確分離する。   2. コアデータ構造・型定義（src/types/gameV2.ts）TypeScriptexport type En = number;
export type MemoryCategory = 'Physical' | 'Magic' | 'Defense' | 'Healing' | 'Support';
export type Rarity = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary';
export type ToneTag = 'Dark' | 'Madness' | 'Meta' | 'Silence';
export type SpellType = 'Heal' | 'AtkUp' | 'DefUp' | 'SpdUp' | 'MagicAttack' | 'Return';
export type ErosionType = 'NONE' | 'MADNESS' | 'META' | 'SILENCE';

export interface StatModifiers {
  maxHP?: number;
  maxMP?: number;
  attack?: number;
  defense?: number;
  speed?: number;
}

export interface FlavorText {
  itemName: string;
  originText: string;
  priestMemo: string;
  itemNameEn: string;
  originTextEn: string;
  priestMemoEn: string;
}

export interface Spell {
  id: string;
  type: SpellType;
  nameKey: string;
  powerMultiplier: number;
  mpCost: number;
}

// --- パッシブ・トリガー ---
export type TriggerType =
  | 'PASSIVE_STAT'
  | 'ON_TURN_START'
  | 'ON_CURSE_TICK'
  | 'ON_BEFORE_ATTACK'
  | 'ON_AFTER_ATTACK'
  | 'ON_CRITICAL'
  | 'ON_EVADE'
  | 'ON_GUARD'
  | 'ON_DAMAGE_TAKEN';

export interface MemoryPassive {
  id: string;                   // 同一IDは重複発動しない
  nameKey: string;
  descKey: string;
  trigger: TriggerType;
  value: number;
  maxTriggersPerTurn?: number;  // 原則 1
}

export interface MemoryItemV2 {
  id: string;                   // 個体UUID
  templateId: string;           // memoryMaster.json の不変ID (例: "phy_001")
  isIdentified: boolean;
  category: MemoryCategory;
  rarity: Rarity;
  toneTag: ToneTag;
  cost: number;                 // Common:1 ~ Legendary:5 (特殊ボス記憶は10)
  statModifiers: StatModifiers;
  hasCurse: boolean;
  curseDamagePerTurn: number;   // 呪い記憶は戦闘中毎ターン自傷 (基本: cost * 5, ボス記憶: 50)
  baseValue: En;
  attachedSpell?: Spell;
  passive?: MemoryPassive;
  isLocked: boolean;            // 一括売却・誤破棄防止
  isSealedUntilTurn?: number;   // 敵「記憶汚染」による一時封印
  soldAtDiveCount?: number;
  flavorText: FlavorText;
}

// --- 敵と予兆 ---
export type EnemyIntentType =
  | 'ATTACK'
  | 'HEAVY_ATTACK'
  | 'CORRUPT_SLOT'
  | 'DRAIN_EN'
  | 'CHARGE'
  | 'GLITCH_PULSE';

export interface EnemyIntent {
  type: EnemyIntentType;
  multiplier: number;           // ATTACK:1.0, HEAVY:2.2, DRAIN_EN:0.6, 他:0
  predictedDamage?: number;
  targetSlotIndex?: number;
}

export interface EnemyV2 {
  id: string;
  nameKey: string;
  hp: number;
  maxHp: number;
  attack: number;
  defense: number;
  speed: number;
  isBoss?: boolean;
  patternIndex: number;
  nextIntent: EnemyIntent;
  vulnerableTurns: number;      // >0 で被ダメ1.25倍 & DEF -20%
}

// --- 探索セッション（街へ帰還でリセット） ---
export type EventOptionId = 'RISK' | 'SAFE' | 'SPECIAL';

export interface ExplorationEventOption {
  id: EventOptionId;
  labelKey: string;
  hintKey: string;              // リスク/リターン数値を明記
  disabledReasonKey?: string;
}

export interface ExplorationEvent {
  id: string;
  titleKey: string;
  descKey: string;
  minDepth: number;
  maxDepth: number;
  options: ExplorationEventOption[];
}

export interface DiveSession {
  startDepth: number;
  steps: number;
  currentDepth: number;         // Math.min(Math.floor(steps / 5), 30)
  abyssalHeat: number;          // 未帰還ブースト値
  cachedMemories: MemoryItemV2[];
  maxCacheSize: number;         // 初期 8
  protectedMemoryIds: string[]; // 全滅保護「楔」枠 (初期上限 1, 最大 2)
  hasFreeReturnTicket: boolean;
  usedReturnSpell: boolean;
  stepsSinceLastEvent: number;
  activeEvent: ExplorationEvent | null;
  pendingDropMemory: MemoryItemV2 | null; // キャッシュ満杯時の入替待ち
  tempDisableNegatives: boolean;          // 浸食泉イベント用
  tempMaxHpPenaltyRatio: number;          // 浸食泉イベント用
}

// --- プレイヤー・図鑑・設定 ---
export interface PlayerV2 {
  level: number;
  currentEXP: number;
  maxHP: number;
  currentHP: number;
  maxMP: number;
  currentMP: number;
  totalCapacity: number;        // 初期10, 上限30
  maxSlots: number;             // 初期3, 上限6
  maxInventorySize: number;     // 初期30, 上限50
  currentEn: En;
  stashedEn: En;
  installedMemories: MemoryItemV2[];
  inventory: MemoryItemV2[];    // 街の確定倉庫
  buffs: {
    attackExpiresAtStep: number;
    defenseExpiresAtStep: number;
    speedExpiresAtStep: number;
  };
  playTimeSeconds: number;
  maxReachedDepth: number;
  totalDives: number;
}

export interface ArchiveEntry {
  templateId: string;
  firstFoundAt: number;
  foundCount: number;
  seenCursed: boolean;
  seenWithPassive: boolean;
}

export interface MemoryArchive {
  version: number;
  entries: Record<string, ArchiveEntry>;
  unlockedTruthLogIds: string[];
  claimedMilestoneIds: string[];
}

export interface GameSettings {
  language: 'ja' | 'en';
  bgmEnabled: boolean;
  seEnabled: boolean;
  erosionUiEffects: boolean;
  autoAdvanceSpeedMs: number;   // 150 or 50
  bulkSellExcludePassive: boolean;
  bulkSellMaxRarity: Rarity;
}
3. 戦闘システム仕様（combatEngine.ts）戦闘コマンド（4種）戦う（Fight）: 通常攻撃。ON_BEFORE_ATTACK / ON_CRITICAL / ON_AFTER_ATTACK の起点。耐える（Guard / 新規）: そのターンの被ダメージを 50%軽減、MPを最大値の 10%回復。DRAIN_EN の縁奪取を無効化。被弾時に ON_GUARD を発火。魔法（Magic）: 装備記憶のエンチャント魔法を使用。逃げる（Run）: 逃走判定（ボス戦不可）。敵の予兆（インテント）6種敵の頭上に1行で事前表示する（例：[ 予兆: 強撃 (予測 62!) ]）。予測ダメージは「敵ATK×倍率 − プレイヤーEffDEF」の理論値。ATTACK: 通常攻撃（1.0倍）HEAVY_ATTACK: 強撃（2.2倍）。実行後、敵に vulnerableTurns = 1 を付与CORRUPT_SLOT: 装備中記憶をランダムに1つ、2ターン封印（isSealedUntilTurn）DRAIN_EN: 0.6倍攻撃＋手持ちEnの10%奪取（「耐える」で奪取無効）CHARGE: 攻撃せず溜め。次ターン確定で HEAVY_ATTACKGLITCH_PULSE: 深度20以降の敵限定。HP/MP割合干渉または一時デバフダメージ計算式（4バケツ方式）物理攻撃（プレイヤー → 敵）$$\text{FinalDamage} = \max\Big(\text{MinFloor},\ \lfloor \text{Base} \times (1 + \min(\text{AddBucket},\ 2.50)) \times \text{CritMult} \times \text{ResonanceMult} \times \text{VulnMult} \rfloor\Big) + \text{FlatBonus}$$Base: $\max(1,\ \text{EffATK} - \lfloor \text{EnemyDEF} \times (\text{isVulnerable} ? 0.8 : 1.0) \rfloor)$AddBucket: 汎用パッシブの「+〇〇%」をすべて加算合算（上限 +2.50）CritMult: 通常 1.0 ／ クリティカル 1.5（【殺戮の記憶連鎖】共鳴時は 2.2）VulnMult: vulnerableTurns > 0 で 1.25（通常 1.0）MinFloor: 通常 1（【境界のバグ】共鳴時は Math.max(1, depth * 10)）攻撃魔法（MagicAttack）$$\text{MagicDamage} = \lfloor (\text{cost} \times 55 + \text{Lv} \times 6 + \text{maxMP} \times 0.8) \times (1 + \text{SpellBonus} + \min(\text{AddBucket}, 2.50) \times 0.5) \times \text{VulnMult} \rfloor$$被ダメージ（敵 → プレイヤー）$$\text{IncomingDamage} = \max\Big(1,\ \lfloor (\text{EnemyATK} \times \text{IntentMult} - \text{EffDEF}) \times (\text{isGuarding} ? 0.5 : 1.0) \rfloor\Big)$$回避率上限: 基本上限 35%（SPD × 0.5%）、バフ・パッシブ込み絶対上限 60%。クリティカル率上限: 基本 5% + max(0, 攻撃SPD - 防御SPD) × 0.5%、パッシブ込み絶対上限 75%。パッシブ運用の3鉄則同一IDの重複禁止: 同じ passive.id を複数装備しても効果は1つ分のみ。無限ループ禁止: 全トリガーは1ターン1回上限（maxTriggersPerTurn = 1）。自傷トリガー分離: 呪いスリップダメージは ON_CURSE_TICK で処理し、ON_DAMAGE_TAKEN を発火させない。汎用パッシブ20種（確定スペック）#ID名称トリガー効果付与傾向1CURSE_DMG_AMP業火の受容ON_BEFORE_ATTACK装備中の呪い記憶数 × AddBucket +0.30（最大+1.80）呪い / Physical2CURSE_TO_ATK痛覚の転倒ON_CURSE_TICK呪い自傷ダメージの150%を次ターン EffATK に加算呪い限定3CURSE_REFLECT呪詛の伝播ON_CURSE_TICK呪い自傷ダメージの200%を敵へ固定ダメージ呪い / Magic4CURSE_VESSEL歪んだ器PASSIVE_STAT呪い記憶1つにつき maxHP +12%（魔法回復量 -10%）呪い / Healing5INVERT_NEGATIVES逆転の器PASSIVE_STATHP 35%以下の時、全装備記憶のマイナス補正をプラス反転Rare↑ / 全種6LOW_HP_AMP死線の研ぎ澄ましON_BEFORE_ATTACK減少HP割合1%につき AddBucket +0.012Physical7GLASS_CANNON脆き凶刃PASSIVE_STAT最終DEF -40%、常時 AddBucket +0.45Physical / Magic8EN_SACRIFICE買命の刃ON_BEFORE_ATTACK手持ちEn max(5, depth*5) 消費で AddBucket +0.35Support / Physical9EVADE_AUTO_CAST反射神経の残滓ON_EVADE回避時、装備中 MagicAttack をMP0発動（無ければATK×0.8反撃）Magic / Support10EVADE_CRIT_STACK残像の加速ON_EVADE回避ごとに戦闘中クリ率 +10% 累積（最大+40%）Support11CRIT_DEF_BREAK急所穿ちON_CRITICALクリティカル時、敵に vulnerableTurns = 2 付与Physical12CRIT_LIFESTEAL血の渇きON_CRITICALクリティカル時、最終与ダメの12% HP回復Physical / Healing13GUARD_REFLECT反撃の楔ON_GUARD防御軽減ダメージの150%を敵へ固定反撃Defense14GUARD_NEXT_AMP溜め込む憎悪ON_GUARD「耐える」実行時、次ターン攻撃に AddBucket +0.60Defense / Physical15GUARD_RECOVERY鉄壁の瞑想ON_GUARD防御時MP回復 10%→25%＋HP最大値の8%回復Healing / Defense16DEF_TO_ATK鋼の質量PASSIVE_STAT現在DEFの35%を常時 EffATK に加算Defense17HIT_MP_DRAIN魔力還流ON_AFTER_ATTACK通常攻撃ヒット時MP +5（クリ時 +12）Magic / Support18SPELL_EFFICIENT詠唱圧縮PASSIVE_STAT魔法消費MP -30%、魔法威力・回復 +25%Magic / Healing19MP_OVERFLOWオーバーフローON_BEFORE_ATTACKMP90%以上で攻撃時、現在MPの半分消費し 消費MP×4 を FlatBonusMagic20GLITCH_DEF_SWAP境界エラーON_BEFORE_ATTACK20%の確率で Base = max(Base, floor(EnemyDEF * 2.5))ToneTag: Meta 限定記憶の共鳴（セット効果 5種）共鳴ID名称発動条件（封印中でない装備記憶）効果RES_SLAUGHTER殺戮の記憶連鎖Physical 3つ以上クリティカル倍率 1.5→2.2、被回復量 -30%RES_ECHO多重詠唱の残響Magic 2つ＋Support 1つ以上魔法使用時30%でMP消費0＋同ターン通常攻撃を自動追撃RES_FORTRESS不壊の檻Defense 2つ＋Healing 1つ以上「耐える」使用時HP15%回復＋スロット封印を1つ解除RES_KARMA業の器呪い記憶 3つ以上呪いスリップダメージの3倍を毎ターン敵へ反射RES_GLITCH境界のバグToneTag: Meta 2つ以上物理攻撃の最低保証ダメージを depth * 10 に書き換え4. 探索・経済システム仕様（exploreEngine.ts）脳内キャッシュ制と帰還リスク比較探索中に拾った記憶はすべて DiveSession.cachedMemories（初期上限8枠）に入り、街へ帰還した瞬間に倉庫へ定着する。探索中にキャッシュから1枠（最大2枠）を「楔（保護枠）」に指定可能。状況脳内キャッシュ所持En追加ペナルティ通常帰還全量持ち帰り（倉庫へ定着）帰還費消費なし業の取り立て（費用不足）ceil(depth / 2) 個を没収、残りは持ち帰り（保護枠は最後尾）全額没収（0 En）没収不足1つにつき最大HP永続 -5（最低1）全滅（Wipeout）保護枠以外すべて消失手持ち半減（倉庫安全）なしキャッシュ満杯時: 新規ドロップ発生時、pendingDropMemory へ一時保持し、「既存キャッシュの1枠を捨てて入替」か「見送る」かを選択するモーダルを表示。Return 魔法のバランス調整: 1潜行につき1回限定。使用するとMP50を消費してHeatをリセットし、帰還コストを半額（端数切捨）にして即時帰還する（完全無料によるチキンレース崩壊を防ぐ）。未帰還ブースト（abyssalHeat）と深度別ドロップHeat上昇: 深度+1ごとに +10、敵撃破ごとに +5、イベントでリスク選択時に +15〜30。報酬倍率: 獲得EXP・En倍率 = 1.0 + (Heat / 100) * 0.5。帰還コスト: floor(depth * 100 * (1 + Heat / 200))（無料手形所持時は 0）。気配表示（未鑑定ラベル）: Common/Uncommon=「淡い念」、Rare/Epic=「濁った念」、Legendary=「狂気の残響」。深度帯CommonUncommonRareEpicLegendaryパッシブ付与率（基礎）0〜565%30%5%0%0%10%6〜1430%40%22%7%1%30%15〜2210%25%35%22%8%55%23〜290%10%30%40%20%80%（Heat 100以上で+20%）※Heat 100ごとに、Rare以下のウェイトを少し削ってEpic/Legendary側へシフトさせる補正を加える。1歩ごとの抽選と「悪魔的二択イベント」（8種）歩数抽選: 深度30（150歩）到達時は強制ボス戦。それ以外は 戦闘 30% / イベント 20%（前回イベントから2歩未満なら0%） / 静寂ログ 50%。UI原則: 選択肢ボタンに必ず [ HP -25% / Meta記憶(Epic↑) / Heat +25 ] のようにリスク・リターンを明記する。壊れたデバッグ端末: [A] HP25%消費 → Meta 確定Epic↑記憶＋Heat+25 ／ [B] MP30%回復＋少額En野良の破戒僧（幻影）: [A] キャッシュ内1つを無料即鑑定（50%で呪い付与） ／ [B] 無視血濡れの天秤（出張閻魔）: [A] キャッシュ記憶1つ捧げる → 無料帰還手形獲得 ／ [B] 立ち去る記憶の浸食泉: [A] HP・MP全回復＋今回の潜行中デメリット無効（代償：所持En-30%、一時MaxHP-15%） ／ [B] HP30%回復呪いの共鳴碑（呪い装備中出現UP）: [A] 呪い記憶1つの正ステータス恒久+20%＆自傷2倍 ／ [B] Heat -20未処理のガベージ領域: [A] 未鑑定記憶を3つ即時獲得＋深度+3相当の逃走不可強制戦闘 ／ [B] キャッシュ1つ破棄でMP全回復死体の懐: [A] パッシブ確定記憶を入手＋次戦敵強化（ATK/HP +20%） ／ [B] 手持ちEn少量獲得帰還の抜け道（深度15〜）: [A] 無料即時帰還（ただし保護枠以外のキャッシュを1つランダムロスト） ／ [B] 見送る（Heat +30）破戒僧の呪いメニュー分離剥離（Cost × 500 En）: hasCurse: true のまま強制的に装備から外し倉庫へ戻す（呪いビルド組み替え用）。浄化（Cost × 1,500 En）: 装備から外し、hasCurse = false, curseDamagePerTurn = 0 に書き換えて通常の記憶にする。5. 資産化・メタ演出・QoL仕様記憶の書庫（Archive）× 真相解放鑑定完了時にグローバル localStorage（remnants2_archive）へ templateId 単位で永続記録。マイルストーン達成で隠しログ（LOG_001〜LOG_006）と運用ボーナスを解放：15種: キャッシュ上限 +1 ／ 40種: 鑑定費 -15% ／ Meta10種: 売却額 +10% ／ 呪い10種: 剥離・浄化費 -20% ／ 100種: 保護枠（楔） +1 ／ 180種＋ボス撃破: 裏ルートフラグ解放。人格侵食（Erosion）UI改変装備中記憶の ToneTag（呪い記憶は Madness +1 加算）で最多タグを算出。2個=Lv1、3個=Lv2、4個以上=Lv3（同数優先順：Meta > Madness > Silence）。Lv2以上で I18nContext の辞書キーに _madness / _meta / _silence サフィックスを適用（未定義キーは通常キーへフォールバック）。可読性保護ルール: HP/MP数値・予測ダメージ・クリック判定領域は絶対に揺らさない・崩さない。設定画面で視覚エフェクトON/OFF切替を用意。現代的QoL（5点標準装備）一括鑑定: 所持Enで買える分だけ高レア気配順に自動鑑定し、[NEW][パッシブ][呪い] バッジ付き結果サマリーモーダルを表示。安全フィルタ付き一括売却: ロック済・未鑑定・パッシブ付・図鑑未登録をデフォルト除外。確認モーダル後に売却し、直近20件は買戻しリストへ残す。二重セーブ: 手動5スロットに加え、AUTOSAVE スロットを街帰還・取引・戦闘終了ごとに裏で自動保存。探索オート進行＆キーボード操作: [ 異変まで進む ] ボタン（150ms間隔で進行、戦闘・イベント・満杯・深度30で自動停止）。Space/Enter（進行・戦う・次へ）、1-4（選択肢）、Esc（モーダル閉）。インベントリフィルタタブ: [ 全表示 / パッシブ / 魔法 / 呪い / 未鑑定 ] の1行タブ切替。6. 1作目マスタデータ移行タスク（memoryMaster.json）1作目の src/data/memoryMaster.json（全256種）を流用するため、移行スクリプト（Node.js）を1本用意し、全エントリへ以下2フィールドを追加する。   templateId: カテゴリ略称＋3桁連番（例：phy_001〜phy_051, mag_001〜mag_052...）toneTag: originText / priestMemo の内容に応じて 'Dark' | 'Madness' | 'Meta' | 'Silence' を分類付与（キーワード自動仮分類＋手動微調整）。7. 段階的実装ロードマップ（Antigravity用フェーズ分割）全機能を一気に生成させると状態管理が破綻するため、必ずPhase 1から順に動作とVitestテストを確認してから次へ進むこと。Phase 1: コアエンジン＆MVP（最優先・まずは動く骨格）src/types/gameV2.ts の作成、memoryMaster.json への templateId / toneTag 付与スクリプト実行。純粋関数 src/engine/combatCalculatorV2.ts（4バケツ計算式＋初期パッシブ6種：CURSE_DMG_AMP, INVERT_NEGATIVES, EVADE_AUTO_CAST, GUARD_REFLECT, GUARD_NEXT_AMP, GLITCH_DEF_SWAP）と combatEngine.ts（予兆6種・耐えるコマンド）の実装。純粋関数 src/engine/exploreEngine.ts（脳内キャッシュ制・保護枠1・深度連動ドロップテーブル・帰還/業の取り立て/全滅処理）の実装。完了条件: 上記純粋関数のVitest単体テストが全件PASSし、ブラウザ上で「潜る→予兆を見て耐える/戦う→キャッシュへ拾う→帰還して倉庫定着」が1周動くこと。Phase 2: ビルド爆発＆探索の濃密化汎用パッシブ残り14種（計20種すべて）と共鳴5種の実装＋Vitestテスト追加。未帰還ブースト（abyssalHeat）、悪魔的二択イベント8種、キャッシュ満杯時入替モーダル、Return 魔法調整の実装。探索 [ 異変まで進む ] オート進行とキーボードショートカットの実装。完了条件: 呪い特化・背水反転・回避魔導・防御要塞の4ビルドすべてが戦闘テストで想定通り機能し、イベント込みで深度30まで通せること。Phase 3: 資産化・メタ演出・QoL完成記憶の書庫（MemoryArchive グローバル保存・図鑑UI・真相ログ6通・マイルストーン特典）の実装。人格侵食（Erosion 判定・辞書サフィックス解決・CSSクラス演出・設定ON/OFF）の実装。QoL実装：一括鑑定＋結果サマリー、ロック＆安全フィルタ付き一括売却（買戻し連携）、AUTOSAVE 二重セーブ、破戒僧の剥離/浄化分離、インベントリフィルタタブ。Phase 4: バランス仕上げ＆バイリンガル検証深度30ラスボス『失われた「俺」の影』のHPを 12,000〜15,000 帯で実プレイ調整、ドロップ『俺が失った記憶』への固有パッシブ調整。   日英 locales/ja.ts / locales/en.ts のキー漏れ自動チェックテストをVitestに追加し、プレースホルダ記法を {param} に完全統一。   