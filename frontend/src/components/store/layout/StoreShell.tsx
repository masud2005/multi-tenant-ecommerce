'use client';

import React from 'react';
import { useTenant } from '@/contexts/TenantContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { StoreHeader, StoreFooter, SearchOverlay } from '@/components/store/layout';
import { MiniCart } from '@/components/store/cart';
import { QuickView } from '@/components/store/product';
import { CompareDrawer, CookieBanner } from '@/components/store/shared';

export function StoreShell({ children }: { children: React.ReactNode }) {
  const { tenant, isLoading, isSuspended, refetchTenant } = useTenant();
  if (isLoading && !tenant.id) {
    return <main className="p-8"><LoadingSpinner label="Loading store..." /></main>;
  }
  if (!tenant.id || isSuspended || tenant.modules?.ecommerce === false) {
    return (
      <main className="space-y-3 p-8">
        <h1>Store unavailable</h1>
        <p className="text-sm text-ink-muted">
          {isSuspended
            ? 'This storefront is temporarily suspended.'
            : 'This storefront is currently unavailable.'}
        </p>
        <button type="button" className="underline" onClick={() => void refetchTenant()}>
          Try again
        </button>
      </main>
    );
  }
  return (
    <div className="flex min-h-screen w-full flex-col bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded focus:bg-ink focus:px-3 focus:py-2 focus:text-canvas"
      >
        Skip to content
      </a>
      <React.Suspense fallback={<header className="h-16 sm:h-20 border-b border-line bg-surface" />}>
        <StoreHeader />
      </React.Suspense>
      <main id="main" className="flex-1">
        {children}
      </main>
      <StoreFooter />
      <MiniCart />
      <SearchOverlay />
      <QuickView />
      <CompareDrawer />
      <CookieBanner />
    </div>
  );
}
