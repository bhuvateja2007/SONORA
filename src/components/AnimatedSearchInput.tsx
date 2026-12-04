import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  advancePlaceholderIndex,
  DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES,
  shouldAnimatePlaceholder,
} from '../utils/stage2Foundation';
import { MOTION_EASINGS } from '../utils/motionSystem';
import { useMotionPreferences } from '../utils/useMotionPreferences';
import { SonoraIcon } from './SonoraIcons';

interface AnimatedSearchInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  ariaLabel?: string;
  prefixText?: string;
  examples?: readonly string[];
  intervalMs?: number;
  roundedClassName?: string;
  inputHeightClassName?: string;
  className?: string;
  testId?: string;
  onFocusChange?: (focused: boolean) => void;
}

/**
 * Isolated animated search input component.
 * Placeholder rotation state lives strictly inside this component so periodic
 * placeholder updates never cause parent views, track lists, or audio timers to re-render.
 */
export function AnimatedSearchInput({
  value,
  onChange,
  ariaLabel = 'Search your personal music collection',
  prefixText = 'Search',
  examples = DEFAULT_SEARCH_PLACEHOLDER_EXAMPLES,
  intervalMs = 2400,
  roundedClassName = 'rounded-full',
  inputHeightClassName = 'h-11',
  className = '',
  testId,
  onFocusChange,
}: AnimatedSearchInputProps) {
  const { prefersReducedMotion, isPageVisible } = useMotionPreferences();
  const [isFocused, setIsFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const labelId = useId();

  const shouldCycle =
    isPageVisible &&
    shouldAnimatePlaceholder({
      isFocused,
      value,
      prefersReducedMotion,
      examplesCount: examples.length,
    });

  useEffect(() => {
    if (!shouldCycle) return;
    const timerId = window.setInterval(() => {
      setActiveIndex((prev) => advancePlaceholderIndex(prev, examples.length));
    }, intervalMs);

    return () => window.clearInterval(timerId);
  }, [shouldCycle, examples.length, intervalMs]);

  const safeIndex = examples.length > 0 ? activeIndex % examples.length : 0;
  const activeWord = examples[safeIndex] ?? 'music';
  const showPlaceholderOverlay = value.length === 0;

  return (
    <div
      className={`relative flex items-center w-full bg-surface-elevated border transition-colors duration-150 ${roundedClassName} ${inputHeightClassName} ${
        isFocused
          ? 'border-electric-orange ring-1 ring-electric-orange/70'
          : 'border-outline-subtle/70 hover:border-outline'
      } ${className}`}
    >
      <label htmlFor={labelId} className="sr-only">
        {ariaLabel}
      </label>

      <span
        className="pl-3.5 pr-2.5 flex items-center justify-center shrink-0 pointer-events-none"
        aria-hidden="true"
      >
        <SonoraIcon name="search" size={18} active={isFocused} />
      </span>

      <div className="relative flex-1 min-w-0 h-full flex items-center">
        {showPlaceholderOverlay && (
          <div
            aria-hidden="true"
            data-testid={testId ? `${testId}-placeholder` : 'animated-search-placeholder'}
            data-animating={shouldCycle ? 'true' : 'false'}
            className="pointer-events-none absolute inset-0 flex items-center gap-1.5 text-body-md sm:text-body-sm text-on-surface-muted select-none overflow-hidden"
          >
            <span className="shrink-0">{prefixText}</span>
            <span className="relative h-5 flex-1 min-w-0 overflow-hidden flex items-center">
              {prefersReducedMotion ? (
                <span className="truncate text-on-surface-muted/90">&ldquo;{activeWord}&rdquo;</span>
              ) : (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={`${safeIndex}-${activeWord}`}
                    initial={{ y: 12, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -12, opacity: 0 }}
                    transition={{ duration: 0.24, ease: MOTION_EASINGS.interaction }}
                    className="block truncate text-on-surface/75 font-medium"
                  >
                    &ldquo;{activeWord}&rdquo;
                  </motion.span>
                </AnimatePresence>
              )}
            </span>
          </div>
        )}

        <input
          id={labelId}
          ref={inputRef}
          data-testid={testId}
          type="search"
          value={value}
          onFocus={() => {
            setIsFocused(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            setIsFocused(false);
            onFocusChange?.(false);
          }}
          onChange={(e) => onChange(e.target.value)}
          aria-label={ariaLabel}
          autoComplete="off"
          spellCheck={false}
          className="relative z-10 w-full h-full bg-transparent text-body-md sm:text-body-sm text-on-surface focus:outline-none pr-2"
        />
      </div>

      {value.length > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
          aria-label="Clear search"
          className="mr-1.5 w-8 h-8 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            close
          </span>
        </button>
      )}
    </div>
  );
}
