'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Star,
  Sparkles,
  BadgeCheck,
  MessageSquare,
  ArrowRight,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { reviewService } from '@/services/review-service';
import { AccountHeader } from '@/components/account/AccountHeader';
import { Rating } from '@/components/ui/Rating';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatDate } from '@/utils/format';
import { getDisplayReviewTitle } from '@/utils/review';
import type { Review } from '@/types/review';
import { Pagination } from '@/components/ui/Pagination';

const PAGE_SIZE = 10;

type ReviewableProduct = {
  id: string;
  title: string;
  slug: string;
  images: string[];
  price?: number;
  salePrice?: number | null;
};

export default function AccountReviewsPage() {
  const [mine, setMine] = useState<Review[]>([]);
  const [toReview, setToReview] = useState<ReviewableProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalReviews, setTotalReviews] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const fetchMyReviews = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await reviewService.getMyReviews({ page, limit: PAGE_SIZE });
      const list = res?.data?.reviews || [];
      const pages = res?.data?.pagination?.totalPages ?? 1;
      if (list.length === 0 && page > 1 && pages < page) {
        setPage(Math.max(1, pages));
        return;
      }
      setMine(list);
      setTotalReviews(res?.data?.pagination?.total ?? list.length);
      setTotalPages(pages);
      setToReview(res?.data?.reviewableProducts || []);
    } catch (err) {
      console.warn('Could not load customer reviews:', err);
      setMine([]);
      setToReview([]);
    } finally {
      setIsLoading(false);
    }
  }, [page]);

  useEffect(() => {
    fetchMyReviews();
  }, [fetchMyReviews]);

  return (
    <div className="space-y-8">
      <AccountHeader
        title="My Reviews"
        description="View your shared experiences, ratings, and write reviews for purchased items."
        action={
          <Button
            variant="ghost"
            size="sm"
            onClick={fetchMyReviews}
            disabled={isLoading}
            className="cursor-pointer gap-1.5"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Refresh
          </Button>
        }
      />

      {isLoading ? (
        <div className="flex min-h-[240px] items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-ink-muted" />
        </div>
      ) : (
        <>
          {toReview.length > 0 && (
            <section className="rounded-xl border border-line bg-surface p-5 sm:p-6">
              <div className="flex items-center gap-2 mb-1">
                <Sparkles className="h-4 w-4 text-ink-muted" />
                <h2 className="text-base font-semibold text-ink">
                  Waiting for your review ({toReview.length})
                </h2>
              </div>
              <p className="mb-4 text-sm text-ink-muted">
                Delivered purchases you haven’t reviewed yet.
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                {toReview.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-4 rounded-xl border border-line bg-surface p-3.5 transition-all hover:border-ink hover:shadow-xs"
                  >
                    {p.images?.[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.images[0]}
                        alt={p.title}
                        className="h-16 w-14 rounded-lg object-cover border border-line shrink-0"
                      />
                    ) : (
                      <span className="flex h-16 w-14 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle text-ink-muted">
                        <Star className="h-4 w-4" />
                      </span>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{p.title}</p>
                      <p className="text-xs text-ink-muted">
                        ৳{Number(p.price || 0).toLocaleString()}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      href={`/products/${p.slug}#reviews`}
                      className="cursor-pointer gap-1 shrink-0"
                    >
                      <span>Review</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-4">
            <h2 className="font-display text-lg font-semibold text-ink">
              Published Reviews ({totalReviews})
            </h2>

            {mine.length === 0 ? (
              <EmptyState
                icon={Star}
                title="No reviews published yet"
                description="After you buy and receive a product, you can leave a review from the product page. Your reviews will appear here."
              />
            ) : (
              <div className="space-y-4">
                {mine.map((r) => {
                  const productTitle =
                    r.product?.title || r.productTitle || 'Product title unavailable';
                  const productSlug = r.product?.slug;

                  return (
                    <article
                      key={r.id}
                      className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-xs space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {productSlug ? (
                          <Link
                            href={`/products/${productSlug}`}
                            className="text-sm font-semibold text-ink hover:underline"
                          >
                            {productTitle}
                          </Link>
                        ) : (
                          <p className="text-sm font-semibold text-ink">{productTitle}</p>
                        )}
                        <Badge
                          tone={
                            r.status === 'PUBLISHED' || r.status === 'published'
                              ? 'success'
                              : 'neutral'
                          }
                          className="gap-1"
                        >
                          <BadgeCheck className="h-3.5 w-3.5" />
                          {r.status === 'PUBLISHED' || r.status === 'published'
                            ? 'Live & Published'
                            : String(r.status)}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-3">
                        <Rating value={r.rating} size="sm" />
                        {(() => {
                          const displayTitle = getDisplayReviewTitle(r.title, r.body);
                          return displayTitle ? (
                            <h3 className="text-sm font-semibold text-ink">{displayTitle}</h3>
                          ) : null;
                        })()}
                      </div>

                      <p className="text-sm text-ink-soft leading-relaxed">{r.body}</p>

                      {r.photos && r.photos.length > 0 && (
                        <div className="flex gap-2 pt-1">
                          {r.photos.map((ph, idx) => (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              key={idx}
                              src={ph}
                              alt=""
                              className="h-16 w-16 rounded-lg object-cover border border-line"
                            />
                          ))}
                        </div>
                      )}

                      {r.reply && (
                        <div className="rounded-xl border border-line bg-subtle/70 p-3.5 mt-2">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                            <MessageSquare className="h-3.5 w-3.5" />
                            <span>Store Response</span>
                          </div>
                          <p className="mt-1 text-xs text-ink-soft">{r.reply}</p>
                        </div>
                      )}

                      <div className="pt-2 border-t border-line/60 flex items-center justify-between text-xs text-ink-muted">
                        <span>
                          {r.date || r.createdAt
                            ? formatDate(r.date || r.createdAt!)
                            : null}
                        </span>
                        {r.verified ? <span>Verified purchase</span> : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <Pagination
              className="pt-4"
              currentPage={page}
              totalPages={totalPages}
              totalItems={totalReviews}
              pageSize={PAGE_SIZE}
              itemLabel="reviews"
              onPageChange={(p) => {
                setPage(p);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          </section>
        </>
      )}
    </div>
  );
}
