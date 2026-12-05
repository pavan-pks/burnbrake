import type { SVGProps } from "react";

/**
 * Reicon-spec inline SVG wrappers (https://reicon.dev/docs).
 *
 * `@reicon/react` is not published on npm, so these are hand-built wrappers that
 * follow Reicon's exact spec: an 18px glyph drawn on an 18-unit grid with a
 * 1.5px stroke and round caps/joins, inside a transparent 24x24 frame.
 */

type IconProps = Omit<SVGProps<SVGSVGElement>, "color"> & {
  color?: string;
};

function Frame({
  color,
  children,
  ...props
}: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      role="presentation"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <g
        transform="translate(3 3)"
        stroke={color ?? "currentColor"}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        {children}
      </g>
    </svg>
  );
}

export function IconX({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M4.5 4.5L13.5 13.5" />
      <path d="M13.5 4.5L4.5 13.5" />
    </Frame>
  );
}

export function IconArrowRight({
  color = "currentColor",
  ...props
}: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M2.5 9H15.5" />
      <path d="M10 3.5L15.5 9L10 14.5" />
    </Frame>
  );
}

export function IconPlus({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M9 2.5V15.5" />
      <path d="M2.5 9H15.5" />
    </Frame>
  );
}

export function IconSun({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M9 6.25A2.75 2.75 0 1 0 9 11.75A2.75 2.75 0 1 0 9 6.25Z" />
      <path d="M9 1.25V2.75" />
      <path d="M9 15.25V16.75" />
      <path d="M1.25 9H2.75" />
      <path d="M15.25 9H16.75" />
      <path d="M3.5 3.5L4.5 4.5" />
      <path d="M13.5 13.5L14.5 14.5" />
      <path d="M14.5 3.5L13.5 4.5" />
      <path d="M4.5 13.5L3.5 14.5" />
    </Frame>
  );
}

export function IconMoon({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M14.75 10.5A6 6 0 0 1 7.5 3.25A6.5 6.5 0 1 0 14.75 10.5Z" />
    </Frame>
  );
}

export function IconCheck({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M2.5 9.5L6.75 13.75L15.5 3.5" />
    </Frame>
  );
}

export function IconBolt({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M10.5 1.5L3.75 10.25H8.25L7.5 16.5L14.25 7.75H9.75L10.5 1.5Z" />
    </Frame>
  );
}

export function IconRefresh({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M15.5 9A6.5 6.5 0 1 1 13.3 4.1" />
      <path d="M15.5 1.5V4.75H12.25" />
    </Frame>
  );
}

export function IconAlert({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M9 1.75L16.75 16.25H1.25L9 1.75Z" />
      <path d="M9 6.75V10.5" />
      <path d="M9 13.25H9.01" />
    </Frame>
  );
}

export function IconInspect({ color = "currentColor", ...props }: IconProps) {
  return (
    <Frame color={color} {...props}>
      <path d="M1.25 9C2.6 5.3 5.5 3.25 9 3.25C12.5 3.25 15.4 5.3 16.75 9C15.4 12.7 12.5 14.75 9 14.75C5.5 14.75 2.6 12.7 1.25 9Z" />
      <path d="M6.4 9C6.4 7.565 7.565 6.4 9 6.4C10.435 6.4 11.6 7.565 11.6 9C11.6 10.435 10.435 11.6 9 11.6C7.565 11.6 6.4 10.435 6.4 9Z" />
    </Frame>
  );
}
