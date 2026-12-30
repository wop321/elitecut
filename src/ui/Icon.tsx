/** EliteCut's own icon set, drawn on a 24-unit grid. `s` strokes, `f` fills. */
const icons = {
  pool: { s: 'M3 8h14v11H3zM6 5h15v11M6.500 16l3-4 2.500 3 1.500-1.500L15 16' },
  transitions: { s: 'M3 5h18v14H3zM3 5l18 14M21 5 3 19' },
  titles: { s: 'M3 5h18v14H3zM8 9h8M12 9v7' },
  export: { s: 'M8 10H4v10h16V10h-4M12 15V3M8 7l4-4 4 4' },
  fullscreen: { s: 'M3 5h18v14H3zM6.500 11V8.500H9M17.500 13v2.500H15' },
  mixer: { s: 'M6 4v16M12 4v16M18 4v16', f: 'M3.500 13h5v3h-5zM9.500 7h5v3h-5zM15.500 11h5v3h-5z' },
  inspector: { s: 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h7M15 17h5M15 5v4M9 10v4M13 15v4' },
  importFile: { s: 'M13 3H5v18h14V9zM13 3v6h6M12 12v6M9 15h6' },
  grid: { f: 'M3 5h5v6H3zM9.500 5h5v6h-5zM16 5h5v6h-5zM3 13h5v6H3zM9.500 13h5v6h-5zM16 13h5v6h-5z' },
  list: { s: 'M3 6h3M9 6h12M3 12h3M9 12h12M3 18h3M9 18h12' },
  search: { s: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 21 21' },
  sort: { s: 'M4 6h10M4 11h7M4 16h4M18 5v14M14.500 15.500 18 19l3.500-3.500' },
  trash: { s: 'M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6M14 10v6' },
  safe: { s: 'M3 5h18v14H3zM7 8.500h10v7H7z' },
  timer: { s: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2' },
  speaker: { s: 'M15.500 9a4 4 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11', f: 'M3 9v6h4l5 4V5L7 9z' },
  speakerOff: { s: 'm16 9.500 5 5M21 9.500l-5 5', f: 'M3 9v6h4l5 4V5L7 9z' },
  insert: { s: 'M3 14h5v6H3zM16 14h5v6h-5zM12 3v13M8.500 12.500 12 16l3.500-3.500' },
  append: { s: 'M3 10h9v9H3zM12 4h4.500v9M13 10l3.500 3.500L20 10M15 19h6' },
  top: { s: 'M3 14h18v6H3zM8 8h11v3H8zM3 9h2.500V4H12M9.500 1.500 12 4 9.500 6.500' },
  cut: { s: 'M12 3v18M3 8h5v8H3zM16 8h5v8h-5z' },
  dissolve: { s: 'M3 6h18v12H3zM3 18 21 6' },
  dip: { s: 'M3 6h18v12H3z', f: 'M12 6 7 12l5 6 5-6z' },
  wipe: { s: 'M3 6h18v12H3z', f: 'M3 6h9v12H3z' },
  stepBack: { s: 'm14 6-6 6 6 6' },
  stepForward: { s: 'm10 6 6 6-6 6' },
  prevEdit: { f: 'M3 5h2.500v14H3zM13.500 5v14L6 12zM22 5v14l-7.500-7z' },
  nextEdit: { f: 'M18.500 5H21v14h-2.500zM10.500 5v14l7.500-7zM2 5v14l7.500-7z' },
  play: { f: 'M6 4v16l14-8z' },
  pause: { f: 'M6 4h4.500v16H6zM13.500 4H18v16h-4.500z' },
  stop: { f: 'M5 5h14v14H5z' },
  loop: { s: 'M17 3.500 20.500 7 17 10.500M20 7H8a4.500 4.500 0 0 0-4.500 4.500M7 20.500 3.500 17 7 13.500M4 17h12a4.500 4.500 0 0 0 4.500-4.500' },
  toStart: { f: 'M4 5h2.500v14H4zM19 5v14L7.500 12z' },
  toEnd: { f: 'M17.500 5H20v14h-2.500zM5 5v14l11.500-7z' },
  addTrack: { s: 'M3 5h18v5H3zM3 14h9v5H3zM18 13v8M14 17h8' },
  snap: { s: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4' },
  scissors: { s: 'M8 8l12 10M8 16 20 6M6 4.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM6 14.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z' },
  ripple: { s: 'M3 7v10M21 7v10M10 12H5.500M8 9l-3 3 3 3M14 12h4.500M16 9l3 3-3 3' },
  eye: { s: 'M2 12c2-4 5.500-6 10-6s8 2 10 6c-2 4-5.500 6-10 6s-8-2-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z' },
  settings: { s: 'M12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM12 2.500V6M12 18v3.500M2.500 12H6M18 12h3.500M5.300 5.300l2.400 2.400M16.300 16.300l2.400 2.400M5.300 18.700l2.400-2.400M16.300 7.700l2.400-2.400' },
  deliver: { s: 'M4 5h16v11H4zM12 9v11M8.500 16.500 12 20l3.500-3.500' },
  editPage: { s: 'M3 7h8v10H3zM13 7h8v10h-8zM12 3v18' },
  media: { s: 'M3 6h7l2 2h9v11H3zM3 11h18' },
  photo: { s: 'M3 7h4l2-3h6l2 3h4v12H3zM12 9.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z' },
  timeline: { s: 'M3 6h10v4H3zM8 14h13v4H8zM16 6h5v4h-5z' },
  effects: { s: 'M4 20 14 10M12 8l4 4M17 3v4M15 5h4M20 11v3M18.500 12.500h3M8 4v3M6.500 5.500h3' },
  color: { s: 'M12 3a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM8 10a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM16 10a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11z' },
  audio: { s: 'M3 10v4M7 6v12M11 9v6M15 4v16M19 8v8' },
  marker: { f: 'M7 4h10v10l-5 5-5-5z' },
  blade: { s: 'M5 5h14v7l-4 3H9l-4-3zM12 15v6M9 9h6' },
  pointer: { f: 'M6 3v16l4.500-4 2.500 6 2.500-1-2.500-6H19z' },
  still: { s: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5', f: 'M15 8h3v3h-3z' },
  bypass: { s: 'M12 3v9M7 6a8 8 0 1 0 10 0' },
  keyframe: { s: 'M12 5l7 7-7 7-7-7z' },
  keyframeOn: { f: 'M12 5l7 7-7 7-7-7z' },
  markIn: { s: 'M10 4H6v16h4M12 12h8' },
  markOut: { s: 'M14 4h4v16h-4M12 12H4' },
  close: { s: 'm6 6 12 12M18 6 6 18' },
} satisfies Record<string, { s?: string; f?: string }>;

export type IconName = keyof typeof icons;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const icon: { s?: string; f?: string } = icons[name];
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className="shrink-0">
      {icon.s && (
        <path d={icon.s} fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinejoin="round" strokeLinecap="round" />
      )}
      {icon.f && <path d={icon.f} fill="currentColor" />}
    </svg>
  );
}

/** The clapperboard mark in public/logo.svg. Decorative: the name always sits beside it. */
export function Logo({ size = 20 }: { size?: number }) {
  return (
    <img src={`${import.meta.env.BASE_URL}logo.svg`} width={size} height={size} alt="" aria-hidden="true" className="shrink-0" />
  );
}
