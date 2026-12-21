interface BrandLogoProps {
  size?: number;
  variant?: 'card' | 'ghost';
}

/**
 * Custom KlikDo Aperture / Focus Viewfinder Logo (explicitly NOT a document icon).
 */
export function BrandLogo({ size = 44, variant = 'card' }: BrandLogoProps) {
  if (variant === 'ghost') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="kd-logo-svg"
      >
        <path d="M12 23V16.5C12 14.015 14.015 12 16.5 12H23" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
        <path d="M41 12H47.5C49.985 12 52 14.015 52 16.5V23" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
        <path d="M52 41V47.5C52 49.985 49.985 52 47.5 52H41" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
        <path d="M23 52H16.5C14.015 52 12 49.985 12 47.5V41" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round" />
        <circle cx="32" cy="32" r="11" stroke="currentColor" strokeWidth="3.6" />
        <circle cx="32" cy="32" r="4.5" fill="currentColor" />
        <path
          d="M44 17.5L45.3 20.7L48.5 22L45.3 23.3L44 26.5L42.7 23.3L39.5 22L42.7 20.7L44 17.5Z"
          fill="currentColor"
          opacity="0.88"
        />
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
        <linearGradient id="kdLogoGrad" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B96FF" />
          <stop offset="55%" stopColor="#1967FF" />
          <stop offset="100%" stopColor="#0E44D9" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#kdLogoGrad)" />
      <path d="M15 24V18.5C15 16.567 16.567 15 18.5 15H24" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M40 15H45.5C47.433 15 49 16.567 49 18.5V24" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M49 40V45.5C49 47.433 47.433 49 45.5 49H40" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" />
      <path d="M24 49H18.5C16.567 49 15 47.433 15 45.5V40" stroke="#FFFFFF" strokeWidth="3.6" strokeLinecap="round" />
      <circle cx="32" cy="32" r="10.5" stroke="#FFFFFF" strokeWidth="3.4" />
      <circle cx="32" cy="32" r="4.2" fill="#FFFFFF" />
      <path
        d="M42.5 19.5L43.6 22.4L46.5 23.5L43.6 24.6L42.5 27.5L41.4 24.6L38.5 23.5L41.4 22.4L42.5 19.5Z"
        fill="#BAE6FD"
      />
    </svg>
  );
}
