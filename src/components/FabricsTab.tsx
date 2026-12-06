import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CopyPlus,
  Download,
  Edit3,
  Layers,
  Loader2,
  Minus,
  Plus,
  Scissors,
  Search,
  Shirt,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import {
  CASHFLOW_PAYMENT_METHODS,
  createCashFlowEntry,
  validateCashFlowForm,
} from '../services/cashflow';
import {
  FABRIC_TYPE_PRESETS,
  type FabricStockState,
  adjustFabricMeters,
  createFabricItem,
  deleteFabricItem,
  formatFabricLength,
  getFabricStockState,
  roundFabricMeters,
  updateFabricItem,
  validateFabricForm,
} from '../services/fabrics';
import type { NewPhotoInput } from '../services/orders';
import { buildCatalogPhotoOptions, compressImageToTarget } from '../services/storage';
import type {
  CashFlowPaymentMethod,
  FabricFormValues,
  FabricItem,
  FabricUnit,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import { downloadFabricsCsv } from '../utils/csv';
import { formatShortDate, toLocalDateKey } from '../utils/date';
import {
  STUDIO_COLORS,
  formatAmountDisplay,
  mergePresetAndLearnedOptions,
  parseAmountNumber,
} from '../utils/payment';
import { OrderPhoto } from './OrderPhoto';
import { type CatalogPhotoOption, type PhotoItem, PhotoUploader } from './PhotoUploader';
import { StitchFromFabricModal } from './StitchFromFabricModal';

interface FabricsTabProps {
  fabrics: FabricItem[];
  inventory: InventoryItem[];
  orders: Order[];
  loading: boolean;
  settings: StoreSettings;
  user: User;
  onNotify?: (text: string) => void;
}

type FabricFilter = 'ALL' | 'ok' | 'low' | 'out';

export function FabricsTab({
  fabrics,
  inventory,
  orders,
  loading,
  settings,
  user,
  onNotify,
}: FabricsTabProps) {
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<FabricFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [colorFilter, setColorFilter] = useState('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // Add/Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingFabric, setEditingFabric] = useState<FabricItem | null>(null);
  const [formValues, setFormValues] = useState<FabricFormValues>({
    fabricName: '',
    fabricType: '',
    color: '',
    meters: '0',
    unit: 'meters',
    lowStockThreshold: '10',
    costPerUnit: '',
    supplier: '',
    notes: '',
  });
  const [photoItems, setPhotoItems] = useState<PhotoItem[]>([]);
  const [removedPhotoPath, setRemovedPhotoPath] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Optional Cash Flow expense recording on create
  const [recordExpense, setRecordExpense] = useState(false);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseMethod, setExpenseMethod] = useState<CashFlowPaymentMethod>('Cash');
  const [expenseDate, setExpenseDate] = useState(() => toLocalDateKey());

  // Quick Use/Cut or Restock Modal
  const [adjustTarget, setAdjustTarget] = useState<FabricItem | null>(null);
  const [adjustMode, setAdjustMode] = useState<'cut' | 'restock'>('cut');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustRecordExpense, setAdjustRecordExpense] = useState(false);
  const [adjustExpenseCost, setAdjustExpenseCost] = useState('');
  const [adjustExpenseMethod, setAdjustExpenseMethod] = useState<CashFlowPaymentMethod>('Cash');
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<FabricItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Stitch-from-fabric modal
  const [stitchTarget, setStitchTarget] = useState<FabricItem | null>(null);

  const blobUrlsRef = useRef<Set<string>>(new Set());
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
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (stitchTarget) {
        setStitchTarget(null);
      } else if (deleteTarget && !deleting) {
        setDeleteTarget(null);
      } else if (adjustTarget && !adjustBusy) {
        setAdjustTarget(null);
      } else if (modalOpen && !modalSubmitting) {
        setModalOpen(false);
      }
    }
    if (modalOpen || adjustTarget || deleteTarget || stitchTarget) {
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
  }, [modalOpen, modalSubmitting, adjustTarget, adjustBusy, deleteTarget, deleting, stitchTarget]);

  const summary = useMemo(() => {
    let totalMeters = 0;
    let totalYards = 0;
    let lowCount = 0;
    let outCount = 0;
    let okCount = 0;

    for (const fab of fabrics) {
      if (fab.unit === 'yards') totalYards += fab.meters;
      else totalMeters += fab.meters;

      const state = getFabricStockState(fab);
      if (state === 'out') outCount += 1;
      else if (state === 'low') lowCount += 1;
      else okCount += 1;
    }

    return {
      totalCount: fabrics.length,
      totalMeters: roundFabricMeters(totalMeters),
      totalYards: roundFabricMeters(totalYards),
      lowCount,
      outCount,
      okCount,
    };
  }, [fabrics]);

  const availableTypes = useMemo(() => {
    const set = new Set<string>();
    for (const f of fabrics) {
      if (f.fabricType.trim()) set.add(f.fabricType.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [fabrics]);

  const availableColors = useMemo(() => {
    const set = new Set<string>();
    for (const f of fabrics) {
      if (f.color.trim()) set.add(f.color.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [fabrics]);

  useEffect(() => {
    if (typeFilter !== 'ALL' && !availableTypes.includes(typeFilter)) {
      setTypeFilter('ALL');
    }
  }, [typeFilter, availableTypes]);

  useEffect(() => {
    if (colorFilter !== 'ALL' && !availableColors.includes(colorFilter)) {
      setColorFilter('ALL');
    }
  }, [colorFilter, availableColors]);

  const filteredFabrics = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fabrics.filter((fab) => {
      const state = getFabricStockState(fab);
      if (stockFilter !== 'ALL' && state !== stockFilter) return false;
      if (typeFilter !== 'ALL' && fab.fabricType.trim() !== typeFilter) return false;
      if (colorFilter !== 'ALL' && fab.color.trim() !== colorFilter) return false;
      if (q) {
        const hit =
          fab.fabricName.toLowerCase().includes(q) ||
          fab.fabricType.toLowerCase().includes(q) ||
          fab.color.toLowerCase().includes(q) ||
          fab.supplier.toLowerCase().includes(q) ||
          fab.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [fabrics, search, stockFilter, typeFilter, colorFilter]);

  const knownColors = useMemo(() => {
    const set = new Set<string>();
    for (const f of fabrics) {
      if (f.color.trim()) set.add(f.color.trim());
    }
    for (const item of inventory) {
      if (item.color.trim()) set.add(item.color.trim());
    }
    for (const ord of orders) {
      if (ord.color.trim()) set.add(ord.color.trim());
    }
    return mergePresetAndLearnedOptions(STUDIO_COLORS, Array.from(set));
  }, [fabrics, inventory, orders]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    stockFilter !== 'ALL' ||
    typeFilter !== 'ALL' ||
    colorFilter !== 'ALL';

  const filteredSummary = useMemo(() => {
    let meters = 0;
    let yards = 0;
    for (const fab of filteredFabrics) {
      if (fab.unit === 'yards') yards += fab.meters;
      else meters += fab.meters;
    }
    return {
      meters: roundFabricMeters(meters),
      yards: roundFabricMeters(yards),
    };
  }, [filteredFabrics]);

  const catalogPhotos = useMemo(
    () => buildCatalogPhotoOptions(inventory, orders, fabrics),
    [inventory, orders, fabrics]
  );

  function openAddModal(preset?: Partial<FabricFormValues>) {
    setEditingFabric(null);
    setFormValues({
      fabricName: preset?.fabricName ?? '',
      fabricType: preset?.fabricType ?? '',
      color: preset?.color ?? '',
      meters: preset?.meters ?? '',
      unit: preset?.unit ?? 'meters',
      lowStockThreshold: preset?.lowStockThreshold ?? '10',
      costPerUnit: preset?.costPerUnit ?? '',
      supplier: preset?.supplier ?? '',
      notes: preset?.notes ?? '',
    });
    setPhotoItems([]);
    setRemovedPhotoPath('');
    setRecordExpense(false);
    setExpenseAmount('');
    setExpenseMethod('Cash');
    setExpenseDate(toLocalDateKey());
    setModalError(null);
    setModalOpen(true);
  }

  function openEditModal(fab: FabricItem) {
    setEditingFabric(fab);
    setFormValues({
      fabricName: fab.fabricName,
      fabricType: fab.fabricType,
      color: fab.color,
      meters: String(fab.meters),
      unit: fab.unit,
      lowStockThreshold: String(fab.lowStockThreshold),
      costPerUnit: fab.costPerUnit,
      supplier: fab.supplier,
      notes: fab.notes,
    });
    setPhotoItems(
      fab.photoUrl
        ? [
            {
              id: `existing-fab-${fab.id}`,
              previewUrl: fab.photoUrl,
              existingUrl: fab.photoUrl,
              existingPath:
                fab.photoPath || (fab.photoUrl.startsWith('fsphoto:') ? fab.photoUrl : ''),
            },
          ]
        : []
    );
    setRemovedPhotoPath('');
    setRecordExpense(false);
    setExpenseAmount('');
    setModalError(null);
    setModalOpen(true);
  }

  function openAdjustModal(fab: FabricItem, mode: 'cut' | 'restock') {
    setAdjustTarget(fab);
    setAdjustMode(mode);
    setAdjustAmount(mode === 'cut' ? '2' : '20');
    setAdjustRecordExpense(false);
    const rate = parseAmountNumber(fab.costPerUnit);
    setAdjustExpenseCost(mode === 'restock' && rate > 0 ? String(Math.round(rate * 20)) : '');
    setAdjustExpenseMethod('Cash');
    setAdjustError(null);
  }

  // Keep auto-estimated total cost synced when user toggles Record Expense in Add modal
  function handleToggleRecordExpense(checked: boolean) {
    setRecordExpense(checked);
    if (checked && !expenseAmount.trim()) {
      const m = Number(formValues.meters);
      const rate = parseAmountNumber(formValues.costPerUnit);
      if (Number.isFinite(m) && m > 0 && rate > 0) {
        setExpenseAmount(String(Math.round((m * rate + Number.EPSILON) * 100) / 100));
      }
    }
  }

  function handleSelectModalCatalogPhoto(photo: CatalogPhotoOption) {
    setModalError(null);
    for (const p of photoItems) {
      if (p.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(p.previewUrl);
        blobUrlsRef.current.delete(p.previewUrl);
      }
      if (p.existingPath) {
        setRemovedPhotoPath(p.existingPath);
      }
    }
    setPhotoItems([
      {
        id: `fab-catalog-${Date.now()}`,
        previewUrl: photo.url,
        existingUrl: photo.url,
        existingPath: photo.path || (photo.url.startsWith('fsphoto:') ? photo.url : ''),
      },
    ]);
  }

  function handleAddModalFiles(files: File[]) {
    const file = files[0];
    if (!file) return;
    setModalError(null);
    for (const p of photoItems) {
      if (p.previewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(p.previewUrl);
        blobUrlsRef.current.delete(p.previewUrl);
      }
      if (p.existingPath) {
        setRemovedPhotoPath(p.existingPath);
      }
    }
    const rawUrl = URL.createObjectURL(file);
    blobUrlsRef.current.add(rawUrl);
    const itemId = `fab-new-${Date.now()}`;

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
        setModalError(getUserFriendlyError(err, 'Could not process the selected photo.'));
        setPhotoItems((prev) => {
          const target = prev.find((p) => p.id === itemId);
          if (target?.previewUrl.startsWith('blob:')) {
            URL.revokeObjectURL(target.previewUrl);
            blobUrlsRef.current.delete(target.previewUrl);
          }
          return prev.filter((p) => p.id !== itemId);
        });
      });
  }

  function handleRemoveModalPhoto(id: string) {
    setPhotoItems((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) {
        if (target.previewUrl.startsWith('blob:')) {
          URL.revokeObjectURL(target.previewUrl);
          blobUrlsRef.current.delete(target.previewUrl);
        }
        if (target.existingPath) {
          setRemovedPhotoPath(target.existingPath);
        }
      }
      return prev.filter((p) => p.id !== id);
    });
  }

  async function saveModal(addAnotherColor: boolean) {
    if (photoItems.some((p) => p.compressing)) {
      setModalError('Please wait while the photo finishes optimizing.');
      return;
    }

    const validationErr = validateFabricForm(formValues);
    if (validationErr) {
      setModalError(validationErr);
      return;
    }

    let pendingExpenseForm:
      | {
          type: 'expense';
          title: string;
          category: string;
          amount: string;
          entryDate: string;
          paymentMethod: CashFlowPaymentMethod;
          linkedFabricId: string;
          notes: string;
        }
      | null = null;

    if (!editingFabric && recordExpense) {
      const metersNum = roundFabricMeters(
        formValues.meters.trim() === '' ? 0 : Number(formValues.meters.trim())
      );
      const titleParts = [
        formValues.fabricName.trim(),
        formValues.color.trim(),
        metersNum > 0 ? `(${formatFabricLength(metersNum, formValues.unit)})` : '',
      ]
        .filter(Boolean)
        .join(' ');
      pendingExpenseForm = {
        type: 'expense',
        title: `Fabric: ${titleParts}`.slice(0, 160),
        category: 'Fabric & Materials',
        amount: expenseAmount.trim(),
        entryDate: expenseDate || toLocalDateKey(),
        paymentMethod: expenseMethod,
        linkedFabricId: '',
        notes: formValues.supplier.trim()
          ? `Supplier: ${formValues.supplier.trim()}`.slice(0, 500)
          : '',
      };
      const expenseErr = validateCashFlowForm(pendingExpenseForm);
      if (expenseErr) {
        setModalError(expenseErr);
        return;
      }
    }

    setModalError(null);
    setModalSubmitting(true);
    try {
      const firstPhoto = photoItems[0];
      const newPhoto: NewPhotoInput | null =
        firstPhoto && !firstPhoto.existingUrl
          ? firstPhoto.compressed ?? firstPhoto.file ?? null
          : null;

      if (editingFabric) {
        const keptUrl = firstPhoto?.existingUrl ?? '';
        const keptPath =
          firstPhoto?.existingPath || (keptUrl.startsWith('fsphoto:') ? keptUrl : '');
        await updateFabricItem(
          editingFabric,
          formValues,
          keptUrl,
          keptPath,
          newPhoto,
          removedPhotoPath,
          user,
          orders,
          inventory,
          fabrics
        );
        onNotify?.(`Updated ${formValues.fabricName.trim()}`);
        setModalOpen(false);
      } else {
        const existingPhoto = firstPhoto?.existingUrl
          ? {
              url: firstPhoto.existingUrl,
              path:
                firstPhoto.existingPath ||
                (firstPhoto.existingUrl.startsWith('fsphoto:') ? firstPhoto.existingUrl : ''),
            }
          : null;
        const created = await createFabricItem(
          formValues,
          newPhoto,
          user,
          settings,
          existingPhoto
        );

        let expenseSuffix = '';
        if (pendingExpenseForm) {
          await createCashFlowEntry(
            {
              ...pendingExpenseForm,
              linkedFabricId: created.id,
            },
            user,
            settings
          );
          expenseSuffix = ' & logged expense';
        }

        onNotify?.(`Added ${created.fabricName}${expenseSuffix}`);
        if (addAnotherColor) {
          for (const p of photoItems) {
            if (p.previewUrl.startsWith('blob:')) {
              URL.revokeObjectURL(p.previewUrl);
              blobUrlsRef.current.delete(p.previewUrl);
            }
          }
          setFormValues((v) => ({
            ...v,
            color: '',
            meters: '',
          }));
          setPhotoItems([]);
          setRemovedPhotoPath('');
          setRecordExpense(false);
          setExpenseAmount('');
        } else {
          setModalOpen(false);
        }
      }
    } catch (err) {
      setModalError(getUserFriendlyError(err, 'Could not save fabric.'));
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleStepMeters(fab: FabricItem, delta: number) {
    const nextMeters = roundFabricMeters(Math.max(0, fab.meters + delta));
    if (nextMeters === fab.meters) return;
    setPageError(null);
    setBusyId(fab.id);
    try {
      await adjustFabricMeters(fab.id, nextMeters);
      onNotify?.(
        `${fab.fabricName}: ${formatFabricLength(nextMeters, fab.unit)}`
      );
    } catch (err) {
      setPageError(getUserFriendlyError(err, 'Could not update fabric length.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustTarget) return;

    const deltaVal = Number(adjustAmount.trim());
    if (!Number.isFinite(deltaVal) || deltaVal <= 0 || deltaVal > 1000000) {
      setAdjustError('Please enter a valid positive length up to 1,000,000.');
      return;
    }

    if (adjustMode === 'cut' && deltaVal > adjustTarget.meters) {
      setAdjustError(
        `Only ${formatFabricLength(adjustTarget.meters, adjustTarget.unit)} available.`
      );
      return;
    }

    if (adjustMode === 'restock' && adjustTarget.meters + deltaVal > 1000000) {
      setAdjustError('Total fabric length cannot exceed 1,000,000.');
      return;
    }

    let pendingRestockExpense:
      | {
          type: 'expense';
          title: string;
          category: string;
          amount: string;
          entryDate: string;
          paymentMethod: CashFlowPaymentMethod;
          linkedFabricId: string;
          notes: string;
        }
      | null = null;

    if (adjustMode === 'restock' && adjustRecordExpense) {
      pendingRestockExpense = {
        type: 'expense',
        title: `Restocked ${adjustTarget.fabricName}${
          adjustTarget.color ? ` (${adjustTarget.color})` : ''
        } +${formatFabricLength(deltaVal, adjustTarget.unit)}`.slice(0, 160),
        category: 'Fabric & Materials',
        amount: adjustExpenseCost.trim(),
        entryDate: toLocalDateKey(),
        paymentMethod: adjustExpenseMethod,
        linkedFabricId: adjustTarget.id,
        notes: adjustTarget.supplier
          ? `Supplier: ${adjustTarget.supplier}`.slice(0, 500)
          : '',
      };
      const expenseErr = validateCashFlowForm(pendingRestockExpense);
      if (expenseErr) {
        setAdjustError(expenseErr);
        return;
      }
    }

    setAdjustBusy(true);
    setAdjustError(null);
    try {
      const nextMeters =
        adjustMode === 'cut'
          ? roundFabricMeters(adjustTarget.meters - deltaVal)
          : roundFabricMeters(adjustTarget.meters + deltaVal);
      await adjustFabricMeters(adjustTarget.id, nextMeters);

      let expenseNote = '';
      if (pendingRestockExpense) {
        await createCashFlowEntry(pendingRestockExpense, user, settings);
        expenseNote = ' & logged expense';
      }

      onNotify?.(
        `${adjustTarget.fabricName} updated to ${formatFabricLength(
          nextMeters,
          adjustTarget.unit
        )}${expenseNote}`
      );
      setAdjustTarget(null);
    } catch (err) {
      setAdjustError(getUserFriendlyError(err, 'Could not update fabric length.'));
    } finally {
      setAdjustBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setPageError(null);
    try {
      const name = deleteTarget.fabricName;
      await deleteFabricItem(deleteTarget, orders, inventory, fabrics);
      setDeleteTarget(null);
      onNotify?.(`Removed ${name} from fabrics`);
    } catch (err) {
      setPageError(getUserFriendlyError(err, 'Could not delete fabric.'));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  function renderStockLabel(state: FabricStockState) {
    if (state === 'out') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700">
          <AlertTriangle className="w-3.5 h-3.5" />
          Out of stock
        </span>
      );
    }
    if (state === 'low') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
          <AlertTriangle className="w-3.5 h-3.5" />
          Low stock
        </span>
      );
    }
    return <span className="text-xs font-medium text-emerald-800">In stock</span>;
  }

  return (
    <div className="space-y-6">
      {/* Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <p className="text-xs text-[#5C5852] tabular-nums">
          {summary.totalCount} {summary.totalCount === 1 ? 'fabric' : 'fabrics'} ·{' '}
          {summary.totalMeters} m{summary.totalYards > 0 ? ` + ${summary.totalYards} yd` : ''} in
          studio
        </p>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            disabled={fabrics.length === 0}
            onClick={() => {
              downloadFabricsCsv(filteredFabrics);
              onNotify?.(`Exported ${filteredFabrics.length} fabrics to CSV`);
            }}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-50 text-xs sm:text-sm font-medium text-[#121211] inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => openAddModal()}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] hover:bg-[#272624] text-xs sm:text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Fabric</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
          <p className="text-xs font-medium text-[#5C5852]">Fabric Rolls / Types</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-[#121211]">
            {summary.totalCount}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Tracked in studio</p>
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
          <p className="text-xs font-medium text-[#5C5852]">Total Length Available</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-emerald-900 truncate">
            {summary.totalMeters > 0 || summary.totalYards === 0 ? `${summary.totalMeters} m` : ''}
            {summary.totalMeters > 0 && summary.totalYards > 0 ? ' · ' : ''}
            {summary.totalYards > 0 ? `${summary.totalYards} yd` : ''}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Supports decimal cuts</p>
        </div>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'low' ? 'ALL' : 'low')}
          className={`text-left bg-white border rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer ${
            stockFilter === 'low' ? 'border-amber-500' : 'border-[#E6E2D8] hover:border-[#C9C3B6]'
          }`}
        >
          <p className="text-xs font-medium text-[#5C5852]">Low Fabric</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-amber-900">
            {summary.lowCount}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">At or below alert meters</p>
        </button>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'out' ? 'ALL' : 'out')}
          className={`text-left bg-white border rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer ${
            stockFilter === 'out' ? 'border-rose-500' : 'border-[#E6E2D8] hover:border-[#C9C3B6]'
          }`}
        >
          <p className="text-xs font-medium text-[#5C5852]">Out of Fabric</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-rose-800">
            {summary.outCount}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Needs reorder</p>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: 'All Fabrics', count: fabrics.length },
              { id: 'ok', label: 'In Stock', count: summary.okCount },
              { id: 'low', label: 'Low Stock', count: summary.lowCount },
              { id: 'out', label: 'Out of Stock', count: summary.outCount },
            ] as const
          ).map((tab) => {
            const active = stockFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStockFilter(tab.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:text-[#121211]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-stone-300' : 'text-[#8C877E]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#8C877E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search fabric name, type, color, supplier..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            />
          </div>

          {availableTypes.length > 0 && (
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filter by fabric type"
              className="min-h-[44px] sm:w-44 px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
            >
              <option value="ALL">All types</option>
              {availableTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          )}

          {availableColors.length > 0 && (
            <select
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value)}
              aria-label="Filter by fabric color"
              className="min-h-[44px] sm:w-44 px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
            >
              <option value="ALL">All colors</option>
              {availableColors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
        </div>

        {fabrics.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#5C5852]">
            <p className="font-mono tabular-nums">
              Showing <span className="font-semibold text-[#121211]">{filteredFabrics.length}</span>{' '}
              {filteredFabrics.length === 1 ? 'fabric' : 'fabrics'} · {filteredSummary.meters} m
              {filteredSummary.yards > 0 ? ` + ${filteredSummary.yards} yd` : ''}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStockFilter('ALL');
                  setTypeFilter('ALL');
                  setColorFilter('ALL');
                }}
                className="font-medium text-[#121211] underline underline-offset-2 hover:opacity-75 cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        )}
      </div>

      {pageError && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
          {pageError}
        </div>
      )}

      {/* Fabric List */}
      {loading ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-14 rounded-xl bg-[#F7F5F0] animate-pulse" />
          ))}
        </div>
      ) : fabrics.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-16 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-[#F7F5F0] border border-[#E6E2D8] flex items-center justify-center text-[#5C5852]">
            <Layers className="w-5 h-5" />
          </div>
          <h2 className="mt-4 text-lg font-display font-semibold text-[#121211]">
            No fabrics tracked yet
          </h2>
          <p className="mt-1 text-sm text-[#5C5852] max-w-md mx-auto">
            Keep a live record of cotton, bridal, silk, and other fabric rolls in meters or yards.
            Photo upload is completely optional.
          </p>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="mt-5 min-h-[46px] px-6 py-2.5 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add your first fabric</span>
          </button>
        </div>
      ) : filteredFabrics.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-14 text-center">
          <h2 className="text-base font-semibold text-[#121211]">No matching fabrics</h2>
          <p className="mt-1 text-sm text-[#5C5852]">
            Try clearing your search or switching fabric filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setStockFilter('ALL');
              setTypeFilter('ALL');
              setColorFilter('ALL');
            }}
            className="mt-4 min-h-[42px] px-5 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-sm font-medium text-[#121211] cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block bg-white border border-[#E6E2D8] rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#ECE9E2] bg-[#FAF9F5] text-[11px] uppercase tracking-[0.08em] font-semibold text-[#5C5852]">
                    <th className="py-3.5 px-4">Fabric</th>
                    <th className="py-3.5 px-4">Type</th>
                    <th className="py-3.5 px-4">Color</th>
                    <th className="py-3.5 px-4">Cost / Unit</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Available Length</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2] text-sm">
                  {filteredFabrics.map((fab) => {
                    const state = getFabricStockState(fab);
                    const isBusy = busyId === fab.id;
                    return (
                      <tr key={fab.id} className="hover:bg-[#FAF9F5] transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 max-w-[270px]">
                            <div className="w-10 h-10 rounded-lg overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                              <OrderPhoto
                                src={fab.photoUrl}
                                alt={fab.fabricName}
                                className="w-full h-full object-cover"
                                iconClassName="w-4 h-4 text-[#8C877E]"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-[#121211] truncate">
                                {fab.fabricName}
                              </p>
                              {(fab.supplier || fab.notes) && (
                                <p className="text-xs text-[#8C877E] truncate">
                                  {[fab.supplier, fab.notes].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#5C5852]">
                          {fab.fabricType || '—'}
                        </td>
                        <td className="py-3 px-4 text-xs font-medium text-[#121211]">
                          {fab.color || '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-[#121211] tabular-nums">
                          {fab.costPerUnit
                            ? `${formatAmountDisplay(fab.costPerUnit, settings.currency)}/${
                                fab.unit === 'yards' ? 'yd' : 'm'
                              }`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">{renderStockLabel(state)}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || fab.meters <= 0}
                              onClick={() => handleStepMeters(fab, -1)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                              aria-label={`Subtract 1 ${fab.unit} from ${fab.fabricName}`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openAdjustModal(fab, 'cut')}
                              title="Click to record fabric cut or restock"
                              className="min-w-[72px] h-8 px-2.5 rounded-lg border border-[#ECE9E2] bg-[#FAF9F5] hover:border-[#C9C3B6] font-mono text-xs font-semibold tabular-nums text-[#121211] cursor-pointer"
                            >
                              {isBusy ? '...' : formatFabricLength(fab.meters, fab.unit)}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStepMeters(fab, 1)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                              aria-label={`Add 1 ${fab.unit} to ${fab.fabricName}`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={fab.meters <= 0}
                              onClick={() => setStitchTarget(fab)}
                              title="Cut fabric meters and add stitched pieces to Pieces Stock"
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#121211] text-[#F7F5F0] hover:bg-[#272624] disabled:opacity-35 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Shirt className="w-3.5 h-3.5" />
                              <span>Stitch</span>
                            </button>
                            <button
                              type="button"
                              disabled={fab.meters <= 0}
                              onClick={() => openAdjustModal(fab, 'cut')}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-35 text-xs font-medium text-[#121211] inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Scissors className="w-3.5 h-3.5" />
                              <span>Cut</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openAdjustModal(fab, 'restock')}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-xs font-medium text-[#121211] cursor-pointer"
                            >
                              + Restock
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openAddModal({
                                  fabricName: fab.fabricName,
                                  fabricType: fab.fabricType,
                                  unit: fab.unit,
                                  lowStockThreshold: String(fab.lowStockThreshold),
                                  costPerUnit: fab.costPerUnit,
                                  supplier: fab.supplier,
                                })
                              }
                              title="Add another color of this fabric"
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-[#5C5852] hover:text-[#121211] inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Add color variant of ${fab.fabricName}`}
                            >
                              <CopyPlus className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(fab)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-[#5C5852] hover:text-[#121211] inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Edit ${fab.fabricName}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(fab)}
                              className="w-8 h-8 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Delete ${fab.fabricName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile & Tablet Cards */}
          <div className="lg:hidden space-y-3">
            {filteredFabrics.map((fab) => {
              const state = getFabricStockState(fab);
              const isBusy = busyId === fab.id;
              const specs = [
                fab.fabricType,
                fab.color,
                fab.costPerUnit
                  ? `${formatAmountDisplay(fab.costPerUnit, settings.currency)}/${
                      fab.unit === 'yards' ? 'yd' : 'm'
                    }`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={fab.id}
                  className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                        <OrderPhoto
                          src={fab.photoUrl}
                          alt={fab.fabricName}
                          className="w-full h-full object-cover"
                          iconClassName="w-4 h-4 text-[#8C877E]"
                        />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#121211] truncate">
                          {fab.fabricName}
                        </h3>
                        <p className="text-xs text-[#5C5852] truncate mt-0.5">
                          {specs || 'Standard fabric'}
                        </p>
                      </div>
                    </div>
                    <div className="shrink-0">{renderStockLabel(state)}</div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#ECE9E2]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy || fab.meters <= 0}
                        onClick={() => handleStepMeters(fab, -1)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white active:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        aria-label="Decrease length"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openAdjustModal(fab, 'cut')}
                        className="min-w-[68px] h-10 px-3 rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] font-mono text-sm font-semibold tabular-nums text-[#121211] cursor-pointer"
                      >
                        {isBusy ? '...' : formatFabricLength(fab.meters, fab.unit)}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStepMeters(fab, 1)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white active:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        aria-label="Increase length"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={fab.meters <= 0}
                        onClick={() => setStitchTarget(fab)}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] disabled:opacity-35 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Shirt className="w-3.5 h-3.5" />
                        <span>Stitch</span>
                      </button>
                      <button
                        type="button"
                        disabled={fab.meters <= 0}
                        onClick={() => openAdjustModal(fab, 'cut')}
                        className="min-h-[40px] px-2.5 py-2 rounded-xl border border-[#DDD8CE] bg-white text-[#121211] disabled:opacity-35 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>Cut</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(fab)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white text-[#5C5852] flex items-center justify-center cursor-pointer"
                        aria-label="Edit fabric"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(fab)}
                        className="w-10 h-10 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 flex items-center justify-center cursor-pointer"
                        aria-label="Delete fabric"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#8C877E] tabular-nums">
                    <span className="truncate">
                      {fab.supplier ? `Supplier: ${fab.supplier}` : fab.notes || 'No notes'}
                    </span>
                    <span className="shrink-0">Updated {formatShortDate(fab.updatedAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Add / Edit Fabric Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveModal(false);
            }}
            className="w-full sm:max-w-lg bg-white border border-[#E6E2D8] rounded-t-2xl sm:rounded-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8C877E]">
                  Fabrics Stock
                </p>
                <h2 className="text-xl font-display font-semibold text-[#121211]">
                  {editingFabric ? 'Edit Fabric' : 'Add Fabric'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl border border-[#E6E2D8] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
                {modalError}
              </div>
            )}

            <div>
              <label htmlFor="fabName" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Fabric name *
              </label>
              <input
                id="fabName"
                type="text"
                maxLength={160}
                autoFocus
                required
                value={formValues.fabricName}
                onChange={(e) => setFormValues((v) => ({ ...v, fabricName: e.target.value }))}
                placeholder="e.g. Cotton Fabric, Bridal Fabric"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="fabType" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                  Fabric type (optional)
                </label>
                <input
                  id="fabType"
                  type="text"
                  maxLength={80}
                  list="fabric-type-presets"
                  value={formValues.fabricType}
                  onChange={(e) => setFormValues((v) => ({ ...v, fabricType: e.target.value }))}
                  placeholder="e.g. Cotton, Bridal, Silk"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
                <datalist id="fabric-type-presets">
                  {FABRIC_TYPE_PRESETS.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
              </div>

              <div>
                <label htmlFor="fabColor" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                  Color (optional)
                </label>
                <input
                  id="fabColor"
                  type="text"
                  maxLength={60}
                  list="fabric-color-presets"
                  value={formValues.color}
                  onChange={(e) => setFormValues((v) => ({ ...v, color: e.target.value }))}
                  placeholder="e.g. Green, Ivory, Crimson"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
                <datalist id="fabric-color-presets">
                  {knownColors.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="fabMeters" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                  Length
                </label>
                <input
                  id="fabMeters"
                  type="number"
                  step="any"
                  min={0}
                  max={1000000}
                  value={formValues.meters}
                  onChange={(e) => setFormValues((v) => ({ ...v, meters: e.target.value }))}
                  placeholder="e.g. 120"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="fabUnit" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                  Unit
                </label>
                <select
                  id="fabUnit"
                  value={formValues.unit}
                  onChange={(e) =>
                    setFormValues((v) => ({ ...v, unit: e.target.value as FabricUnit }))
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] text-sm"
                >
                  <option value="meters">Meters</option>
                  <option value="yards">Yards</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="fabThreshold"
                  className="block text-xs font-medium text-[#5C5852] mb-1.5"
                >
                  Low alert at
                </label>
                <input
                  id="fabThreshold"
                  type="number"
                  step="any"
                  min={0}
                  max={10000}
                  value={formValues.lowStockThreshold}
                  onChange={(e) =>
                    setFormValues((v) => ({ ...v, lowStockThreshold: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="fabCost" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                  Cost per {formValues.unit === 'yards' ? 'yard' : 'meter'} (optional)
                </label>
                <input
                  id="fabCost"
                  type="text"
                  maxLength={60}
                  value={formValues.costPerUnit}
                  onChange={(e) => setFormValues((v) => ({ ...v, costPerUnit: e.target.value }))}
                  placeholder="e.g. 450"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label
                  htmlFor="fabSupplier"
                  className="block text-xs font-medium text-[#5C5852] mb-1.5"
                >
                  Supplier / Shop (optional)
                </label>
                <input
                  id="fabSupplier"
                  type="text"
                  maxLength={120}
                  value={formValues.supplier}
                  onChange={(e) => setFormValues((v) => ({ ...v, supplier: e.target.value }))}
                  placeholder="e.g. Indrachowk Wholesale"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                />
              </div>
            </div>

            {!editingFabric && (
              <div className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F5] p-3.5 space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-[#121211]">
                      Also log fabric purchase in Cash Flow
                    </p>
                    <p className="text-[11px] text-[#8C877E]">
                      Optional — records a &ldquo;Fabric &amp; Materials&rdquo; expense automatically
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={recordExpense}
                    onChange={(e) => handleToggleRecordExpense(e.target.checked)}
                    className="w-4 h-4 accent-[#121211] cursor-pointer"
                  />
                </label>

                {recordExpense && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#E6E2D8]">
                    <div>
                      <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                        Total Spent ({settings.currency}) *
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0.01}
                        value={expenseAmount}
                        onChange={(e) => setExpenseAmount(e.target.value)}
                        placeholder="e.g. 15000"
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
                )}
              </div>
            )}

            <PhotoUploader
              items={photoItems}
              onAddFiles={handleAddModalFiles}
              onRemoveItem={handleRemoveModalPhoto}
              maxPhotos={1}
              catalogPhotos={catalogPhotos}
              onSelectCatalogPhoto={handleSelectModalCatalogPhoto}
            />

            <div>
              <label htmlFor="fabNotes" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Notes (optional)
              </label>
              <textarea
                id="fabNotes"
                rows={2}
                maxLength={500}
                value={formValues.notes}
                onChange={(e) => setFormValues((v) => ({ ...v, notes: e.target.value }))}
                placeholder="GSM, width, shelf location, dye lot..."
                className="w-full px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={() => setModalOpen(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
              >
                Cancel
              </button>

              {!editingFabric && (
                <button
                  type="button"
                  disabled={modalSubmitting || photoItems.some((p) => p.compressing)}
                  onClick={() => void saveModal(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-[#121211] bg-white text-[#121211] text-sm font-medium hover:bg-[#F7F5F0] disabled:opacity-60 cursor-pointer"
                >
                  Save &amp; Add Color
                </button>
              )}

              <button
                type="submit"
                disabled={modalSubmitting || photoItems.some((p) => p.compressing)}
                className="min-h-[44px] px-6 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {modalSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {modalSubmitting ? 'Saving...' : editingFabric ? 'Save Changes' : 'Add Fabric'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Use / Cut or Restock Modal */}
      {adjustTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmAdjust}
            className="w-full sm:max-w-md bg-white border border-[#E6E2D8] rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8C877E]">
                  Available: {formatFabricLength(adjustTarget.meters, adjustTarget.unit)}
                </p>
                <h2 className="text-xl font-display font-semibold text-[#121211]">
                  {adjustTarget.fabricName}
                  {adjustTarget.color ? ` · ${adjustTarget.color}` : ''}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl border border-[#E6E2D8] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F7F5F0] border border-[#E6E2D8]">
              <button
                type="button"
                onClick={() => {
                  setAdjustMode('cut');
                  setAdjustAmount('2');
                  setAdjustError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  adjustMode === 'cut'
                    ? 'bg-[#121211] text-[#F7F5F0]'
                    : 'text-[#5C5852] hover:text-[#121211]'
                }`}
              >
                Use / Cut Fabric
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdjustMode('restock');
                  setAdjustAmount('20');
                  if (!adjustExpenseCost.trim()) {
                    const rate = parseAmountNumber(adjustTarget.costPerUnit);
                    if (rate > 0) setAdjustExpenseCost(String(Math.round(rate * 20)));
                  }
                  setAdjustError(null);
                }}
                className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  adjustMode === 'restock'
                    ? 'bg-[#121211] text-[#F7F5F0]'
                    : 'text-[#5C5852] hover:text-[#121211]'
                }`}
              >
                + Restock Fabric
              </button>
            </div>

            {adjustError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                {adjustError}
              </div>
            )}

            <div>
              <label htmlFor="adjustVal" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                {adjustMode === 'cut'
                  ? `Length to deduct (${adjustTarget.unit})`
                  : `Length to add (${adjustTarget.unit})`}
              </label>
              <input
                id="adjustVal"
                type="number"
                step="any"
                min={0.01}
                max={1000000}
                autoFocus
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
              />
            </div>

            {adjustMode === 'restock' && (
              <div className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F5] p-3 space-y-2.5">
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="text-xs font-medium text-[#121211]">
                    Record restock cost in Cash Flow
                  </span>
                  <input
                    type="checkbox"
                    checked={adjustRecordExpense}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setAdjustRecordExpense(checked);
                      if (checked && !adjustExpenseCost.trim()) {
                        const rate = parseAmountNumber(adjustTarget.costPerUnit);
                        const len = Number(adjustAmount);
                        if (rate > 0 && Number.isFinite(len) && len > 0) {
                          setAdjustExpenseCost(String(Math.round((rate * len + Number.EPSILON) * 100) / 100));
                        }
                      }
                    }}
                    className="w-4 h-4 accent-[#121211] cursor-pointer"
                  />
                </label>

                {adjustRecordExpense && (
                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[#E6E2D8]">
                    <div>
                      <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                        Amount ({settings.currency})
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0.01}
                        value={adjustExpenseCost}
                        onChange={(e) => setAdjustExpenseCost(e.target.value)}
                        placeholder="e.g. 9000"
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#DDD8CE] bg-white text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#5C5852] mb-1">
                        Paid via
                      </label>
                      <select
                        value={adjustExpenseMethod}
                        onChange={(e) =>
                          setAdjustExpenseMethod(e.target.value as CashFlowPaymentMethod)
                        }
                        className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#DDD8CE] bg-white text-xs"
                      >
                        {CASHFLOW_PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={adjustBusy}
                onClick={() => setAdjustTarget(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adjustBusy}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {adjustBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{adjustMode === 'cut' ? 'Deduct Length' : 'Add Length'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-w-sm w-full bg-white border border-[#E6E2D8] rounded-2xl p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-display font-semibold text-[#121211]">
              Remove {deleteTarget.fabricName}?
            </h3>
            <p className="text-sm text-[#5C5852] leading-relaxed">
              This removes{' '}
              <span className="font-medium text-[#121211]">
                {deleteTarget.fabricName}
                {deleteTarget.color ? ` (${deleteTarget.color})` : ''}
              </span>{' '}
              from your fabrics inventory. Existing cash flow entries remain untouched.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] text-sm font-medium text-[#5C5852] hover:bg-[#F7F5F0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{deleting ? 'Removing...' : 'Remove'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <StitchFromFabricModal
        open={Boolean(stitchTarget)}
        fabrics={fabrics}
        initialFabric={stitchTarget}
        inventory={inventory}
        orders={orders}
        settings={settings}
        user={user}
        onClose={() => setStitchTarget(null)}
        onSuccess={(summaryMsg) => onNotify?.(summaryMsg)}
      />
    </div>
  );
}
