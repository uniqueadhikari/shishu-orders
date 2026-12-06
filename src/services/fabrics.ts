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
} from 'firebase/firestore';
import { MAX_ADMIN_EMAILS, OWNER_EMAIL, db } from '../firebase/config';
import { OperationType, handleFirestoreError } from '../firebase/errors';
import type {
  FabricFormValues,
  FabricItem,
  FabricUnit,
  InventoryItem,
  Order,
  StoreSettings,
} from '../types/order';
import { buildTeamEmails, type NewPhotoInput } from './orders';
import {
  compressImageToTarget,
  deleteStoragePaths,
  filterUnreferencedCleanupPaths,
  uploadPreparedOrderPhotos,
} from './storage';

export const FABRIC_TYPE_PRESETS = [
  'Cotton',
  'Bridal',
  'Silk',
  'Linen',
  'Organza',
  'Georgette',
  'Chiffon',
  'Velvet',
  'Satin',
  'Net / Lace',
] as const;

export function roundFabricMeters(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(1000000, Math.round((value + Number.EPSILON) * 100) / 100);
}

export function formatFabricLength(meters: number, unit: FabricUnit = 'meters'): string {
  const safe = roundFabricMeters(meters);
  const numStr = Number.isInteger(safe) ? String(safe) : safe.toFixed(2).replace(/\.?0+$/, '');
  return `${numStr} ${unit === 'yards' ? 'yd' : 'm'}`;
}

function toDateSafe(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapDocToFabricItem(id: string, data: Record<string, unknown>): FabricItem {
  const meters = Number(data.meters ?? 0);
  const threshold = Number(data.lowStockThreshold ?? 10);
  const unit: FabricUnit = data.unit === 'yards' ? 'yards' : 'meters';
  return {
    id,
    fabricName: String(data.fabricName ?? ''),
    fabricType: String(data.fabricType ?? ''),
    color: String(data.color ?? ''),
    meters: roundFabricMeters(meters),
    unit,
    lowStockThreshold:
      Number.isFinite(threshold) && threshold >= 0
        ? Math.min(10000, Math.round((threshold + Number.EPSILON) * 100) / 100)
        : 10,
    costPerUnit: String(data.costPerUnit ?? ''),
    supplier: String(data.supplier ?? ''),
    photoUrl: String(data.photoUrl ?? ''),
    photoPath: String(data.photoPath ?? ''),
    notes: String(data.notes ?? ''),
    createdAt: toDateSafe(data.createdAt),
    updatedAt: toDateSafe(data.updatedAt),
    createdByUid: String(data.createdByUid ?? ''),
    teamEmails: Array.isArray(data.teamEmails) ? data.teamEmails.map(String) : [OWNER_EMAIL],
  };
}

export type FabricStockState = 'out' | 'low' | 'ok';

export function getFabricStockState(
  item: Pick<FabricItem, 'meters' | 'lowStockThreshold'>
): FabricStockState {
  if (item.meters <= 0) return 'out';
  if (item.meters <= item.lowStockThreshold) return 'low';
  return 'ok';
}

export function validateFabricForm(values: FabricFormValues): string | null {
  const name = values.fabricName.trim();
  if (!name) return 'Please enter a fabric name.';
  if (name.length > 160) return 'Fabric name must be 160 characters or fewer.';
  if (values.fabricType.trim().length > 80) return 'Fabric type must be 80 characters or fewer.';
  if (values.color.trim().length > 60) return 'Color must be 60 characters or fewer.';
  if (values.costPerUnit.trim().length > 60) return 'Cost per unit must be 60 characters or fewer.';
  if (values.supplier.trim().length > 120) return 'Supplier must be 120 characters or fewer.';
  if (values.notes.length > 500) return 'Notes must be 500 characters or fewer.';

  const metersRaw = values.meters.trim();
  const meters = metersRaw === '' ? 0 : Number(metersRaw);
  if (!Number.isFinite(meters) || meters < 0 || meters > 1000000) {
    return 'Length must be a valid number between 0 and 1,000,000.';
  }

  const thresholdRaw = values.lowStockThreshold.trim();
  const threshold = thresholdRaw === '' ? 10 : Number(thresholdRaw);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 10000) {
    return 'Low stock alert must be a valid number between 0 and 10,000.';
  }

  if (values.unit !== 'meters' && values.unit !== 'yards') {
    return 'Unit must be meters or yards.';
  }

  return null;
}

export function subscribeToFabrics(
  _userEmail: string,
  onData: (fabrics: FabricItem[]) => void,
  onError: (error: unknown) => void
): () => void {
  const q = query(collection(db, 'fabrics'), orderBy('updatedAt', 'desc'));

  return onSnapshot(
    q,
    (snapshot) => {
      const fabrics = snapshot.docs.map((docSnap) =>
        mapDocToFabricItem(docSnap.id, docSnap.data() as Record<string, unknown>)
      );
      fabrics.sort((a, b) => {
        const nameCmp = a.fabricName.localeCompare(b.fabricName);
        if (nameCmp !== 0) return nameCmp;
        return a.color.localeCompare(b.color);
      });
      onData(fabrics);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'fabrics');
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

export async function createFabricItem(
  values: FabricFormValues,
  photoInput: NewPhotoInput | null,
  user: User,
  settings: StoreSettings,
  existingPhoto?: { url: string; path?: string } | null
): Promise<FabricItem> {
  const validationError = validateFabricForm(values);
  if (validationError) {
    throw new Error(validationError);
  }

  const newRef = doc(collection(db, 'fabrics'));
  const fabricId = newRef.id;
  const teamEmails = buildTeamEmails(settings, user.email);

  let photoUrl = existingPhoto?.url?.trim() ?? '';
  let photoPath =
    existingPhoto?.path?.trim() ?? (photoUrl.startsWith('fsphoto:') ? photoUrl : '');
  let uploadedNewPhoto = false;

  if (!photoUrl && photoInput) {
    const compressed = 'blob' in photoInput ? photoInput : await compressImageToTarget(photoInput);
    const uploaded = await uploadPreparedOrderPhotos(`fab_${fabricId}`, [compressed], user, teamEmails);
    if (uploaded[0]) {
      photoUrl = uploaded[0].url;
      photoPath = uploaded[0].path;
      uploadedNewPhoto = true;
    }
  }

  const meters = roundFabricMeters(values.meters.trim() === '' ? 0 : Number(values.meters.trim()));
  const lowStockThreshold =
    values.lowStockThreshold.trim() === ''
      ? 10
      : roundFabricMeters(Number(values.lowStockThreshold.trim()));

  try {
    await setDoc(newRef, {
      id: fabricId,
      fabricName: values.fabricName.trim(),
      fabricType: values.fabricType.trim(),
      color: values.color.trim(),
      meters,
      unit: values.unit,
      lowStockThreshold,
      costPerUnit: values.costPerUnit.trim(),
      supplier: values.supplier.trim(),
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
    handleFirestoreError(error, OperationType.CREATE, `fabrics/${fabricId}`);
  }

  const now = new Date();
  return {
    id: fabricId,
    fabricName: values.fabricName.trim(),
    fabricType: values.fabricType.trim(),
    color: values.color.trim(),
    meters,
    unit: values.unit,
    lowStockThreshold,
    costPerUnit: values.costPerUnit.trim(),
    supplier: values.supplier.trim(),
    photoUrl,
    photoPath,
    notes: values.notes.trim(),
    createdAt: now,
    updatedAt: now,
    createdByUid: user.uid,
    teamEmails,
  };
}

export async function updateFabricItem(
  existingItem: FabricItem,
  values: FabricFormValues,
  keptPhotoUrl: string,
  keptPhotoPath: string,
  newPhotoInput: NewPhotoInput | null,
  removedPhotoPath: string,
  user: User,
  allOrders: Order[] = [],
  allInventory: InventoryItem[] = [],
  allFabrics: FabricItem[] = []
): Promise<void> {
  const validationError = validateFabricForm(values);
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
      `fab_${existingItem.id}`,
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

  const meters = roundFabricMeters(values.meters.trim() === '' ? 0 : Number(values.meters.trim()));
  const lowStockThreshold =
    values.lowStockThreshold.trim() === ''
      ? 10
      : roundFabricMeters(Number(values.lowStockThreshold.trim()));

  const itemRef = doc(db, 'fabrics', existingItem.id);
  try {
    await updateDoc(itemRef, {
      fabricName: values.fabricName.trim(),
      fabricType: values.fabricType.trim(),
      color: values.color.trim(),
      meters,
      unit: values.unit,
      lowStockThreshold,
      costPerUnit: values.costPerUnit.trim(),
      supplier: values.supplier.trim(),
      photoUrl: finalPhotoUrl,
      photoPath: finalPhotoPath,
      notes: values.notes.trim(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    if (newlyUploadedPath) {
      await deleteStoragePaths([newlyUploadedPath]);
    }
    handleFirestoreError(error, OperationType.UPDATE, `fabrics/${existingItem.id}`);
  }

  if (
    removedPhotoPath ||
    (existingItem.photoUrl && existingItem.photoUrl !== finalPhotoUrl) ||
    (existingItem.photoPath && existingItem.photoPath !== finalPhotoPath)
  ) {
    const remainingFabrics = allFabrics.filter((fab) => fab.id !== existingItem.id);
    const cleanupTargets = filterUnreferencedCleanupPaths(
      [
        { url: existingItem.photoUrl, path: existingItem.photoPath },
        ...(removedPhotoPath ? [{ path: removedPhotoPath }] : []),
      ],
      allOrders,
      allInventory,
      { urls: finalPhotoUrl ? [finalPhotoUrl] : [], paths: finalPhotoPath ? [finalPhotoPath] : [] },
      remainingFabrics
    );
    if (cleanupTargets.length > 0) {
      void deleteStoragePaths(cleanupTargets);
    }
  }
}

export async function adjustFabricMeters(fabricId: string, nextMeters: number): Promise<void> {
  const safeMeters = roundFabricMeters(nextMeters);
  const itemRef = doc(db, 'fabrics', fabricId);
  try {
    await updateDoc(itemRef, {
      meters: safeMeters,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `fabrics/${fabricId}`);
  }
}

export async function deleteFabricItem(
  fabric: FabricItem,
  allOrders: Order[] = [],
  allInventory: InventoryItem[] = [],
  allFabrics: FabricItem[] = []
): Promise<void> {
  const itemRef = doc(db, 'fabrics', fabric.id);
  try {
    await deleteDoc(itemRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `fabrics/${fabric.id}`);
  }
  const remainingFabrics = allFabrics.filter((fab) => fab.id !== fabric.id);
  const cleanupTargets = filterUnreferencedCleanupPaths(
    [{ url: fabric.photoUrl, path: fabric.photoPath }],
    allOrders,
    allInventory,
    undefined,
    remainingFabrics
  );
  if (cleanupTargets.length > 0) {
    await deleteStoragePaths(cleanupTargets);
  }
}
