import { useState } from 'react';
import { useI18n } from '../contexts/I18nContext';
import { getActiveResonances } from '../engine/combatCalculatorV2';
import {
  RARITY_ORDER,
  getAvailableCheckpoints,
  getUnidentifiedAuraKey,
} from '../engine/exploreEngine';
import type { SaveSlotSummary } from '../engine/saveEngine';
import {
  INN_BASE_COST,
  filterInventory,
  getBulkSellCandidates,
  getCapacityTrainingCost,
  getFinalSlotUnlockCost,
  getIdentifyCost,
  getInventoryExpansionCost,
  getPurifyCost,
  getSellPrice,
  getStripCost,
  type BulkIdentifyResultItem,
  type BulkSellFilter,
} from '../engine/townEngine';
import type {
  ArchiveBonuses,
  BuybackEntry,
  GameSettings,
  InventoryFilterTab,
  LocalizedMessage,
  MemoryArchive,
  MemoryItemV2,
  MemoryMasterV2,
  PlayerV2,
  Rarity,
  ResonanceId,
  TownFacilityTab,
} from '../types/gameV2';
import { formatStatModifiersText } from '../utils/formatters';
import { audioV2 } from '../utils/audioV2';
import { ArchiveView } from './ArchiveView';
import { SystemView } from './SystemView';

interface TownViewProps {
  player: PlayerV2;
  archive: MemoryArchive;
  archiveBonuses: ArchiveBonuses;
  master: MemoryMasterV2;
  buybackList: BuybackEntry[];
  settings: GameSettings;
  saveSummaries: SaveSlotSummary[];
  notice: LocalizedMessage | null;
  bulkIdentifySummary: {
    items: BulkIdentifyResultItem[];
    totalCost: number;
  } | null;
  onCloseBulkIdentifySummary: () => void;
  onStartDive: (startDepth: number) => void;
  onRestAtInn: () => void;
  onDepositEn: (amount: number) => void;
  onWithdrawEn: (amount: number) => void;
  onIdentify: (memoryId: string) => void;
  onBulkIdentify: () => void;
  onStripCurse: (memoryId: string) => void;
  onPurifyCurse: (memoryId: string) => void;
  onEquip: (memoryId: string) => void;
  onUnequip: (memoryId: string) => void;
  onToggleLock: (memoryId: string) => void;
  onSell: (memoryId: string) => void;
  onBulkSell: (filter: BulkSellFilter) => void;
  onBuyback: (memoryId: string) => void;
  onExpandInventory: () => void;
  onTrainCapacity: () => void;
  onUnlockFinalSlot: () => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onSaveManual: (slot: number) => void;
  onLoadSlot: (slotId: 'AUTOSAVE' | number) => void;
  onDeleteSlot: (slotId: 'AUTOSAVE' | number) => void;
}

const FACILITY_TABS: readonly TownFacilityTab[] = [
  'HUB',
  'PRIEST',
  'ENMA',
  'WAREHOUSE',
  'INN',
  'ARCHIVE',
  'SYSTEM',
];

const INVENTORY_FILTER_TABS: readonly InventoryFilterTab[] = [
  'ALL',
  'PASSIVE',
  'SPELL',
  'CURSE',
  'UNIDENTIFIED',
];

export function TownView({
  player,
  archive,
  archiveBonuses,
  master,
  buybackList,
  settings,
  saveSummaries,
  notice,
  bulkIdentifySummary,
  onCloseBulkIdentifySummary,
  onStartDive,
  onRestAtInn,
  onDepositEn,
  onWithdrawEn,
  onIdentify,
  onBulkIdentify,
  onStripCurse,
  onPurifyCurse,
  onEquip,
  onUnequip,
  onToggleLock,
  onSell,
  onBulkSell,
  onBuyback,
  onExpandInventory,
  onTrainCapacity,
  onUnlockFinalSlot,
  onUpdateSettings,
  onSaveManual,
  onLoadSlot,
  onDeleteSlot,
}: TownViewProps) {
  const { t, tMsg, getMemoryText } = useI18n();
  const [facility, setFacility] = useState<TownFacilityTab>('HUB');
  const [selectedCheckpoint, setSelectedCheckpoint] = useState<number>(0);
  const [inventoryTab, setInventoryTab] = useState<InventoryFilterTab>('ALL');
  const [excludeUnarchived, setExcludeUnarchived] = useState<boolean>(true);
  const [showBulkSellConfirm, setShowBulkSellConfirm] = useState<boolean>(false);

  const checkpoints = getAvailableCheckpoints(player.maxReachedDepth);
  const effectiveStartDepth = checkpoints.includes(selectedCheckpoint)
    ? selectedCheckpoint
    : 0;
  const activeResonances: ResonanceId[] = getActiveResonances(
    player.installedMemories,
    0,
  );

  const innCostText =
    player.currentEn >= INN_BASE_COST
      ? t('inn.paidCost', { cost: INN_BASE_COST })
      : t('inn.freeRescue');

  const unidentifiedInventory = player.inventory.filter((m) => !m.isIdentified);
  const cursedEquipped = player.installedMemories.filter((m) => m.hasCurse);
  const cursedInventory = player.inventory.filter(
    (m) => m.isIdentified && m.hasCurse,
  );

  const bulkFilter: BulkSellFilter = {
    excludePassive: settings.bulkSellExcludePassive,
    excludeUnarchived,
    maxRarity: settings.bulkSellMaxRarity,
  };
  const bulkSellCandidates = getBulkSellCandidates(
    player.inventory,
    archive,
    bulkFilter,
  );
  const bulkSellTotalEn = bulkSellCandidates.reduce(
    (sum, m) => sum + getSellPrice(m, archiveBonuses.sellBonusRate),
    0,
  );

  const filteredWarehouse = filterInventory(player.inventory, inventoryTab);
  const isWarehouseOverflow = player.inventory.length > player.maxInventorySize;
  const invExpandCost = getInventoryExpansionCost(player.maxInventorySize);
  const trainedCap = player.trainedCapacity ?? 0;
  const trainedSlots = player.trainedSlots ?? 0;
  const naturalCap = 10 + Math.min(10, Math.floor(Math.max(1, player.level) / 2));
  const naturalSlots = 3 + Math.min(2, Math.floor(Math.max(1, player.level) / 5));
  const capTrainCost = getCapacityTrainingCost(trainedCap);
  const slotUnlockCost = getFinalSlotUnlockCost(trainedSlots);

  const renderMemoryDetails = (m: MemoryItemV2) => {
    if (!m.isIdentified) {
      const aura = t(getUnidentifiedAuraKey(m.rarity));
      return (
        <>
          <div>
            <span className="badge badge-warn">{t('common.unidentified')}</span>
            <strong>{aura}</strong>
            <span className="muted"> ({t('common.cost', { cost: m.cost })})</span>
            {m.isLocked && (
              <span className="badge badge-spell" style={{ marginLeft: 4 }}>
                {t('common.locked')}
              </span>
            )}
          </div>
        </>
      );
    }

    const flavor = getMemoryText(m.flavorText);
    const passiveName = m.passive ? t(`passive.${m.passive.id}.name`) : null;
    const passiveDesc = m.passive ? t(`passive.${m.passive.id}.desc`) : null;
    const spellName = m.attachedSpell ? t(m.attachedSpell.nameKey) : null;

    return (
      <>
        <div>
          <strong>{flavor.itemName}</strong>{' '}
          <span className="muted">
            [{t(`category.${m.category}`)} / {m.rarity} /{' '}
            {t('common.cost', { cost: m.cost })} / {m.toneTag}]
          </span>
          {m.isLocked && (
            <span className="badge badge-spell" style={{ marginLeft: 4 }}>
              {t('common.locked')}
            </span>
          )}
        </div>
        <div>{formatStatModifiersText(m.statModifiers, t)}</div>
        <div>
          {m.hasCurse && (
            <span className="badge badge-curse">
              {t('common.curseBadge', { damage: m.curseDamagePerTurn })}
            </span>
          )}
          {passiveName && passiveDesc && (
            <span className="badge badge-passive">
              {t('common.passiveBadge', {
                name: passiveName,
                desc: passiveDesc,
              })}
            </span>
          )}
          {m.attachedSpell && spellName && (
            <span className="badge badge-spell">
              {t('common.spellBadge', {
                name: spellName,
                mp: m.attachedSpell.mpCost,
              })}
            </span>
          )}
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          {flavor.priestMemo}
        </div>
      </>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* 施設ナビゲーション（1作目準拠） */}
      <nav className="retro-box">
        <div className="facility-nav">
          {FACILITY_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              className={`btn-sm ${facility === tab ? 'btn-active' : ''}`}
              onClick={() => {
                audioV2.playSe('click');
                setFacility(tab);
              }}
            >
              {t(`town.facility.${tab}`)}
              {tab === 'PRIEST' && unidentifiedInventory.length > 0
                ? ` (${unidentifiedInventory.length})`
                : ''}
            </button>
          ))}
        </div>
      </nav>

      {notice && (
        <div className="retro-box text-warn">
          <strong>{t('common.report')}</strong> {tMsg(notice)}
        </div>
      )}

      {isWarehouseOverflow && (
        <div
          className="retro-box text-danger"
          style={{ borderColor: '#ff5555' }}
        >
          <strong>!</strong>{' '}
          {t('warehouse.overflowWarning', {
            count: player.inventory.length,
            max: player.maxInventorySize,
          })}
        </div>
      )}

      {/* 広場・出発 */}
      {facility === 'HUB' && (
        <section className="retro-box">
          <div className="retro-box-title">
            <span>{t('town.facility.HUB')}</span>
            <span className="muted">
              {t('town.statsSummary', {
                dives: player.totalDives,
                depth: player.maxReachedDepth,
              })}
            </span>
          </div>
          <p style={{ margin: '4px 0 10px' }}>{t('town.welcome')}</p>

          <div className="row" style={{ marginBottom: 10 }}>
            <span className="muted">{t('town.checkpointLabel')}</span>
            {checkpoints.map((cp) => (
              <button
                key={cp}
                type="button"
                className={`btn-sm ${effectiveStartDepth === cp ? 'btn-active' : ''}`}
                onClick={() => {
                  audioV2.playSe('click');
                  setSelectedCheckpoint(cp);
                }}
              >
                {t('town.checkpointBtn', { depth: cp })}
              </button>
            ))}
          </div>

          <div className="row">
            <button
              type="button"
              className="btn-primary"
              onClick={() => onStartDive(effectiveStartDepth)}
            >
              {t('town.diveBtn', { depth: effectiveStartDepth })}
            </button>
            <button type="button" onClick={onRestAtInn}>
              {t('inn.restBtn', { cost: innCostText })}
            </button>
          </div>

          <div className="resonance-bar">
            <span className="muted">{t('resonance.title')}:</span>
            {activeResonances.length === 0 ? (
              <span className="muted">{t('common.none')}</span>
            ) : (
              activeResonances.map((resId) => (
                <span key={resId} className="badge badge-resonance">
                  【{t(`resonance.${resId}.name`)}】
                  {t(`resonance.${resId}.desc`)}
                </span>
              ))
            )}
          </div>
        </section>
      )}

      {/* 破戒僧の庵 */}
      {facility === 'PRIEST' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="retro-box">
            <div className="retro-box-title">
              <span>{t('priest.title')}</span>
              {(archiveBonuses.identifyDiscountRate > 0 ||
                archiveBonuses.curseServiceDiscountRate > 0) && (
                <span className="badge badge-passive">
                  {t('priest.discountNote', {
                    idPct: Math.round(archiveBonuses.identifyDiscountRate * 100),
                    cursePct: Math.round(
                      archiveBonuses.curseServiceDiscountRate * 100,
                    ),
                  })}
                </span>
              )}
            </div>
            <p style={{ margin: '4px 0 10px' }}>{t('priest.greeting')}</p>
            <button
              type="button"
              className="btn-warn"
              disabled={unidentifiedInventory.length === 0}
              onClick={onBulkIdentify}
            >
              {t('priest.bulkIdentifyBtn', {
                count: unidentifiedInventory.length,
              })}
            </button>
          </section>

          {/* 肉体改造（脳容量拡張・最終スロット解放） */}
          <section className="retro-box">
            <div className="retro-box-title">
              <span>{t('priest.bodyModTitle')}</span>
            </div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
              {t('priest.bodyModDesc')}
            </div>
            <div className="grid-2">
              <div className="memory-card">
                <div style={{ fontSize: 12 }}>
                  {t('priest.capDetail', {
                    total: player.totalCapacity,
                    natural: naturalCap,
                    trained: trainedCap,
                  })}
                </div>
                <div className="row" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-sm btn-primary"
                    disabled={capTrainCost === null}
                    onClick={onTrainCapacity}
                  >
                    {capTrainCost === null
                      ? t('priest.capMaxed')
                      : t('priest.capBtn', {
                          cost: capTrainCost.toLocaleString(),
                        })}
                  </button>
                </div>
              </div>

              <div className="memory-card">
                <div style={{ fontSize: 12 }}>
                  {t('priest.slotDetail', {
                    slots: player.maxSlots,
                    natural: naturalSlots,
                    trained: trainedSlots,
                  })}
                </div>
                <div className="row" style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-sm btn-warn"
                    disabled={slotUnlockCost === null}
                    onClick={onUnlockFinalSlot}
                  >
                    {slotUnlockCost === null
                      ? t('priest.slotMaxed')
                      : t('priest.slotBtn', {
                          cost: slotUnlockCost.toLocaleString(),
                        })}
                  </button>
                </div>
              </div>
            </div>
          </section>

          <div className="grid-2">
            <section className="retro-box">
              <div className="retro-box-title">
                <span>
                  {t('priest.unidentifiedSection')} ({unidentifiedInventory.length})
                </span>
              </div>
              {unidentifiedInventory.length === 0 ? (
                <div className="muted">{t('priest.noUnidentified')}</div>
              ) : (
                <div className="memory-list">
                  {unidentifiedInventory.map((m) => {
                    const cost = getIdentifyCost(
                      m,
                      archiveBonuses.identifyDiscountRate,
                    );
                    return (
                      <div key={m.id} className="memory-card">
                        {renderMemoryDetails(m)}
                        <div className="row" style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn-sm btn-warn"
                            disabled={player.currentEn < cost}
                            onClick={() => onIdentify(m.id)}
                          >
                            {t('priest.singleIdentifyBtn', { cost })}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="retro-box">
              <div className="retro-box-title">
                <span>{t('priest.curseSection')}</span>
              </div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
                {t('priest.curseExplain')}
              </div>
              {cursedEquipped.length === 0 && cursedInventory.length === 0 ? (
                <div className="muted">{t('priest.noCursed')}</div>
              ) : (
                <div className="memory-list">
                  {cursedEquipped.map((m) => {
                    const stripCost = getStripCost(
                      m,
                      archiveBonuses.curseServiceDiscountRate,
                    );
                    const purifyCost = getPurifyCost(
                      m,
                      archiveBonuses.curseServiceDiscountRate,
                    );
                    return (
                      <div key={m.id} className="memory-card is-cursed">
                        <div>
                          <span className="badge badge-warn">
                            {t('priest.equippedTag')}
                          </span>
                        </div>
                        {renderMemoryDetails(m)}
                        <div className="row" style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn-sm btn-warn"
                            disabled={player.currentEn < stripCost}
                            onClick={() => onStripCurse(m.id)}
                          >
                            {t('priest.stripBtn', { cost: stripCost })}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-primary"
                            disabled={player.currentEn < purifyCost}
                            onClick={() => onPurifyCurse(m.id)}
                          >
                            {t('priest.purifyBtn', { cost: purifyCost })}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {cursedInventory.map((m) => {
                    const purifyCost = getPurifyCost(
                      m,
                      archiveBonuses.curseServiceDiscountRate,
                    );
                    return (
                      <div key={m.id} className="memory-card is-cursed">
                        <div>
                          <span className="badge">{t('priest.warehouseTag')}</span>
                        </div>
                        {renderMemoryDetails(m)}
                        <div className="row" style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn-sm btn-primary"
                            disabled={player.currentEn < purifyCost}
                            onClick={() => onPurifyCurse(m.id)}
                          >
                            {t('priest.purifyBtn', { cost: purifyCost })}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 閻魔の計量所 */}
      {facility === 'ENMA' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="retro-box">
            <div className="retro-box-title">
              <span>{t('enma.title')}</span>
              {archiveBonuses.sellBonusRate > 0 && (
                <span className="badge badge-passive">
                  {t('enma.sellBonusNote', {
                    pct: Math.round(archiveBonuses.sellBonusRate * 100),
                  })}
                </span>
              )}
            </div>

            {/* 倉庫En銀行 */}
            <div style={{ marginBottom: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                {t('enma.enBankTitle')}
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn-sm"
                  disabled={player.currentEn <= 0}
                  onClick={() => onDepositEn(100)}
                >
                  {t('enma.deposit100')}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  disabled={player.currentEn <= 0}
                  onClick={() => onDepositEn(player.currentEn)}
                >
                  {t('enma.depositAll')}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  disabled={player.stashedEn <= 0}
                  onClick={() => onWithdrawEn(100)}
                >
                  {t('enma.withdraw100')}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  disabled={player.stashedEn <= 0}
                  onClick={() => onWithdrawEn(player.stashedEn)}
                >
                  {t('enma.withdrawAll')}
                </button>
              </div>
            </div>

            {/* 倉庫拡張（30→50） */}
            <div
              style={{
                borderTop: '1px solid #444',
                paddingTop: 10,
                marginBottom: 10,
              }}
            >
              <div className="row-between">
                <div>
                  <div style={{ fontWeight: 'bold' }}>
                    {t('enma.expandTitle')}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {t('enma.expandStatus', {
                      current: player.maxInventorySize,
                      used: player.inventory.length,
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={invExpandCost === null}
                  onClick={onExpandInventory}
                >
                  {invExpandCost === null
                    ? t('enma.expandMaxed')
                    : t('enma.expandBtn', {
                        cost: invExpandCost.toLocaleString(),
                      })}
                </button>
              </div>
            </div>

            {/* 安全フィルタ付き一括売却 */}
            <div style={{ borderTop: '1px solid #444', paddingTop: 10 }}>
              <div style={{ fontWeight: 'bold', marginBottom: 4 }}>
                {t('enma.bulkSellTitle')}
              </div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                {t('enma.bulkSellRules')}
              </div>
              <div className="row" style={{ marginBottom: 8 }}>
                <label className="row" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={settings.bulkSellExcludePassive}
                    onChange={(e) =>
                      onUpdateSettings({
                        bulkSellExcludePassive: e.target.checked,
                      })
                    }
                  />
                  <span>{t('enma.excludePassive')}</span>
                </label>
                <label className="row" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    checked={excludeUnarchived}
                    onChange={(e) => setExcludeUnarchived(e.target.checked)}
                  />
                  <span>{t('enma.excludeUnarchived')}</span>
                </label>
                <label className="row" style={{ gap: 4 }}>
                  <span>{t('enma.maxRarity')}</span>
                  <select
                    value={settings.bulkSellMaxRarity}
                    onChange={(e) =>
                      onUpdateSettings({
                        bulkSellMaxRarity: e.target.value as Rarity,
                      })
                    }
                  >
                    {RARITY_ORDER.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <button
                type="button"
                className="btn-danger"
                disabled={bulkSellCandidates.length === 0}
                onClick={() => {
                  audioV2.playSe('click');
                  setShowBulkSellConfirm(true);
                }}
              >
                {t('enma.bulkSellBtn', {
                  count: bulkSellCandidates.length,
                  total: bulkSellTotalEn,
                })}
              </button>
            </div>
          </section>

          <div className="grid-2">
            {/* 単体売却 */}
            <section className="retro-box">
              <div className="retro-box-title">
                <span>
                  {t('enma.singleSellTitle')} ({player.inventory.length})
                </span>
              </div>
              {player.inventory.length === 0 ? (
                <div className="muted">{t('warehouse.noInventory')}</div>
              ) : (
                <div className="memory-list">
                  {player.inventory.map((m) => {
                    const price = getSellPrice(m, archiveBonuses.sellBonusRate);
                    return (
                      <div key={m.id} className="memory-card">
                        {renderMemoryDetails(m)}
                        <div className="row" style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => onToggleLock(m.id)}
                          >
                            {m.isLocked ? t('common.unlock') : t('common.lock')}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={m.isLocked}
                            onClick={() => onSell(m.id)}
                          >
                            {t('enma.singleSellBtn', { price })}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 買戻しリスト */}
            <section className="retro-box">
              <div className="retro-box-title">
                <span>{t('enma.buybackTitle', { count: buybackList.length })}</span>
              </div>
              {buybackList.length === 0 ? (
                <div className="muted">{t('enma.buybackEmpty')}</div>
              ) : (
                <div className="memory-list">
                  {buybackList.map((entry) => (
                    <div key={`${entry.memory.id}-${entry.soldAt}`} className="memory-card">
                      {renderMemoryDetails(entry.memory)}
                      <div className="row" style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="btn-sm btn-primary"
                          disabled={player.currentEn < entry.sellPrice}
                          onClick={() => onBuyback(entry.memory.id)}
                        >
                          {t('enma.buybackBtn', { price: entry.sellPrice })}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* 倉庫・記憶装填 */}
      {facility === 'WAREHOUSE' && (
        <div className="grid-2">
          <section className="retro-box">
            <div className="retro-box-title">
              <span>
                {t('warehouse.equippedTitle', {
                  count: player.installedMemories.length,
                  max: player.maxSlots,
                })}
              </span>
            </div>
            <div className="resonance-bar" style={{ marginTop: 0, paddingTop: 0, borderTop: 'none', marginBottom: 8 }}>
              <span className="muted">{t('resonance.title')}:</span>
              {activeResonances.length === 0 ? (
                <span className="muted">{t('common.none')}</span>
              ) : (
                activeResonances.map((resId) => (
                  <span key={resId} className="badge badge-resonance">
                    【{t(`resonance.${resId}.name`)}】
                  </span>
                ))
              )}
            </div>
            {player.installedMemories.length === 0 ? (
              <div className="muted">{t('warehouse.noEquipped')}</div>
            ) : (
              <div className="memory-list">
                {player.installedMemories.map((m) => (
                  <div
                    key={m.id}
                    className={`memory-card ${m.hasCurse ? 'is-cursed' : ''}`}
                  >
                    {renderMemoryDetails(m)}
                    <div className="row" style={{ marginTop: 4 }}>
                      {m.hasCurse ? (
                        <button
                          type="button"
                          className="btn-sm btn-warn"
                          onClick={() => {
                            audioV2.playSe('click');
                            setFacility('PRIEST');
                          }}
                        >
                          {t('warehouse.cursedUnequipHint')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => onUnequip(m.id)}
                        >
                          {t('warehouse.unequipBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="retro-box">
            <div className="retro-box-title">
              <span>
                {t('warehouse.inventoryTitle', {
                  count: player.inventory.length,
                  max: player.maxInventorySize,
                })}
              </span>
            </div>

            {/* 1行インベントリフィルタタブ */}
            <div className="filter-tab-bar">
              {INVENTORY_FILTER_TABS.map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`btn-sm ${inventoryTab === tab ? 'btn-active' : ''}`}
                  onClick={() => {
                    audioV2.playSe('click');
                    setInventoryTab(tab);
                  }}
                >
                  {t(`warehouse.filter.${tab}`)}
                </button>
              ))}
            </div>

            {filteredWarehouse.length === 0 ? (
              <div className="muted">{t('warehouse.noInventory')}</div>
            ) : (
              <div className="memory-list">
                {filteredWarehouse.map((m) => (
                  <div
                    key={m.id}
                    className={`memory-card ${m.isIdentified && m.hasCurse ? 'is-cursed' : ''}`}
                  >
                    {renderMemoryDetails(m)}
                    <div className="row" style={{ marginTop: 4 }}>
                      {m.isIdentified ? (
                        <button
                          type="button"
                          className="btn-sm btn-primary"
                          onClick={() => onEquip(m.id)}
                        >
                          {t('warehouse.equipBtn')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-sm btn-warn"
                          onClick={() => {
                            audioV2.playSe('click');
                            setFacility('PRIEST');
                          }}
                        >
                          {t('town.facility.PRIEST')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => onToggleLock(m.id)}
                      >
                        {m.isLocked ? t('common.unlock') : t('common.lock')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* 宿屋 */}
      {facility === 'INN' && (
        <section className="retro-box">
          <div className="retro-box-title">
            <span>{t('inn.title')}</span>
          </div>
          <p style={{ margin: '4px 0 10px' }}>{t('inn.desc')}</p>
          <button type="button" className="btn-primary" onClick={onRestAtInn}>
            {t('inn.restBtn', { cost: innCostText })}
          </button>
        </section>
      )}

      {/* 記憶の書庫 */}
      {facility === 'ARCHIVE' && (
        <ArchiveView archive={archive} master={master} />
      )}

      {/* システム・二重セーブ */}
      {facility === 'SYSTEM' && (
        <SystemView
          settings={settings}
          saveSummaries={saveSummaries}
          onUpdateSettings={onUpdateSettings}
          onSaveManual={onSaveManual}
          onLoadSlot={onLoadSlot}
          onDeleteSlot={onDeleteSlot}
        />
      )}

      {/* 一括鑑定 結果サマリーモーダル */}
      {bulkIdentifySummary && (
        <div className="modal-backdrop">
          <div className="modal-window">
            <div className="retro-box-title">
              <span className="text-warn">
                {t('priest.bulkModalTitle', {
                  count: bulkIdentifySummary.items.length,
                  cost: bulkIdentifySummary.totalCost,
                })}
              </span>
            </div>
            {bulkIdentifySummary.items.length === 0 ? (
              <div className="muted">{t('priest.bulkModalNone')}</div>
            ) : (
              <div className="memory-list">
                {bulkIdentifySummary.items.map((item) => {
                  const flavor = getMemoryText(item.memory.flavorText);
                  return (
                    <div key={item.memory.id} className="memory-card">
                      <div>
                        {item.isNew && (
                          <span className="badge badge-spell">
                            {t('common.new')}
                          </span>
                        )}
                        {item.hasPassive && (
                          <span className="badge badge-passive">
                            {t('warehouse.filter.PASSIVE')}
                          </span>
                        )}
                        {item.hasCurse && (
                          <span className="badge badge-curse">
                            {t('warehouse.filter.CURSE')}
                          </span>
                        )}
                        <strong>{flavor.itemName}</strong>{' '}
                        <span className="muted">
                          ({item.memory.rarity} / -{item.cost} En)
                        </span>
                      </div>
                      <div style={{ fontSize: 12 }}>
                        {formatStatModifiersText(item.memory.statModifiers, t)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-primary"
                onClick={onCloseBulkIdentifySummary}
              >
                {t('common.close')} [Esc]
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 一括売却 確認モーダル */}
      {showBulkSellConfirm && (
        <div className="modal-backdrop">
          <div className="modal-window">
            <div className="retro-box-title">
              <span className="text-danger">{t('enma.bulkConfirmTitle')}</span>
            </div>
            <div>
              {t('enma.bulkConfirmBody', {
                count: bulkSellCandidates.length,
                total: bulkSellTotalEn,
              })}
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  audioV2.playSe('cancel');
                  setShowBulkSellConfirm(false);
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => {
                  setShowBulkSellConfirm(false);
                  onBulkSell(bulkFilter);
                }}
              >
                {t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
