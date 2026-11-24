// The steps of the delete animation, following the reference video: the lid opens and the bin
// tilts, the letters jump into it one after another while it fills, the button shrinks to a circle
// and a ring runs round it. The ring keeps turning if the deletion itself takes longer.
const EAT_FROM = 250;   // the first letter leaves
const EAT_MS = 450;     // one letter's flight
const EAT_SPREAD = 450; // time between the first and the last letter leaving
const SHRINK_AT = EAT_FROM + EAT_SPREAD + EAT_MS + 100;
const SHRINK_MS = 250;
const RING_AT = SHRINK_AT + SHRINK_MS;
const RING_MS = 650;

/** How long the whole animation takes. */
export const DELETE_ANIMATION_MS = RING_AT + RING_MS + 100;

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Resolves when the animation has had its time (at once with reduced motion). */
export const deletePause = () => (reducedMotion() ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, DELETE_ANIMATION_MS)));

/** Animates the button around `art`; returns a function that puts everything back. */
export function playDelete(art) {
  const button = art?.closest("button");
  if (!button?.animate || reducedMotion()) return undefined;
  const running = [];
  const run = (element, frames, options) => running.push(element.animate(frames, { fill: "forwards", ...options }));
  const bin = art.querySelector(".eat-bin");
  const letters = [...art.querySelectorAll(".eat-letter")];
  const frame = button.getBoundingClientRect();
  const binBox = bin.getBoundingClientRect();
  const mouth = { x: binBox.left + binBox.width / 2, y: binBox.top + binBox.height / 2 };
  button.classList.add("is-eating");

  run(art.querySelector(".eat-lid"), [{ transform: "none" }, { transform: "translate(1px,-2px) rotate(-36deg)" }], { duration: 160 });
  run(bin, [{ transform: "none" }, { transform: "rotate(9deg)" }], { duration: 160 });

  const step = letters.length > 1 ? Math.min(90, EAT_SPREAD / (letters.length - 1)) : 0;
  letters.forEach((letter, index) => {
    const box = letter.getBoundingClientRect();
    const dx = mouth.x - (box.left + box.width / 2);
    const dy = mouth.y - (box.top + box.height / 2);
    const up = -frame.height * 0.75;
    run(letter, [
      { transform: "none", opacity: 1, offset: 0 },
      { transform: `translate(${dx * 0.45}px, ${up}px) rotate(-30deg) scale(0.9)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${up * 0.7}px) rotate(-75deg) scale(0.7)`, opacity: 1, offset: 0.7 },
      { transform: `translate(${dx}px, ${dy}px) rotate(-100deg) scale(0.2)`, opacity: 0, offset: 1 },
    ], { duration: EAT_MS, delay: EAT_FROM + index * step, easing: "ease-in" });
  });
  run(art.querySelector(".eat-fill"), [{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], { duration: EAT_SPREAD + 200, delay: EAT_FROM + 250 });

  // The bin closes and moves to the middle while the pill becomes a circle. The margins keep the
  // space the button takes, so nothing beside it moves.
  run(art.querySelector(".eat-lid"), [{ transform: "translate(1px,-2px) rotate(-36deg)" }, { transform: "none" }], { duration: 180, delay: SHRINK_AT, fill: "forwards" });
  run(bin, [{ transform: "rotate(9deg)" }, { transform: `translateX(${frame.left + frame.width / 2 - mouth.x}px) rotate(0deg)` }], { duration: SHRINK_MS, delay: SHRINK_AT });
  const side = Math.max(0, (frame.width - frame.height) / 2);
  run(button, [
    { width: `${frame.width}px`, height: `${frame.height}px`, marginLeft: "0px", marginRight: "0px", paddingLeft: getComputedStyle(button).paddingLeft, paddingRight: getComputedStyle(button).paddingRight },
    { width: `${frame.height}px`, height: `${frame.height}px`, marginLeft: `${side}px`, marginRight: `${side}px`, paddingLeft: "0px", paddingRight: "0px", borderRadius: "999px" },
  ], { duration: SHRINK_MS, delay: SHRINK_AT, easing: "ease-in-out" });

  const ring = art.querySelector(".eat-ring");
  const size = frame.height + 12;
  Object.assign(ring.style, { width: `${size}px`, height: `${size}px`, left: `${frame.left + frame.width / 2 - art.getBoundingClientRect().left - size / 2}px`, top: `${frame.top + frame.height / 2 - art.getBoundingClientRect().top - size / 2}px` });
  run(ring, [{ opacity: 0 }, { opacity: 1 }], { duration: 80, delay: RING_AT });
  run(ring.firstElementChild, [{ strokeDashoffset: 75 }, { strokeDashoffset: 0 }], { duration: RING_MS, delay: RING_AT });
  run(ring, [{ transform: "rotate(-90deg)" }, { transform: "rotate(270deg)" }], { duration: RING_MS, delay: RING_AT, iterations: Infinity });

  return () => {
    running.forEach((animation) => animation.cancel());
    button.classList.remove("is-eating");
  };
}
