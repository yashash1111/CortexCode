'use client';

import { useEffect, useRef, useState } from 'react';

interface BackgroundVideoProps {
  variant?: 'home' | 'auth' | 'subtle';
}

function shouldRespectDataSaver(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return false;
  return Boolean(conn.saveData) || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g';
}

export default function BackgroundVideo({ variant = 'home' }: BackgroundVideoProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [shouldLoadVideo, setShouldLoadVideo] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const isHome = variant === 'home';
  const isSubtle = variant === 'subtle';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Never download 40MB background video on subtle workspace/admin routes
    if (isSubtle) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionQuery.matches || shouldRespectDataSaver()) {
      return;
    }

    let timerHandle: ReturnType<typeof setTimeout> | null = null;
    const delayMs = isHome ? 600 : 1500;

    timerHandle = setTimeout(() => {
      if (!document.hidden && !motionQuery.matches && !shouldRespectDataSaver()) {
        setShouldLoadVideo(true);
      }
    }, delayMs);

    const handleMotionChange = () => {
      if (motionQuery.matches) {
        setShouldLoadVideo(false);
        videoRef.current?.pause();
      }
    };

    motionQuery.addEventListener('change', handleMotionChange);
    return () => {
      if (timerHandle !== null) clearTimeout(timerHandle);
      motionQuery.removeEventListener('change', handleMotionChange);
    };
  }, [isHome, isSubtle]);

  useEffect(() => {
    if (!shouldLoadVideo || !videoRef.current) return;
    videoRef.current.play().catch(() => {
      // Autoplay blocked or aborted; poster fallback remains visible
    });
  }, [shouldLoadVideo]);

  return (
    <div suppressHydrationWarning className="contents">
      {/* Lightweight poster backdrop renders at 0ms */}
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

      {/* Lazy-mounted H.264 video only after initial paint & only when motion/data preferences allow */}
      {shouldLoadVideo && !videoFailed && (
        <video
          ref={videoRef}
          loop
          muted
          playsInline
          preload="metadata"
          poster="/background-poster.jpg"
          disablePictureInPicture
          disableRemotePlayback
          onError={() => setVideoFailed(true)}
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
      )}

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
