import { cn } from '@/lib/utils'

export function WebCashMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden>
      <defs>
        <linearGradient id="wc-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="oklch(0.58 0.21 276)" />
          <stop offset="1" stopColor="oklch(0.45 0.22 290)" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#wc-g)" />
      <path d="M8 10l3.2 12L16 13l4.8 9L24 10" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function WebCashLogo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <WebCashMark />
      {!compact && (
        <div className="leading-none">
          <span className="text-[15px] font-semibold tracking-tight">WebCash</span>
          <span className="ml-1 rounded bg-primary/10 px-1 py-0.5 text-[10px] font-semibold tracking-wide text-primary">OS</span>
        </div>
      )}
    </div>
  )
}
