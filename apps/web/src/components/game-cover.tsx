"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Play } from "lucide-react";
import { getGameCoverPath, getGamePreviewVideoPath } from "@/lib/game-media";
import { GameArtwork } from "./game-artwork";

type GameCoverProps = {
  slug: string;
  categorySlug?: string;
  thumbnailPath?: string | null;
  previewVideoPath?: string | null;
  alt?: string;
  priority?: boolean;
  activePreview?: boolean;
  showMobilePlayAction?: boolean;
  className?: string;
};

function subscribeHoverCapability(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  fine.addEventListener("change", callback);
  reduced.addEventListener("change", callback);
  return () => {
    fine.removeEventListener("change", callback);
    reduced.removeEventListener("change", callback);
  };
}

function getHoverCapability(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function GameCover({
  slug,
  categorySlug,
  thumbnailPath,
  previewVideoPath: uploadedPreviewVideoPath,
  alt = "",
  priority = false,
  activePreview = false,
  showMobilePlayAction = false,
  className = "",
}: GameCoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(priority || typeof IntersectionObserver === "undefined");
  const [imgFailed, setImgFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const allowHoverVideo = useSyncExternalStore(
    subscribeHoverCapability,
    getHoverCapability,
    () => false,
  );

  const coverPath = getGameCoverPath(slug, thumbnailPath);
  const previewVideoPath = getGamePreviewVideoPath(slug, uploadedPreviewVideoPath);

  useEffect(() => {
    if (priority || inView) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [priority, inView]);

  const showVideo = Boolean(allowHoverVideo && activePreview && previewVideoPath);

  return (
    <div ref={containerRef} className={`game-cover-media ${className}`.trim()}>
      {coverPath && !imgFailed && (priority || inView) ? (
        <img
          src={coverPath}
          alt={alt}
          width={640}
          height={360}
          loading={priority ? "eager" : "lazy"}
          decoding={priority ? "sync" : "async"}
          fetchPriority={priority ? "high" : undefined}
          className="game-cover-img"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <GameArtwork slug={slug} categorySlug={categorySlug} />
      )}
      {showVideo && previewVideoPath && (
        <video
          key={previewVideoPath}
          className={`game-cover-video${videoReady ? " is-playing" : ""}`}
          src={previewVideoPath}
          muted
          loop
          playsInline
          autoPlay
          preload="none"
          aria-hidden="true"
          onCanPlay={() => setVideoReady(true)}
          onEmptied={() => setVideoReady(false)}
        />
      )}
      {showMobilePlayAction && (
        <span className="game-art-play-pill" aria-hidden="true">
          <Play size={13} fill="currentColor" />
        </span>
      )}
    </div>
  );
}
