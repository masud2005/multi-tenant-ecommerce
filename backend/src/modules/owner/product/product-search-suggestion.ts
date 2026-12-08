import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { searchTerms } from './product-listing.query';

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_TENANTS = 200;

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * "Did you mean" for storefront searches with no results: each unknown word
 * is replaced by the closest word from the store's own vocabulary (published
 * product titles and tags, brand, category and color names).
 */
@Injectable()
export class ProductSearchSuggestion {
  private readonly cache = new Map<
    string,
    { at: number; words: Set<string> }
  >();

  constructor(private readonly prisma: PrismaService) {}

  async suggest(tenantId: string, search: string): Promise<string | null> {
    const words = searchTerms(search).map((alts) => alts[0]);
    if (words.length === 0) return null;

    const vocabulary = await this.vocabulary(tenantId);
    let changed = false;

    const corrected = words.map((word) => {
      if (vocabulary.has(word) || word.length < 3) return word;
      const threshold = Math.max(1, Math.floor(word.length / 3));
      let best: string | null = null;
      let bestDistance = Infinity;
      for (const candidate of vocabulary) {
        if (Math.abs(candidate.length - word.length) > threshold) continue;
        const d = levenshtein(word, candidate);
        if (d < bestDistance) {
          bestDistance = d;
          best = candidate;
        }
      }
      if (best && bestDistance <= threshold) {
        changed = true;
        return best;
      }
      return word;
    });

    return changed ? corrected.join(' ') : null;
  }

  private async vocabulary(tenantId: string): Promise<Set<string>> {
    const hit = this.cache.get(tenantId);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.words;

    const [products, brands, categories, colors] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, deletedAt: null, status: 'PUBLISHED' },
        select: { title: true, tags: true },
      }),
      this.prisma.brand.findMany({
        where: { tenantId, deletedAt: null },
        select: { name: true },
      }),
      this.prisma.category.findMany({
        where: { tenantId, deletedAt: null },
        select: { name: true },
      }),
      this.prisma.productVariant.findMany({
        where: {
          deletedAt: null,
          product: { tenantId, deletedAt: null, status: 'PUBLISHED' },
        },
        select: { color: true },
        distinct: ['color'],
      }),
    ]);

    const words = new Set<string>();
    const add = (text?: string | null) =>
      (text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 2)
        .forEach((w) => words.add(w));

    products.forEach((p) => {
      add(p.title);
      p.tags.forEach(add);
    });
    brands.forEach((b) => add(b.name));
    categories.forEach((c) => add(c.name));
    colors.forEach((c) => add(c.color));

    if (this.cache.size >= MAX_CACHED_TENANTS) {
      // Drop the oldest entry (Map keeps insertion order)
      for (const oldest of this.cache.keys()) {
        this.cache.delete(oldest);
        break;
      }
    }
    this.cache.set(tenantId, { at: Date.now(), words });
    return words;
  }
}
