import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CopyPlus,
  Download,
  Edit3,
  Loader2,
  Minus,
  Package,
  Plus,
  Scissors,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getUserFriendlyError } from '../firebase/errors';
import {
  type BatchSizeQuantityRow,
  INVENTORY_COLOR_PRESETS,
  INVENTORY_PART_PRESETS,
  INVENTORY_PATCHWORK_PRESETS,
  INVENTORY_SIZE_AGE_PRESETS,
  type StockState,
  adjustInventoryQuantity,
  createInventoryBatch,
  createInventoryItem,
  deleteInventoryItem,
  getCombinedInventorySizeLabel,
  getEffectiveInventoryPart,
  getEffectiveInventorySize,
  getStockState,
  updateInventoryItem,
  validateInventoryForm,
} from '../services/inventory';
import { type NewPhotoInput, getOrderLineItems } from '../services/orders';
import { buildCatalogPhotoOptions, compressImageToTarget } from '../services/storage';
import type {
  FabricItem,
  InventoryFormValues,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import { downloadInventoryCsv } from '../utils/csv';
import { formatShortDate } from '../utils/date';
import {
  formatAmountDisplay,
  mergePresetAndLearnedOptions,
  sortSizeLabels,
} from '../utils/payment';
import { FabricsTab } from './FabricsTab';
import { OrderPhoto } from './OrderPhoto';
import { type CatalogPhotoOption, type PhotoItem, PhotoUploader } from './PhotoUploader';
import { ColorDot } from './PieceSpecFields';
import { StatusBadge } from './StatusBadge';
import { StitchFromFabricModal } from './StitchFromFabricModal';

interface InventoryPageProps {
  items: InventoryItem[];
  fabrics: FabricItem[];
  orders: Order[];
  loading: boolean;
  fabricsLoading: boolean;
  settings: StoreSettings;
  user: User;
  initialTab?: InventoryTab;
  initialStockFilter?: StockFilter;
  onCreateOrderFromStock: (item: InventoryItem) => void;
  onSelectOrder: (order: Order) => void;
  onNotify?: (text: string) => void;
}

type StockFilter = 'ALL' | 'ok' | 'low' | 'out';
type InventoryTab = 'pieces' | 'fabrics';

const UNASSIGNED_PART = '__UNASSIGNED__';

const MATRIX_GROUPS: { label: string; sizes: string[] }[] = [
  { label: 'Baby (NB–12M)', sizes: ['Newborn', '0-3M', '3-6M', '6-12M'] },
  { label: 'Toddler (1–5Y)', sizes: ['1 Year', '1.5 Year', '2 Year', '3 Year', '4 Year', '5 Year'] },
  { label: 'Kids (6–10Y)', sizes: ['6 Year', '7 Year', '8 Year', '9 Year', '10 Year'] },
  { label: 'Letter (XS–XL)', sizes: ['XS', 'S', 'M', 'L', 'XL'] },
];

export function InventoryPage({
  items,
  fabrics,
  orders,
  loading,
  fabricsLoading,
  settings,
  user,
  initialTab = 'pieces',
  initialStockFilter = 'ALL',
  onCreateOrderFromStock,
  onSelectOrder,
  onNotify,
}: InventoryPageProps) {
  const [activeTab, setActiveTab] = useState<InventoryTab>(initialTab);
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState<string>('ALL');
  const [patchworkFilter, setPatchworkFilter] = useState<string>('ALL');
  const [stockFilter, setStockFilter] = useState<StockFilter>(initialStockFilter);
  const [colorFilter, setColorFilter] = useState<string>('ALL');
  const [sizeFilter, setSizeFilter] = useState<string>('ALL');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setStockFilter(initialStockFilter);
  }, [initialStockFilter]);

  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [editingQtyId, setEditingQtyId] = useState<string | null>(null);
  const [editingQtyVal, setEditingQtyVal] = useState('');
  const [pageError, setPageError] = useState<string | null>(null);

  // Connected orders modal for a selected inventory item
  const [inspectItemId, setInspectItemId] = useState<string | null>(null);

  // Add/Edit Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [entryMode, setEntryMode] = useState<'single' | 'matrix'>('single');
  const [formValues, setFormValues] = useState<InventoryFormValues>({
    pieceName: '',
    part: '',
    patchwork: '',
    color: '',
    size: '',
    ageGroup: '',
    quantity: '1',
    lowStockThreshold: '3',
    unitPrice: '',
    notes: '',
  });
  const [matrixQuantities, setMatrixQuantities] = useState<Record<string, string>>({});
  const [customMatrixSizes, setCustomMatrixSizes] = useState<string[]>([]);
  const [customMatrixSizeInput, setCustomMatrixSizeInput] = useState('');
  const [bulkDefaultQty, setBulkDefaultQty] = useState('1');

  const [pieceNameManual, setPieceNameManual] = useState(false);
  const [variantSavedHint, setVariantSavedHint] = useState<string | null>(null);
  const [photoItems, setPhotoItems] = useState<PhotoItem[]>([]);
  const [removedPhotoPath, setRemovedPhotoPath] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const committingQtyRef = useRef(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Stitch from fabric modal
  const [stitchModalOpen, setStitchModalOpen] = useState(false);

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
      if (stitchModalOpen) {
        setStitchModalOpen(false);
      } else if (deleteTarget && !deleting) {
        setDeleteTarget(null);
      } else if (modalOpen && !modalSubmitting) {
        setModalOpen(false);
      } else if (inspectItemId) {
        setInspectItemId(null);
      }
    }
    if (modalOpen || inspectItemId || deleteTarget || stitchModalOpen) {
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }
  }, [modalOpen, modalSubmitting, inspectItemId, deleteTarget, deleting, stitchModalOpen]);

  // Map linked orders (pending + sold + per-piece qty) across single and multi-piece orders
  const ordersByItem = useMemo(() => {
    const map = new Map<
      string,
      { pendingUnits: number; soldUnits: number; list: { order: Order; itemQty: number; deducted: boolean }[] }
    >();
    for (const o of orders) {
      const lineItems = getOrderLineItems(o);
      const perOrderMap = new Map<string, { qty: number; deducted: boolean }>();
      for (const li of lineItems) {
        if (!li.inventoryItemId) continue;
        const prev = perOrderMap.get(li.inventoryItemId);
        perOrderMap.set(li.inventoryItemId, {
          qty: (prev?.qty ?? 0) + li.quantity,
          deducted: Boolean(prev?.deducted || li.stockDeducted),
        });
      }

      for (const [invId, info] of perOrderMap.entries()) {
        let entry = map.get(invId);
        if (!entry) {
          entry = { pendingUnits: 0, soldUnits: 0, list: [] };
          map.set(invId, entry);
        }
        entry.list.push({ order: o, itemQty: info.qty, deducted: info.deducted });
        if (o.status === 'COMPLETED') {
          entry.soldUnits += info.qty;
        } else if (o.status !== 'CANCELLED' && o.status !== 'RETURNED') {
          entry.pendingUnits += info.qty;
        }
      }
    }
    return map;
  }, [orders]);

  const inspectItem = useMemo(
    () => (inspectItemId ? items.find((i) => i.id === inspectItemId) ?? null : null),
    [items, inspectItemId]
  );

  const partTabs = useMemo(() => {
    const counts = new Map<string, { label: string; skus: number; units: number }>();
    let unassignedSkus = 0;
    let unassignedUnits = 0;

    for (const item of items) {
      const eff = getEffectiveInventoryPart(item);
      if (!eff) {
        unassignedSkus += 1;
        unassignedUnits += item.quantity;
        continue;
      }
      const key = eff.toLowerCase();
      const prev = counts.get(key);
      if (prev) {
        prev.skus += 1;
        prev.units += item.quantity;
      } else {
        counts.set(key, { label: eff, skus: 1, units: item.quantity });
      }
    }

    const presetOrder = new Map<string, number>(
      INVENTORY_PART_PRESETS.map((p, i) => [p.toLowerCase(), i])
    );

    const list = Array.from(counts.entries())
      .map(([key, val]) => ({ id: val.label, key, ...val }))
      .sort((a, b) => {
        const idxA = presetOrder.get(a.key);
        const idxB = presetOrder.get(b.key);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return a.label.localeCompare(b.label);
      });

    if (unassignedSkus > 0 && list.length > 0) {
      list.push({
        id: UNASSIGNED_PART,
        key: UNASSIGNED_PART,
        label: 'Unassigned',
        skus: unassignedSkus,
        units: unassignedUnits,
      });
    }

    return list;
  }, [items]);

  useEffect(() => {
    if (partFilter !== 'ALL' && !partTabs.some((p) => p.id === partFilter)) {
      setPartFilter('ALL');
    }
  }, [partFilter, partTabs]);

  const itemsInPart = useMemo(() => {
    if (partFilter === 'ALL') return items;
    if (partFilter === UNASSIGNED_PART) {
      return items.filter((item) => !getEffectiveInventoryPart(item));
    }
    const targetLower = partFilter.toLowerCase();
    return items.filter(
      (item) => getEffectiveInventoryPart(item).toLowerCase() === targetLower
    );
  }, [items, partFilter]);

  const summary = useMemo(() => {
    let totalUnits = 0;
    let lowCount = 0;
    let outCount = 0;
    let okCount = 0;

    for (const item of itemsInPart) {
      totalUnits += item.quantity;
      const state = getStockState(item);
      if (state === 'out') outCount += 1;
      else if (state === 'low') lowCount += 1;
      else okCount += 1;
    }

    return {
      totalSkus: itemsInPart.length,
      totalUnits,
      lowCount,
      outCount,
      okCount,
    };
  }, [itemsInPart]);

  const availablePatchworks = useMemo(() => {
    const set = new Set<string>();
    for (const item of itemsInPart) {
      if (item.patchwork.trim()) set.add(item.patchwork.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [itemsInPart]);

  const availableColors = useMemo(() => {
    const set = new Set<string>();
    for (const item of itemsInPart) {
      if (item.color.trim()) set.add(item.color.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [itemsInPart]);

  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    for (const item of itemsInPart) {
      const sz = getEffectiveInventorySize(item);
      if (sz) set.add(sz);
    }
    return sortSizeLabels(Array.from(set));
  }, [itemsInPart]);

  useEffect(() => {
    if (patchworkFilter !== 'ALL' && !availablePatchworks.includes(patchworkFilter)) {
      setPatchworkFilter('ALL');
    }
  }, [patchworkFilter, availablePatchworks]);

  useEffect(() => {
    if (colorFilter !== 'ALL' && !availableColors.includes(colorFilter)) {
      setColorFilter('ALL');
    }
  }, [colorFilter, availableColors]);

  useEffect(() => {
    if (sizeFilter !== 'ALL' && !availableSizes.includes(sizeFilter)) {
      setSizeFilter('ALL');
    }
  }, [sizeFilter, availableSizes]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return itemsInPart.filter((item) => {
      const state = getStockState(item);
      if (stockFilter !== 'ALL' && state !== stockFilter) return false;
      if (patchworkFilter !== 'ALL' && item.patchwork.trim() !== patchworkFilter) return false;
      if (colorFilter !== 'ALL' && item.color.trim() !== colorFilter) return false;
      if (sizeFilter !== 'ALL' && getEffectiveInventorySize(item) !== sizeFilter) return false;
      if (q) {
        const effPart = getEffectiveInventoryPart(item);
        const effSize = getCombinedInventorySizeLabel(item);
        const hit =
          item.pieceName.toLowerCase().includes(q) ||
          effPart.toLowerCase().includes(q) ||
          item.patchwork.toLowerCase().includes(q) ||
          item.color.toLowerCase().includes(q) ||
          effSize.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [itemsInPart, search, stockFilter, patchworkFilter, colorFilter, sizeFilter]);

  const hasActiveFilters =
    partFilter !== 'ALL' ||
    patchworkFilter !== 'ALL' ||
    stockFilter !== 'ALL' ||
    colorFilter !== 'ALL' ||
    sizeFilter !== 'ALL' ||
    search.trim().length > 0;

  function resetAllFilters() {
    setSearch('');
    setPartFilter('ALL');
    setPatchworkFilter('ALL');
    setStockFilter('ALL');
    setColorFilter('ALL');
    setSizeFilter('ALL');
  }

  const modalPartChips = useMemo(() => {
    const learned = items.map((i) => getEffectiveInventoryPart(i)).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_PART_PRESETS, learned);
  }, [items]);

  const modalPatchworkChips = useMemo(() => {
    const learned = items.map((i) => i.patchwork).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_PATCHWORK_PRESETS, learned);
  }, [items]);

  const modalColorChips = useMemo(() => {
    const learned = items.map((i) => i.color).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_COLOR_PRESETS, learned).slice(0, 12);
  }, [items]);

  const modalSizeChips = useMemo(() => {
    const learned = items.map((i) => getEffectiveInventorySize(i)).filter(Boolean);
    return mergePresetAndLearnedOptions(INVENTORY_SIZE_AGE_PRESETS, learned, false);
  }, [items]);

  const allMatrixSizeOptions = useMemo(
    () => mergePresetAndLearnedOptions(INVENTORY_SIZE_AGE_PRESETS, customMatrixSizes, false),
    [customMatrixSizes]
  );

  const selectedMatrixRows = useMemo(() => {
    const rows: BatchSizeQuantityRow[] = [];
    for (const sz of allMatrixSizeOptions) {
      if (!(sz in matrixQuantities)) continue;
      const raw = (matrixQuantities[sz] ?? '').trim();
      const qty = raw === '' ? 0 : Math.floor(Number(raw));
      rows.push({
        size: sz,
        quantity: Number.isFinite(qty) && qty >= 0 ? qty : 0,
      });
    }
    return rows;
  }, [allMatrixSizeOptions, matrixQuantities]);

  const selectedMatrixTotalUnits = useMemo(
    () => selectedMatrixRows.reduce((sum, r) => sum + r.quantity, 0),
    [selectedMatrixRows]
  );

  const catalogPhotos = useMemo(
    () => buildCatalogPhotoOptions(items, orders, fabrics),
    [items, orders, fabrics]
  );

  function buildAutoPieceName(color: string, part: string): string {
    return [color.trim(), part.trim()].filter(Boolean).join(' ').slice(0, 160);
  }

  function openAddModal(
    preset?: Partial<InventoryFormValues> & { photoUrl?: string; photoPath?: string }
  ) {
    setEditingItem(null);
    setEntryMode('single');
    const defaultPart =
      preset?.part ?? (partFilter !== 'ALL' && partFilter !== UNASSIGNED_PART ? partFilter : '');
    const defaultPatchwork =
      preset?.patchwork ?? (patchworkFilter !== 'ALL' ? patchworkFilter : '');
    const defaultColor = preset?.color ?? (colorFilter !== 'ALL' ? colorFilter : '');
    const defaultSize = preset?.size ?? (sizeFilter !== 'ALL' ? sizeFilter : '');
    const initialPieceName =
      preset?.pieceName ?? buildAutoPieceName(defaultColor, defaultPart);

    setFormValues({
      pieceName: initialPieceName,
      part: defaultPart,
      patchwork: defaultPatchwork,
      color: defaultColor,
      size: defaultSize,
      ageGroup: preset?.ageGroup ?? '',
      quantity: preset?.quantity ?? '1',
      lowStockThreshold: preset?.lowStockThreshold ?? '3',
      unitPrice: preset?.unitPrice ?? '',
      notes: preset?.notes ?? '',
    });
    setMatrixQuantities({});
    setCustomMatrixSizes([]);
    setCustomMatrixSizeInput('');
    setBulkDefaultQty('1');
    setPieceNameManual(
      Boolean(
        preset?.pieceName &&
          preset.pieceName.trim() !== buildAutoPieceName(defaultColor, defaultPart)
      )
    );
    setVariantSavedHint(null);
    setPhotoItems(
      preset?.photoUrl
        ? [
            {
              id: `variant-photo-${Date.now()}`,
              previewUrl: preset.photoUrl,
              existingUrl: preset.photoUrl,
              existingPath:
                preset.photoPath ||
                (preset.photoUrl.startsWith('fsphoto:') ? preset.photoUrl : ''),
            },
          ]
        : []
    );
    setRemovedPhotoPath('');
    setModalError(null);
    setModalOpen(true);
  }

  function openEditModal(item: InventoryItem) {
    setEditingItem(item);
    setEntryMode('single');
    setFormValues({
      pieceName: item.pieceName,
      part: getEffectiveInventoryPart(item),
      patchwork: item.patchwork,
      color: item.color,
      size: getEffectiveInventorySize(item),
      ageGroup: item.ageGroup,
      quantity: String(item.quantity),
      lowStockThreshold: String(item.lowStockThreshold),
      unitPrice: item.unitPrice,
      notes: item.notes,
    });
    setPieceNameManual(true);
    setVariantSavedHint(null);
    setPhotoItems(
      item.photoUrl
        ? [
            {
              id: `existing-${item.id}`,
              previewUrl: item.photoUrl,
              existingUrl: item.photoUrl,
              existingPath:
                item.photoPath || (item.photoUrl.startsWith('fsphoto:') ? item.photoUrl : ''),
            },
          ]
        : []
    );
    setRemovedPhotoPath('');
    setModalError(null);
    setModalOpen(true);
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
        id: `inv-catalog-${Date.now()}`,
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
    const itemId = `inv-new-${Date.now()}`;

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

  function handleToggleMatrixSize(sz: string) {
    setMatrixQuantities((prev) => {
      const next = { ...prev };
      if (sz in next) {
        delete next[sz];
      } else {
        const defNum = Math.max(0, Math.floor(Number(bulkDefaultQty) || 1));
        next[sz] = String(defNum);
      }
      return next;
    });
  }

  function handleSelectMatrixGroup(sizes: string[]) {
    setMatrixQuantities((prev) => {
      const allAlreadySelected = sizes.every((sz) => sz in prev);
      const next = { ...prev };
      if (allAlreadySelected) {
        for (const sz of sizes) delete next[sz];
      } else {
        const defNum = Math.max(0, Math.floor(Number(bulkDefaultQty) || 1));
        for (const sz of sizes) {
          if (!(sz in next)) next[sz] = String(defNum);
        }
      }
      return next;
    });
  }

  function handleAddCustomMatrixSize() {
    const raw = customMatrixSizeInput.trim().slice(0, 60);
    if (!raw) return;
    const normalized = /^\d+(?:\.\d+)?$/.test(raw) ? `${raw} Year` : raw;
    const existingOpt = allMatrixSizeOptions.find(
      (s) => s.toLowerCase() === normalized.toLowerCase()
    );
    const targetLabel = existingOpt ?? normalized;
    if (!existingOpt) {
      setCustomMatrixSizes((prev) => [...prev, targetLabel]);
    }
    const defNum = Math.max(0, Math.floor(Number(bulkDefaultQty) || 1));
    setMatrixQuantities((prev) => ({ ...prev, [targetLabel]: prev[targetLabel] ?? String(defNum) }));
    setCustomMatrixSizeInput('');
  }

  async function saveModal(addAnotherColor: boolean) {
    if (photoItems.some((p) => p.compressing)) {
      setModalError('Please wait while the photo finishes optimizing.');
      return;
    }

    if (!editingItem && entryMode === 'matrix') {
      if (!formValues.pieceName.trim()) {
        setModalError('Please enter a piece name.');
        return;
      }
      if (selectedMatrixRows.length === 0) {
        setModalError('Select at least one Size / Age in the matrix.');
        return;
      }
      setModalError(null);
      setModalSubmitting(true);
      try {
        const firstPhoto = photoItems[0];
        const newPhoto: NewPhotoInput | null =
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

        const createdList = await createInventoryBatch(
          {
            pieceName: formValues.pieceName,
            part: formValues.part,
            patchwork: formValues.patchwork,
            color: formValues.color,
            lowStockThreshold: formValues.lowStockThreshold,
            unitPrice: formValues.unitPrice,
            notes: formValues.notes,
          },
          selectedMatrixRows,
          newPhoto,
          user,
          settings,
          existingPhoto
        );

        onNotify?.(
          `Added ${createdList.length} size variants of ${formValues.pieceName.trim()} (${selectedMatrixTotalUnits} units)`
        );
        setModalOpen(false);
      } catch (err) {
        setModalError(getUserFriendlyError(err, 'Could not add size matrix batch.'));
      } finally {
        setModalSubmitting(false);
      }
      return;
    }

    const validationErr = validateInventoryForm(formValues);
    if (validationErr) {
      setModalError(validationErr);
      return;
    }

    setModalError(null);
    setModalSubmitting(true);
    try {
      const firstPhoto = photoItems[0];
      const newPhoto: NewPhotoInput | null =
        firstPhoto && !firstPhoto.existingUrl
          ? firstPhoto.compressed ?? firstPhoto.file ?? null
          : null;

      if (editingItem) {
        const keptUrl = firstPhoto?.existingUrl ?? '';
        const keptPath =
          firstPhoto?.existingPath || (keptUrl.startsWith('fsphoto:') ? keptUrl : '');
        await updateInventoryItem(
          editingItem,
          formValues,
          keptUrl,
          keptPath,
          newPhoto,
          removedPhotoPath,
          user,
          orders,
          items,
          fabrics
        );
        onNotify?.(`Updated ${formValues.pieceName.trim()}`);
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
        const created = await createInventoryItem(formValues, newPhoto, user, settings, existingPhoto);
        onNotify?.(`Added ${created.pieceName} to inventory`);
        if (addAnotherColor) {
          for (const p of photoItems) {
            if (p.previewUrl.startsWith('blob:')) {
              URL.revokeObjectURL(p.previewUrl);
              blobUrlsRef.current.delete(p.previewUrl);
            }
          }
          if (created.photoUrl) {
            setPhotoItems([
              {
                id: `variant-saved-${created.id}`,
                previewUrl: created.photoUrl,
                existingUrl: created.photoUrl,
                existingPath:
                  created.photoPath ||
                  (created.photoUrl.startsWith('fsphoto:') ? created.photoUrl : ''),
              },
            ]);
          } else {
            setPhotoItems([]);
          }
          setFormValues((v) => ({
            ...v,
            quantity: '1',
          }));
          setPieceNameManual(
            formValues.pieceName.trim() !==
              buildAutoPieceName(formValues.color, formValues.part)
          );
          setVariantSavedHint(
            `Saved "${created.pieceName}". Adjust part, patchwork, color, or size / age below to add the next variant.`
          );
          setRemovedPhotoPath('');
        } else {
          setModalOpen(false);
        }
      }
    } catch (err) {
      setModalError(getUserFriendlyError(err, 'Could not save inventory item.'));
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleStepQuantity(item: InventoryItem, delta: number) {
    const nextQty = Math.max(0, Math.min(100000, item.quantity + delta));
    if (nextQty === item.quantity) return;
    setPageError(null);
    setBusyItemId(item.id);
    try {
      await adjustInventoryQuantity(item.id, nextQty);
    } catch (err) {
      setPageError(getUserFriendlyError(err, 'Could not update stock quantity.'));
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleCommitInlineQty(item: InventoryItem) {
    if (committingQtyRef.current) return;
    committingQtyRef.current = true;
    try {
      const parsed = Math.floor(Number(editingQtyVal));
      setEditingQtyId(null);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed === item.quantity) return;
      setPageError(null);
      setBusyItemId(item.id);
      try {
        await adjustInventoryQuantity(item.id, parsed);
        onNotify?.(`${item.pieceName} stock set to ${Math.min(100000, parsed)}`);
      } catch (err) {
        setPageError(getUserFriendlyError(err, 'Could not update stock quantity.'));
      } finally {
        setBusyItemId(null);
      }
    } finally {
      committingQtyRef.current = false;
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setPageError(null);
    try {
      const name = deleteTarget.pieceName;
      await deleteInventoryItem(deleteTarget, orders, items, fabrics);
      setDeleteTarget(null);
      onNotify?.(`Removed ${name} from inventory`);
    } catch (err) {
      setPageError(getUserFriendlyError(err, 'Could not delete inventory piece.'));
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  function renderStockLabel(state: StockState) {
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
      {/* Header + Segmented Pieces/Fabrics Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#8C877E] tabular-nums">
            {summary.totalSkus} pieces · {summary.totalUnits} units · {fabrics.length} fabrics
          </p>
          <h1 className="mt-1 text-3xl sm:text-4xl font-display font-semibold tracking-tight text-[#121211]">
            Inventory Manager
          </h1>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-white border border-[#E6E2D8] self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('pieces')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
              activeTab === 'pieces'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            <span>Pieces Stock</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                activeTab === 'pieces' ? 'text-stone-300' : 'text-[#8C877E]'
              }`}
            >
              {items.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('fabrics')}
            className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
              activeTab === 'fabrics'
                ? 'bg-[#121211] text-[#F7F5F0]'
                : 'text-[#5C5852] hover:text-[#121211]'
            }`}
          >
            <span>Fabrics Stock</span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                activeTab === 'fabrics' ? 'text-stone-300' : 'text-[#8C877E]'
              }`}
            >
              {fabrics.length}
            </span>
          </button>
        </div>
      </div>

      {activeTab === 'fabrics' ? (
        <FabricsTab
          fabrics={fabrics}
          inventory={items}
          orders={orders}
          loading={fabricsLoading}
          settings={settings}
          user={user}
          onNotify={onNotify}
        />
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-[#5C5852] tabular-nums">
              {summary.totalSkus} catalog pieces · {summary.totalUnits} units ready for orders
            </p>
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                disabled={!fabrics.some((f) => f.meters > 0)}
                onClick={() => setStitchModalOpen(true)}
                title={
                  fabrics.some((f) => f.meters > 0)
                    ? 'Cut fabric meters and add stitched pieces into inventory'
                    : 'Add available fabric in Fabrics Stock first'
                }
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-45 text-xs sm:text-sm font-medium text-[#121211] inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
              >
                <Scissors className="w-4 h-4" />
                <span>Stitch from Fabric</span>
              </button>

              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => {
                  downloadInventoryCsv(filteredItems);
                  onNotify?.(`Exported ${filteredItems.length} stock items to CSV`);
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
                <span>Add Piece</span>
              </button>
            </div>
          </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
          <p className="text-xs font-medium text-[#5C5852]">Catalog Pieces</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-[#121211]">
            {summary.totalSkus}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Piece & color variants</p>
        </div>

        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 sm:p-5">
          <p className="text-xs font-medium text-[#5C5852]">Total Stock Units</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-emerald-900">
            {summary.totalUnits}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Auto-synced with orders</p>
        </div>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'low' ? 'ALL' : 'low')}
          className={`text-left bg-white border rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer ${
            stockFilter === 'low' ? 'border-amber-500' : 'border-[#E6E2D8] hover:border-[#C9C3B6]'
          }`}
        >
          <p className="text-xs font-medium text-[#5C5852]">Low Stock</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-amber-900">
            {summary.lowCount}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">At or below alert level</p>
        </button>

        <button
          type="button"
          onClick={() => setStockFilter(stockFilter === 'out' ? 'ALL' : 'out')}
          className={`text-left bg-white border rounded-2xl p-4 sm:p-5 transition-colors cursor-pointer ${
            stockFilter === 'out' ? 'border-rose-500' : 'border-[#E6E2D8] hover:border-[#C9C3B6]'
          }`}
        >
          <p className="text-xs font-medium text-[#5C5852]">Out of Stock</p>
          <p className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-rose-800">
            {summary.outCount}
          </p>
          <p className="mt-1 text-[11px] text-[#8C877E]">Needs restocking</p>
        </button>
      </div>

      {/* Part Tabs + Size / Age / Color Filters + Search */}
      <div className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3.5">
        {/* Part Selector Bar */}
        {items.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8C877E]">
                Parts
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="text-xs font-medium text-[#5C5852] hover:text-[#121211] underline underline-offset-2 cursor-pointer"
                >
                  Reset all filters
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPartFilter('ALL')}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap border transition-colors cursor-pointer ${
                  partFilter === 'ALL'
                    ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                    : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:text-[#121211]'
                }`}
              >
                <span>All Parts</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    partFilter === 'ALL' ? 'text-stone-300' : 'text-[#8C877E]'
                  }`}
                >
                  {items.length}
                </span>
              </button>

              {partTabs.map((part) => {
                const active = partFilter === part.id;
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => setPartFilter(active ? 'ALL' : part.id)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                        : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:text-[#121211]'
                    }`}
                  >
                    <span>{part.label}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        active ? 'text-stone-300' : 'text-[#8C877E]'
                      }`}
                    >
                      {part.skus}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Search + Scoped Patchwork / Color / Size & Age Filters for the Selected Part */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="relative sm:col-span-2 lg:col-span-6">
            <Search className="w-4 h-4 text-[#8C877E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search piece, part, patchwork, color, size / age, or notes..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            />
          </div>

          <div className="lg:col-span-2">
            <select
              value={patchworkFilter}
              onChange={(e) => setPatchworkFilter(e.target.value)}
              aria-label="Filter by patchwork or design"
              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            >
              <option value="ALL">
                {availablePatchworks.length > 0 ? 'All designs' : 'Design: Any'}
              </option>
              {availablePatchworks.map((pw) => (
                <option key={pw} value={pw}>
                  {pw}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value)}
              aria-label="Filter by color"
              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            >
              <option value="ALL">
                {availableColors.length > 0 ? 'All colors' : 'Color: Any'}
              </option>
              {availableColors.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <select
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value)}
              aria-label="Filter by size or age"
              className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
            >
              <option value="ALL">
                {availableSizes.length > 0 ? 'All sizes / ages' : 'Size / Age: Any'}
              </option>
              {availableSizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Stock State Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'All Stock', count: itemsInPart.length },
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
                  className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap border transition-colors cursor-pointer ${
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

          {items.length > 0 && (
            <p className="text-[11px] text-[#8C877E] tabular-nums">
              Showing {filteredItems.length} of {itemsInPart.length}{' '}
              {partFilter === 'ALL'
                ? 'pieces'
                : partFilter === UNASSIGNED_PART
                  ? 'unassigned pieces'
                  : partFilter}
            </p>
          )}
        </div>
      </div>

      {pageError && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
          {pageError}
        </div>
      )}

      {/* Inventory List */}
      {loading ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl p-5 space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-14 rounded-xl bg-[#F7F5F0] animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-16 text-center">
          <div className="mx-auto w-12 h-12 rounded-full bg-[#F7F5F0] border border-[#E6E2D8] flex items-center justify-center text-[#5C5852]">
            <Package className="w-5 h-5" />
          </div>
          <h2 className="mt-4 text-lg font-display font-semibold text-[#121211]">
            No stock pieces yet
          </h2>
          <p className="mt-1 text-sm text-[#5C5852] max-w-md mx-auto">
            Add your clothing pieces, parts, colors, sizes, and ages here. Shishu.clo will show them
            as live suggestions during order entry and update stock automatically.
          </p>
          <button
            type="button"
            onClick={() => openAddModal()}
            className="mt-5 min-h-[46px] px-6 py-2.5 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add your first piece</span>
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-white border border-[#E6E2D8] rounded-2xl px-6 py-14 text-center">
          <h2 className="text-base font-semibold text-[#121211]">No matching stock pieces</h2>
          <p className="mt-1 text-sm text-[#5C5852]">
            Try clearing your search or switching part, size, age, or color filters.
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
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
                    <th className="py-3.5 px-3.5">Piece</th>
                    <th className="py-3.5 px-3">Part</th>
                    <th className="py-3.5 px-3">Patchwork</th>
                    <th className="py-3.5 px-3">Color</th>
                    <th className="py-3.5 px-3">Size / Age</th>
                    <th className="py-3.5 px-3">Price</th>
                    <th className="py-3.5 px-3">Status</th>
                    <th className="py-3.5 px-3">Stock Qty</th>
                    <th className="py-3.5 px-3 text-right">Orders</th>
                    <th className="py-3.5 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE9E2] text-sm">
                  {filteredItems.map((item) => {
                    const state = getStockState(item);
                    const isBusy = busyItemId === item.id;
                    const itemOrders = ordersByItem.get(item.id);
                    const pending = itemOrders?.pendingUnits ?? 0;
                    const sold = itemOrders?.soldUnits ?? 0;
                    const totalLinked = itemOrders?.list.length ?? 0;
                    const effPart = getEffectiveInventoryPart(item);
                    const sizeDisplay = getCombinedInventorySizeLabel(item);

                    return (
                      <tr key={item.id} className="hover:bg-[#FAF9F5] transition-colors">
                        <td className="py-3 px-3.5">
                          <div className="flex items-center gap-3 max-w-[230px]">
                            <div className="w-10 h-10 rounded-lg overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                              <OrderPhoto
                                src={item.photoUrl}
                                alt={item.pieceName}
                                className="w-full h-full object-cover"
                                iconClassName="w-4 h-4 text-[#8C877E]"
                              />
                            </div>
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setInspectItemId(item.id)}
                                className="font-medium text-[#121211] hover:underline truncate block text-left cursor-pointer"
                              >
                                {item.pieceName}
                              </button>
                              {item.notes && (
                                <p className="text-xs text-[#8C877E] truncate">{item.notes}</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs font-medium text-[#5C5852]">
                          {effPart || '—'}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#5C5852]">
                          {item.patchwork || '—'}
                        </td>
                        <td className="py-3 px-3 text-xs font-medium text-[#121211]">
                          {item.color ? (
                            <span className="inline-flex items-center gap-1.5">
                              <ColorDot color={item.color} className="w-2.5 h-2.5" />
                              <span>{item.color}</span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#5C5852] whitespace-nowrap">
                          {sizeDisplay || '—'}
                        </td>
                        <td className="py-3 px-3 font-mono text-xs text-[#121211] tabular-nums">
                          {item.unitPrice
                            ? formatAmountDisplay(item.unitPrice, settings.currency)
                            : '—'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">{renderStockLabel(state)}</td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy || item.quantity <= 0}
                              onClick={() => handleStepQuantity(item, -1)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                              aria-label={`Decrease ${item.pieceName} stock`}
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>

                            {editingQtyId === item.id ? (
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                autoFocus
                                value={editingQtyVal}
                                onChange={(e) => setEditingQtyVal(e.target.value)}
                                onBlur={() => handleCommitInlineQty(item)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCommitInlineQty(item);
                                  if (e.key === 'Escape') setEditingQtyId(null);
                                }}
                                className="w-16 h-8 px-2 text-center rounded-lg border border-[#121211] bg-white font-mono text-xs font-semibold tabular-nums"
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingQtyId(item.id);
                                  setEditingQtyVal(String(item.quantity));
                                }}
                                title="Click to type exact quantity"
                                className="min-w-[44px] h-8 px-2 rounded-lg border border-[#ECE9E2] bg-[#FAF9F5] hover:border-[#C9C3B6] font-mono text-xs font-semibold tabular-nums text-[#121211] cursor-pointer"
                              >
                                {isBusy ? '...' : item.quantity}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleStepQuantity(item, 1)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                              aria-label={`Increase ${item.pieceName} stock`}
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspectItemId(item.id)}
                            className="text-[#5C5852] hover:text-[#121211] hover:underline cursor-pointer"
                          >
                            {totalLinked === 0
                              ? '0 orders'
                              : `${pending} active · ${sold} sold`}
                          </button>
                        </td>
                        <td className="py-3 px-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={item.quantity <= 0}
                              onClick={() => onCreateOrderFromStock(item)}
                              title={
                                item.quantity <= 0
                                  ? 'Restock to create order'
                                  : 'Create order using this piece'
                              }
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#121211] text-[#F7F5F0] hover:bg-[#272624] disabled:opacity-35 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ShoppingBag className="w-3.5 h-3.5" />
                              <span>Order</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openAddModal({
                                  part: effPart,
                                  patchwork: item.patchwork,
                                  pieceName: item.pieceName,
                                  color: item.color,
                                  size: getEffectiveInventorySize(item),
                                  ageGroup: item.ageGroup,
                                  unitPrice: item.unitPrice,
                                  lowStockThreshold: String(item.lowStockThreshold),
                                  photoUrl: item.photoUrl,
                                  photoPath: item.photoPath,
                                })
                              }
                              title="Duplicate to add another size, age, color, or part"
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-xs font-medium text-[#121211] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CopyPlus className="w-3.5 h-3.5" />
                              <span>Variant</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="w-8 h-8 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-[#5C5852] hover:text-[#121211] inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Edit ${item.pieceName}`}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(item)}
                              className="w-8 h-8 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 inline-flex items-center justify-center cursor-pointer"
                              aria-label={`Delete ${item.pieceName}`}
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
            {filteredItems.map((item) => {
              const state = getStockState(item);
              const isBusy = busyItemId === item.id;
              const itemOrders = ordersByItem.get(item.id);
              const pending = itemOrders?.pendingUnits ?? 0;
              const sold = itemOrders?.soldUnits ?? 0;
              const effPart = getEffectiveInventoryPart(item);
              const specs = [
                effPart,
                item.patchwork,
                item.color,
                getCombinedInventorySizeLabel(item),
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={item.id}
                  className="bg-white border border-[#E6E2D8] rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setInspectItemId(item.id)}
                      className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                    >
                      <div className="w-12 h-12 rounded-xl overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                        <OrderPhoto
                          src={item.photoUrl}
                          alt={item.pieceName}
                          className="w-full h-full object-cover"
                          iconClassName="w-4 h-4 text-[#8C877E]"
                        />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#121211] truncate">
                          {item.pieceName}
                        </h3>
                        <p className="text-xs text-[#5C5852] truncate mt-0.5">
                          {specs || 'No part/color/size'}
                          {item.unitPrice
                            ? ` · ${formatAmountDisplay(item.unitPrice, settings.currency)}`
                            : ''}
                        </p>
                      </div>
                    </button>
                    <div className="shrink-0">{renderStockLabel(state)}</div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#ECE9E2]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy || item.quantity <= 0}
                        onClick={() => handleStepQuantity(item, -1)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white active:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        aria-label="Decrease stock"
                      >
                        <Minus className="w-4 h-4" />
                      </button>

                      {editingQtyId === item.id ? (
                        <input
                          type="number"
                          min={0}
                          max={100000}
                          autoFocus
                          value={editingQtyVal}
                          onChange={(e) => setEditingQtyVal(e.target.value)}
                          onBlur={() => handleCommitInlineQty(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleCommitInlineQty(item);
                            if (e.key === 'Escape') setEditingQtyId(null);
                          }}
                          className="w-16 h-10 px-2 text-center rounded-xl border border-[#121211] bg-white font-mono text-sm font-semibold tabular-nums"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingQtyId(item.id);
                            setEditingQtyVal(String(item.quantity));
                          }}
                          className="min-w-[52px] h-10 px-3 rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] font-mono text-sm font-semibold tabular-nums text-[#121211] cursor-pointer"
                        >
                          {isBusy ? '...' : item.quantity}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStepQuantity(item, 1)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white active:bg-[#F7F5F0] disabled:opacity-40 flex items-center justify-center cursor-pointer"
                        aria-label="Increase stock"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={item.quantity <= 0}
                        onClick={() => onCreateOrderFromStock(item)}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] disabled:opacity-35 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>Order</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openAddModal({
                            part: effPart,
                            patchwork: item.patchwork,
                            pieceName: item.pieceName,
                            color: item.color,
                            size: getEffectiveInventorySize(item),
                            ageGroup: item.ageGroup,
                            unitPrice: item.unitPrice,
                            lowStockThreshold: String(item.lowStockThreshold),
                            photoUrl: item.photoUrl,
                            photoPath: item.photoPath,
                          })
                        }
                        title="Add another size, age, color, or part"
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white text-[#121211] flex items-center justify-center cursor-pointer"
                        aria-label="Add variant"
                      >
                        <CopyPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="w-10 h-10 rounded-xl border border-[#DDD8CE] bg-white text-[#5C5852] flex items-center justify-center cursor-pointer"
                        aria-label="Edit piece"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        className="w-10 h-10 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 flex items-center justify-center cursor-pointer"
                        aria-label="Delete piece"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[#8C877E] tabular-nums">
                    <button
                      type="button"
                      onClick={() => setInspectItemId(item.id)}
                      className="hover:text-[#121211] underline-offset-2 hover:underline cursor-pointer"
                    >
                      {pending > 0 || sold > 0
                        ? `${pending} active · ${sold} sold orders`
                        : '0 linked orders'}
                    </button>
                    <span>Updated {formatShortDate(item.updatedAt)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Piece Connected Orders & Restock Drawer/Modal */}
      {inspectItem && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-lg bg-white border border-[#E6E2D8] rounded-t-2xl sm:rounded-2xl max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-12 h-12 rounded-xl overflow-hidden border border-[#E6E2D8] bg-[#F7F5F0] shrink-0 flex items-center justify-center">
                  <OrderPhoto
                    src={inspectItem.photoUrl}
                    alt={inspectItem.pieceName}
                    className="w-full h-full object-cover"
                    iconClassName="w-5 h-5 text-[#8C877E]"
                  />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg font-display font-semibold text-[#121211] truncate">
                    {inspectItem.pieceName}
                  </h2>
                  <p className="text-xs text-[#5C5852]">
                    {[
                      getEffectiveInventoryPart(inspectItem),
                      inspectItem.patchwork,
                      inspectItem.color,
                      getCombinedInventorySizeLabel(inspectItem),
                      `${inspectItem.quantity} in stock`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectItemId(null)}
                className="min-h-[38px] min-w-[38px] rounded-xl border border-[#E6E2D8] hover:bg-[#F7F5F0] flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECE9E2] bg-[#FAF9F5] p-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={busyItemId === inspectItem.id}
                  onClick={() => handleStepQuantity(inspectItem, 1)}
                  className="min-h-[34px] px-3 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-xs font-medium cursor-pointer"
                >
                  +1 Stock
                </button>
                <button
                  type="button"
                  disabled={busyItemId === inspectItem.id}
                  onClick={() => handleStepQuantity(inspectItem, 5)}
                  className="min-h-[34px] px-3 rounded-lg border border-[#DDD8CE] bg-white hover:bg-[#F7F5F0] text-xs font-medium cursor-pointer"
                >
                  +5 Restock
                </button>
              </div>
              <button
                type="button"
                disabled={inspectItem.quantity <= 0}
                onClick={() => {
                  const target = inspectItem;
                  setInspectItemId(null);
                  onCreateOrderFromStock(target);
                }}
                className="min-h-[34px] px-3.5 rounded-lg bg-[#121211] text-[#F7F5F0] disabled:opacity-40 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>Create Order</span>
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#5C5852]">
                Connected Orders ({ordersByItem.get(inspectItem.id)?.list.length ?? 0})
              </p>

              {(ordersByItem.get(inspectItem.id)?.list.length ?? 0) === 0 ? (
                <p className="text-xs text-[#8C877E] py-6 text-center border border-dashed border-[#E6E2D8] rounded-xl">
                  No orders linked to this stock piece yet.
                </p>
              ) : (
                <div className="divide-y divide-[#ECE9E2] border border-[#E6E2D8] rounded-xl overflow-hidden">
                  {ordersByItem.get(inspectItem.id)!.list.map(({ order, itemQty, deducted }) => (
                    <button
                      key={order.id}
                      type="button"
                      onClick={() => {
                        setInspectItemId(null);
                        onSelectOrder(order);
                      }}
                      className="w-full text-left px-3.5 py-2.5 hover:bg-[#FAF9F5] flex items-center justify-between gap-3 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#121211] truncate">
                          <span className="font-mono">{order.orderNumber}</span> ·{' '}
                          {order.customerName || 'Unnamed customer'}
                        </p>
                        <p className="text-[11px] text-[#8C877E] mt-0.5 tabular-nums">
                          Qty {itemQty} · {formatShortDate(order.createdAt)} ·{' '}
                          {deducted ? 'Deducted' : 'Restored'}
                        </p>
                      </div>
                      <StatusBadge status={order.status} compact />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Stock Modal */}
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
                  Inventory Stock
                </p>
                <h2 className="text-xl font-display font-semibold text-[#121211]">
                  {editingItem ? 'Edit Stock Piece' : 'Add Stock Piece'}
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

            {!editingItem && (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#F7F5F0] border border-[#E6E2D8]">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('single');
                    setModalError(null);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    entryMode === 'single'
                      ? 'bg-[#121211] text-[#F7F5F0]'
                      : 'text-[#5C5852] hover:text-[#121211]'
                  }`}
                >
                  Single Piece
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('matrix');
                    setModalError(null);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    entryMode === 'matrix'
                      ? 'bg-[#121211] text-[#F7F5F0]'
                      : 'text-[#5C5852] hover:text-[#121211]'
                  }`}
                >
                  Bulk Size / Age Matrix
                </button>
              </div>
            )}

            {modalError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-800">
                {modalError}
              </div>
            )}

            {variantSavedHint && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-900">
                {variantSavedHint}
              </div>
            )}

            {/* Part + Quick Chips */}
            <div>
              <label htmlFor="invPart" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Part
              </label>
              <input
                id="invPart"
                type="text"
                maxLength={80}
                value={formValues.part}
                onChange={(e) => {
                  const nextPart = e.target.value;
                  setFormValues((v) => ({
                    ...v,
                    part: nextPart,
                    pieceName: pieceNameManual
                      ? v.pieceName
                      : buildAutoPieceName(v.color, nextPart),
                  }));
                }}
                placeholder="e.g. Cholo Bhoto Set, Bhoto, Suruwal"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {modalPartChips.map((partOption) => {
                  const selected =
                    formValues.part.trim().toLowerCase() === partOption.toLowerCase();
                  return (
                    <button
                      key={partOption}
                      type="button"
                      onClick={() =>
                        setFormValues((v) => ({
                          ...v,
                          part: partOption,
                          pieceName: pieceNameManual
                            ? v.pieceName
                            : buildAutoPieceName(v.color, partOption),
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                          : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#121211]/40'
                      }`}
                    >
                      {partOption}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Patchwork / Design */}
            <div>
              <label htmlFor="invPatchwork" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Patchwork / Design
              </label>
              <input
                id="invPatchwork"
                type="text"
                maxLength={80}
                value={formValues.patchwork}
                onChange={(e) => setFormValues((v) => ({ ...v, patchwork: e.target.value }))}
                placeholder="e.g. Floral Patchwork, Dhaka Border, Mirror Work, Plain"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {modalPatchworkChips.map((pw) => {
                  const selected =
                    formValues.patchwork.trim().toLowerCase() === pw.toLowerCase();
                  return (
                    <button
                      key={pw}
                      type="button"
                      onClick={() =>
                        setFormValues((v) => ({
                          ...v,
                          patchwork: selected ? '' : pw,
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                          : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#121211]/40'
                      }`}
                    >
                      {pw}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="invPieceName" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Piece / product name *
              </label>
              <input
                id="invPieceName"
                type="text"
                maxLength={160}
                autoFocus={!editingItem && !formValues.part}
                required
                value={formValues.pieceName}
                onChange={(e) => {
                  const val = e.target.value;
                  setPieceNameManual(val.trim().length > 0);
                  setFormValues((v) => ({ ...v, pieceName: val }));
                }}
                placeholder="e.g. Cream Bhoto, Cream Cholo Bhoto Set, Cream Suruwal"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
            </div>

            <div>
              <label htmlFor="invColor" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Color
              </label>
              <input
                id="invColor"
                type="text"
                maxLength={60}
                value={formValues.color}
                onChange={(e) => {
                  const nextColor = e.target.value;
                  setFormValues((v) => ({
                    ...v,
                    color: nextColor,
                    pieceName: pieceNameManual
                      ? v.pieceName
                      : buildAutoPieceName(nextColor, v.part),
                  }));
                }}
                placeholder="e.g. Cream, Ivory, Red"
                className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {modalColorChips.map((c) => {
                  const selected = formValues.color.trim().toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        setFormValues((v) => ({
                          ...v,
                          color: c,
                          pieceName: pieceNameManual
                            ? v.pieceName
                            : buildAutoPieceName(c, v.part),
                        }))
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                          : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#121211]/40'
                      }`}
                    >
                      <ColorDot color={c} className="w-2.5 h-2.5" />
                      <span>{c}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {editingItem || entryMode === 'single' ? (
              <>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label htmlFor="invSize" className="block text-xs font-medium text-[#5C5852]">
                      Size / Age (supports decimals like 1.5 Year)
                    </label>
                    {formValues.size.trim() && (
                      <button
                        type="button"
                        onClick={() => setFormValues((v) => ({ ...v, size: '' }))}
                        className="text-[11px] text-[#8C877E] hover:text-[#121211] cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {modalSizeChips.map((s) => {
                      const selected = formValues.size.trim().toLowerCase() === s.toLowerCase();
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setFormValues((v) => ({ ...v, size: selected ? '' : s }))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                              : 'bg-[#FAF9F5] text-[#5C5852] border-[#E6E2D8] hover:border-[#121211]/40'
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="invSize"
                      type="text"
                      maxLength={60}
                      value={formValues.size}
                      onChange={(e) => setFormValues((v) => ({ ...v, size: e.target.value }))}
                      placeholder="e.g. Newborn, 6-12M, 1.5 Year, M, Free Size"
                      className="flex-1 min-w-[180px] min-h-[42px] px-3.5 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm"
                    />
                    {/^\d+(?:\.\d+)?$/.test(formValues.size.trim()) && (
                      <button
                        type="button"
                        onClick={() =>
                          setFormValues((v) => ({ ...v, size: `${v.size.trim()} Year` }))
                        }
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#121211] bg-[#FAF9F5] hover:bg-[#EFECE5] text-xs font-medium text-[#121211] cursor-pointer shrink-0"
                      >
                        Use &ldquo;{formValues.size.trim()} Year&rdquo;
                      </button>
                    )}
                  </div>

                  {editingItem &&
                    Boolean(formValues.ageGroup.trim()) &&
                    formValues.ageGroup.trim().toLowerCase() !==
                      formValues.size.trim().toLowerCase() && (
                      <div className="mt-2.5">
                        <label
                          htmlFor="invLegacyAge"
                          className="block text-[11px] font-medium text-[#5C5852] mb-1"
                        >
                          Legacy Age Note
                        </label>
                        <input
                          id="invLegacyAge"
                          type="text"
                          maxLength={60}
                          value={formValues.ageGroup}
                          onChange={(e) =>
                            setFormValues((v) => ({ ...v, ageGroup: e.target.value }))
                          }
                          className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-xs"
                        />
                      </div>
                    )}
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="invQty" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                      Quantity
                    </label>
                    <input
                      id="invQty"
                      type="number"
                      min={0}
                      max={100000}
                      value={formValues.quantity}
                      onChange={(e) => setFormValues((v) => ({ ...v, quantity: e.target.value }))}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="invThreshold" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                      Low alert at
                    </label>
                    <input
                      id="invThreshold"
                      type="number"
                      min={0}
                      max={1000}
                      value={formValues.lowStockThreshold}
                      onChange={(e) =>
                        setFormValues((v) => ({ ...v, lowStockThreshold: e.target.value }))
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="invPrice" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                      Default price
                    </label>
                    <input
                      id="invPrice"
                      type="text"
                      maxLength={60}
                      value={formValues.unitPrice}
                      onChange={(e) => setFormValues((v) => ({ ...v, unitPrice: e.target.value }))}
                      placeholder="e.g. 2500"
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-[#DDD8CE] bg-[#FAF9F5] focus:bg-white focus:border-[#121211] focus:outline-none text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
              </>
            ) : (
              /* Bulk Size / Age Matrix */
              <div className="space-y-3 rounded-xl border border-[#E6E2D8] bg-[#FAF9F5] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#121211]">
                      Select Sizes / Ages &amp; Quantities
                    </p>
                    <p className="text-[11px] text-[#8C877E] tabular-nums">
                      {selectedMatrixRows.length} sizes selected · {selectedMatrixTotalUnits} total units
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[#5C5852]">Default qty</span>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={bulkDefaultQty}
                      onChange={(e) => setBulkDefaultQty(e.target.value)}
                      className="w-14 h-8 px-2 text-center rounded-lg border border-[#DDD8CE] bg-white font-mono text-xs tabular-nums"
                    />
                  </div>
                </div>

                {/* Quick Group Toggles */}
                <div className="flex flex-wrap gap-1.5">
                  {MATRIX_GROUPS.map((grp) => {
                    const active = grp.sizes.every((sz) => sz in matrixQuantities);
                    return (
                      <button
                        key={grp.label}
                        type="button"
                        onClick={() => handleSelectMatrixGroup(grp.sizes)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#121211] text-[#F7F5F0] border-[#121211]'
                            : 'bg-white text-[#5C5852] border-[#DDD8CE] hover:text-[#121211]'
                        }`}
                      >
                        {grp.label}
                      </button>
                    );
                  })}
                  {Object.keys(matrixQuantities).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMatrixQuantities({})}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#5C5852] hover:text-[#121211] underline underline-offset-2 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Size/Age Selection Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-0.5">
                  {allMatrixSizeOptions.map((sz) => {
                    const checked = sz in matrixQuantities;
                    return (
                      <div
                        key={sz}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border transition-colors ${
                          checked
                            ? 'border-[#121211] bg-white'
                            : 'border-[#E6E2D8] bg-white/70'
                        }`}
                      >
                        <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleMatrixSize(sz)}
                            className="w-3.5 h-3.5 accent-[#121211] shrink-0 cursor-pointer"
                          />
                          <span className="text-xs font-medium text-[#121211] truncate">{sz}</span>
                        </label>
                        {checked && (
                          <input
                            type="number"
                            min={0}
                            max={100000}
                            aria-label={`Quantity for ${sz}`}
                            value={matrixQuantities[sz]}
                            onChange={(e) =>
                              setMatrixQuantities((prev) => ({ ...prev, [sz]: e.target.value }))
                            }
                            className="w-12 h-7 px-1.5 text-center rounded-lg border border-[#DDD8CE] bg-[#FAF9F5] font-mono text-xs font-semibold tabular-nums"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Add custom decimal size to matrix */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={60}
                    value={customMatrixSizeInput}
                    onChange={(e) => setCustomMatrixSizeInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomMatrixSize();
                      }
                    }}
                    placeholder="Add custom size (e.g. 2.5 Year, 12-18M)"
                    className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-white text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomMatrixSize}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-white hover:bg-[#EFECE5] text-xs font-medium text-[#121211] cursor-pointer"
                  >
                    + Add Size
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div>
                    <label htmlFor="invThresholdBatch" className="block text-xs font-medium text-[#5C5852] mb-1">
                      Low alert at
                    </label>
                    <input
                      id="invThresholdBatch"
                      type="number"
                      min={0}
                      max={1000}
                      value={formValues.lowStockThreshold}
                      onChange={(e) =>
                        setFormValues((v) => ({ ...v, lowStockThreshold: e.target.value }))
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-white text-sm font-mono tabular-nums"
                    />
                  </div>

                  <div>
                    <label htmlFor="invPriceBatch" className="block text-xs font-medium text-[#5C5852] mb-1">
                      Default price
                    </label>
                    <input
                      id="invPriceBatch"
                      type="text"
                      maxLength={60}
                      value={formValues.unitPrice}
                      onChange={(e) => setFormValues((v) => ({ ...v, unitPrice: e.target.value }))}
                      placeholder="e.g. 2500"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-[#DDD8CE] bg-white text-sm font-mono tabular-nums"
                    />
                  </div>
                </div>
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
              <label htmlFor="invNotes" className="block text-xs font-medium text-[#5C5852] mb-1.5">
                Notes
              </label>
              <textarea
                id="invNotes"
                rows={2}
                maxLength={500}
                value={formValues.notes}
                onChange={(e) => setFormValues((v) => ({ ...v, notes: e.target.value }))}
                placeholder="Fabric details, supplier batch, rack location..."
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

              {!editingItem && entryMode === 'single' && (
                <button
                  type="button"
                  disabled={modalSubmitting || photoItems.some((p) => p.compressing)}
                  onClick={() => void saveModal(true)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-[#121211] bg-white text-[#121211] text-sm font-medium hover:bg-[#F7F5F0] disabled:opacity-60 cursor-pointer"
                >
                  Save &amp; Add Variant
                </button>
              )}

              <button
                type="submit"
                disabled={modalSubmitting || photoItems.some((p) => p.compressing)}
                className="min-h-[44px] px-6 py-2 rounded-xl bg-[#121211] text-[#F7F5F0] text-sm font-medium hover:bg-[#272624] disabled:opacity-60 inline-flex items-center gap-2 cursor-pointer"
              >
                {modalSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {modalSubmitting
                    ? 'Saving...'
                    : editingItem
                      ? 'Save Changes'
                      : entryMode === 'matrix'
                        ? `Add ${selectedMatrixRows.length || 0} Sizes`
                        : 'Add Piece'}
                </span>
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
              Remove {deleteTarget.pieceName}?
            </h3>
            <p className="text-sm text-[#5C5852] leading-relaxed">
              This removes{' '}
              <span className="font-medium text-[#121211]">
                {deleteTarget.pieceName}
                {deleteTarget.color ? ` (${deleteTarget.color})` : ''}
              </span>{' '}
              from your stock list. Existing orders keep their text details.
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
        open={stitchModalOpen}
        fabrics={fabrics}
        inventory={items}
        orders={orders}
        settings={settings}
        user={user}
        onClose={() => setStitchModalOpen(false)}
        onSuccess={(summaryMsg) => onNotify?.(summaryMsg)}
      />
        </>
      )}
    </div>
  );
}
