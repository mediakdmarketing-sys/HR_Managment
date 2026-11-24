import { useState } from "react";
import { photoSource } from "../utils/profilePhoto";

// Profile photo, or the first letter of the name on the brand gradient. A photo that cannot be
// displayed falls back to the letter. A <span>, so it is valid inside a paragraph or button.
// `decorative`: the name is already written next to it.
function Avatar({ name, photo, className = "h-10 w-10 rounded-full text-lg", decorative = false }) {
  const source = photoSource(photo);
  const [broken, setBroken] = useState(null);
  if (source && broken !== source) {
    return <img src={source} alt={decorative ? "" : name || "Profile photo"} data-testid="avatar-photo" onError={() => setBroken(source)} className={`shrink-0 object-cover ${className}`} />;
  }
  return (
    <span
      aria-hidden={decorative || undefined}
      data-testid="avatar-fallback"
      className={`grid shrink-0 place-content-center bg-linear-to-br from-slate-800 to-teal-600 font-bold text-white ${className}`}
    >
      {name?.trim()?.charAt(0)?.toUpperCase() || "U"}
    </span>
  );
}

export default Avatar;
