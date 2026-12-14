'use client';

import { useEffect, useRef } from 'react';

interface BackgroundVideoProps {
  variant?: 'home' | 'auth' | 'subtle';
}

export default function BackgroundVideo({ variant = 'home' }: BackgroundVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const isHome = variant === 'home';
  const isSubtle = variant === 'subtle';

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof window === 'undefined') return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let idleHandle: number | null = null;
    let timerHandle: ReturnType<typeof setTimeout> | null = null;

    const startVideo = () => {
      if (motionQuery.matches) {
        video.pause();
      } else {
        if (video.preload === 'none') {
          video.preload = 'metadata';
        }
        video.play().catch(() => {
          // Ignore autoplay restriction errors
        });
      }
    };

    const syncPlayback = () => {
      if (motionQuery.matches) {
        video.pause();
      } else {
        video.play().catch(() => {
          // Ignore autoplay restriction errors
        });
      }
    };

    // Defer 41MB video fetch until after initial page paint so navigation & load stay instant
    if ('requestIdleCallback' in window) {
      idleHandle = (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(startVideo, { timeout: 600 });
    } else {
      timerHandle = setTimeout(startVideo, 150);
    }

    motionQuery.addEventListener('change', syncPlayback);
    return () => {
      if (idleHandle !== null && 'cancelIdleCallback' in window) {
        (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleHandle);
      }
      if (timerHandle !== null) clearTimeout(timerHandle);
      motionQuery.removeEventListener('change', syncPlayback);
    };
  }, []);

  return (
    <div suppressHydrationWarning className="contents">
      {/* Instant 0ms poster backdrop so there is zero blank delay before video streams */}
      <img
        src="/background-poster.jpg"
        alt=""
        aria-hidden="true"
        fetchPriority="high"
        className={`fixed inset-0 w-full h-full object-cover object-center z-[-3] pointer-events-none ${
          isHome
            ? 'opacity-100'
            : isSubtle
            ? 'opacity-10 dark:opacity-40'
            : 'opacity-15 dark:opacity-65'
        }`}
      />

      {/* Native H.264 video — GPU-composited without filter blur/upscaling */}
      <video
        ref={videoRef}
        autoPlay
        loop
        muted
        playsInline
        preload="none"
        poster="/background-poster.jpg"
        disablePictureInPicture
        disableRemotePlayback
        suppressHydrationWarning
        style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
        className={`fixed inset-0 w-full h-full object-cover object-center z-[-2] pointer-events-none will-change-transform ${
          isHome
            ? 'opacity-100'
            : isSubtle
            ? 'opacity-10 dark:opacity-40'
            : 'opacity-15 dark:opacity-65'
        }`}
      >
        <source src="/background.mp4" type="video/mp4" />
      </video>

      {/* Overlay for non-home variants; home renders raw video with no darkness */}
      {isHome ? null : isSubtle ? (
        <div
          suppressHydrationWarning
          className="fixed inset-0 w-full h-full z-[-1] bg-[var(--bg-main)]/90 dark:bg-[#0B1220]/75 pointer-events-none"
        />
      ) : (
        <div
          suppressHydrationWarning
          className="fixed inset-0 w-full h-full z-[-1] pointer-events-none bg-[var(--bg-main)]/85 dark:bg-[#0B1220]/72"
        />
      )}
    </div>
  );
}
