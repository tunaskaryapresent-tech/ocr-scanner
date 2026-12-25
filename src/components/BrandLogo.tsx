import { useId } from 'react';

interface BrandLogoProps {
  size?: number;
}

/**
 * Official KlikDo Typography Wordmark Logo (bold "KlikDo" lettering inside modern rounded emblem).
 */
export function BrandLogo({ size = 44 }: BrandLogoProps) {
  // Unique per logo: a shared id resolves to the first logo on the page, which is hidden on phones
  const gradientId = `kdLogoGrad${useId().replace(/:/g, '')}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="kd-logo-svg"
    >
      <defs>
        <linearGradient id={gradientId} x1="4" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B96FF" />
          <stop offset="55%" stopColor="#1967FF" />
          <stop offset="100%" stopColor="#0E44D9" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gradientId})`} />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="14.5"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />
      <text
        x="32"
        y="37.5"
        textAnchor="middle"
        fill="#FFFFFF"
        fontFamily="'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif"
        fontWeight="800"
        fontSize="16.5"
        letterSpacing="-0.6"
      >
        Klik<tspan fill="#BAE6FD">Do</tspan>
      </text>
      <rect x="20" y="44" width="24" height="3" rx="1.5" fill="rgba(255,255,255,0.65)" />
    </svg>
  );
}
