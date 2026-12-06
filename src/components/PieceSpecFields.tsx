import { getColorSwatchHex } from '../utils/payment';

interface ColorDotProps {
  color?: string | null;
  className?: string;
}

export function ColorDot({ color, className = 'w-2.5 h-2.5' }: ColorDotProps) {
  const label = String(color ?? '').trim();
  if (!label) return null;

  const hex = getColorSwatchHex(label);
  if (hex) {
    return (
      <svg
        viewBox="0 0 12 12"
        className={`shrink-0 inline-block ${className}`}
        aria-hidden="true"
      >
        <circle cx="6" cy="6" r="5" fill={hex} stroke="#D6D0C4" strokeWidth="1.2" />
      </svg>
    );
  }

  return (
    <span
      className={`shrink-0 inline-block rounded-full border border-[#D6D0C4] bg-[#E8E2D6] ${className}`}
      aria-hidden="true"
    />
  );
}
