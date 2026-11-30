'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react';
import { StudioBanner, type StudioBannerData } from '@/components/retailer/studio-banner';
import { cn } from '@/lib/utils/cn';
import { BRAND } from '@/lib/brand';

/** Horizontal travel (px) that counts as a swipe rather than a tap. */
const SWIPE_THRESHOLD = 40;

interface TrackableBanner extends StudioBannerData {
  /** The slot this instance is being rendered in (sent with the event). */
  placement: string;
}

/**
 * One banner, anywhere it appears.
 *
 * This is the client-side boundary for EVERY placement: the hero carousel, the
 * secondary strip, the category/brand/product slot, Deals and Offers, the
 * checkout strip. It owns three things the rest of the tree should not:
 *
 *   1. ANALYTICS — it records one impression per visible banner per session-day
 *      and one click per CTA, through `/api/banners/events`. The route
 *      re-validates eligibility and hashes the session, so nothing here can
 *      inflate a number. A failed event is swallowed: analytics never blocks a
 *      shop.
 *   2. ROTATION — auto-advance that stops on hover, focus, hidden tab and
 *      reduced-motion, and can be paused explicitly.
 *   3. GESTURE — touch swipe between slides.
 *
 * With no banners it renders NOTHING (no skeleton, no empty box), which is what
 * keeps a slot an operator has not filled from leaving a hole in the page.
 */
export function BannerSlot({
  banners,
  surface = 'web',
  className,
  compact = false,
}: {
  banners: TrackableBanner[];
  surface?: 'web' | 'pwa';
  className?: string;
  /** Suppresses the dot rail for slim placements such as the checkout strip. */
  compact?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [hidden, setHidden] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const seen = useRef(new Set<string>());

  const activeIndex = index < banners.length ? index : 0;
  const hasMultiple = banners.length > 1;
  const rotating = hasMultiple && !paused && !hovered && !reducedMotion && !hidden;
  const active = banners[activeIndex];

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotion = () => setReducedMotion(media.matches);
    const onVisibility = () => setHidden(document.hidden);
    onMotion();
    onVisibility();
    media.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      media.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setInterval(() => setIndex((current) => (current + 1) % banners.length), 6000);
    return () => window.clearInterval(timer);
  }, [rotating, banners.length]);

  /** One impression per banner per page-view session. */
  useEffect(() => {
    if (!active) return;
    if (seen.current.has(active.id)) return;
    seen.current.add(active.id);
    void recordBannerEvent(active.id, 'impression', active.placement, surface);
  }, [active, surface]);

  const onClickCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      const anchor = target.closest('a');
      if (!anchor || !active) return;
      void recordBannerEvent(active.id, 'click', active.placement, surface);
    },
    [active, surface]
  );

  if (banners.length === 0) return null;

  function show(next: number) {
    setPaused(true);
    setIndex((next + banners.length) % banners.length);
  }

  function onTouchStart(event: React.TouchEvent) {
    touchStartX.current = event.touches[0]?.clientX ?? null;
  }
  function onTouchEnd(event: React.TouchEvent) {
    const startX = touchStartX.current;
    touchStartX.current = null;
    if (startX === null || !hasMultiple) return;
    const deltaX = (event.changedTouches[0]?.clientX ?? startX) - startX;
    if (Math.abs(deltaX) < SWIPE_THRESHOLD) return;
    show(deltaX < 0 ? activeIndex + 1 : activeIndex - 1);
  }

  const controlClass =
    'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-marketing-text-secondary transition hover:bg-marketing-surface-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-action';

  return (
    <section
      aria-label={`${BRAND.name} promotions`}
      aria-roledescription={hasMultiple ? 'carousel' : undefined}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={(event) => {
        if (!(event.target as HTMLElement).closest('[data-rotation-control]')) setPaused(true);
      }}
      onClickCapture={onClickCapture}
      className={cn('min-w-0 overflow-hidden rounded-2xl border border-marketing-border shadow-sm', className)}
    >
      <div className="grid" aria-live={rotating ? 'off' : 'polite'}>
        {banners.map((banner, slideIndex) => (
          <div
            key={banner.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${slideIndex + 1} of ${banners.length}`}
            aria-hidden={slideIndex !== activeIndex}
            className={cn('col-start-1 row-start-1 min-w-0', slideIndex !== activeIndex && 'invisible pointer-events-none')}
          >
            <StudioBanner banner={banner} priority={slideIndex === 0} />
          </div>
        ))}
      </div>
      {hasMultiple && !compact ? (
        <div className="flex min-w-0 items-center justify-between gap-1 border-t border-marketing-border bg-marketing-surface px-2 py-1 sm:px-4">
          <button type="button" aria-label="Previous promotion" onClick={() => show(activeIndex - 1)} className={controlClass}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <div className="flex min-w-0 flex-wrap items-center justify-center">
            {banners.map((banner, slideIndex) => (
              <button
                key={banner.id}
                type="button"
                aria-label={`Show promotion ${slideIndex + 1}`}
                aria-current={slideIndex === activeIndex ? 'true' : undefined}
                onClick={() => show(slideIndex)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-action"
              >
                <span
                  className={cn(
                    'h-1.5 rounded-full',
                    slideIndex === activeIndex ? 'w-4 bg-marketing-action' : 'w-1.5 bg-marketing-ink-600'
                  )}
                />
              </button>
            ))}
          </div>
          <div className="flex shrink-0">
            {!reducedMotion ? (
              <button
                type="button"
                data-rotation-control
                aria-label={paused ? 'Play promotions' : 'Pause promotions'}
                onClick={() => setPaused((value) => !value)}
                className={controlClass}
              >
                {paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
              </button>
            ) : null}
            <button type="button" aria-label="Next promotion" onClick={() => show(activeIndex + 1)} className={controlClass}>
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Fire-and-forget event. `keepalive` lets a click survive the navigation the
 * CTA is about to trigger. Every failure path is silent by design.
 */
async function recordBannerEvent(
  bannerId: string,
  eventType: 'impression' | 'click',
  placement: string,
  surface: 'web' | 'pwa'
): Promise<void> {
  try {
    await fetch('/api/banners/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bannerId, eventType, placement, surface }),
      keepalive: true,
    });
  } catch {
    // Analytics is never a reason to show a customer an error.
  }
}
