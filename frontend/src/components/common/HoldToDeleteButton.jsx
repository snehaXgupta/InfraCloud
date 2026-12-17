import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

/**
 * Hold-for-5s destructive action button that fills left-to-right as the user
 * holds pointer/keyboard input and triggers `onConfirm` upon completion.
 */
export const HoldToDeleteButton = ({
  onConfirm,
  durationMs = 5000,
  children,
  icon,
  iconOnly = false,
  variant = 'danger',
  size = 'xs',
  disabled = false,
  title = 'Hold for 5 seconds to delete',
  className = '',
  showHint = true,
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

    if (wasHolding && triggerTapHint && showHint) {
      setShowTapHint(true);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      hintTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setShowTapHint(false);
      }, 1500);
    }
  };

  useEffect(() => {
    if (!isHolding) return undefined;
    const handleWindowRelease = () => stopHold(true);
    window.addEventListener('pointerup', handleWindowRelease);
    window.addEventListener('pointercancel', handleWindowRelease);
    window.addEventListener('blur', handleWindowRelease);
    return () => {
      window.removeEventListener('pointerup', handleWindowRelease);
      window.removeEventListener('pointercancel', handleWindowRelease);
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
      await onConfirm?.();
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
    startHold();
  };

  const handlePointerUp = (e) => {
    e.stopPropagation();
    if (holdingRef.current) stopHold(true);
  };

  const handlePointerLeave = () => {
    if (holdingRef.current) stopHold(false);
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
      'bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-300 dark:border-rose-800/70 shadow-sm font-medium focus:ring-rose-500',
    outline:
      'bg-transparent hover:bg-rose-50 dark:hover:bg-rose-950/30 text-slate-700 dark:text-[#ededed] hover:text-rose-600 dark:hover:text-rose-400 border border-slate-200 dark:border-[#222222] hover:border-rose-300 dark:hover:border-rose-800/70',
    subtle:
      'bg-slate-100 dark:bg-[#0a0a0a] border border-slate-200 dark:border-[#222] hover:bg-rose-50 dark:hover:bg-[#200808] hover:border-rose-300 dark:hover:border-rose-900/60 text-slate-400 dark:text-[#666] hover:text-rose-600 dark:hover:text-rose-400',
  };

  const sizes = {
    icon: 'p-1.5 rounded-md',
    xs: iconOnly ? 'text-xs p-1.5 rounded-lg' : 'text-xs px-2.5 py-1.5 gap-1.5 rounded-lg',
    sm: iconOnly ? 'text-xs p-2 rounded-lg' : 'text-xs px-3 py-2 gap-1.5 rounded-lg',
    md: iconOnly ? 'text-sm p-2.5 rounded-lg' : 'text-sm px-4 py-2.5 gap-2 rounded-lg',
  };

  const iconEl = isDeleting ? (
    <Loader2 className={`${size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5'} animate-spin text-current`} />
  ) : (
    icon || <Trash2 className={size === 'md' ? 'w-4 h-4' : size === 'xs' && iconOnly ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
  );

  const remainingSec = Math.max(0.1, ((1 - progress) * durationMs) / 1000).toFixed(1);
  const clipPct = Math.max(0, (1 - progress) * 100);

  const content = (
    <>
      <span className="shrink-0">{iconEl}</span>
      {!iconOnly && children && <span>{children}</span>}
    </>
  );

  return (
    <div className="relative inline-flex">
      {(isHolding || showTapHint) && !isDeleting && (
        <span
          role="status"
          className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-mono font-semibold shadow-md z-30"
        >
          {isHolding ? `Hold ${remainingSec}s` : 'Hold 5s'}
        </span>
      )}

      <button
        type="button"
        disabled={disabled || isDeleting}
        title={title}
        aria-label={typeof children === 'string' ? `${children} (hold 5 seconds)` : title}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          if (isHolding) e.preventDefault();
        }}
        className={`relative overflow-hidden inline-flex items-center justify-center transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-rose-500 disabled:opacity-50 disabled:cursor-not-allowed select-none cursor-pointer touch-none ${variants[variant]} ${sizes[size]} ${className}`}
      >
        {/* Base layer */}
        <span className={`inline-flex items-center justify-center ${size === 'md' ? 'gap-2' : 'gap-1.5'}`}>
          {content}
        </span>

        {/* Left-to-right fill layer clipped cleanly to button bounds */}
        <span
          aria-hidden="true"
          style={{ clipPath: `inset(0 ${clipPct}% 0 0)` }}
          className={`pointer-events-none absolute inset-0 inline-flex items-center justify-center bg-rose-600 text-white ${size === 'md' ? 'gap-2' : 'gap-1.5'}`}
        >
          {content}
        </span>
      </button>
    </div>
  );
};
