// Brings a section to the top of the screen, smoothly unless the reader asked for less motion.
export const scrollToSection = (element) => {
  if (!element) return;
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  element.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
};
