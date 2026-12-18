"use client";

import { useEffect, useRef, useState } from "react";

interface LazyImageProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  fallbackSrc?: string;
  rootMargin?: string;
  placeholderClassName?: string;
  eager?: boolean;
}

/**
 * Scroll-triggered lazy image component.
 * Does NOT mount the <img> or start any network request until the element enters
 * `rootMargin` around the browser viewport, then fades in smoothly once loaded.
 */
export default function LazyImage({
  src,
  alt,
  className = "w-full h-full object-cover",
  wrapperClassName = "relative w-full h-full overflow-hidden",
  fallbackSrc = "/product-placeholder.png",
  rootMargin = "120px 140px",
  placeholderClassName = "bg-gray-100 animate-pulse",
  eager = false,
}: LazyImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(eager);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const normalizedSrc = src || fallbackSrc;
  const activeSrc = failed ? fallbackSrc : normalizedSrc;

  // Reset state if src prop changes
  useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [normalizedSrc]);

  useEffect(() => {
    if (eager || inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin, threshold: 0.01 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [eager, inView, rootMargin]);

  return (
    <div ref={containerRef} className={wrapperClassName}>
      {!loaded && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 ${placeholderClassName}`}
        />
      )}
      {inView && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={activeSrc}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (!failed && normalizedSrc !== fallbackSrc) {
              setFailed(true);
            } else {
              setLoaded(true);
            }
          }}
          className={`${className} transition-opacity duration-300 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      )}
    </div>
  );
}
