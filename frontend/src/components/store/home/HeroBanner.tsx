'use client';

import React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { useStore } from '@/contexts/StoreContext';

export function HeroBanner() {
  const { collections } = useStore();

  const heroCollection =
    collections.find((c) => c.slug === 'eid-2026' || c.isFeatured) ||
    collections[0];

  const sideCollection =
    collections.find(
      (c) => c.slug !== heroCollection?.slug && (c.slug === 'heritage-weaves' || c.isFeatured)
    ) || collections[1];

  if (!heroCollection && !sideCollection) return null;

  return (
    <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8">
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Main Hero Banner */}
        {heroCollection && (
          <div className={`relative overflow-hidden rounded-lg bg-subtle ${sideCollection ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
            {heroCollection.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={heroCollection.image}
                alt={heroCollection.name}
                className="h-[440px] w-full object-cover sm:h-[560px]"
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
            ) : null}
            <div className="absolute inset-0 bg-ink/25" aria-hidden />
            <div className="absolute inset-x-0 bottom-0 p-6 text-canvas sm:p-10">
              <p className="text-sm font-medium text-canvas/85">{heroCollection.name}</p>
              {heroCollection.description ? (
                <h1 className="mt-2 max-w-lg font-display text-4xl leading-[1.05] sm:text-6xl text-canvas">
                  {heroCollection.description}
                </h1>
              ) : null}
              <div className="mt-6 flex flex-wrap gap-3">
                <Button
                  size="lg"
                  className="bg-canvas text-ink hover:bg-canvas/90 cursor-pointer"
                  href={`/collections/${heroCollection.slug}`}
                >
                  Shop the collection
                </Button>
                <Button
                  size="lg"
                  variant="ghost"
                  className="text-canvas hover:bg-canvas/15 hover:text-canvas cursor-pointer"
                  href="/about"
                >
                  Our story
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Side Banners */}
        {sideCollection && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Link
            href={`/collections/${sideCollection.slug}`}
            className="group relative overflow-hidden rounded-lg block bg-subtle"
          >
            {sideCollection.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={sideCollection.image}
                alt={sideCollection.name}
                className="h-64 w-full object-cover object-top transition-transform duration-300 ease-out group-hover:scale-[1.03] lg:h-[272px]"
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
            ) : null}
            <div className="absolute inset-0 bg-ink/20" aria-hidden />
            <div className="absolute bottom-0 p-5 text-canvas">
              <p className="font-display text-2xl font-medium">{sideCollection.name}</p>
              {sideCollection.description ? (
                <p className="mt-1 text-sm text-canvas/85 line-clamp-1">{sideCollection.description}</p>
              ) : null}
            </div>
          </Link>
        </div>
        )}
      </div>
    </section>
  );
}
