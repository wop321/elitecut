const paths = {
  play: 'M5 3.5v9l7.5-4.5z',
  pause: 'M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z',
  start: 'M3.5 3.5H5v9H3.5zM12.5 3.5v9L6 8z',
  end: 'M11 3.5h1.5v9H11zM3.5 3.5v9L10 8z',
  undo: 'M6.5 3 2.5 6.5l4 3.5V7.5h3a2.2 2.2 0 0 1 0 4.5H6v1.5h3.5a3.7 3.7 0 0 0 0-7.5h-3z',
  redo: 'm9.5 3 4 3.5-4 3.5V7.5h-3a2.2 2.2 0 0 0 0 4.5H10v1.5H6.5a3.7 3.7 0 0 1 0-7.5h3z',
  eye: 'M8 4C4.5 4 2.2 6.6 1.5 8c.7 1.400 3 4 6.500 4s5.800-2.600 6.500-4C13.800 6.600 11.500 4 8 4zm0 6.500a2.500 2.500 0 1 1 0-5 2.500 2.500 0 0 1 0 5z',
  sound: 'M2 6v4h2.500L8 13V3L4.500 6zM9.500 5.200v5.600a3 3 0 0 0 0-5.600z',
  close: 'm4.400 3.300 3.600 3.600 3.600-3.600 1.100 1.100L9.100 8l3.600 3.600-1.100 1.100L8 9.100l-3.600 3.600-1.100-1.100L6.900 8 3.300 4.400z',
  plus: 'M7.250 3h1.500v4.250H13v1.500H8.750V13h-1.500V8.750H3v-1.500h4.250z',
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
