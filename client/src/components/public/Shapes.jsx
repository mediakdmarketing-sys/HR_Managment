// The shared 3D shapes of the public pages: spheres and a flowing curve.

// A sphere. `depth` sets how far it drifts with the pointer and scroll.
export const Orb = ({ tone = "navy", size, style, depth = 0.5, delay = 0 }) => (
  <span className={`orb orb-${tone}`} data-depth={depth} style={{ width: size, ...style }} aria-hidden="true">
    <span className="orb-ball" style={{ animationDelay: `${delay}s` }} />
  </span>
);

// A two-layer flowing edge between one section and the next.
export const Curve = () => (
  <div className="curve" aria-hidden="true">
    {[0, 1].map((layer) => (
      <svg key={layer} viewBox="0 0 2880 160" preserveAspectRatio="none" className={`curve-${layer}`}>
        <path d="M0 90 C240 170 480 0 720 90 S1200 170 1440 90 S1920 0 2160 90 S2640 170 2880 90 V160 H0 Z" />
      </svg>
    ))}
  </div>
);
