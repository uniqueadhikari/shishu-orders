# Security Specification & Red Team Test Plan — SHISHU.CLO Order Manager

## 1. Data Invariants

1. **Private Admin List Isolation**: No unauthenticated or unverified user may read, list, create, update, or delete any document in `orders`, `inventory`, `fabrics`, `cashflow`, `orderPhotos`, `counters`, or `settings`. Only the bootstrapped primary admin (`girimerina469@gmail.com` with `email_verified == true`) and verified emails explicitly listed on the Admin List (`settings/store.partnerEmails`) may read, list, create, update, or delete studio records. Removing an email from `settings/store.partnerEmails` immediately revokes all access across every collection. All other emails are strictly blocked.
2. **Strict Schema Enforcement**: Every write to `orders/{orderId}`, `inventory/{itemId}`, `fabrics/{fabricId}`, and `cashflow/{entryId}` must enforce `hasAll` and `hasOnly` key checks, preventing shadow fields. Every string enforces bounded length and arrays enforce bounded size (`0 <= photos.size() <= 3`, `0 <= items.size() <= 15`, `1 <= teamEmails.size() <= 20`, `0 <= partnerEmails.size() <= 20`). Inventory quantities must be non-negative bounded numbers (`0 <= quantity <= 100000`), fabric lengths must be non-negative (`0 <= meters <= 1000000`), and cashflow amounts must be strictly positive (`0 < amount <= 100000000`) with `YYYY-MM-DD` date validation.
3. **Flexible Amount Safety**: Order amount fields (`totalAmount`, `paidAmount`, `remainingAmount`, `productAmount`, `deliveryCharge`) accept either bounded strings (`<= 60` chars) or non-negative numbers (`>= 0`). Negative numbers and oversized strings are rejected at the rules layer.
4. **Immutable Audit & Identity Fields**: `id`, `orderNumber` (on orders), `createdAt`, and `createdByUid` cannot be changed after creation. `createdAt == request.time` on create and `updatedAt == request.time` on create and update.
5. **Path Hardening**: Document IDs (`orderId`, `itemId`, `fabricId`, `entryId`, `photoId`, `yearId`, `settingId`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` characters.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Unauthenticated List Scrape**: Unauthenticated `getDocs(collection(db, 'orders'))`, `inventory`, `fabrics`, or `cashflow` -> Expected: `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Signed-in user with `email: 'girimerina469@gmail.com'` and `email_verified: false` attempts `getDoc` on `/orders/ord_1` -> Expected: `PERMISSION_DENIED`.
3. **Unauthorized Outsider Read**: Verified outsider `stranger@gmail.com` (not on `settings/store.partnerEmails`) attempts `getDoc` on `/orders/ord_1`, `/inventory/inv_1`, `/fabrics/fab_1`, `/cashflow/cf_1`, or `/settings/store` -> Expected: `PERMISSION_DENIED`.
4. **Revoked Admin List Access**: Previously listed admin removed from `settings/store.partnerEmails` attempts `list` or `update` on `/orders` even if their email still appears in `teamEmails` -> Expected: `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Authorized user attempts `setDoc` on `/orders/ord_1`, `/inventory/inv_1`, `/fabrics/fab_1`, or `/cashflow/cf_1` including extra field `isAdminBypass: true` -> Expected: `PERMISSION_DENIED`.
6. **Negative Price / Stock / Cash Flow Manipulation**: Authorized user submits `totalAmount: -500`, inventory `quantity: -5`, fabric `meters: -10`, or cashflow `amount: 0` / `-100` -> Expected: `PERMISSION_DENIED`.
7. **Oversized Text / Bad Date Injection**: Authorized user submits `totalAmount` or `color` with > 60 characters or cashflow `entryDate: 'invalid-date'` -> Expected: `PERMISSION_DENIED`.
8. **Photo Array Bloat**: Authorized user submits 4 photos (`photos.size() == 4`) -> Expected: `PERMISSION_DENIED`.
9. **Order Number Forgery / Mutation**: Authorized user attempts to update `orderNumber` from `SH-2026-0001` to `SH-2026-9999` -> Expected: `PERMISSION_DENIED`.
10. **Timestamp Forgery**: Authorized user sets `createdAt` to a backdated client timestamp instead of `serverTimestamp()` -> Expected: `PERMISSION_DENIED`.
11. **Invalid Document ID Poisoning**: Authorized user attempts write to `/orders/bad$id`, `/fabrics/bad$id`, or `/cashflow/bad$id` -> Expected: `PERMISSION_DENIED`.
12. **Privilege Escalation on Settings**: Unauthorized user attempts to write their own email into `/settings/store` `partnerEmails` -> Expected: `PERMISSION_DENIED`.
