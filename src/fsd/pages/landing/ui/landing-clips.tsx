"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { cn } from "@/fsd/shared/lib/class-name";

import { LANDING_CLIPS, clipPosterUrl, clipVideoUrl } from "../model/landing-clips";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const VISIBLE_ENOUGH = 0.5;
const RATIO_STEPS = [0, 0.25, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const PAUSE_ICON = "M2 1h3v10H2zM7 1h3v10H7z";
const PLAY_ICON = "M3 1l8 5-8 5z";

function subscribeToReducedMotion(notify: () => void) {
  const query = window.matchMedia(REDUCED_MOTION);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

function prefersReducedMotion() {
  return window.matchMedia(REDUCED_MOTION).matches;
}

function reducedMotionBeforeHydration() {
  return true;
}

function mostVisible(ratios: readonly number[]): number | null {
  let index: number | null = null;
  let best = VISIBLE_ENOUGH;
  ratios.forEach((ratio, candidate) => {
    if (ratio >= best) {
      index = candidate;
      best = ratio;
    }
  });
  return index;
}

function backToPoster(video: HTMLVideoElement) {
  video.pause();
  if (video.currentTime > 0) video.load();
}

export function LandingClips() {
  const videos = useRef<(HTMLVideoElement | null)[]>([]);
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, reducedMotionBeforeHydration);
  const [centered, setCentered] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  const playing = reducedMotion ? picked : stopped ? null : (picked ?? centered);

  useEffect(() => {
    const ratios = LANDING_CLIPS.map(() => 0);
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = videos.current.indexOf(entry.target as HTMLVideoElement);
          if (index === -1) continue;
          ratios[index] = entry.isIntersecting ? entry.intersectionRatio : 0;
          if (ratios[index] === 0) backToPoster(entry.target as HTMLVideoElement);
        }
        const next = mostVisible(ratios);
        const yieldsToNext = next !== null && !prefersReducedMotion();
        setCentered(next);
        setPicked((current) => {
          if (current === null) return null;
          if (ratios[current] === 0) return null;
          return yieldsToNext && next !== current ? null : current;
        });
      },
      { threshold: RATIO_STEPS },
    );
    for (const video of videos.current) if (video) observer.observe(video);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    videos.current.forEach((video, index) => {
      if (!video) return;
      if (index !== playing) video.pause();
      else if (video.paused) video.play().catch(() => undefined);
    });
  }, [playing]);

  function toggle(index: number) {
    if (playing === index) {
      setStopped(true);
      setPicked(null);
      return;
    }
    setStopped(false);
    setPicked(index);
  }

  return (
    <ol className="flex flex-col gap-12 xl:gap-18">
      {LANDING_CLIPS.map((clip, index) => {
        const clipOnLeft = index % 2 === 0;
        return (
          <li
            key={clip.file}
            className={cn("flex flex-col gap-4 xl:items-center xl:gap-8", clipOnLeft ? "xl:flex-row-reverse" : "xl:flex-row")}
          >
            <div className="xl:w-82 xl:shrink-0">
              <p aria-hidden="true" className="mb-2 font-mono text-xs text-quiet">{index + 1}</p>
              <h3 className="mb-2.5 text-heading">{clip.title}</h3>
              <p className="max-w-[60ch] text-lead text-quiet">{clip.body}</p>
              {clip.note ? <p className="mt-2 text-xs text-quiet">{clip.note}</p> : null}
            </div>
            <div
              className={cn(
                "relative aspect-video min-w-0 overflow-hidden rounded-[10px] border border-edge bg-field xl:flex-1",
                clipOnLeft ? "xl:-ml-30" : "xl:-mr-30",
              )}
            >
              <video
                ref={(video) => {
                  videos.current[index] = video;
                }}
                className="block size-full object-cover"
                src={clipVideoUrl(clip)}
                poster={clipPosterUrl(clip)}
                aria-label={clip.label}
                preload="none"
                muted
                playsInline
                loop
              />
              <button
                type="button"
                onClick={() => toggle(index)}
                aria-label={playing === index ? "Pause the demo" : "Play the demo"}
                className="absolute right-3 bottom-3 grid size-9 place-items-center rounded-full border border-edge bg-paper text-ink hover:bg-field"
              >
                <svg viewBox="0 0 12 12" aria-hidden="true" className="size-3 fill-current">
                  <path d={playing === index ? PAUSE_ICON : PLAY_ICON} />
                </svg>
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
