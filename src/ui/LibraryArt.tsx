import { useId, type ReactNode } from 'react';
import type { EffectType, TransitionType } from '../model/types';

/** Two small scenes on a 64 by 36 grid, drawn for the library tiles. */
function Hills() {
  return (
    <>
      <path d="M0 0h64v36H0z" fill="#7f93a6" />
      <circle cx="46" cy="11" r="5" fill="#f1e6cd" />
      <path d="M0 24 14 11l12 11 9-7 14 12 15-6v15H0z" fill="#4d5f6e" />
      <path d="M0 30c14-6 26-5 38-1s20 3 26 0v7H0z" fill="#2b3a35" />
    </>
  );
}

function Person({ back = '#8b6f5c' }: { back?: string }) {
  return (
    <>
      <path d="M0 0h64v36H0z" fill={back} />
      <circle cx="32" cy="14" r="7" fill="#ead9c8" />
      <path d="M17 36c0-9 6-13 15-13s15 4 15 13z" fill="#3a3f4b" />
    </>
  );
}

const Art = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 64 36" className="block aspect-video w-full bg-black" aria-hidden="true">
    {children}
  </svg>
);

/** A person cut out of the scene. */
export const MaskArt = () => (
  <Art>
    <path d="M0 0h64v36H0z" fill="#2a2a30" />
    <path d="M0 0h8v9H0zM16 0h8v9h-8zM32 0h8v9h-8zM48 0h8v9h-8zM8 9h8v9H8zM24 9h8v9h-8zM40 9h8v9h-8zM56 9h8v9h-8zM0 18h8v9H0zM16 18h8v9h-8zM32 18h8v9h-8zM48 18h8v9h-8zM8 27h8v9H8zM24 27h8v9h-8zM40 27h8v9h-8zM56 27h8v9h-8z" fill="#35353c" />
    <circle cx="32" cy="14" r="7" fill="#ead9c8" />
    <path d="M17 36c0-9 6-13 15-13s15 4 15 13z" fill="#c8782f" />
  </Art>
);

const slow = 'transition-all duration-700 ease-linear';

/** Halfway through the change. It plays to the end while the tile is pointed at. */
export function TransitionArt({ type }: { type: TransitionType | null }) {
  if (type === 'crossfade') {
    return (
      <Art>
        <Hills />
        <g className={`opacity-45 group-hover:opacity-100 ${slow}`}>
          <Person />
        </g>
      </Art>
    );
  }
  if (type === 'dip') {
    return (
      <Art>
        <Hills />
        <g className={`[clip-path:inset(0_0_0_50%)] group-hover:[clip-path:inset(0)] ${slow}`}>
          <Person />
        </g>
        <path d="M14 0h36L32 36z" className={`group-hover:opacity-0 ${slow}`} />
      </Art>
    );
  }
  return (
    <Art>
      <Hills />
      <g
        className={
          type === 'wipe'
            ? `[clip-path:inset(0_50%_0_0)] group-hover:[clip-path:inset(0)] ${slow}`
            : '[clip-path:inset(0_0_0_50%)] group-hover:[clip-path:inset(0)]'
        }
      >
        <Person />
      </g>
      {type === 'wipe' ? (
        <path d="M32 0v36" stroke="#fff" className={`group-hover:translate-x-8 ${slow}`} />
      ) : (
        <path d="M32 0v36" stroke="#000" strokeWidth="2" className="group-hover:opacity-0" />
      )}
    </Art>
  );
}

/** A fixed scatter of dots. */
const scatter = (i: number) => Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1;
const GRAIN = Array.from({ length: 300 }, (_, i) => [scatter(i) * 64, scatter(i + 1000) * 36, i % 2] as const);
const MOSAIC = [
  '#8ea0b0', '#8ea0b0', '#8ea0b0', '#8ea0b0', '#8ea0b0', '#c9c8c0', '#8ea0b0', '#8ea0b0',
  '#8ea0b0', '#7a8c9c', '#8ea0b0', '#8ea0b0', '#8ea0b0', '#d9d3c4', '#8ea0b0', '#8ea0b0',
  '#7a8c9c', '#4d5f6e', '#66788a', '#7a8c9c', '#66788a', '#8ea0b0', '#8ea0b0', '#7a8c9c',
  '#4d5f6e', '#4d5f6e', '#4d5f6e', '#4d5f6e', '#4d5f6e', '#4d5f6e', '#5a6c7b', '#4d5f6e',
  '#2b3a35', '#2b3a35', '#33443f', '#33443f', '#2b3a35', '#33443f', '#33443f', '#2b3a35',
];

/** The same picture with the effect applied. */
export function EffectArt({ type }: { type: EffectType }) {
  const id = useId();
  const url = `url(#${id})`;
  const art: Record<EffectType, () => ReactNode> = {
    crop: () => (
      <>
        <g opacity=".25"><Hills /></g>
        <g className="[clip-path:inset(5px_12px)]"><Hills /></g>
        <path d="M12 5h40v26H12z" fill="none" stroke="#fff" strokeWidth=".8" strokeDasharray="2 1.500" />
      </>
    ),
    blur: () => (
      <>
        <filter id={id}><feGaussianBlur stdDeviation="2.200" /></filter>
        <g filter={url}><Hills /></g>
      </>
    ),
    glow: () => (
      <>
        <radialGradient id={id} cx="46" cy="11" r="18" gradientUnits="userSpaceOnUse">
          <stop offset=".2" stopColor="#fff8e4" />
          <stop offset="1" stopColor="#fff8e4" stopOpacity="0" />
        </radialGradient>
        <Hills />
        <path d="M0 0h64v36H0z" fill={url} />
      </>
    ),
    sharpen: () => (
      <>
        <Hills />
        <path d="M0 24 14 11l12 11 9-7 14 12 15-6" fill="none" stroke="#f4f7fa" strokeWidth=".9" />
        <path d="M0 30c14-6 26-5 38-1s20 3 26 0" fill="none" stroke="#0b100e" strokeWidth=".9" />
        <circle cx="46" cy="11" r="5" fill="none" stroke="#fff" strokeWidth=".9" />
      </>
    ),
    pixelate: () =>
      MOSAIC.map((fill, i) => <path key={i} d={`M${(i % 8) * 8} ${Math.floor(i / 8) * 7.2}h8v7.200h-8z`} fill={fill} />),
    split: () => (
      <g fill="none" strokeWidth="5" className="*:mix-blend-screen">
        <path d="M17 26 28 9l8 11 5-6 8 12z" stroke="#f00" transform="translate(-3)" />
        <path d="M17 26 28 9l8 11 5-6 8 12z" stroke="#0f0" />
        <path d="M17 26 28 9l8 11 5-6 8 12z" stroke="#00f" transform="translate(3)" />
      </g>
    ),
    grain: () => (
      <>
        <Hills />
        {GRAIN.map(([x, y, light], i) => (
          <rect key={i} x={x} y={y} width=".8" height=".8" fill={light ? '#fff' : '#000'} opacity=".5" />
        ))}
      </>
    ),
    vignette: () => (
      <>
        <radialGradient id={id} r=".62">
          <stop offset=".45" stopOpacity="0" />
          <stop offset="1" stopOpacity=".95" />
        </radialGradient>
        <Hills />
        <path d="M0 0h64v36H0z" fill={url} />
      </>
    ),
    mirror: () => (
      <>
        <g className="[clip-path:inset(0_32px_0_0)]"><Hills /></g>
        <g transform="matrix(-1 0 0 1 64 0)" className="[clip-path:inset(0_32px_0_0)]"><Hills /></g>
        <path d="M32 0v36" stroke="#fff" strokeWidth=".8" strokeDasharray="2 1.500" />
      </>
    ),
    key: () => (
      <>
        <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M0 0h6v6H0z" fill="#bdbdc3" />
          <path d="M0 0h3v3H0zM3 3h3v3H3z" fill="#8b8b93" />
        </pattern>
        <Person back={url} />
        <g className="[clip-path:inset(0_32px_0_0)]"><Person back="#2fae4a" /></g>
      </>
    ),
  };
  return <Art>{art[type]()}</Art>;
}
