import type { User } from 'firebase/auth';
import { Loader2, Scissors, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import { CASHFLOW_PAYMENT_METHODS } from '../services/cashflow';
import { formatFabricLength, roundFabricMeters } from '../services/fabrics';
import {
  INVENTORY_COLOR_PRESETS,
  INVENTORY_PART_PRESETS,
  INVENTORY_PATCHWORK_PRESETS,
  INVENTORY_SIZE_AGE_PRESETS,
  getCombinedInventorySizeLabel,
  getEffectiveInventoryPart,
  stitchFromFabric,
} from '../services/inventory';
import type { NewPhotoInput } from '../services/orders';
import { buildCatalogPhotoOptions, compressImageToTarget } from '../services/storage';
import type {
  CashFlowPaymentMethod,
  FabricItem,
  InventoryFormValues,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import { toLocalDateKey } from '../utils/date';
import { mergePresetAndLearnedOptions } from '../utils/payment';
import { OrderPhoto } from './OrderPhoto';
import { type CatalogPhotoOption, type PhotoItem, PhotoUploader } from './PhotoUploader';

interface StitchFromFabricModalProps {
  open: boolean;
  fabrics: FabricItem[];
  initialFabric?: FabricItem | null;
  inventory: InventoryItem[];
  orders: Order[];
  settings: StoreSettings;
  user: User;
  onClose: () => void;
  onSuccess: (summary: string) => void;
}

export function StitchFromFabricModal({
  open,
  fabrics,
  initialFabric,
  inventory,
  orders,
  settings,
  user,
  onClose,
  onSuccess,
}: StitchFromFabricModalProps) {
  const [fabricId, setFabricId] = useState('');
  const [metersCut, setMetersCut] = useState('2');
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>('new');
  const [existingItemId, setExistingItemId] = useState('');
  const [quantityAdded, setQuantityAdded] = useState('1');

  const [newPiece, setNewPiece] = useState<InventoryFormValues>({
    pieceName: '',
    part: 'Bhoto',
    patchwork: '',
    color: '',
    size: '',
    ageGroup: '',
    quantity: '1',
    lowStockThreshold: '3',
    unitPrice: '',
    notes: '',
  });
  const [pieceNameManual, setPieceNameManual] = useState(false);

  const [photoItems, setPhotoItems] = useState<PhotoItem[]>([]);
  const [logTailoringExpense, setLogTailoringExpense] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseMethod, setExpenseMethod] = useState<CashFlowPaymentMethod>('Cash');
  const [expenseDate, setExpenseDate] = useState(() => toLocalDateKey());
  const [expenseNotes, setExpenseNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());

  function buildAutoPieceName(color: string, part: string): string {
    return [color.trim(), part.trim()].filter(Boolean).join(' ').slice(0, 160);
  }

  useEffect(() => {
    const blobs = blobUrlsRef.current;
    return () => {
      for (const url of blobs) {
        URL.revokeObjectURL(url);
      }
      blobs.clear();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const preferredFabric =
      initialFabric ??
      fabrics.find((f) => f.meters > 0) ??
      fabrics[0] ??
      null;
    const defaultColor = preferredFabric?.color ?? '';
    const defaultPart = 'Bhoto';

    setFabricId(preferredFabric?.id ?? '');
    setMetersCut('2');
    setTargetMode(inventory.length > 0 ? 'existing' : 'new');
    setExistingItemId(inventory[0]?.id ?? '');
    setQuantityAdded('1');
    setNewPiece({
      pieceName: buildAutoPieceName(defaultColor, defaultPart),
      part: defaultPart,
      patchwork: '',
      color: defaultColor,
      size: '',
      ageGroup: '',
      quantity: '1',
      lowStockThreshold: '3',
      unitPrice: '',
      notes: '',
    });
    setPieceNameManual(false);
    setPhotoItems(
      preferredFabric?.photoUrl
        ? [
            {
              id: `stitch-fab-photo-${preferredFabric.id}`,
              previewUrl: preferredFabric.photoUrl,
              existingUrl: preferredFabric.photoUrl,
              existingPath:
                preferredFabric.photoPath ||
                (preferredFabric.photoUrl.startsWith('fsphoto:')
                  ? preferredFabric.photoUrl
                  : ''),
            },
          ]
        : []
    );
    setLogTailoringExpense(false);
    setExpenseAmount('');
    setExpenseMethod('Cash');
    setExpenseDate(toLocalDateKey());
    setExpenseNotes('');
    setError(null);
  }, [open, initialFabric, fabrics, inventory]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  const selectedFabric = useMemo(
    () => fabrics.find((f) => f.id === fabricId) ?? null,
    [fabrics, fabricId]
  );

  const selectedExistingItem = useMemo(
    () => inventory.find((i) => i.id === existingItemId) ?? null,
    [inventory, existingItemId]
  );

  const catalogPhotos = useMemo(
    () => buildCatalogPhotoOptions(inventory, orders, fabrics),
    [inventory, orders, fabrics]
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
    const learned = [
      ...inventory.map((i) => i.color),
      ...fabrics.map((f) => f.color),
    ].filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_COLOR_PRESETS, learned).slice(0, 12);
  }, [inventory, fabrics]);

  const sizeOptions = useMemo(() => {
    const learned = inventory.map((i) => i.size).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_SIZE_AGE_PRESETS, learned, false);
  }, [inventory]);

  if (!open) return null;

  const parsedMetersCut = Number(metersCut.trim());
  const validMetersCut = Number.isFinite(parsedMetersCut) && parsedMetersCut > 0 ? parsedMetersCut : 0;
  const remainingAfterCut = selectedFabric
    ? roundFabricMeters(selectedFabric.meters - validMetersCut)
    : 0;
  const parsedQty = Math.floor(Number(quantityAdded.trim()));

  const trimmedSize = newPiece.size.trim();
  const decimalYearSuggestion = /^\d+(?:\.\d+)?$/.test(trimmedSize) ? `${trimmedSize} Year` : null;

  function handleSelectFabricChange(nextId: string) {
    setFabricId(nextId);
    const nextFab = fabrics.find((f) => f.id === nextId);
    if (nextFab && targetMode === 'new' && !pieceNameManual) {
      setNewPiece((v) => ({
        ...v,
        color: nextFab.color || v.color,
        pieceName: buildAutoPieceName(nextFab.color || v.color, v.part),
      }));
    }
  }

  function handleSelectCatalogPhoto(photo: CatalogPhotoOption) {
    setError(null);
    for (const p of photoItems) {
      if (p.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(p.previewUrl);
        blobUrlsRef.current.delete(p.previewUrl);
      }
    }
    setPhotoItems([
      {
        id: `stitch-catalog-${Date.now()}`,
        previewUrl: photo.url,
        existingUrl: photo.url,
        existingPath: photo.path || (photo.url.startsWith('fsphoto:') ? photo.url : ''),
      },
    ]);
  }

  function handleAddFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    setError(null);
    for (const p of photoItems) {
      if (p.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(p.previewUrl);
        blobUrlsRef.current.delete(p.previewUrl);
      }
    }
    const rawUrl = URL.createObjectURL(file);
    blobUrlsRef.current.add(rawUrl);
    const itemId = `stitch-new-${Date.now()}`;

    setPhotoItems([
      {
        id: itemId,
        previewUrl: rawUrl,
        file,
        compressing: true,
      },
    ]);

    compressImageToTarget(file)
      .then((compressed) => {
        blobUrlsRef.current.add(compressed.previewUrl);
        setPhotoItems((prev) =>
          prev.map((p) => {
            if (p.id !== itemId) return p;
            if (p.previewUrl.startsWith('blob:')) {
              URL.revokeObjectURL(p.previewUrl);
              blobUrlsRef.current.delete(p.previewUrl);
            }
            return {
              ...p,
              previewUrl: compressed.previewUrl,
              compressed,
              compressing: false,
            };
          })
        );
      })
      .catch((err) => {
        setError(getUserFriendlyError(err, 'Could not process the selected photo.'));
        setPhotoItems((prev) => prev.filter((p) => p.id !== itemId));
      });
  }

  function handleRemovePhoto(id: string) {
    setPhotoItems((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(target.previewUrl);
        blobUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!selectedFabric) {
      setError('Please select a fabric roll.');
      return;
    }
    if (!Number.isFinite(parsedMetersCut) || parsedMetersCut <= 0) {
      setError('Enter a positive fabric length to cut.');
      return;
    }
    if (parsedMetersCut > selectedFabric.meters + 0.0001) {
      setError(
        `Only ${formatFabricLength(selectedFabric.meters, selectedFabric.unit)} left in ${selectedFabric.fabricName}.`
      );
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty < 1) {
      setError('Enter how many pieces were stitched (at least 1).');
      return;
    }
    if (photoItems.some((p) => p.compressing)) {
      setError('Please wait while the photo finishes optimizing.');
      return;
    }

    let tailoringExpense:
      | {
          amount: number;
          paymentMethod: CashFlowPaymentMethod;
          entryDate: string;
          notes?: string;
        }
      | null = null;

    if (logTailoringExpense) {
      const amt = Number(expenseAmount.trim());
      if (!Number.isFinite(amt) || amt <= 0) {
        setError('Enter a tailoring expense amount greater than 0.');
        return;
      }
      tailoringExpense = {
        amount: amt,
        paymentMethod: expenseMethod,
        entryDate: expenseDate || toLocalDateKey(),
        notes: expenseNotes.trim(),
      };
    }

    const firstPhoto = photoItems[0];
    const newPhotoInput: NewPhotoInput | null =
      firstPhoto && !firstPhoto.existingUrl
        ? firstPhoto.compressed ?? firstPhoto.file ?? null
        : null;
    const existingPhoto = firstPhoto?.existingUrl
      ? {
          url: firstPhoto.existingUrl,
          path:
            firstPhoto.existingPath ||
            (firstPhoto.existingUrl.startsWith('fsphoto:') ? firstPhoto.existingUrl : ''),
        }
      : null;

    setSubmitting(true);
    try {
      const res = await stitchFromFabric({
        fabricId: selectedFabric.id,
        metersCut: parsedMetersCut,
        targetMode,
        existingItemId: targetMode === 'existing' ? existingItemId : undefined,
        newPieceValues: targetMode === 'new' ? newPiece : undefined,
        newPiecePhotoInput: targetMode === 'new' ? newPhotoInput : null,
        existingPhoto: targetMode === 'new' ? existingPhoto : null,
        quantityAdded: parsedQty,
        tailoringExpense,
        user,
        settings,
      });

      const unitLabel = res.unit === 'yards' ? 'yd' : 'm';
      const msg = `Cut ${parsedMetersCut} ${unitLabel} from ${res.fabricName} (${res.remainingMeters} ${unitLabel} left) → +${parsedQty} ${res.pieceLabel}${res.expenseLogged ? ' & logged tailoring expense' : ''}`;
      onSuccess(msg);
      onClose();
    } catch (err) {
      setError(getUserFriendlyError(err, 'Could not complete stitching update.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-xl bg-white border border-[#E6E2D8] rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8C877E]">
              Manual Production Sync
            </p>
            <h2 className="text-xl font-display font-semibold text-[#121211] inline-flex items-center gap-2">
              <Scissors className="w-4 h-4 text-[#5C5852]" />
              <span>Stitch Pieces from Fabric</span>
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E6E2D8] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
            {error}
          </div>
        )}

        {/* 1. Fabric Roll & Length */}
        <div className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F5] p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="stitchFabric" className="block text-xs font-medium text-[#5C5852] mb-1">
                Fabric roll to cut *
              </label>
              <select
                id="stitchFabric"
                value={fabricId}
                onChange={(e) => handleSelectFabricChange(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-white text-sm"
              >
                {fabrics.map((f) => (
                  <option key={f.id} value={f.id} disabled={f.meters <= 0}>
                    {f.fabricName}
                    {f.color ? ` (${f.color})` : ''} — {formatFabricLength(f.meters, f.unit)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="stitchMeters" className="block text-xs font-medium text-[#5C5852] mb-1">
                Length cut ({selectedFabric?.unit === 'yards' ? 'yd' : 'm'}) *
              </label>
              <input
                id="stitchMeters"
                type="number"
                step="any"
                min={0.01}
                max={selectedFabric?.meters || 1000000}
                value={metersCut}
                onChange={(e) => setMetersCut(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-white text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          {selectedFabric && (
            <div className="flex items-center justify-between text-xs text-[#5C5852] tabular-nums">
              <span>
                Available: <strong className="font-mono text-[#121211]">{formatFabricLength(selectedFabric.meters, selectedFabric.unit)}</strong>
              </span>
              <span className={remainingAfterCut < 0 ? 'text-rose-700 font-semibold' : 'text-emerald-900 font-medium'}>
                {remainingAfterCut < 0
                  ? 'Exceeds available length'
                  : `After cut: ${formatFabricLength(remainingAfterCut, selectedFabric.unit)}`}
              </span>
            </div>
          )}
        </div>

        {/* 2. Target Piece SKU Mode */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F7F5F0] border border-[#E6E2D8]">
          <button
            type="button"
            disabled={inventory.length === 0}
            onClick={() => setTargetMode('existing')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 ${
              targetMode === 'existing'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Restock Existing Piece
          </button>
          <button
            type="button"
            onClick={() => setTargetMode('new')}
            className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              targetMode === 'new'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            Create New Piece SKU
          </button>
        </div>

        {targetMode === 'existing' ? (
          <div className="space-y-3">
            <div>
              <label htmlFor="stitchExistingPiece" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Piece SKU to restock *
              </label>
              <select
                id="stitchExistingPiece"
                value={existingItemId}
                onChange={(e) => setExistingItemId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              >
                {inventory.map((item) => {
                  const specs = [
                    getEffectiveInventoryPart(item),
                    item.patchwork,
                    item.color,
                    getCombinedInventorySizeLabel(item),
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <option key={item.id} value={item.id}>
                      {item.pieceName}
                      {specs ? ` (${specs})` : ''} — {item.quantity} in stock
                    </option>
                  );
                })}
              </select>
            </div>

            {selectedExistingItem && (
              <div className="flex items-center gap-3 rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] p-3">
                <div className="w-10 h-10 rounded-lg overflow-hidden border border-[#E6E2D8] bg-white shrink-0 flex items-center justify-center">
                  <OrderPhoto
                    src={selectedExistingItem.photoUrl}
                    alt={selectedExistingItem.pieceName}
                    className="w-full h-full object-cover"
                    iconClassName="w-4 h-4 text-[#8C877E]"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#121211] truncate">
                    {selectedExistingItem.pieceName}
                  </p>
                  <p className="text-[11px] text-[#5C5852] truncate">
                    {[
                      getEffectiveInventoryPart(selectedExistingItem),
                      selectedExistingItem.patchwork,
                      selectedExistingItem.color,
                      getCombinedInventorySizeLabel(selectedExistingItem),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <div className="text-right font-mono text-xs tabular-nums shrink-0">
                  <p className="text-[#8C877E]">Now: {selectedExistingItem.quantity}</p>
                  {Number.isFinite(parsedQty) && parsedQty > 0 && (
                    <p className="font-semibold text-emerald-900">
                      After: {selectedExistingItem.quantity + parsedQty}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="stitchQtyExisting" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Quantity stitched *
              </label>
              <input
                id="stitchQtyExisting"
                type="number"
                min={1}
                max={100000}
                value={quantityAdded}
                onChange={(e) => setQuantityAdded(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            <div>
              <label htmlFor="stitchPart" className="block text-xs font-medium text-[#5C5852] mb-1">
                Part
              </label>
              <input
                id="stitchPart"
                type="text"
                maxLength={80}
                value={newPiece.part}
                onChange={(e) => {
                  const nextPart = e.target.value;
                  setNewPiece((v) => ({
                    ...v,
                    part: nextPart,
                    pieceName: pieceNameManual ? v.pieceName : buildAutoPieceName(v.color, nextPart),
                  }));
                }}
                placeholder="e.g. Cholo Bhoto Set, Bhoto, Suruwal"
                className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {partOptions.map((partOpt) => {
                  const selected = newPiece.part.trim().toLowerCase() === partOpt.toLowerCase();
                  return (
                    <button
                      key={partOpt}
                      type="button"
                      onClick={() =>
                        setNewPiece((v) => ({
                          ...v,
                          part: partOpt,
                          pieceName: pieceNameManual
                            ? v.pieceName
                            : buildAutoPieceName(v.color, partOpt),
                        }))
                      }
                      className={`px-2 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                        selected
                          ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                          : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8]'
                      }`}
                    >
                      {partOpt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="stitchPieceName" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Piece name *
                </label>
                <input
                  id="stitchPieceName"
                  type="text"
                  maxLength={160}
                  required
                  value={newPiece.pieceName}
                  onChange={(e) => {
                    setPieceNameManual(e.target.value.trim().length > 0);
                    setNewPiece((v) => ({ ...v, pieceName: e.target.value }));
                  }}
                  placeholder="e.g. Cream Bhoto"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
              </div>

              <div>
                <label htmlFor="stitchPatchwork" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Patchwork / Design
                </label>
                <input
                  id="stitchPatchwork"
                  type="text"
                  maxLength={80}
                  list="stitchPatchworkPresets"
                  value={newPiece.patchwork}
                  onChange={(e) => setNewPiece((v) => ({ ...v, patchwork: e.target.value }))}
                  placeholder="e.g. Dhaka Border, Plain"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
                <datalist id="stitchPatchworkPresets">
                  {patchworkOptions.map((pw) => (
                    <option key={pw} value={pw} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="stitchColor" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Color
                </label>
                <input
                  id="stitchColor"
                  type="text"
                  maxLength={60}
                  list="stitchColorPresets"
                  value={newPiece.color}
                  onChange={(e) => {
                    const c = e.target.value;
                    setNewPiece((v) => ({
                      ...v,
                      color: c,
                      pieceName: pieceNameManual ? v.pieceName : buildAutoPieceName(c, v.part),
                    }));
                  }}
                  placeholder="e.g. Cream, Green"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
                <datalist id="stitchColorPresets">
                  {colorOptions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="stitchSize" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Size / Age
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="stitchSize"
                    type="text"
                    maxLength={60}
                    list="stitchSizePresets"
                    value={newPiece.size}
                    onChange={(e) => setNewPiece((v) => ({ ...v, size: e.target.value }))}
                    placeholder="e.g. 6-12M, 1.5 Year, M"
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                  />
                  {decimalYearSuggestion && (
                    <button
                      type="button"
                      onClick={() => setNewPiece((v) => ({ ...v, size: decimalYearSuggestion }))}
                      className="min-h-[40px] px-2.5 rounded-xl border border-[#121211] text-[11px] font-medium whitespace-nowrap cursor-pointer"
                    >
                      {decimalYearSuggestion}
                    </button>
                  )}
                </div>
                <datalist id="stitchSizePresets">
                  {sizeOptions.map((sz) => (
                    <option key={sz} value={sz} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="stitchQtyNew" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Qty stitched *
                </label>
                <input
                  id="stitchQtyNew"
                  type="number"
                  min={1}
                  max={100000}
                  value={quantityAdded}
                  onChange={(e) => setQuantityAdded(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="stitchPrice" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Default price
                </label>
                <input
                  id="stitchPrice"
                  type="text"
                  maxLength={60}
                  value={newPiece.unitPrice}
                  onChange={(e) => setNewPiece((v) => ({ ...v, unitPrice: e.target.value }))}
                  placeholder="e.g. 2200"
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="stitchAlert" className="block text-xs font-medium text-[#5C5852] mb-1">
                  Low alert at
                </label>
                <input
                  id="stitchAlert"
                  type="number"
                  min={0}
                  max={1000}
                  value={newPiece.lowStockThreshold}
                  onChange={(e) =>
                    setNewPiece((v) => ({ ...v, lowStockThreshold: e.target.value }))
                  }
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <PhotoUploader
              items={photoItems}
              onAddFiles={handleAddFiles}
              onRemoveItem={handleRemovePhoto}
              maxPhotos={1}
              catalogPhotos={catalogPhotos}
              onSelectCatalogPhoto={handleSelectCatalogPhoto}
            />
          </div>
        )}

        {/* 3. Optional Tailoring Expense in Cash Flow */}
        <div className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F5] p-3.5 space-y-2.5">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-[#121211]">
                Log tailoring / stitching cost in Cash Flow
              </p>
              <p className="text-[11px] text-[#8C877E]">
                Optional — records a &ldquo;Tailoring &amp; Stitching&rdquo; expense automatically
              </p>
            </div>
            <input
              type="checkbox"
              checked={logTailoringExpense}
              onChange={(e) => setLogTailoringExpense(e.target.checked)}
              className="w-4 h-4 accent-[#121211] cursor-pointer"
            />
          </label>

          {logTailoringExpense && (
            <div className="space-y-2.5 pt-2 border-t border-[#E6E2D8]">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                    Amount ({settings.currency}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0.01}
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="e.g. 1200"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#DDD8CE] bg-white text-xs font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                    Paid via
                  </label>
                  <select
                    value={expenseMethod}
                    onChange={(e) => setExpenseMethod(e.target.value as CashFlowPaymentMethod)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#DDD8CE] bg-white text-xs"
                  >
                    {CASHFLOW_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#DDD8CE] bg-white text-xs"
                  />
                </div>
              </div>
              <input
                type="text"
                maxLength={500}
                value={expenseNotes}
                onChange={(e) => setExpenseNotes(e.target.value)}
                placeholder="Tailor name or batch note (optional)"
                className="w-full min-h-[36px] px-3 py-1 rounded-lg border border-[#DDD8CE] bg-white text-xs"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={
              submitting ||
              !selectedFabric ||
              selectedFabric.meters <= 0 ||
              photoItems.some((p) => p.compressing)
            }
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? 'Updating Stock...' : 'Cut Fabric & Add Stock'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
