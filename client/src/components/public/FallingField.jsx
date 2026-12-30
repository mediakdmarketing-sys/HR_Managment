import { useEffect, useRef } from "react";

// The falling background of the public pages: one canvas the size of the window, fixed behind the
// text. A few soft dots and small outlines in the app's teal and slate drift down at three depths.

const PIECES = { desktop: { dot: 17, outline: 8 }, phone: { dot: 8, outline: 4 } };
// The app's colours: for light surfaces, and for the slate banners and dark theme.
const ON_LIGHT = ["#00786f", "#009689", "#62748e"];
const ON_DARK = ["#5eead4", "#2dd4bf", "#cad5e2"];

const between = (low, high) => low + Math.random() * (high - low);

// Each piece gets its own column and its own band of height, so they never bunch up.
const build = (width) => {
  const counts = width < 700 ? PIECES.phone : PIECES.desktop;
  const total = counts.dot + counts.outline;
  return Array.from({ length: total }, (_, index) => {
    const depth = [0.6, 0.85, 1.15][index % 3];
    const outline = index % 3 === 1 && index < counts.outline * 3;
    return {
      outline,
      depth,
      tone: index % 3,
      x: (index + between(0.15, 0.85)) / total,
      y: (((index * 7) % total) + Math.random()) / total,
      speed: between(16, 34) * depth,
      size: (outline ? between(5, 9) : between(3, 6)) * depth,
      alpha: between(0.22, 0.45),
      sway: between(4, 16),
      phase: between(0, Math.PI * 2),
      turn: between(-0.6, 0.6),
    };
  });
};

export default function FallingField({ paused }) {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!context) return undefined;
    let width = 0;
    let height = 0;
    let pieces = [];
    let banners = [];
    let frame = 0;
    let last = 0;
    let scrolled = window.scrollY;
    let elapsed = 0;

    // Where the slate banners are on the page, so pieces there are drawn in the light shades.
    const measure = () => {
      banners = [...document.querySelectorAll("[data-night]")].map((node) => {
        const box = node.getBoundingClientRect();
        return [box.top + window.scrollY, box.bottom + window.scrollY];
      });
    };

    const resize = () => {
      const next = canvas.clientWidth;
      // A phone's address bar changes the height while scrolling: keep the same pieces then.
      if (!pieces.length || next !== width) pieces = build(next);
      width = next;
      height = canvas.clientHeight;
      canvas.width = width;
      canvas.height = height;
      canvas.dataset.count = String(pieces.length);
      measure();
    };

    const draw = (seconds) => {
      const top = window.scrollY;
      const moved = top - scrolled;
      scrolled = top;
      elapsed += seconds;
      context.clearRect(0, 0, width, height);
      const darkTheme = document.documentElement.classList.contains("dark");
      const span = height + 60;

      for (const p of pieces) {
        let y = p.y * span + p.speed * seconds - moved * p.depth * 0.2;
        y = ((y % span) + span) % span;
        p.y = y / span;
        const screenY = y - 30;
        const x = p.x * width + Math.sin(elapsed * 0.5 + p.phase) * p.sway;
        const onDark = darkTheme || banners.some(([from, to]) => screenY + top >= from && screenY + top <= to);
        const colour = (onDark ? ON_DARK : ON_LIGHT)[p.tone];
        context.globalAlpha = p.alpha;
        if (p.outline) {
          context.save();
          context.translate(x, screenY);
          context.rotate(elapsed * p.turn + p.phase);
          context.strokeStyle = colour;
          context.lineWidth = 1.3;
          context.strokeRect(-p.size * 0.7, -p.size * 0.7, p.size * 1.4, p.size * 1.4);
          context.restore();
        } else {
          context.fillStyle = colour;
          context.beginPath();
          context.arc(x, screenY, p.size, 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1;
      canvas.dataset.frame = String(Number(canvas.dataset.frame || 0) + 1);
    };

    const loop = (now) => {
      // After a hidden tab or a stall, carry on from where it was instead of jumping.
      draw(Math.min((now - (last || now)) / 1000, 0.05));
      last = now;
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      last = 0;
      resize();
      // With motion off, one still picture is drawn.
      if (paused) draw(0);
      else frame = requestAnimationFrame(loop);
    };

    start();
    const watcher = "ResizeObserver" in window ? new ResizeObserver(measure) : null;
    watcher?.observe(document.body);
    window.addEventListener("resize", start);
    // A still picture has to be redrawn when the page or theme moves under it.
    const redraw = () => paused && draw(0);
    window.addEventListener("scroll", redraw, { passive: true });
    const themes = new MutationObserver(redraw);
    themes.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      watcher?.disconnect();
      window.removeEventListener("resize", start);
      window.removeEventListener("scroll", redraw);
      themes.disconnect();
    };
  }, [paused]);

  return <canvas ref={ref} className="falling" data-testid="falling-field" aria-hidden="true" />;
}
