// The three animations of the HRMS. All are decoration and hidden from screen readers. The delete
// one is skipped when "reduce motion" is on; loading and no-results always play.
import { useEffect, useRef } from "react";
import LottieArt from "./LottieArt";
import loadingData from "../../assets/lottie/loading.json";
import { DELETE_ANIMATION_MS, playDelete } from "./deleteAnimation";

const loading = () => loadingData;
// The larger animation is fetched only the first time a search finds nothing.
const noResults = () => import("../../assets/lottie/no-results.json").then((module) => module.default);

// Loading: seven blocks moving in turn (assets/lottie/loading.json).
const LOADER_SIZES = { large: "h-24 w-28", small: "h-12 w-14" };
export const BlockLoader = ({ size = "large", className = "" }) => (
  <LottieArt load={loading} viewBox="190 190 700 580" data-testid="block-loader" className={`${LOADER_SIZES[size]} ${className}`} />
);

// Nothing found: assets/lottie/no-results.json.
export const NoResultsArt = ({ size = "large" }) => <LottieArt load={noResults} data-testid="no-results-art" className={`mx-auto ${size === "small" ? "h-20 w-20" : "h-40 w-40"}`} />;

// Delete: the purple button's bin opens and swallows the word. It starts only when `playing` is
// true, which is after the person has confirmed. The animation never deletes anything itself.
export const DeleteLabel = ({ text, playing = false, busyText }) => {
  const art = useRef(null);
  useEffect(() => (playing ? playDelete(art.current) : undefined), [playing]);
  return (
    <>
      <span className="sr-only">{playing && busyText ? busyText : text}</span>
      <span ref={art} aria-hidden="true" className="eat" data-testid="delete-art">
        <svg viewBox="0 0 24 24" className="eat-bin" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path className="eat-fill" d="M7 9h10l-.8 10.5H7.8z" fill="currentColor" stroke="none" />
          <g className="eat-lid"><path d="M4 7h16" /><path d="M9.5 7V5.2a1.2 1.2 0 0 1 1.2-1.2h2.6a1.2 1.2 0 0 1 1.2 1.2V7" /></g>
          <path d="M6 7l1 12.2A1.9 1.9 0 0 0 8.9 21h6.2a1.9 1.9 0 0 0 1.9-1.8L18 7" />
        </svg>
        {[...text].map((letter, index) => <span key={index} className="eat-letter">{letter}</span>)}
        <svg viewBox="0 0 44 44" className="eat-ring" fill="none"><circle cx="22" cy="22" r="20" pathLength="100" /></svg>
      </span>
    </>
  );
};

export { DELETE_ANIMATION_MS };
