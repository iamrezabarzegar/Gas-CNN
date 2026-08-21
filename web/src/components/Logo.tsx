import { cn } from '@/lib/format'

/**
 * The mark: a camera aperture whose iris is a gas plume.
 *
 * Concentric rings read as an optical stop; the offset inner disc and the two
 * arcs breaking the outer ring suggest a band being sampled rather than a
 * complete circle. Built from strokes only, so it stays legible at 16px in a
 * browser tab and scales to a title slide without a second asset.
 */
export function Logo({ className, animated }: { className?: string; animated?: boolean }) {
  return (
    <svg viewBox="0 0 40 40" className={cn('shrink-0', className)} role="img" aria-label="SPECTRA">
      <defs>
        <linearGradient id="lg-beam" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#0891B2" />
        </linearGradient>
        <linearGradient id="lg-thermal" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#F43F5E" />
        </linearGradient>
      </defs>

      <rect x="0.5" y="0.5" width="39" height="39" rx="10" fill="#070A12" stroke="rgba(139,154,180,0.18)" />

      {/* Outer aperture ring, broken at two points */}
      <circle
        cx="20" cy="20" r="12.5" fill="none" stroke="url(#lg-beam)" strokeWidth="1.6"
        strokeDasharray="30 7" strokeLinecap="round"
        className={animated ? 'origin-center [animation:spin_14s_linear_infinite]' : undefined}
      />
      {/* Inner stop */}
      <circle cx="20" cy="20" r="7.5" fill="none" stroke="rgba(103,232,249,0.42)" strokeWidth="1" />
      {/* The plume core */}
      <circle cx="20" cy="20" r="4" fill="url(#lg-thermal)" />
      {/* Sampled band */}
      <path d="M7.5 20 H12.5 M27.5 20 H32.5" stroke="#67E8F9" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
