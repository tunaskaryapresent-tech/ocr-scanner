import { useId } from 'react';

interface BrandLogoProps {
  size?: number;
  variant?: 'card' | 'ghost';
}

/**
 * Official KlikDo Typography Wordmark Logo (bold "KlikDo" lettering inside modern rounded emblem).
 */
export function BrandLogo({ size = 44, variant = 'card' }: BrandLogoProps) {
  // Unique per logo: a shared id resolves to the first logo on the page, which is hidden on phones
  const gradientId = `kdLogoGrad${useId().replace(/:/g, '')}`;

  if (variant === 'ghost') {
    return (
      <svg
        width={Math.round(size * 1.45)}
        height={size}
        viewBox="0 0 116 80"
        fill="none"
        aria-hidden="true"
        className="kd-logo-svg"
      >
        <path
          d="M12 24V16C12 12.686 14.686 10 18 10H28"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.78"
        />
        <path
          d="M88 10H98C101.314 10 104 12.686 104 16V24"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.78"
        />
        <path
          d="M104 56V64C104 67.314 101.314 70 98 70H88"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.78"
        />
        <path
          d="M28 70H18C14.686 70 12 67.314 12 64V56"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.78"
        />
        <text
          x="58"
          y="48"
          textAnchor="middle"
          fill="currentColor"
          fontFamily="'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif"
          fontWeight="800"
          fontSize="26"
          letterSpacing="-0.9"
        >
          Klik<tspan fill="#BAE6FD">Do</tspan>
        </text>
      </svg>
    );
  }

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
