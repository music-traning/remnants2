import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const INPUT_PATH = path.join(ROOT, 'src', 'data', 'memoryMaster.json');
const OUTPUT_PATH = path.join(ROOT, 'src', 'data', 'memoryMasterV2.json');

const CATEGORY_PREFIX = {
  Physical: 'phy',
  Magic: 'mag',
  Defense: 'def',
  Healing: 'hea',
  Support: 'sup',
};

const META_RE =
  /バグ|エラー|デバッグ|グリッチ|プログラム|仕様書|管理者|計算式|演算|座標|観測者|欠損データ|セーブデータ|真理|次元|虚構|因果|時間軸|ループ|概念|数字が|書き換え|未定義|型不一致|メモリリーク|0除算|乱数|オーバーフロー|ポインタ|クラッシュ|PoC|NaN|例外処理|キャスト例外|ダウングレード|ロールバック|パッチ|未初期化|初期化されない|メモリアドレス|タイムアウト|警告文|バッファ|ゼロデイ|ガベージコレクション|テスト用|テクスチャ|バージョン|固定化|ゴミ箱|空間が裏返|\b(glitch|debug|protocol|dimension|simulation|algorithm|equation|observer|rewrite|paradox|causality|timeline|undefined|overflow|memory leak|type mismatch|division by zero|infinite loop|corrupted data|random seed|stack trace|null pointer|save data|patch|rollback|downgrade|buffer overrun|zero-day|garbage collection|texture|error log|timeout|dummy)\b/i;

const MADNESS_RE =
  /狂気|狂人|狂王|狂乱|狂武者|発狂|錯乱|嗤|狂っ|叫び|絶叫|殺戮|闘鬼|血槍|喰らう|噛み砕|抉り出|眼球を食|引き抜|首を斬|踊り狂|瘋癲|笑いながら|快感|肉を食え|皮膚を剥|耳を削ぎ|骨砕|肉だるま|lunatic|deranged|frenz|berserk|madness|maniac|insan|cackle|shriek|slaughter|devour|mutilat|cannibal/i;

const SILENCE_RE =
  /静寂|無音|沈黙|忘却|眠り|眠れ|灰|霧|孤独|凍傷|凍え|枯れ|儚|祈り|哀しみ|涙|空虚|虚無|穏やか|安らぎ|目を閉じ|息を止め|まばたき|silen|quiet|stillness|oblivion|asleep|slumber|\bash\b|\bfog\b|solitud|frozen|wither|fading|prayer|sorrow|tears|hollow|emptiness|whisper/i;

function classifyToneTag(entry) {
  const combined = [
    entry.itemName,
    entry.originText,
    entry.priestMemo,
    entry.itemNameEn,
    entry.originTextEn,
    entry.priestMemoEn,
  ].join(' ');

  if (META_RE.test(combined)) return 'Meta';
  if (MADNESS_RE.test(combined)) return 'Madness';
  if (SILENCE_RE.test(combined)) return 'Silence';
  return 'Dark';
}

function main() {
  const raw = fs.readFileSync(INPUT_PATH, 'utf8');
  const v1 = JSON.parse(raw);

  const v2 = {};
  const toneCounts = { Dark: 0, Madness: 0, Meta: 0, Silence: 0 };
  const seenIds = new Set();
  let total = 0;

  for (const [category, prefix] of Object.entries(CATEGORY_PREFIX)) {
    const list = v1[category];
    if (!Array.isArray(list)) {
      throw new Error(`Missing category array in memoryMaster.json: ${category}`);
    }

    v2[category] = list.map((entry, idx) => {
      const templateId = `${prefix}_${String(idx + 1).padStart(3, '0')}`;
      if (seenIds.has(templateId)) {
        throw new Error(`Duplicate templateId detected: ${templateId}`);
      }
      seenIds.add(templateId);

      const toneTag = classifyToneTag(entry);
      toneCounts[toneTag] += 1;
      total += 1;

      return {
        templateId,
        toneTag,
        ...entry,
      };
    });
  }

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(v2, null, 2) + '\n', 'utf8');

  console.log(`Generated ${OUTPUT_PATH}`);
  console.log(`Total entries: ${total}`);
  console.log('ToneTag distribution:', toneCounts);
}

main();
