import type { User } from 'firebase/auth';
import { Check, Loader2, Scissors, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import { adjustFabricMeters, formatFabricLength, roundFabricMeters } from '../services/fabrics';
import {
  INVENTORY_COLOR_PRESETS,
  INVENTORY_PART_PRESETS,
  INVENTORY_PATCHWORK_PRESETS,
  INVENTORY_SIZE_AGE_PRESETS,
  adjustInventoryQuantity,
  createInventoryBatch,
  getCombinedInventorySizeLabel,
  getEffectiveInventoryPart,
} from '../services/inventory';
import type { FabricItem, InventoryItem, Order, StoreSettings } from '../types/order';
import { mergePresetAndLearnedOptions } from '../utils/payment';

interface StitchFromFabricModalProps {
  open: boolean;
  fabrics: FabricItem[];
  initialFabric?: FabricItem | null;
  inventory: InventoryItem[];
  orders?: Order[];
  settings: StoreSettings;
  user: User;
  onClose: () => void;
  onSuccess?: (summaryMsg: string) => void;
}

export function StitchFromFabricModal({
  open,
  fabrics,
  initialFabric,
  inventory,
  settings,
  user,
  onClose,
  onSuccess,
}: StitchFromFabricModalProps) {
  const [selectedFabricId, setSelectedFabricId] = useState('');
  const [metersUsedInput, setMetersUsedInput] = useState('');
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>('existing');

  // Existing inventory target
  const [selectedInventoryId, setSelectedInventoryId] = useState('');
  const [addQtyInput, setAddQtyInput] = useState('1');

  // New piece target
  const [part, setPart] = useState('');
  const [pieceName, setPieceName] = useState('');
  const [patchwork, setPatchwork] = useState('');
  const [color, setColor] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [lowStockThreshold, setLowStockThreshold] = useState('3');
  const [notes, setNotes] = useState('');
  const [selectedSizes, setSelectedSizes] = useState<Record<string, string>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedFabric = useMemo(
    () => fabrics.find((f) => f.id === selectedFabricId) ?? null,
    [fabrics, selectedFabricId]
  );

  const partOptions = useMemo(() => {
    const learned = inventory.map((i) => getEffectiveInventoryPart(i)).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_PART_PRESETS, learned);
  }, [inventory]);

  const patchworkOptions = useMemo(() => {
    const learned = inventory.map((i) => i.patchwork).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_PATCHWORK_PRESETS, learned);
  }, [inventory]);

  const colorOptions = useMemo(() => {
    const learned = inventory.map((i) => i.color).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_COLOR_PRESETS, learned).slice(0, 12);
  }, [inventory]);

  useEffect(() => {
    if (!open) return;
    const seedFab = initialFabric ?? fabrics[0] ?? null;
    setSelectedFabricId(seedFab?.id ?? '');
    setMetersUsedInput('');
    setTargetMode(inventory.length > 0 ? 'existing' : 'new');
    setSelectedInventoryId(inventory[0]?.id ?? '');
    setAddQtyInput('1');
    setPart('');
    setPieceName('');
    setPatchwork('');
    setColor(seedFab?.color ?? '');
    setUnitPrice('');
    setLowStockThreshold('3');
    setNotes('');
    setSelectedSizes({});
    setError(null);
  }, [open, initialFabric, fabrics, inventory]);

  if (!open) return null;

  function toggleSizeChip(sz: string) {
    setSelectedSizes((prev) => {
      const next = { ...prev };
      if (sz in next) {
        delete next[sz];
      } else {
        next[sz] = '1';
      }
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!selectedFabric) {
      setError('Please select a fabric roll.');
      return;
    }

    const metersRaw = metersUsedInput.trim();
    const metersUsed = metersRaw === '' ? 0 : roundFabricMeters(Number(metersRaw));
    if (metersRaw !== '' && (!Number.isFinite(Number(metersRaw)) || Number(metersRaw) < 0)) {
      setError('Enter a valid fabric length to deduct (or leave blank to keep fabric unchanged).');
      return;
    }
    if (metersUsed > selectedFabric.meters) {
      setError(
        `Only ${formatFabricLength(selectedFabric.meters, selectedFabric.unit)} available in ${selectedFabric.fabricName}.`
      );
      return;
    }

    setSubmitting(true);
    try {
      let pieceSummary = '';

      if (targetMode === 'existing') {
        const targetItem = inventory.find((i) => i.id === selectedInventoryId);
        if (!targetItem) {
          setError('Please select an existing piece in inventory.');
          setSubmitting(false);
          return;
        }
        const addQty = Math.floor(Number(addQtyInput.trim()));
        if (!Number.isFinite(addQty) || addQty < 1 || addQty > 100000) {
          setError('Enter a valid quantity of at least 1 piece to add.');
          setSubmitting(false);
          return;
        }
        const nextQty = targetItem.quantity + addQty;
        await adjustInventoryQuantity(targetItem.id, nextQty);
        pieceSummary = `Added +${addQty} ${targetItem.pieceName}`;
      } else {
        const trimmedName = pieceName.trim() || [color.trim(), part.trim()].filter(Boolean).join(' ');
        if (!trimmedName) {
          setError('Enter a piece name or pick a part and color.');
          setSubmitting(false);
          return;
        }
        const rows = Object.entries(selectedSizes)
          .map(([size, rawQty]) => ({
            size,
            quantity: Math.max(0, Math.floor(Number(rawQty.trim() || '0'))),
          }))
          .filter((r) => r.quantity > 0);

        if (rows.length === 0) {
          setError('Select at least one Size / Age with quantity of 1 or more.');
          setSubmitting(false);
          return;
        }

        const created = await createInventoryBatch(
          {
            pieceName: trimmedName,
            part: part.trim(),
            patchwork: patchwork.trim(),
            color: color.trim(),
            lowStockThreshold: lowStockThreshold.trim() || '3',
            unitPrice: unitPrice.trim(),
            notes: notes.trim(),
          },
          rows,
          null,
          user,
          settings
        );
        const totalUnits = rows.reduce((s, r) => s + r.quantity, 0);
        pieceSummary = `Stitched ${created.length} size variant${created.length === 1 ? '' : 's'} of ${trimmedName} (${totalUnits} units)`;
      }

      if (metersUsed > 0) {
        const nextMeters = roundFabricMeters(selectedFabric.meters - metersUsed);
        await adjustFabricMeters(selectedFabric.id, nextMeters);
        const deductLabel = formatFabricLength(metersUsed, selectedFabric.unit);
        onSuccess?.(`${pieceSummary} · Deducted ${deductLabel} from ${selectedFabric.fabricName}`);
      } else {
        onSuccess?.(pieceSummary);
      }

      onClose();
    } catch (err) {
      setError(getUserFriendlyError(err, 'Could not complete stitching update.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-[#E6E2D8] shadow-xl p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8C877E]">
              Workshop Stitching
            </p>
            <h2 className="font-display text-2xl font-semibold text-[#121211] mt-0.5 flex items-center gap-2">
              <Scissors className="w-5 h-5 text-[#121211]" />
              <span>Stitch from Fabric</span>
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="w-9 h-9 rounded-full border border-[#E6E2D8] text-[#5C5852] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] p-3.5 space-y-3">
            <div>
              <label htmlFor="stitchFabric" className="block text-xs font-medium text-[#5C5852] mb-1">
                Source fabric roll
              </label>
              <select
                id="stitchFabric"
                value={selectedFabricId}
                onChange={(e) => setSelectedFabricId(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-white focus:border-[#121211] focus:outline-none text-sm"
              >
                {fabrics.length === 0 ? (
                  <option value="">No fabrics added yet</option>
                ) : (
                  fabrics.map((fab) => (
                    <option key={fab.id} value={fab.id}>
                      {fab.fabricName}
                      {fab.color ? ` · ${fab.color}` : ''} ({formatFabricLength(fab.meters, fab.unit)})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="stitchMeters" className="block text-xs font-medium text-[#5C5852] mb-1">
                Fabric length to deduct (optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="stitchMeters"
                  type="number"
                  min={0}
                  step="0.1"
                  max={selectedFabric?.meters ?? 1000000}
                  value={metersUsedInput}
                  onChange={(e) => setMetersUsedInput(e.target.value)}
                  placeholder="Leave blank for manual fabric tracking"
                  className="flex-1 min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
                {selectedFabric && (
                  <span className="text-xs font-medium text-[#5C5852] whitespace-nowrap">
                    {selectedFabric.unit}
                  </span>
                )}
              </div>
              {selectedFabric && (
                <p className="mt-1 text-[11px] text-[#8C877E]">
                  Available: {formatFabricLength(selectedFabric.meters, selectedFabric.unit)}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F4F1EA] p-1">
            <button
              type="button"
              onClick={() => setTargetMode('existing')}
              className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                targetMode === 'existing'
                  ? 'bg-white text-[#121211] shadow-xs'
                  : 'text-[#5C5852] hover:text-[#121211]'
              }`}
            >
              Restock existing piece
            </button>
            <button
              type="button"
              onClick={() => setTargetMode('new')}
              className={`min-h-[38px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                targetMode === 'new'
                  ? 'bg-white text-[#121211] shadow-xs'
                  : 'text-[#5C5852] hover:text-[#121211]'
              }`}
            >
              Add new piece / sizes
            </button>
          </div>

          {targetMode === 'existing' ? (
            <div className="space-y-3">
              <div>
                <label htmlFor="stitchInv" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Inventory piece
                </label>
                <select
                  id="stitchInv"
                  value={selectedInventoryId}
                  onChange={(e) => setSelectedInventoryId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                >
                  {inventory.length === 0 ? (
                    <option value="">No pieces in inventory yet</option>
                  ) : (
                    inventory.map((item) => {
                      const sizeLabel = getCombinedInventorySizeLabel(item);
                      const specs = [item.color, sizeLabel].filter(Boolean).join(' · ');
                      return (
                        <option key={item.id} value={item.id}>
                          {item.pieceName}
                          {specs ? ` (${specs})` : ''} — {item.quantity} in stock
                        </option>
                      );
                    })
                  )}
                </select>
              </div>
              <div>
                <label htmlFor="stitchAddQty" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Stitched quantity to add
                </label>
                <input
                  id="stitchAddQty"
                  type="number"
                  min={1}
                  max={100000}
                  value={addQtyInput}
                  onChange={(e) => setAddQtyInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stPart" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Part / type
                  </label>
                  <input
                    id="stPart"
                    type="text"
                    list="stPartList"
                    value={part}
                    onChange={(e) => setPart(e.target.value)}
                    placeholder="e.g. Bhoto, Suruwal"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                  <datalist id="stPartList">
                    {partOptions.map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="stColor" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Color
                  </label>
                  <input
                    id="stColor"
                    type="text"
                    list="stColorList"
                    value={color}
                    onChange={(e) => setColor(e.target.value)}
                    placeholder="e.g. Cream"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                  <datalist id="stColorList">
                    {colorOptions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stPieceName" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Piece name
                  </label>
                  <input
                    id="stPieceName"
                    type="text"
                    value={pieceName}
                    onChange={(e) => setPieceName(e.target.value)}
                    placeholder={
                      [color.trim(), part.trim()].filter(Boolean).join(' ') || 'e.g. Cream Bhoto'
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="stPatchwork" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Patchwork / Design
                  </label>
                  <input
                    id="stPatchwork"
                    type="text"
                    list="stPatchList"
                    value={patchwork}
                    onChange={(e) => setPatchwork(e.target.value)}
                    placeholder="e.g. Floral Patchwork"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                  <datalist id="stPatchList">
                    {patchworkOptions.map((pw) => (
                      <option key={pw} value={pw} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="stPrice" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Default price
                  </label>
                  <input
                    id="stPrice"
                    type="text"
                    value={unitPrice}
                    onChange={(e) => setUnitPrice(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="stThreshold" className="block text-xs font-medium text-[#5C5852] mb-1">
                    Low stock alert
                  </label>
                  <input
                    id="stThreshold"
                    type="number"
                    min={0}
                    max={1000}
                    value={lowStockThreshold}
                    onChange={(e) => setLowStockThreshold(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-[#5C5852] mb-2">
                  Select stitched sizes &amp; quantities *
                </p>
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {INVENTORY_SIZE_AGE_PRESETS.map((sz) => {
                    const active = sz in selectedSizes;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => toggleSizeChip(sz)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                            : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#121211]'
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
                {Object.keys(selectedSizes).length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] p-2.5">
                    {Object.entries(selectedSizes).map(([sz, val]) => (
                      <div key={sz} className="flex items-center justify-between gap-2 bg-white rounded-lg border border-[#E6E2D8] px-2.5 py-1.5">
                        <span className="text-xs font-medium text-[#121211] truncate">{sz}</span>
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          value={val}
                          onChange={(e) =>
                            setSelectedSizes((prev) => ({ ...prev, [sz]: e.target.value }))
                          }
                          className="w-14 text-right font-mono text-xs border border-[#DDD8CE] rounded-md px-1.5 py-1 focus:outline-none focus:border-[#121211]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#ECE9E2]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl border border-[#DDD8CE] bg-white text-xs font-medium text-[#5C5852] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || fabrics.length === 0}
              className="min-h-[42px] px-5 rounded-xl bg-[#121211] text-[#F7F5F0] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{submitting ? 'Saving...' : 'Save Stitched Stock'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
