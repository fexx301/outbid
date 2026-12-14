import { useId } from "react";

interface OutbidLogoProps {
  size?: number;
  className?: string;
}

export function OutbidLogo({ size = 36, className = "" }: OutbidLogoProps) {
  const uid = useId().replace(/:/g, "");
  const bgId = `ob-bg-${uid}`;
  const bdId = `ob-bd-${uid}`;
  const mkId = `ob-mk-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="6"
          y1="4"
          x2="58"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#112820" />
          <stop offset="100%" stopColor="#0A110E" />
        </linearGradient>
        <linearGradient
          id={bdId}
          x1="4"
          y1="4"
          x2="60"
          y2="60"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#34D399" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.32" />
        </linearGradient>
        <linearGradient
          id={mkId}
          x1="18"
          y1="14"
          x2="50"
          y2="50"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#6EE7B7" />
          <stop offset="100%" stopColor="#10B981" />
        </linearGradient>
      </defs>
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="15"
        fill={`url(#${bgId})`}
        stroke={`url(#${bdId})`}
        strokeWidth="2.4"
      />
      <line
        x1="17"
        y1="43"
        x2="31.5"
        y2="28.5"
        stroke="#34D399"
        strokeWidth="5.2"
        strokeLinecap="round"
      />
      <g transform="translate(36.5 23.5) rotate(45)">
        <rect x="-8.5" y="-5.5" width="17" height="11" rx="2" fill={`url(#${mkId})`} />
        <rect x="-12.5" y="-7.5" width="5" height="15" rx="2.5" fill="#A7F3D0" />
        <rect x="7.5" y="-7.5" width="5" height="15" rx="2.5" fill="#34D399" />
      </g>
      <rect x="30" y="45.5" width="21" height="5" rx="2.5" fill="#10B981" />
    </svg>
  );
}
