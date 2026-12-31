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
// - [data-rest] parts hold their animations still while out of sight.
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

    return () => {
      reveal.disconnect();
      rest.disconnect();
      node.classList.remove("can-reveal");
      node.querySelectorAll("[data-offscreen]").forEach((element) => element.removeAttribute("data-offscreen"));
    };
  }, [motion, key]);

  return root;
};

// Where the pointer is on a card, for its light.
export const followPointer = (event) => {
  const node = event.currentTarget;
  const box = node.getBoundingClientRect();
  node.style.setProperty("--x", `${event.clientX - box.left}px`);
  node.style.setProperty("--y", `${event.clientY - box.top}px`);
};
export const settle = () => {};

export const order = (index) => ({ "--i": index });
