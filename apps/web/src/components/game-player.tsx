"use client";

import { Expand, Heart, Maximize2, Minimize2, Play, RotateCw, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/api";
import { isSupportedEntryPath, sandboxAttributesForEntry } from "@/lib/player-sandbox";
import { GameCover } from "./game-cover";
import { useFavorites, useLocale } from "./locale-provider";

const gameOrigin = process.env.NEXT_PUBLIC_GAME_ORIGIN ?? "http://localhost:4002";

export function GamePlayer({
  entryPath,
  slug,
  categorySlug,
  gameTitle,
  orientation = "landscape",
}: {
  entryPath: string;
  slug: string;
  categorySlug?: string;
  gameTitle: string;
  orientation?: "portrait" | "landscape" | "any";
}) {
  const { locale, t } = useLocale();
  const { favorites, toggleFavorite, recordRecentPlay } = useFavorites();
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [theater, setTheater] = useState(false);
  const [version, setVersion] = useState(0);

  const isFavorite = favorites.includes(slug);

  useEffect(() => {
    if (!theater) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTheater(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [theater]);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  function start() {
    if (!isSupportedEntryPath(entryPath)) {
      setError(true);
      return;
    }
    setError(false);
    setFullscreenError(false);
    setLoading(true);
    setStarted(true);
    recordRecentPlay(slug);
    trackEvent("game_launch", slug);
  }

  function restartGame() {
    setVersion((value) => value + 1);
    start();
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
        setFullscreenError(false);
      } catch {
        setFullscreenError(true);
      }
      return;
    }
    const target = frameRef.current ?? stageRef.current;
    if (!target) return;
    if (!document.fullscreenEnabled) {
      setFullscreenError(true);
      return;
    }
    try {
      await target.requestFullscreen();
      setFullscreenError(false);
    } catch {
      if (stageRef.current && target !== stageRef.current) {
        try {
          await stageRef.current.requestFullscreen();
          setFullscreenError(false);
          return;
        } catch {
          // fall through to error state
        }
      }
      setFullscreenError(true);
    }
  }

  const src = `${gameOrigin}${entryPath}?lang=${locale}`;
  const stageClass = `player-stage${orientation === "portrait" ? " is-portrait" : orientation === "any" ? " is-flexible" : ""}`;

  return (
    <div className={`player-wrap${theater ? " is-theater" : ""}`}>
      <div ref={stageRef} className={stageClass}>
        {error && !started ? (
          <div className="player-overlay player-error" role="alert">
            <p>{t("playerError")}</p>
            <button className="button button-primary" type="button" onClick={restartGame}>
              <RotateCw size={15} aria-hidden="true" />
              {t("retry")}
            </button>
          </div>
        ) : started ? (
          <>
            <iframe
              key={`${slug}-${locale}-${version}`}
              ref={frameRef}
              className="game-frame"
              src={src}
              title={gameTitle}
              sandbox={sandboxAttributesForEntry(entryPath)}
              allow="fullscreen"
              referrerPolicy="no-referrer"
              onLoad={() => {
                setLoading(false);
                setError(false);
              }}
              onError={() => {
                setLoading(false);
                setError(true);
              }}
            />
            {loading && (
              <div className="player-overlay" role="status">
                {t("loadingGame")}
              </div>
            )}
            {error && (
              <div className="player-overlay player-error" role="alert">
                <p>{t("playerError")}</p>
                <button className="button button-primary" type="button" onClick={restartGame}>
                  <RotateCw size={15} aria-hidden="true" />
                  {t("retry")}
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="player-start-backdrop">
            <div className="player-start-art" aria-hidden="true">
              <GameCover slug={slug} categorySlug={categorySlug} priority />
            </div>
            <button className="player-start" type="button" onClick={start}>
              <span className="play-orb" aria-hidden="true">
                <Play size={24} fill="currentColor" />
              </span>
              <span>{t("playNow")}</span>
            </button>
          </div>
        )}
      </div>

      {fullscreenError && (
        <p className="player-inline-error" role="status">
          {t("fullscreenUnavailable")}
        </p>
      )}

      <div className="player-toolbar">
        <div className="player-toolbar-title">
          <span className={`player-live-dot${started && !error ? " active" : ""}`} aria-hidden="true" />
          <strong>{gameTitle}</strong>
        </div>
        <div className="player-toolbar-actions">
          <button
            className={`player-control${isFavorite ? " is-favorite" : ""}`}
            type="button"
            aria-pressed={isFavorite}
            onClick={() => {
              if (!isFavorite) trackEvent("favorite", slug);
              toggleFavorite(slug);
            }}
          >
            <Heart size={15} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
            <span>{isFavorite ? t("saved") : t("favorite")}</span>
          </button>

          {started && (
            <button className="player-control" type="button" onClick={restartGame}>
              <RotateCw size={15} aria-hidden="true" />
              <span>{t("restart")}</span>
            </button>
          )}

          <button
            className={`player-control${theater ? " is-active" : ""}`}
            type="button"
            aria-pressed={theater}
            onClick={() => setTheater((value) => !value)}
          >
            {theater ? <Minimize2 size={15} aria-hidden="true" /> : <Expand size={15} aria-hidden="true" />}
            <span>{theater ? t("exitTheater") : t("theaterMode")}</span>
          </button>

          <button
            className={`player-control${isFullscreen ? " is-active" : ""}`}
            type="button"
            aria-pressed={isFullscreen}
            onClick={() => void toggleFullscreen()}
            disabled={!started}
          >
            {isFullscreen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
            <span>{isFullscreen ? t("exitFullscreen") : t("fullscreen")}</span>
          </button>
        </div>
      </div>

      <p className="player-safety">
        <ShieldCheck size={13} aria-hidden="true" style={{ verticalAlign: "text-bottom", marginRight: 6 }} />
        {t("playerSafety")}
      </p>
    </div>
  );
}
