/** The ground under lights, seen from the stand: crowd, rope, mown stripes, circle and pitch. */
const TIERS = [0, 1, 2, 3, 4, 5, 6];
const STRIPES = Array.from({ length: 13 }, (_, i) => i);

export function Ground() {
  return (
    <svg className="ground" viewBox="0 0 1600 560" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="g-light" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#e9fff2" stopOpacity="0.34" />
          <stop offset="1" stopColor="#e9fff2" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="g-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#04140d" stopOpacity="0.55" />
          <stop offset="0.6" stopColor="#04140d" stopOpacity="0.12" />
          <stop offset="1" stopColor="#04140d" stopOpacity="0.3" />
        </linearGradient>
        <clipPath id="g-field">
          <ellipse cx="800" cy="470" rx="900" ry="330" />
        </clipPath>
      </defs>
      <rect width="1600" height="560" fill="#08251a" />
      {TIERS.map((t) => (
        <ellipse
          key={t}
          cx="800"
          cy="470"
          rx={945 + t * 38}
          ry={358 + t * 22}
          fill="none"
          stroke={t % 3 === 0 ? '#5f8c78' : t % 3 === 1 ? '#3f6d5a' : '#8fae9f'}
          strokeOpacity="0.5"
          strokeWidth="7"
          strokeDasharray={`${4 + (t % 3) * 2} ${11 + ((t * 5) % 7)}`}
        />
      ))}
      <ellipse cx="800" cy="470" rx="920" ry="342" fill="#0d3b29" />
      <g clipPath="url(#g-field)">
        <rect width="1600" height="560" fill="#15603f" />
        {STRIPES.filter((i) => i % 2 === 0).map((i) => {
          const top = 520 + i * 43;
          const bottom = -900 + i * 262;
          return <path key={i} d={`M${top} 130H${top + 43}L${bottom + 262} 560H${bottom}z`} fill="#1a6d48" />;
        })}
        <g className="square">
          <ellipse
            cx="800"
            cy="520"
            rx="520"
            ry="122"
            fill="none"
            stroke="#fff"
            strokeOpacity="0.4"
            strokeWidth="3"
            strokeDasharray="16 14"
          />
          <path d="M768 412h64l28 148H740z" fill="#b99a68" />
          <path d="M760 440h80" stroke="#fff" strokeOpacity="0.8" strokeWidth="3" />
        </g>
      </g>
      <ellipse className="rope" cx="800" cy="470" rx="900" ry="330" fill="none" strokeWidth="6" />
      <rect width="1600" height="560" fill="url(#g-shade)" />
      <ellipse cx="180" cy="0" rx="560" ry="330" fill="url(#g-light)" />
      <ellipse cx="1420" cy="0" rx="560" ry="330" fill="url(#g-light)" />
    </svg>
  );
}
