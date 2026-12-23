interface Props {
  showBall: boolean;
  /** Darker, so a page full of numbers stays easy to read. */
  dim: boolean;
}

/** Decorative background: the stadium at dusk and a tracked ball. */
export default function Scene({ showBall, dim }: Props) {
  return (
    <div aria-hidden="true" className="fixed inset-0 -z-10 overflow-hidden">
      <img src="/stadium.webp" alt="" className="size-full object-cover" />
      <div className="absolute inset-0 bg-linear-to-t from-neutral-950 via-neutral-950/35 via-40% to-transparent" />
      {dim && <div className="absolute inset-0 bg-neutral-950/60" />}
      {showBall && (
        <div className="absolute top-[38%] left-1/2 -translate-1/2 sm:top-[27%] sm:left-[56%]">
          <div className="animate-flight">
            <TrackedBall />
          </div>
        </div>
      )}
    </div>
  );
}

function TrackedBall() {
  return (
    <svg viewBox="0 0 100 100" className="size-24 lg:size-28">
      <defs>
        <radialGradient id="ball" cx="35%" cy="28%" r="80%">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".45" stopColor="#dce4ec" />
          <stop offset="1" stopColor="#2c383f" />
        </radialGradient>
      </defs>
      <g stroke="#ffffff" strokeWidth="1.5" fill="none" opacity=".85">
        <path d="M2 24V2h22M76 2h22v22M98 76v22H76M24 98H2V76" />
        <path d="M50 2v5M50 93v5M2 50h5M93 50h5" opacity=".6" />
      </g>
      <circle cx="50" cy="50" r="17" fill="url(#ball)" />
      <g
        className="origin-center animate-spin-ball"
        stroke="#10181c"
        fill="none"
        strokeLinecap="round"
        opacity=".6"
      >
        <path d="M46 33.7V66.3M54 33.7V66.3" strokeWidth=".8" strokeDasharray="1.4 1.1" strokeLinecap="butt" />
        <path d="M48.5 33V67M51.5 33V67" strokeWidth="1.9" strokeDasharray=".9 1" strokeLinecap="butt" />
      </g>
    </svg>
  );
}
