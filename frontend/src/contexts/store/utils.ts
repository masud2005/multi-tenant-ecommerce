import type { ReturnRequest, ReturnStatus } from '@/types/commerce';

export const now = () => new Date().toISOString();

export function returnEventLabel(status: ReturnStatus, r: ReturnRequest): string {
  switch (status) {
    case 'approved':
      return r.resolution === 'exchange'
        ? 'Exchange approved — pickup scheduled'
        : 'Return approved — pickup scheduled';
    case 'rejected':
      return 'Return rejected';
    case 'in_transit':
      return 'Picked up by courier';
    case 'received':
      return 'Item received at warehouse';
    case 'refunded':
      return `Refund of ৳${r.amount.toLocaleString('en-IN')} issued`;
    case 'exchanged':
      return 'Replacement shipped';
    default:
      return status;
  }
}
