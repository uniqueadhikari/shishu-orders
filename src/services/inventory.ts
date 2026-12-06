import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OWNER_EMAIL, db } from '../firebase/config';
import { OperationType, handleFirestoreError } from '../firebase/errors';
import type {
  CashFlowPaymentMethod,
  FabricItem,
  InventoryFormValues,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import { isValidDateKey } from '../utils/date';
import {
  PATCHWORK_PRESETS,
  QUICK_SIZE_AGE_OPTIONS,
  STUDIO_PARTS,
  formatCombinedSizeAge,
  getEffectiveSizeAge,
  sortSizeLabels,
} from '../utils/payment';
import { CASHFLOW_PAYMENT_METHODS, roundMoney } from './cashflow';
import { roundFabricMeters } from './fabrics';
import { buildTeamEmails, type NewPhotoInput } from './orders';
import {
  compressImageToTarget,
  deleteStoragePaths,
  filterUnreferencedCleanupPaths,
  uploadPreparedOrderPhotos,
} from './storage';

function toDateSafe(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

export const INVENTORY_PART_PRESETS = STUDIO_PARTS;

export const INVENTORY_PATCHWORK_PRESETS = PATCHWORK_PRESETS;

export const INVENTORY_SIZE_AGE_PRESETS = QUICK_SIZE_AGE_OPTIONS;

export const INVENTORY_COLOR_PRESETS = [
  'Cream',
  'Ivory',
  'White',
  'Red',
  'Pink',
  'Green',
  'Yellow',
  'Blue',
] as const;

export function inferInventoryPart(
  pieceName: string,
  savedPart?: string,
  savedCategory?: string
): string {
  const explicit = (savedPart ?? '').trim() || (savedCategory ?? '').trim();
  if (explicit) return explicit.slice(0, 80);

  const normalized = pieceName.trim().toLowerCase();
  if (!normalized) return '';

  if (/cholo\s*[-/&]?\s*bhoto(\s*set)?/i.test(normalized)) return 'Cholo Bhoto Set';
  if (/daura\s*[-/&]?\s*suruwal/i.test(normalized)) return 'Daura Suruwal';
  if (/gunyu\s*[-/&]?\s*cholo/i.test(normalized)) return 'Gunyu Cholo';
  if (/\bbhoto\b/i.test(normalized)) return 'Bhoto';
  if (/\bsuruwal\b/i.test(normalized)) return 'Suruwal';
  if (/\bcholo\b/i.test(normalized)) return 'Cholo';
  if (/\bdaura\b/i.test(normalized)) return 'Daura';
  if (/\bkurta(\s*set)?\b/i.test(normalized)) return 'Kurta Set';
  return '';
}

export function getEffectiveInventoryPart(
  item: Pick<InventoryItem, 'pieceName' | 'part' | 'category'>
): string {
  return inferInventoryPart(item.pieceName, item.part, item.category);
}

export function getEffectiveInventorySize(
  item: Pick<InventoryItem, 'size' | 'ageGroup'>
): string {
  return getEffectiveSizeAge(item.size, item.ageGroup);
}

export function getCombinedInventorySizeLabel(
  item: Pick<InventoryItem, 'size' | 'ageGroup'>
): string {
  return formatCombinedSizeAge(item.size, item.ageGroup);
}

function mapDocToInventoryItem(id: string, data: Record<string, unknown>): InventoryItem {
  const qty = Number(data.quantity ?? 0);
  const threshold = Number(data.lowStockThreshold ?? 3);
  const rawPart = String(data.part ?? data.category ?? '');
  return {
    id,
    pieceName: String(data.pieceName ?? ''),
    part: rawPart,
    category: String(data.category ?? ''),
    patchwork: String(data.patchwork ?? ''),
    color: String(data.color ?? ''),
    size: String(data.size ?? ''),
    ageGroup: String(data.ageGroup ?? ''),
    quantity: Number.isFinite(qty) && qty >= 0 ? Math.floor(qty) : 0,
    lowStockThreshold: Number.isFinite(threshold) && threshold >= 0 ? Math.floor(threshold) : 3,
    unitPrice: String(data.unitPrice ?? ''),
    photoUrl: String(data.photoUrl ?? ''),
    photoPath: String(data.photoPath ?? ''),
    notes: String(data.notes ?? ''),
    createdAt: toDateSafe(data.createdAt),
    updatedAt: toDateSafe(data.updatedAt),
    createdByUid: String(data.createdByUid ?? ''),
    teamEmails: Array.isArray(data.teamEmails) ? data.teamEmails.map(String) : [OWNER_EMAIL],
  };
}

export type StockState = 'out' | 'low' | 'ok';

export function getStockState(item: Pick<InventoryItem, 'quantity' | 'lowStockThreshold'>): StockState {
  if (item.quantity <= 0) return 'out';
  if (item.quantity <= item.lowStockThreshold) return 'low';
  return 'ok';
}

export function validateInventoryForm(values: InventoryFormValues): string | null {
  const piece = values.pieceName.trim();
  if (!piece) return 'Please enter a piece name.';
  if (piece.length > 160) return 'Piece name must be 160 characters or fewer.';
  if ((values.part ?? '').trim().length > 80) return 'Part name must be 80 characters or fewer.';
  if ((values.patchwork ?? '').trim().length > 80) {
    return 'Patchwork / design must be 80 characters or fewer.';
  }
  if (values.color.trim().length > 60) return 'Color must be 60 characters or fewer.';
  if (values.size.trim().length > 60) return 'Size / age must be 60 characters or fewer.';
  if ((values.ageGroup ?? '').trim().length > 60) return 'Legacy age note must be 60 characters or fewer.';
  if (values.unitPrice.trim().length > 60) return 'Price must be 60 characters or fewer.';
  if (values.notes.length > 500) return 'Notes must be 500 characters or fewer.';

  const qtyRaw = values.quantity.trim();
  const qty = qtyRaw === '' ? 0 : Number(qtyRaw);
  if (!Number.isFinite(qty) || qty < 0 || qty > 100000 || !Number.isInteger(qty)) {
    return 'Quantity must be a whole number between 0 and 100,000.';
  }

  const thresholdRaw = values.lowStockThreshold.trim();
  const threshold = thresholdRaw === '' ? 3 : Number(thresholdRaw);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1000 || !Number.isInteger(threshold)) {
    return 'Low stock alert must be a whole number between 0 and 1,000.';
  }

  return null;
}

export function subscribeToInventory(
  userEmail: string,
  onData: (items: InventoryItem[]) => void,
  onError: (error: unknown) => void
): () => void {
  const normalized = userEmail.trim().toLowerCase();
  const isOwner = normalized === OWNER_EMAIL;

  const q = isOwner
    ? query(collection(db, 'inventory'), orderBy('updatedAt', 'desc'))
    : query(collection(db, 'inventory'), where('teamEmails', 'array-contains', normalized));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) =>
        mapDocToInventoryItem(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      const sizeRankMap = new Map<string, number>();
      const uniqueSizes = Array.from(
        new Set(items.map((item) => getEffectiveInventorySize(item)).filter(Boolean))
      );
      sortSizeLabels(uniqueSizes).forEach((sz, idx) => sizeRankMap.set(sz.toLowerCase(), idx));

      items.sort((a, b) => {
        const partCmp = getEffectiveInventoryPart(a).localeCompare(getEffectiveInventoryPart(b));
        if (partCmp !== 0) return partCmp;
        const pieceCmp = a.pieceName.localeCompare(b.pieceName);
        if (pieceCmp !== 0) return pieceCmp;
        const pwCmp = a.patchwork.localeCompare(b.patchwork);
        if (pwCmp !== 0) return pwCmp;
        const colorCmp = a.color.localeCompare(b.color);
        if (colorCmp !== 0) return colorCmp;
        const sa = getEffectiveInventorySize(a).toLowerCase();
        const sb = getEffectiveInventorySize(b).toLowerCase();
        const ra = sizeRankMap.get(sa) ?? 9999;
        const rb = sizeRankMap.get(sb) ?? 9999;
        if (ra !== rb) return ra - rb;
        return sa.localeCompare(sb);
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'inventory');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createInventoryItem(
  values: InventoryFormValues,
  photoInput: NewPhotoInput | null,
  user: User,
  settings: StoreSettings,
  existingPhoto?: { url: string; path?: string } | null
): Promise<InventoryItem> {
  const validationError = validateInventoryForm(values);
  if (validationError) {
    throw new Error(validationError);
  }

  const newRef = doc(collection(db, 'inventory'));
  const itemId = newRef.id;
  const teamEmails = buildTeamEmails(settings, user.email);

  let photoUrl = existingPhoto?.url?.trim() ?? '';
  let photoPath =
    existingPhoto?.path?.trim() ?? (photoUrl.startsWith('fsphoto:') ? photoUrl : '');
  let uploadedNewPhoto = false;

  if (!photoUrl && photoInput) {
    const compressed = 'blob' in photoInput ? photoInput : await compressImageToTarget(photoInput);
    const uploaded = await uploadPreparedOrderPhotos(`inv_${itemId}`, [compressed], user, teamEmails);
    if (uploaded[0]) {
      photoUrl = uploaded[0].url;
      photoPath = uploaded[0].path;
      uploadedNewPhoto = true;
    }
  }

  const quantity = values.quantity.trim() === '' ? 0 : Math.floor(Number(values.quantity.trim()));
  const lowStockThreshold =
    values.lowStockThreshold.trim() === ''
      ? 3
      : Math.floor(Number(values.lowStockThreshold.trim()));

  const cleanPieceName = values.pieceName.trim().slice(0, 160);
  const cleanPart = (values.part ?? '').trim().slice(0, 80);
  const cleanPatchwork = (values.patchwork ?? '').trim().slice(0, 80);
  const cleanColor = values.color.trim().slice(0, 60);
  const cleanSize = values.size.trim().slice(0, 60);
  const cleanAgeGroup = (values.ageGroup ?? '').trim().slice(0, 60);

  try {
    await setDoc(newRef, {
      id: itemId,
      pieceName: cleanPieceName,
      part: cleanPart,
      category: cleanPart,
      patchwork: cleanPatchwork,
      color: cleanColor,
      size: cleanSize,
      ageGroup: cleanAgeGroup,
      quantity,
      lowStockThreshold,
      unitPrice: values.unitPrice.trim().slice(0, 60),
      photoUrl,
      photoPath,
      notes: values.notes.trim().slice(0, 500),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: user.uid,
      teamEmails,
    });
  } catch (error) {
    if (uploadedNewPhoto && photoPath) {
      await deleteStoragePaths([photoPath]);
    }
    handleFirestoreError(error, OperationType.CREATE, `inventory/${itemId}`);
  }

  const now = new Date();
  return {
    id: itemId,
    pieceName: cleanPieceName,
    part: cleanPart,
    category: cleanPart,
    patchwork: cleanPatchwork,
    color: cleanColor,
    size: cleanSize,
    ageGroup: cleanAgeGroup,
    quantity,
    lowStockThreshold,
    unitPrice: values.unitPrice.trim().slice(0, 60),
    photoUrl,
    photoPath,
    notes: values.notes.trim().slice(0, 500),
    createdAt: now,
    updatedAt: now,
    createdByUid: user.uid,
    teamEmails,
  };
}

export interface BatchSizeQuantityRow {
  size: string;
  quantity: number;
}

export async function createInventoryBatch(
  baseValues: Omit<InventoryFormValues, 'size' | 'ageGroup' | 'quantity'>,
  rows: BatchSizeQuantityRow[],
  photoInput: NewPhotoInput | null,
  user: User,
  settings: StoreSettings,
  existingPhoto?: { url: string; path?: string } | null
): Promise<InventoryItem[]> {
  if (rows.length === 0) {
    throw new Error('Select at least one size / age to add.');
  }
  if (rows.length > 50) {
    throw new Error('Maximum 50 size variants can be created in a single batch.');
  }

  const seenSizes = new Set<string>();
  const cleanedRows: BatchSizeQuantityRow[] = [];

  for (const row of rows) {
    const cleanSize = row.size.trim().slice(0, 60);
    if (!cleanSize) {
      throw new Error('Every selected size / age row must have a size label.');
    }
    const key = cleanSize.toLowerCase();
    if (seenSizes.has(key)) {
      throw new Error(`Duplicate size "${cleanSize}" in batch.`);
    }
    seenSizes.add(key);

    const qty = Math.floor(Number(row.quantity));
    if (!Number.isFinite(qty) || qty < 0 || qty > 100000) {
      throw new Error(`Quantity for ${cleanSize} must be a whole number between 0 and 100,000.`);
    }

    const rowValidation = validateInventoryForm({
      ...baseValues,
      size: cleanSize,
      ageGroup: '',
      quantity: String(qty),
    });
    if (rowValidation) {
      throw new Error(rowValidation);
    }

    cleanedRows.push({ size: cleanSize, quantity: qty });
  }

  const teamEmails = buildTeamEmails(settings, user.email);
  const refs = cleanedRows.map(() => doc(collection(db, 'inventory')));

  let photoUrl = existingPhoto?.url?.trim() ?? '';
  let photoPath =
    existingPhoto?.path?.trim() ?? (photoUrl.startsWith('fsphoto:') ? photoUrl : '');
  let uploadedNewPhoto = false;

  if (!photoUrl && photoInput && refs[0]) {
    const compressed = 'blob' in photoInput ? photoInput : await compressImageToTarget(photoInput);
    const uploaded = await uploadPreparedOrderPhotos(
      `inv_${refs[0].id}`,
      [compressed],
      user,
      teamEmails
    );
    if (uploaded[0]) {
      photoUrl = uploaded[0].url;
      photoPath = uploaded[0].path;
      uploadedNewPhoto = true;
    }
  }

  const lowStockThreshold =
    baseValues.lowStockThreshold.trim() === ''
      ? 3
      : Math.floor(Number(baseValues.lowStockThreshold.trim()));
  const cleanPieceName = baseValues.pieceName.trim().slice(0, 160);
  const cleanPart = (baseValues.part ?? '').trim().slice(0, 80);
  const cleanPatchwork = (baseValues.patchwork ?? '').trim().slice(0, 80);
  const cleanColor = baseValues.color.trim().slice(0, 60);
  const cleanPrice = baseValues.unitPrice.trim().slice(0, 60);
  const cleanNotes = baseValues.notes.trim().slice(0, 500);

  const batch = writeBatch(db);
  for (let i = 0; i < cleanedRows.length; i++) {
    const row = cleanedRows[i];
    const ref = refs[i];
    batch.set(ref, {
      id: ref.id,
      pieceName: cleanPieceName,
      part: cleanPart,
      category: cleanPart,
      patchwork: cleanPatchwork,
      color: cleanColor,
      size: row.size,
      ageGroup: '',
      quantity: row.quantity,
      lowStockThreshold,
      unitPrice: cleanPrice,
      photoUrl,
      photoPath,
      notes: cleanNotes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: user.uid,
      teamEmails,
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    if (uploadedNewPhoto && photoPath) {
      await deleteStoragePaths([photoPath]);
    }
    handleFirestoreError(error, OperationType.CREATE, 'inventory/batch');
  }

  const now = new Date();
  return cleanedRows.map((row, idx) => ({
    id: refs[idx].id,
    pieceName: cleanPieceName,
    part: cleanPart,
    category: cleanPart,
    patchwork: cleanPatchwork,
    color: cleanColor,
    size: row.size,
    ageGroup: '',
    quantity: row.quantity,
    lowStockThreshold,
    unitPrice: cleanPrice,
    photoUrl,
    photoPath,
    notes: cleanNotes,
    createdAt: now,
    updatedAt: now,
    createdByUid: user.uid,
    teamEmails,
  }));
}

export async function updateInventoryItem(
  existingItem: InventoryItem,
  values: InventoryFormValues,
  keptPhotoUrl: string,
  keptPhotoPath: string,
  newPhotoInput: NewPhotoInput | null,
  removedPhotoPath: string,
  user: User,
  allOrders: Order[] = [],
  allInventory: InventoryItem[] = [],
  allFabrics: FabricItem[] = []
): Promise<void> {
  const validationError = validateInventoryForm(values);
  if (validationError) {
    throw new Error(validationError);
  }

  let finalPhotoUrl = keptPhotoUrl;
  let finalPhotoPath = keptPhotoPath;
  let newlyUploadedPath = '';

  if (newPhotoInput) {
    const compressed = 'blob' in newPhotoInput ? newPhotoInput : await compressImageToTarget(newPhotoInput);
    const uploaded = await uploadPreparedOrderPhotos(
      `inv_${existingItem.id}`,
      [compressed],
      user,
      existingItem.teamEmails
    );
    if (uploaded[0]) {
      finalPhotoUrl = uploaded[0].url;
      finalPhotoPath = uploaded[0].path;
      newlyUploadedPath = uploaded[0].path;
    }
  }

  const quantity = values.quantity.trim() === '' ? 0 : Math.floor(Number(values.quantity.trim()));
  const lowStockThreshold =
    values.lowStockThreshold.trim() === ''
      ? 3
      : Math.floor(Number(values.lowStockThreshold.trim()));

  const cleanPart = (values.part ?? '').trim().slice(0, 80);
  const cleanPatchwork = (values.patchwork ?? '').trim().slice(0, 80);

  const itemRef = doc(db, 'inventory', existingItem.id);
  try {
    await updateDoc(itemRef, {
      pieceName: values.pieceName.trim().slice(0, 160),
      part: cleanPart,
      category: cleanPart,
      patchwork: cleanPatchwork,
      color: values.color.trim().slice(0, 60),
      size: values.size.trim().slice(0, 60),
      ageGroup: (values.ageGroup ?? '').trim().slice(0, 60),
      quantity,
      lowStockThreshold,
      unitPrice: values.unitPrice.trim().slice(0, 60),
      photoUrl: finalPhotoUrl,
      photoPath: finalPhotoPath,
      notes: values.notes.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (newlyUploadedPath) {
      await deleteStoragePaths([newlyUploadedPath]);
    }
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${existingItem.id}`);
  }

  if (
    removedPhotoPath ||
    (existingItem.photoUrl && existingItem.photoUrl !== finalPhotoUrl) ||
    (existingItem.photoPath && existingItem.photoPath !== finalPhotoPath)
  ) {
    const remainingInv = allInventory.filter((inv) => inv.id !== existingItem.id);
    const cleanupTargets = filterUnreferencedCleanupPaths(
      [
        { url: existingItem.photoUrl, path: existingItem.photoPath },
        ...(removedPhotoPath ? [{ path: removedPhotoPath }] : []),
      ],
      allOrders,
      remainingInv,
      { urls: finalPhotoUrl ? [finalPhotoUrl] : [], paths: finalPhotoPath ? [finalPhotoPath] : [] },
      allFabrics
    );
    if (cleanupTargets.length > 0) {
      void deleteStoragePaths(cleanupTargets);
    }
  }
}

export async function adjustInventoryQuantity(itemId: string, nextQuantity: number): Promise<void> {
  const safeQty = Math.max(0, Math.min(100000, Math.floor(nextQuantity)));
  const itemRef = doc(db, 'inventory', itemId);
  try {
    await updateDoc(itemRef, {
      quantity: safeQty,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${itemId}`);
  }
}

export interface StitchFromFabricParams {
  fabricId: string;
  metersCut: number;
  targetMode: 'existing' | 'new';
  existingItemId?: string;
  newPieceValues?: InventoryFormValues;
  newPiecePhotoInput?: NewPhotoInput | null;
  existingPhoto?: { url: string; path?: string } | null;
  quantityAdded: number;
  tailoringExpense?: {
    amount: number;
    paymentMethod: CashFlowPaymentMethod;
    entryDate: string;
    notes?: string;
  } | null;
  user: User;
  settings: StoreSettings;
}

export interface StitchFromFabricResult {
  fabricName: string;
  remainingMeters: number;
  unit: FabricItem['unit'];
  nextPieceQuantity: number;
  pieceLabel: string;
  expenseLogged: boolean;
}

class StitchValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StitchValidationError';
  }
}

export async function stitchFromFabric(
  params: StitchFromFabricParams
): Promise<StitchFromFabricResult> {
  const metersCut = roundFabricMeters(params.metersCut);
  if (!Number.isFinite(metersCut) || metersCut <= 0) {
    throw new Error('Enter a fabric length greater than 0 to cut.');
  }

  const quantityAdded = Math.floor(Number(params.quantityAdded));
  if (!Number.isFinite(quantityAdded) || quantityAdded < 1 || quantityAdded > 100000) {
    throw new Error('Stitched piece quantity must be a whole number of at least 1.');
  }

  if (params.targetMode === 'existing') {
    if (!params.existingItemId?.trim()) {
      throw new Error('Please choose an existing piece SKU to restock.');
    }
  } else {
    if (!params.newPieceValues) {
      throw new Error('Please enter details for the new stitched piece.');
    }
    const err = validateInventoryForm({
      ...params.newPieceValues,
      quantity: String(quantityAdded),
    });
    if (err) {
      throw new Error(err);
    }
  }

  if (params.tailoringExpense) {
    const amt = roundMoney(params.tailoringExpense.amount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > 100000000) {
      throw new Error('Tailoring expense amount must be greater than 0.');
    }
    if (!isValidDateKey(params.tailoringExpense.entryDate)) {
      throw new Error('Please select a valid expense date.');
    }
    if (!CASHFLOW_PAYMENT_METHODS.includes(params.tailoringExpense.paymentMethod)) {
      throw new Error('Please select a valid payment method.');
    }
  }

  const teamEmails = buildTeamEmails(params.settings, params.user.email);
  const newPieceRef = params.targetMode === 'new' ? doc(collection(db, 'inventory')) : null;
  const expenseRef = params.tailoringExpense ? doc(collection(db, 'cashflow')) : null;

  let photoUrl = params.existingPhoto?.url?.trim() ?? '';
  let photoPath =
    params.existingPhoto?.path?.trim() ?? (photoUrl.startsWith('fsphoto:') ? photoUrl : '');
  let uploadedNewPhoto = false;

  if (params.targetMode === 'new' && newPieceRef && !photoUrl && params.newPiecePhotoInput) {
    const compressed =
      'blob' in params.newPiecePhotoInput
        ? params.newPiecePhotoInput
        : await compressImageToTarget(params.newPiecePhotoInput);
    const uploaded = await uploadPreparedOrderPhotos(
      `inv_${newPieceRef.id}`,
      [compressed],
      params.user,
      teamEmails
    );
    if (uploaded[0]) {
      photoUrl = uploaded[0].url;
      photoPath = uploaded[0].path;
      uploadedNewPhoto = true;
    }
  }

  const fabricRef = doc(db, 'fabrics', params.fabricId);

  try {
    let result: StitchFromFabricResult = {
      fabricName: '',
      remainingMeters: 0,
      unit: 'meters',
      nextPieceQuantity: quantityAdded,
      pieceLabel: '',
      expenseLogged: false,
    };

    await runTransaction(db, async (tx) => {
      const fabricSnap = await tx.get(fabricRef);
      if (!fabricSnap.exists()) {
        throw new StitchValidationError('Selected fabric roll no longer exists.');
      }

      const fabricData = fabricSnap.data();
      const fabricName = String(fabricData.fabricName ?? 'Fabric');
      const fabricUnit: FabricItem['unit'] = fabricData.unit === 'yards' ? 'yards' : 'meters';
      const availableMeters = roundFabricMeters(Number(fabricData.meters ?? 0));

      if (availableMeters + 0.0001 < metersCut) {
        throw new StitchValidationError(
          `Only ${availableMeters} ${fabricUnit === 'yards' ? 'yd' : 'm'} available on ${fabricName} (tried to cut ${metersCut}).`
        );
      }

      const nextMeters = roundFabricMeters(Math.max(0, availableMeters - metersCut));

      let pieceLabel = '';
      let nextPieceQuantity = quantityAdded;

      if (params.targetMode === 'existing' && params.existingItemId) {
        const invRef = doc(db, 'inventory', params.existingItemId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists()) {
          throw new StitchValidationError('Selected target piece no longer exists.');
        }
        const invData = invSnap.data();
        const currentQty = Math.max(0, Math.floor(Number(invData.quantity ?? 0)));
        nextPieceQuantity = Math.min(100000, currentQty + quantityAdded);
        pieceLabel = [
          String(invData.pieceName ?? ''),
          String(invData.color ?? ''),
          String(invData.size ?? invData.ageGroup ?? ''),
        ]
          .filter(Boolean)
          .join(' · ');

        tx.update(invRef, {
          quantity: nextPieceQuantity,
          updatedAt: serverTimestamp(),
        });
      } else if (params.targetMode === 'new' && newPieceRef && params.newPieceValues) {
        const v = params.newPieceValues;
        const cleanPieceName = v.pieceName.trim().slice(0, 160);
        const cleanPart = (v.part ?? '').trim().slice(0, 80);
        const cleanPatchwork = (v.patchwork ?? '').trim().slice(0, 80);
        const cleanColor = v.color.trim().slice(0, 60);
        const cleanSize = v.size.trim().slice(0, 60);
        const lowStockThreshold =
          v.lowStockThreshold.trim() === '' ? 3 : Math.floor(Number(v.lowStockThreshold.trim()));

        pieceLabel = [cleanPieceName, cleanColor, cleanSize].filter(Boolean).join(' · ');
        tx.set(newPieceRef, {
          id: newPieceRef.id,
          pieceName: cleanPieceName,
          part: cleanPart,
          category: cleanPart,
          patchwork: cleanPatchwork,
          color: cleanColor,
          size: cleanSize,
          ageGroup: '',
          quantity: quantityAdded,
          lowStockThreshold,
          unitPrice: v.unitPrice.trim().slice(0, 60),
          photoUrl,
          photoPath,
          notes: v.notes.trim().slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdByUid: params.user.uid,
          teamEmails,
        });
      }

      tx.update(fabricRef, {
        meters: nextMeters,
        updatedAt: serverTimestamp(),
      });

      if (params.tailoringExpense && expenseRef) {
        const amt = roundMoney(params.tailoringExpense.amount);
        const expenseTitle = `Stitched ${quantityAdded}× ${pieceLabel || 'pieces'} (${metersCut} ${fabricUnit === 'yards' ? 'yd' : 'm'} ${fabricName})`.slice(
          0,
          160
        );
        tx.set(expenseRef, {
          id: expenseRef.id,
          type: 'expense',
          title: expenseTitle,
          category: 'Tailoring & Stitching',
          amount: amt,
          entryDate: params.tailoringExpense.entryDate.trim(),
          paymentMethod: params.tailoringExpense.paymentMethod,
          linkedFabricId: params.fabricId,
          notes: (params.tailoringExpense.notes ?? '').trim().slice(0, 500),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdByUid: params.user.uid,
          teamEmails,
        });
      }

      result = {
        fabricName,
        remainingMeters: nextMeters,
        unit: fabricUnit,
        nextPieceQuantity,
        pieceLabel,
        expenseLogged: Boolean(params.tailoringExpense),
      };
    });

    return result;
  } catch (error) {
    if (uploadedNewPhoto && photoPath) {
      await deleteStoragePaths([photoPath]);
    }
    if (error instanceof StitchValidationError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `fabrics/${params.fabricId}`);
  }
}

export async function deleteInventoryItem(
  item: InventoryItem,
  allOrders: Order[] = [],
  allInventory: InventoryItem[] = [],
  allFabrics: FabricItem[] = []
): Promise<void> {
  const itemRef = doc(db, 'inventory', item.id);
  try {
    await deleteDoc(itemRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `inventory/${item.id}`);
  }
  const remainingInv = allInventory.filter((inv) => inv.id !== item.id);
  const cleanupTargets = filterUnreferencedCleanupPaths(
    [{ url: item.photoUrl, path: item.photoPath }],
    allOrders,
    remainingInv,
    undefined,
    allFabrics
  );
  if (cleanupTargets.length > 0) {
    await deleteStoragePaths(cleanupTargets);
  }
}
