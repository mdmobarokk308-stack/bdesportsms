import { Transaction } from '../types';

export type OrderStatusGroup = 'pending' | 'approved' | 'rejected';

export function normalizeOrderStatusGroup(status?: string): OrderStatusGroup {
  const norm = String(status || 'pending').trim().toLowerCase();
  if (norm === 'approved' || norm === 'completed') {
    return 'approved';
  }
  if (norm === 'rejected' || norm === 'cancelled') {
    return 'rejected';
  }
  return 'pending';
}

export function getTransactionTimestamp(t: Partial<Transaction> | null | undefined): number {
  if (!t || typeof t !== 'object') return 0;

  const rawCreatedAt: unknown = t.createdAt;
  if (typeof rawCreatedAt === 'number' && Number.isFinite(rawCreatedAt) && rawCreatedAt > 0) {
    return rawCreatedAt;
  }

  if (typeof rawCreatedAt === 'string' && rawCreatedAt.trim() !== '') {
    const numCreated = Number(rawCreatedAt);
    if (Number.isFinite(numCreated) && numCreated > 0) return numCreated;
    const parsedCreated = Date.parse(rawCreatedAt);
    if (!Number.isNaN(parsedCreated) && parsedCreated > 0) return parsedCreated;
  }

  // Extract 12-13 digit epoch millisecond timestamp embedded in ID (e.g. TXN-1763014352123-4512)
  if (typeof t.id === 'string') {
    const match = t.id.match(/(?:^|[-_])(\d{12,13})(?:$|[-_])/);
    if (match) {
      const idTs = Number(match[1]);
      if (Number.isFinite(idTs) && idTs > 0) return idTs;
    }
  }

  if (typeof t.date === 'string' && t.date.trim() !== '') {
    const numDate = Number(t.date);
    if (Number.isFinite(numDate) && numDate > 1_000_000_000_000) return numDate;
    const parsedDate = Date.parse(t.date);
    if (!Number.isNaN(parsedDate) && parsedDate > 0) return parsedDate;
  }

  if (typeof t.updatedAt === 'number' && Number.isFinite(t.updatedAt) && t.updatedAt > 0) {
    return t.updatedAt;
  }

  return 0;
}

export function sortTransactionsDesc<T extends Partial<Transaction>>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const diff = getTransactionTimestamp(b) - getTransactionTimestamp(a);
    if (diff !== 0) return diff;
    const aUpdated = typeof a?.updatedAt === 'number' ? a.updatedAt : 0;
    const bUpdated = typeof b?.updatedAt === 'number' ? b.updatedAt : 0;
    if (bUpdated !== aUpdated) return bUpdated - aUpdated;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

export function groupAndSortOrders<T extends Partial<Transaction>>(orders: T[]): {
  pending: T[];
  approved: T[];
  rejected: T[];
} {
  const sorted = sortTransactionsDesc(orders);
  const pending: T[] = [];
  const approved: T[] = [];
  const rejected: T[] = [];

  for (const ord of sorted) {
    const group = normalizeOrderStatusGroup(ord?.status);
    if (group === 'approved') {
      approved.push(ord);
    } else if (group === 'rejected') {
      rejected.push(ord);
    } else {
      pending.push(ord);
    }
  }

  return { pending, approved, rejected };
}
