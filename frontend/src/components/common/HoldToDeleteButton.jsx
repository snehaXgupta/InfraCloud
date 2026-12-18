import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

/**
 * Hold-for-3s destructive button with a horizontal red fill bar from left to right.
 * Triggers `onConfirm` once held continuously for `durationMs` (default 3000ms).
 */
export const HoldToDeleteButton = ({
  onConfirm,
  durationMs = 3000,
  children = 'Delete',
  icon,
  variant = 'danger',
  size = 'md',
  disabled = false,
  title = 'Press and hold for 3 seconds to delete',
  className = '',
}) => {
  const [progress, setProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showTapHint, setShowTapHint] = useState(false);

  const rafRef = useRef(null);
  const startTimeRef = useRef(0);
  const holdingRef = useRef(false);
  const mountedRef = useRef(true);
  const hintTimerRef = useRef(null);
  const buttonRef = useRef(null);
  const latestOnConfirmRef = useRef(onConfirm);

  latestOnConfirmRef.current = onConfirm;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, []);

  const stopHold = (triggerTapHint = false) => {
    const wasHolding = holdingRef.current;
    holdingRef.current = false;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (!mountedRef.current) return;
    setIsHolding(false);
    setProgress(0);

    if (wasHolding && triggerTapHint) {
      setShowTapHint(true);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      hintTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setShowTapHint(false);
      }, 1600);
    }
  };

  useEffect(() => {
    if (!isHolding) return undefined;
    const handleWindowRelease = () => stopHold(true);
    window.addEventListener('pointerup', handleWindowRelease);
    window.addEventListener('pointercancel', handleWindowRelease);
    window.addEventListener('mouseup', handleWindowRelease);
    window.addEventListener('touchend', handleWindowRelease);
    window.addEventListener('blur', handleWindowRelease);
    return () => {
      window.removeEventListener('pointerup', handleWindowRelease);
      window.removeEventListener('pointercancel', handleWindowRelease);
      window.removeEventListener('mouseup', handleWindowRelease);
      window.removeEventListener('touchend', handleWindowRelease);
      window.removeEventListener('blur', handleWindowRelease);
    };
  }, [isHolding]);

  const completeHold = async () => {
    holdingRef.current = false;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (!mountedRef.current) return;
    setIsHolding(false);
    setProgress(1);
    setIsDeleting(true);
    try {
      await latestOnConfirmRef.current?.();
    } finally {
      if (mountedRef.current) {
        setIsDeleting(false);
        setProgress(0);
      }
    }
  };

  const startHold = () => {
    if (disabled || isDeleting || holdingRef.current) return;
    setShowTapHint(false);
    holdingRef.current = true;
    setIsHolding(true);
    startTimeRef.current = performance.now();

    const tick = (now) => {
      if (!holdingRef.current || !mountedRef.current) return;
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(1, elapsed / durationMs);
      setProgress(pct);
      if (pct >= 1) {
        completeHold();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const handlePointerDown = (e) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch (_) {
      // Ignore environments without pointer capture
    }
    startHold();
  };

  const handlePointerMove = (e) => {
    if (!holdingRef.current || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    const pad = 24;
    if (
      e.clientX < rect.left - pad ||
      e.clientX > rect.right + pad ||
      e.clientY < rect.top - pad ||
      e.clientY > rect.bottom + pad
    ) {
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch (_) {}
      stopHold(false);
    }
  };

  const handlePointerUp = (e) => {
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch (_) {}
    if (holdingRef.current) stopHold(true);
  };

  const handleKeyDown = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) startHold();
    }
  };

  const handleKeyUp = (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (holdingRef.current) stopHold(true);
    }
  };

  const variants = {
    danger:
      'bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-rose-700 dark:text-rose-200 border border-rose-400 dark:border-rose-700/80 shadow-sm font-medium focus:ring-rose-500',
    outline:
      'bg-transparent hover:bg-rose-50 dark:hover:bg-rose-950/30 text-slate-700 dark:text-[#ededed] hover:text-rose-600 dark:hover:text-rose-300 border border-slate-300 dark:border-[#2a2a2a] hover:border-rose-400 dark:hover:border-rose-700',
  };

  const sizes = {
    xs: 'text-xs px-3 py-1.5 gap-1.5 rounded-lg',
    sm: 'text-xs px-3.5 py-2 gap-1.5 rounded-lg',
    md: 'text-sm px-5 py-2.5 gap-2 rounded-lg',
  };

  const iconEl = isDeleting ? (
    <Loader2 className={`${size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5'} animate-spin text-current`} />
  ) : (
    icon || <Trash2 className={size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5'} />
  );

  const pct = Math.min(100, Math.max(0, progress * 100));
  const totalSec = Math.round(durationMs / 1000);
  const remainingSec = Math.max(0.1, ((1 - progress) * durationMs) / 1000).toFixed(1);
  const clipInset = `inset(0 ${Math.max(0, 100 - pct)}% 0 0)`;

  const label = isDeleting
    ? 'Deleting...'
    : isHolding
      ? `Hold (${remainingSec}s)`
      : showTapHint
        ? `Hold for ${totalSec}s`
        : `${children} (Hold ${totalSec}s)`;

  const content = (
    <>
      <span className="shrink-0">{iconEl}</span>
      <span className="whitespace-nowrap font-medium">{label}</span>
    </>
  );

  return (
    <button
      ref={buttonRef}
      type="button"
      draggable={false}
      disabled={disabled || isDeleting}
      title={title}
      aria-label={`${children} (press and hold for ${totalSec} seconds)`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        if (isHolding) e.preventDefault();
      }}
      className={`relative overflow-hidden inline-flex items-center justify-center transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-rose-500 disabled:opacity-50 disabled:cursor-not-allowed select-none cursor-pointer touch-none ${variants[variant] || variants.danger} ${sizes[size] || sizes.md} ${className}`}
    >
      {/* Horizontal red progress bar filling left to right */}
      <span
        aria-hidden="true"
        style={{ width: `${pct}%` }}
        className="pointer-events-none absolute inset-y-0 left-0 bg-rose-600"
      />

      {/* Base layer */}
      <span className={`relative z-10 inline-flex items-center justify-center ${size === 'md' ? 'gap-2' : 'gap-1.5'}`}>
        {content}
      </span>

      {/* Crisp white foreground clipped cleanly to the filled bar */}
      <span
        aria-hidden="true"
        style={{ clipPath: clipInset, WebkitClipPath: clipInset }}
        className={`pointer-events-none absolute inset-0 z-20 inline-flex items-center justify-center text-white ${size === 'md' ? 'gap-2' : 'gap-1.5'}`}
      >
        {content}
      </span>
    </button>
  );
};
