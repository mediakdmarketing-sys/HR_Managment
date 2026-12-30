import { useEffect, useRef, useState } from "react";

// Motion on the public pages follows the device's "reduce motion" setting until the visitor presses
// the motion button; that choice is remembered in this browser.
export const prefersReducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export const useMotion = () => {
  const [choice, setChoice] = useState(() => localStorage.getItem("home-motion"));
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  const motion = choice ? choice === "on" : !reduced;
  const toggle = () => {
    const next = motion ? "off" : "on";
    localStorage.setItem("home-motion", next);
    setChoice(next);
  };
  return [motion, toggle];
};

// The page's living behaviour, all on one root element:
// - [data-reveal] elements play once when first scrolled into view (nothing is hidden without motion);
// - [data-rest] parts hold their animations still while out of sight;
// - [data-depth] shapes drift with the pointer and the scroll, deeper ones further.
export const usePageMotion = (motion, key) => {
  const root = useRef(null);

  useEffect(() => {
    const node = root.current;
    if (!node || !motion || !("IntersectionObserver" in window)) return undefined;
    const reveal = new IntersectionObserver(
      (entries) => entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        reveal.unobserve(entry.target);
      }),
      { threshold: 0.12, rootMargin: "0px 0px -5% 0px" },
    );
    const rest = new IntersectionObserver(
      (entries) => entries.forEach((entry) => entry.target.toggleAttribute("data-offscreen", !entry.isIntersecting)),
      { rootMargin: "80px" },
    );
    node.classList.add("can-reveal");
    node.querySelectorAll("[data-reveal]:not(.is-in)").forEach((element) => reveal.observe(element));
    node.querySelectorAll("[data-rest]").forEach((element) => rest.observe(element));

    let frame = 0;
    let px = 0;
    let py = 0;
    const place = () => {
      frame = 0;
      for (const shape of node.querySelectorAll("[data-depth]")) {
        const holder = shape.closest("[data-rest]");
        if (holder?.hasAttribute("data-offscreen")) continue;
        const depth = Number(shape.dataset.depth);
        const along = holder ? holder.getBoundingClientRect().top : 0;
        shape.style.translate = `${(px * depth * 46).toFixed(1)}px ${(py * depth * 34 + Math.max(Math.min(along, 500), -900) * depth * 0.16).toFixed(1)}px`;
      }
    };
    const queue = () => { frame ||= requestAnimationFrame(place); };
    const point = (event) => {
      if (event.pointerType !== "mouse") return;
      px = event.clientX / window.innerWidth - 0.5;
      py = event.clientY / window.innerHeight - 0.5;
      queue();
    };
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("pointermove", point, { passive: true });

    return () => {
      reveal.disconnect();
      rest.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", queue);
      window.removeEventListener("pointermove", point);
      node.classList.remove("can-reveal");
      node.querySelectorAll("[data-offscreen]").forEach((element) => element.removeAttribute("data-offscreen"));
      node.querySelectorAll("[data-depth]").forEach((shape) => { shape.style.translate = ""; });
    };
  }, [motion, key]);

  return root;
};

// Where the pointer is on a card (for its light) and how far from the middle (for its tilt).
export const followPointer = (event) => {
  const node = event.currentTarget;
  const box = node.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  node.style.setProperty("--x", `${x}px`);
  node.style.setProperty("--y", `${y}px`);
  if (event.pointerType === "mouse") {
    node.style.setProperty("--tilt-y", `${(x / box.width - 0.5) * 9}deg`);
    node.style.setProperty("--tilt-x", `${(0.5 - y / box.height) * 9}deg`);
  }
};
export const settle = (event) => {
  event.currentTarget.style.removeProperty("--tilt-x");
  event.currentTarget.style.removeProperty("--tilt-y");
};

export const order = (index) => ({ "--i": index });
