'use client';

import React from 'react';
import { useTenant } from '@/contexts/TenantContext';
import { Skeleton } from '@/components/ui/Skeleton';
import { StoreHeader, StoreFooter, SearchOverlay } from '@/components/store/layout';
import { MiniCart } from '@/components/store/cart';
import { QuickView } from '@/components/store/product';
import { CompareDrawer, CookieBanner } from '@/components/store/shared';

function StoreLoadingSkeleton() {
  return (
    <main
      className="min-h-screen bg-canvas"
      aria-busy="true"
      aria-describedby="store-loading-label"
    >
      <p id="store-loading-label" className="sr-only" role="status">
        Preparing storefront
      </p>
      <div aria-hidden="true">
        <Skeleton className="h-8 w-full rounded-none" />
        <header className="border-b border-line bg-surface">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-4 sm:h-20 sm:px-6">
            <Skeleton className="h-8 w-28 sm:w-36" />
            <Skeleton className="hidden h-4 w-64 md:block" />
            <div className="flex gap-3">
              <Skeleton className="h-9 w-9 rounded-full" />
              <Skeleton className="h-9 w-9 rounded-full" />
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-7xl space-y-12 px-4 py-8 sm:px-6">
          <section className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
            <Skeleton className="aspect-[16/9] w-full rounded-xl" />
            <div className="flex flex-col justify-center gap-4 py-4">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-9 w-4/5" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="mt-2 h-11 w-36 rounded-lg" />
            </div>
          </section>
          <section className="space-y-5">
            <Skeleton className="h-6 w-44" />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton
                  key={index}
                  className="aspect-[4/3] w-full rounded-lg"
                />
              ))}
            </div>
          </section>
          <section className="space-y-5">
            <Skeleton className="h-6 w-52" />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="space-y-3">
                  <Skeleton className="aspect-[3/4] w-full rounded-lg" />
                  <Skeleton className="h-4 w-4/5" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

export function StoreShell({ children }: { children: React.ReactNode }) {
  const { tenant, isLoading, loadError, isSuspended, refetchTenant } = useTenant();
  if (isLoading && !tenant.id) {
    return <StoreLoadingSkeleton />;
  }
  if (!tenant.id || isSuspended || tenant.modules?.ecommerce === false) {
    return (
      <main className="space-y-3 p-8">
        <h1>
          {isSuspended
            ? 'Store unavailable'
            : loadError === 'timeout'
              ? 'Store is taking longer than expected'
              : 'Store unavailable'}
        </h1>
        <p className="text-sm text-ink-muted">
          {isSuspended
            ? 'This storefront is temporarily suspended.'
            : loadError === 'timeout'
              ? 'We could not load this storefront in time. Check your connection and try again.'
              : 'We could not load this storefront. Please try again.'}
        </p>
        <button
          type="button"
          className="underline"
          onClick={() => void refetchTenant()}
          disabled={isLoading}
        >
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
