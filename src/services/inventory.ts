import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { MAX_ADMIN_EMAILS, OWNER_EMAIL, db } from '../firebase/config';
import { OperationType, handleFirestoreError } from '../firebase/errors';
import type { FabricItem, InventoryFormValues, InventoryItem, Order, StoreSettings } from '../types/order';
import {
  PATCHWORK_PRESETS,
  QUICK_SIZE_AGE_OPTIONS,
  STUDIO_COLORS,
  STUDIO_PARTS,
  formatCombinedSizeAge,
  getEffectivePartLabel,
  getEffectiveSizeAge,
} from '../utils/payment';
import { buildTeamEmails, type NewPhotoInput } from './orders';
import {
  compressImageToTarget,
  deleteStoragePaths,
  filterUnreferencedCleanupPaths,
  uploadPreparedOrderPhotos,
} from './storage';

export const INVENTORY_PART_PRESETS = STUDIO_PARTS;
export const INVENTORY_PATCHWORK_PRESETS = PATCHWORK_PRESETS;
export const INVENTORY_COLOR_PRESETS = STUDIO_COLORS;
export const INVENTORY_SIZE_AGE_PRESETS = QUICK_SIZE_AGE_OPTIONS;

export interface BatchSizeQuantityRow {
  size: string;
  quantity: number;
}

export function getEffectiveInventoryPart(
  item: Pick<InventoryItem, 'part' | 'category'>
): string {
  return getEffectivePartLabel(item.part, item.category);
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

function toDateSafe(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapDocToInventoryItem(id: string, data: Record<string, unknown>): InventoryItem {
  const qty = Number(data.quantity ?? 0);
  const threshold = Number(data.lowStockThreshold ?? 3);
  return {
    id,
    pieceName: String(data.pieceName ?? ''),
    part: String(data.part ?? ''),
    category: data.category ? String(data.category) : undefined,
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
  if (values.part.trim().length > 80) return 'Part must be 80 characters or fewer.';
  if (values.patchwork.trim().length > 80) return 'Patchwork / Design must be 80 characters or fewer.';
  if (values.color.trim().length > 60) return 'Color must be 60 characters or fewer.';
  if (values.size.trim().length > 60) return 'Size / Age must be 60 characters or fewer.';
  if (values.ageGroup.trim().length > 80) return 'Age group must be 80 characters or fewer.';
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
  _userEmail: string,
  onData: (items: InventoryItem[]) => void,
  onError: (error: unknown) => void
): () => void {
  const q = query(collection(db, 'inventory'), orderBy('updatedAt', 'desc'));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) =>
        mapDocToInventoryItem(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        const pieceCmp = a.pieceName.localeCompare(b.pieceName);
        if (pieceCmp !== 0) return pieceCmp;
        return a.color.localeCompare(b.color);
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

  const part = values.part.trim();
  const patchwork = values.patchwork.trim();
  const ageGroup = values.ageGroup.trim();

  try {
    await setDoc(newRef, {
      id: itemId,
      pieceName: values.pieceName.trim(),
      part,
      patchwork,
      color: values.color.trim(),
      size: values.size.trim(),
      ageGroup,
      quantity,
      lowStockThreshold,
      unitPrice: values.unitPrice.trim(),
      photoUrl,
      photoPath,
      notes: values.notes.trim(),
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
    pieceName: values.pieceName.trim(),
    part,
    patchwork,
    color: values.color.trim(),
    size: values.size.trim(),
    ageGroup,
    quantity,
    lowStockThreshold,
    unitPrice: values.unitPrice.trim(),
    photoUrl,
    photoPath,
    notes: values.notes.trim(),
    createdAt: now,
    updatedAt: now,
    createdByUid: user.uid,
    teamEmails,
  };
}

export async function createInventoryBatch(
  baseValues: {
    pieceName: string;
    part: string;
    patchwork: string;
    color: string;
    lowStockThreshold: string;
    unitPrice: string;
    notes: string;
  },
  rows: BatchSizeQuantityRow[],
  photoInput: NewPhotoInput | null,
  user: User,
  settings: StoreSettings,
  existingPhoto?: { url: string; path?: string } | null
): Promise<InventoryItem[]> {
  if (rows.length === 0) {
    throw new Error('Select at least one Size / Age in the matrix.');
  }
  const pieceName = baseValues.pieceName.trim();
  if (!pieceName) {
    throw new Error('Please enter a piece name.');
  }
  if (pieceName.length > 160) {
    throw new Error('Piece name must be 160 characters or fewer.');
  }

  const thresholdRaw = baseValues.lowStockThreshold.trim();
  const lowStockThreshold =
    thresholdRaw === ''
      ? 3
      : Math.max(0, Math.min(1000, Math.floor(Number(thresholdRaw))));
  if (!Number.isFinite(lowStockThreshold)) {
    throw new Error('Low stock alert must be a whole number between 0 and 1,000.');
  }

  const teamEmails = buildTeamEmails(settings, user.email);
  const refs = rows.map(() => doc(collection(db, 'inventory')));

  let photoUrl = existingPhoto?.url?.trim() ?? '';
  let photoPath =
    existingPhoto?.path?.trim() ?? (photoUrl.startsWith('fsphoto:') ? photoUrl : '');
  let uploadedNewPhoto = false;

  if (!photoUrl && photoInput) {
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

  const part = baseValues.part.trim().slice(0, 80);
  const patchwork = baseValues.patchwork.trim().slice(0, 80);
  const color = baseValues.color.trim().slice(0, 60);
  const unitPrice = baseValues.unitPrice.trim().slice(0, 60);
  const notes = baseValues.notes.trim().slice(0, 500);

  const createdItems: InventoryItem[] = [];
  const now = new Date();

  try {
    for (let start = 0; start < rows.length; start += 450) {
      const batch = writeBatch(db);
      const end = Math.min(rows.length, start + 450);
      for (let i = start; i < end; i++) {
        const row = rows[i];
        const ref = refs[i];
        const size = row.size.trim().slice(0, 60);
        const quantity = Math.max(0, Math.min(100000, Math.floor(Number(row.quantity) || 0)));

        batch.set(ref, {
          id: ref.id,
          pieceName,
          part,
          patchwork,
          color,
          size,
          ageGroup: '',
          quantity,
          lowStockThreshold,
          unitPrice,
          photoUrl,
          photoPath,
          notes,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdByUid: user.uid,
          teamEmails,
        });

        createdItems.push({
          id: ref.id,
          pieceName,
          part,
          patchwork,
          color,
          size,
          ageGroup: '',
          quantity,
          lowStockThreshold,
          unitPrice,
          photoUrl,
          photoPath,
          notes,
          createdAt: now,
          updatedAt: now,
          createdByUid: user.uid,
          teamEmails,
        });
      }
      await batch.commit();
    }
  } catch (error) {
    if (uploadedNewPhoto && photoPath) {
      await deleteStoragePaths([photoPath]);
    }
    handleFirestoreError(error, OperationType.CREATE, `inventory/${refs[0].id}`);
  }

  return createdItems;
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
    const uploaderEmails = Array.from(
      new Set([
        OWNER_EMAIL,
        ...existingItem.teamEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
        ...(user.email ? [user.email.trim().toLowerCase()] : []),
      ])
    ).slice(0, MAX_ADMIN_EMAILS);
    const uploaded = await uploadPreparedOrderPhotos(
      `inv_${existingItem.id}`,
      [compressed],
      user,
      uploaderEmails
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

  const itemRef = doc(db, 'inventory', existingItem.id);
  try {
    await updateDoc(itemRef, {
      pieceName: values.pieceName.trim(),
      part: values.part.trim(),
      patchwork: values.patchwork.trim(),
      color: values.color.trim(),
      size: values.size.trim(),
      ageGroup: values.ageGroup.trim(),
      quantity,
      lowStockThreshold,
      unitPrice: values.unitPrice.trim(),
      photoUrl: finalPhotoUrl,
      photoPath: finalPhotoPath,
      notes: values.notes.trim(),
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
