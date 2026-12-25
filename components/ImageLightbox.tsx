"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { shouldBypassNextImageOptimizer } from "@/lib/imageUrl";

interface ImageLightboxProps {
  isOpen: boolean;
  onClose: () => void;
  src: string;
  images?: string[];
  initialIndex?: number;
  alt?: string;
  title?: string;
  price?: string | number;
}

export default function ImageLightbox({
  isOpen,
  onClose,
  src,
  images,
  initialIndex = 0,
  alt = "صورة المنتج",
  title,
  price,
}: ImageLightboxProps) {
  const [mounted, setMounted] = useState(false);
  const gallery = useMemo(() => {
    const list = (images && images.length > 0 ? images : src ? [src] : []).filter(Boolean);
    return Array.from(new Set(list));
  }, [images, src]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (isOpen) {
      const clamped = Math.max(0, Math.min(initialIndex, Math.max(gallery.length - 1, 0)));
      setCurrentIndex(clamped);
    }
  }, [isOpen, initialIndex, gallery.length]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (gallery.length > 1) {
        if (e.key === "ArrowLeft") setCurrentIndex((prev) => (prev + 1) % gallery.length);
        if (e.key === "ArrowRight") setCurrentIndex((prev) => (prev - 1 + gallery.length) % gallery.length);
      }
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose, gallery.length]);

  if (!mounted || !isOpen || gallery.length === 0) return null;

  const activeSrc = gallery[Math.min(currentIndex, gallery.length - 1)] || src;
  const hasMultiple = gallery.length > 1;
  const goPrev = () => setCurrentIndex((prev) => (prev - 1 + gallery.length) % gallery.length);
  const goNext = () => setCurrentIndex((prev) => (prev + 1) % gallery.length);

  return createPortal(
    <div
      dir="rtl"
      className="fixed inset-0 z-[100000] flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="relative max-w-xl w-full max-h-[92vh] flex flex-col items-center justify-center rounded-3xl overflow-hidden shadow-2xl bg-neutral-900 border border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* زر الإغلاق */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 left-3 z-30 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/90 transition-all hover:scale-105 border border-white/20 shadow-lg"
          aria-label="إغلاق الصورة"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>

        {hasMultiple && (
          <div
            dir="ltr"
            className="absolute top-3 right-3 z-30 rounded-full bg-black/65 text-white px-3 py-1 text-xs font-mono font-bold border border-white/15 shadow"
          >
            {currentIndex + 1} / {gallery.length}
          </div>
        )}

        {/* حاوية الصورة */}
        <div
          className="relative w-full aspect-square max-h-[75vh] bg-neutral-950 flex items-center justify-center overflow-hidden"
          onTouchStart={(e) => {
            if (hasMultiple && e.touches.length === 1) touchStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (!hasMultiple || touchStartX.current === null) return;
            const delta = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(delta) > 40) {
              if (delta < 0) goNext();
              else goPrev();
            }
          }}
        >
          <Image
            key={activeSrc}
            src={activeSrc}
            alt={alt}
            fill
            sizes="(max-width: 768px) 100vw, 600px"
            className="object-contain select-none"
            unoptimized={shouldBypassNextImageOptimizer(activeSrc)}
            priority
          />

          {hasMultiple && (
            <>
              <button
                type="button"
                onClick={goPrev}
                aria-label="الصورة السابقة"
                className="absolute right-3 top-1/2 -translate-y-1/2 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/20 shadow-lg transition active:scale-95"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </button>
              <button
                type="button"
                onClick={goNext}
                aria-label="الصورة التالية"
                className="absolute left-3 top-1/2 -translate-y-1/2 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/20 shadow-lg transition active:scale-95"
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
              </button>
            </>
          )}
        </div>

        {/* شريط المصغرات */}
        {hasMultiple && (
          <div className="w-full bg-neutral-950/95 border-t border-white/10 px-3 py-2.5 flex items-center justify-center gap-2 overflow-x-auto">
            {gallery.map((imgUrl, idx) => (
              <button
                key={`${imgUrl}-${idx}`}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                className={`relative h-12 w-12 flex-shrink-0 rounded-xl overflow-hidden border-2 transition ${
                  idx === currentIndex
                    ? "border-[#E0457D] ring-2 ring-[#E0457D]/40 scale-105"
                    : "border-white/20 opacity-60 hover:opacity-100"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imgUrl} alt={`${alt} ${idx + 1}`} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}

        {(title || price) && (
          <div className="w-full px-4 py-2.5 bg-neutral-900 border-t border-white/10 flex items-center justify-between gap-2 text-white text-xs sm:text-sm">
            <span className="font-semibold truncate">{title}</span>
            {price && <span className="font-mono font-bold text-[#FF7FA8] shrink-0">{price}</span>}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
