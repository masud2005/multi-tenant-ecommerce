'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { PackageSearchIcon } from 'lucide-react';
import { apiClient, type ApiResponse } from '@/services/api-client';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/Badge';
import { OrderProgress } from '@/components/store/shared';
import { orderStatusMeta } from '@/utils/status';

import type { Order } from '@/types/commerce';

export default function TrackOrderPage() {

  const [number, setNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [result, setResult] = useState<Pick<Order, 'status' | 'number'> | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.post<ApiResponse<Pick<Order, 'number' | 'status'>>>('/customer/orders/track', { number, phone });
      if (!response.data || !orderStatusMeta[response.data.status]) throw new Error();
      setResult(response.data);
    } catch {
      setResult(null);
      setError('Could not retrieve tracking. Check your order number and phone and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="font-display text-4xl">Track your order</h1>
      <p className="mt-2 text-sm text-ink-muted">
        Enter the order number from your confirmation SMS or email and the phone number used at
        checkout.
      </p>
      <form onSubmit={submit} className="mt-8 grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Input
          label="Order number"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          placeholder="TN-10487"
        />
        <Input
          label="Phone number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="01XXXXXXXXX"
        />
        <Button type="submit" loading={loading}>
          Track
        </Button>
      </form>
      {error && (
        <p className="mt-4 rounded-md bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
          {error}
        </p>
      )}

      {result ? (
        <div className="mt-10 rounded-lg border border-line bg-surface p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-ink-muted">Order</p>
              <p className="text-lg font-semibold">{result.number}</p>
            </div>
            <Badge tone={orderStatusMeta[result.status].tone} dot>
              {orderStatusMeta[result.status].label}
            </Badge>
          </div>
          <div className="mt-8">
            <OrderProgress order={result} />
          </div>

        </div>
      ) : (
        !error && (
          <div className="mt-12 flex items-center gap-3 text-sm text-ink-muted">
            <PackageSearchIcon className="h-5 w-5" aria-hidden /> Signed in? See all your orders
            in{' '}
            <Link href="/account/orders" className="font-medium text-ink underline">
              My Account
            </Link>
            .
          </div>
        )
      )}
    </div>
  );
}
