"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

/** Deterministic hue from the title so placeholders differ per book. */
function hue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h % 360;
}

export function BookCover({
  id,
  title,
  hasCover,
  className,
}: {
  id: number;
  title: string;
  hasCover: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const showImage = hasCover && !failed;
  const h = hue(title);

  return (
    <div
      className={cn("relative aspect-2/3 overflow-hidden bg-muted", className)}
      style={
        showImage
          ? undefined
          : {
              background: `linear-gradient(150deg, hsl(${h} 45% 55%), hsl(${(h + 40) % 360} 50% 35%))`,
            }
      }
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/cover/${id}`}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="absolute inset-0 flex items-end p-3 text-sm font-semibold leading-snug text-white/95 [text-shadow:0_1px_2px_rgb(0_0_0/0.3)]">
          <span className="line-clamp-4">{title}</span>
        </span>
      )}
    </div>
  );
}
