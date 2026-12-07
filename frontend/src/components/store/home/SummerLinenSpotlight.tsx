'use client';

import React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { useStore } from '@/contexts/StoreContext';

export function SummerLinenSpotlight() {
  const { collections } = useStore();

  const spotlight =
    collections.find((c) => c.slug === 'summer-linen') ||
    collections[2] ||
    collections[0];

  if (!spotlight) return null;

  const otherCollections = collections
    .filter((c) => c.slug !== spotlight?.slug)
    .slice(0, 3);

  const spotlightName = spotlight.name;

  return (
    <section
      className="mx-auto mt-24 max-w-7xl px-4 sm:px-6 lg:px-8"
      aria-labelledby="col-h"
    >
      <div className="grid items-center gap-10 lg:grid-cols-2">
        <div className="aspect-[4/5] w-full overflow-hidden rounded-lg border border-line bg-subtle shadow-sm">
          {spotlight.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={spotlight.image}
              alt={`${spotlightName} collection`}
              className="h-full w-full object-cover"
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          ) : null}
        </div>
        <div className="lg:pl-8">
          <p className="text-sm font-medium tracking-wide uppercase text-ink-muted">Collection Spotlight</p>
          <h2
            id="col-h"
            className="mt-2 font-display text-4xl leading-tight sm:text-5xl text-ink"
          >
            {spotlightName}
          </h2>
          {spotlight.description ? (
            <p className="mt-4 max-w-md text-ink-soft leading-relaxed">
              {spotlight.description}
            </p>
          ) : null}
          <Button
            className="mt-8 cursor-pointer"
            size="lg"
            href={`/collections/${spotlight.slug}`}
          >
            Explore {spotlightName}
          </Button>
          {otherCollections.length > 0 && (
            <div className="mt-12 grid grid-cols-3 gap-3">
              {otherCollections.map((c) => (
                <Link
                  key={c.slug}
                  href={`/collections/${c.slug}`}
                  className="group block"
                >
                  <div className="aspect-square w-full overflow-hidden rounded-md border border-line bg-subtle transition-transform duration-200 group-hover:scale-[1.03]">
                    {c.image ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={c.image}
                        alt={c.name}
                        className="h-full w-full object-cover object-top"
                        onError={(e) => {
                          e.currentTarget.hidden = true;
                        }}
                      />
                    ) : null}
                  </div>
                  <p className="mt-2 text-xs font-semibold text-ink group-hover:underline line-clamp-1">
                    {c.name}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
