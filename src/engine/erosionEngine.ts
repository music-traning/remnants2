import type {
  ErosionState,
  ErosionType,
  FlavorText,
  MemoryItemV2,
} from '../types/gameV2';
import { getUnsealedMemories } from './combatCalculatorV2';

/**
 * 装備中記憶の ToneTag（呪い記憶は Madness +1 加算）で人格侵食を算出する。
 * - 2個 = Lv1, 3個 = Lv2, 4個以上 = Lv3
 * - 同数優先順: Meta > Madness > Silence
 * - 封印中記憶は除外
 */
export function calculateErosionState(
  installedMemories: readonly MemoryItemV2[],
  currentTurn = 0,
): ErosionState {
  const unsealed = getUnsealedMemories(installedMemories, currentTurn);
  const counts = {
    Madness: 0,
    Meta: 0,
    Silence: 0,
  };

  for (const mem of unsealed) {
    if (mem.toneTag === 'Meta') counts.Meta += 1;
    else if (mem.toneTag === 'Madness') counts.Madness += 1;
    else if (mem.toneTag === 'Silence') counts.Silence += 1;

    if (mem.hasCurse) {
      counts.Madness += 1;
    }
  }

  // 同数優先順: Meta > Madness > Silence
  const candidates: Array<{ type: Exclude<ErosionType, 'NONE'>; count: number }> = [
    { type: 'META', count: counts.Meta },
    { type: 'MADNESS', count: counts.Madness },
    { type: 'SILENCE', count: counts.Silence },
  ];

  let best = candidates[0]!;
  for (const c of candidates) {
    if (c.count > best.count) {
      best = c;
    }
  }

  if (best.count < 2) {
    return { type: 'NONE', level: 0, counts };
  }

  const level: 1 | 2 | 3 =
    best.count >= 4 ? 3 : best.count === 3 ? 2 : 1;

  return {
    type: best.type,
    level,
    counts,
  };
}

/**
 * 人格侵食 Lv2 以上で辞書キーへ `_madness` / `_meta` / `_silence` サフィックスを適用し、
 * 未定義キーは通常キーへフォールバックする。プレースホルダは `{param}` 記法で展開する。
 */
export function resolveLocalizedText(
  dictionary: Readonly<Record<string, string>>,
  key: string,
  params?: Readonly<Record<string, string | number>>,
  erosion?: ErosionState,
): string {
  let template: string | undefined;

  if (erosion && erosion.level >= 2 && erosion.type !== 'NONE') {
    const suffix = erosion.type.toLowerCase();
    const erodedKey = `${key}_${suffix}`;
    if (erodedKey in dictionary) {
      template = dictionary[erodedKey];
    }
  }

  if (template === undefined) {
    template = dictionary[key] ?? key;
  }

  if (!params) return template;

  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, paramName: string) => {
    const val = params[paramName];
    return val !== undefined ? String(val) : match;
  });
}

/**
 * 言語設定に応じて memoryMasterV2 由来のフレーバーテキストを切り替える。
 */
export function getLocalizedMemoryFlavor(
  flavor: FlavorText,
  language: 'ja' | 'en',
): { itemName: string; originText: string; priestMemo: string } {
  if (language === 'en') {
    return {
      itemName: flavor.itemNameEn,
      originText: flavor.originTextEn,
      priestMemo: flavor.priestMemoEn,
    };
  }
  return {
    itemName: flavor.itemName,
    originText: flavor.originText,
    priestMemo: flavor.priestMemo,
  };
}

/**
 * 人格侵食 Lv2〜3 用の視覚演出クラス名を返す（設定OFF時は空文字）。
 */
export function getErosionCssClass(
  erosion: ErosionState,
  erosionUiEffectsEnabled: boolean,
): string {
  if (!erosionUiEffectsEnabled || erosion.level < 2 || erosion.type === 'NONE') {
    return '';
  }
  return `erosion-${erosion.type.toLowerCase()}-lv${erosion.level}`;
}
