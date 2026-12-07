import Link from 'next/link';

export interface CategoryCardProps {
  id?: string;
  slug?: string;
  name: string;
  image?: string;
  blurb?: string;
}

export function CategoryCard({ slug, id, name, image, blurb }: CategoryCardProps) {
  const targetCategory = slug || id || '';
  const href = `/shop?category=${encodeURIComponent(targetCategory)}`;

  return (
    <Link
      href={href}
      className="group w-40 shrink-0 snap-start sm:w-auto block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay rounded-lg"
    >
      <div className="overflow-hidden rounded-md bg-subtle border border-line aspect-[4/5] relative">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={image}
            alt={name}
            onError={(e) => {
              e.currentTarget.hidden = true;
            }}
            className="h-full w-full object-cover object-top transition-transform duration-300 ease-out group-hover:scale-[1.04]"
          />
        ) : null}
      </div>
      <p className="mt-3 text-sm font-medium text-ink group-hover:text-clay transition-colors line-clamp-1">
        {name}
      </p>
      {blurb && (
        <p className="text-xs text-ink-muted line-clamp-1 mt-0.5">{blurb}</p>
      )}
    </Link>
  );
}
