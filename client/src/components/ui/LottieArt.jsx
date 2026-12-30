// Plays one of the two animations in assets/lottie (the LottieFiles files supplied for the HRMS,
// kept byte for byte; no network needed):
//   loading.json     while data loads
//   no-results.json  when a search or filter matches nothing
// The SVG player is needed: the loading file gets its colour from an effect, which the light player
// ignores. The files hold no expressions, so no code from them runs. Decoration only: hidden from
// screen readers. It always plays, also with Windows "Animation effects" off (the browser's "reduce
// motion"): a loader that stands still looks as if the system has frozen.
import { useEffect, useRef } from "react";
import lottie from "lottie-web/build/player/lottie_svg";

export default function LottieArt({ load, viewBox, className = "", ...rest }) {
  const box = useRef(null);

  useEffect(() => {
    let animation = null;
    let gone = false;
    Promise.resolve(load()).then((data) => {
      if (gone || !box.current) return;
      animation = lottie.loadAnimation({
        container: box.current, renderer: "svg", loop: true, autoplay: true,
        // The player writes into the data it is given, so each copy gets its own.
        animationData: structuredClone(data),
      });
      if (viewBox) box.current.querySelector("svg")?.setAttribute("viewBox", viewBox);
    }).catch(() => { /* decoration only: the wording beside it still says what is happening */ });
    return () => { gone = true; animation?.destroy(); };
  }, [load, viewBox]);

  return <span ref={box} aria-hidden="true" className={`block shrink-0 ${className}`} {...rest} />;
}
