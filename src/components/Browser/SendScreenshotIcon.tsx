// A camera with an arrow leaving it toward the model panel, which sits on the
// right, or on the left when the layout is flipped. The whole icon is mirrored.
export function SendScreenshotIcon({ toward }: { toward: 'left' | 'right' }) {
  return (
    <svg
      data-toward={toward}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform={toward === 'left' ? 'matrix(-1 0 0 1 24 0)' : undefined}>
        <path d="M12 20H3V8h4l2-3h6l2 3h4v3" />
        <path d="M14.5 13.2A3.6 3.6 0 1 0 11 17" />
        <path d="M15 18h7m-3-3 3 3-3 3" />
      </g>
    </svg>
  )
}
