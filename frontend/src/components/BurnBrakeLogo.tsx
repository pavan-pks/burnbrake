type BurnBrakeLogoProps = {
  size?: number;
  className?: string;
};

/**
 * BurnBrake "Severed Loop" mark: a continuous 270-degree spend loop severed in
 * the upper-right quadrant by an open 45-degree circuit-breaker blade.
 */
export default function BurnBrakeLogo({ size = 24, className = "" }: BurnBrakeLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0 }}
    >
      <path
        fill="currentColor"
        d="M 224 128 A 96 96 0 1 1 128 32 L 128 72 A 56 56 0 1 0 184 128 Z"
      />
      <path
        fill="var(--neon-cyan)"
        d="M 134 102 L 202 34 L 222 54 L 154 122 Z"
      />
    </svg>
  );
}
