import { type CSSProperties, useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { type AnimationAction, type AnimationClip, AnimationMixer, type Object3D } from "three";
import { Frame } from "../../../marks";

export type ModelPlayback = {
  clips: AnimationClip[];
  seek: (clip: AnimationClip, time: number) => void;
};

export function modelPlayback(
  model: Object3D,
  render: () => void,
  signal: AbortSignal,
): ModelPlayback | undefined {
  const clips = model.animations.filter(
    (clip) => clip.tracks.length && Number.isFinite(clip.duration) && clip.duration > 0,
  );
  if (!clips.length) return;
  const mixer = new AnimationMixer(model);
  let action: AnimationAction | undefined;
  signal.addEventListener(
    "abort",
    () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(model);
    },
    { once: true },
  );
  return {
    clips,
    seek(clip, time) {
      if (signal.aborted) return;
      if (action?.getClip() !== clip) {
        action?.stop();
        action = mixer.clipAction(clip).play();
      }
      // Sample the exact pose, including the last frame, without looping.
      action.time = time;
      mixer.update(0);
      render();
    },
  };
}

function timestamp(seconds: number) {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}

export function ModelTimeline({ playback, active }: { playback: ModelPlayback; active: boolean }) {
  const { t } = useTranslation();
  const [index, select] = useState(0);
  const [time, seek] = useState(0);
  const [from, play] = useState<number | null>(null);
  const clip = playback.clips[index];
  const { duration } = clip;
  const playing = from !== null;

  useLayoutEffect(() => playback.seek(clip, time), [playback, clip, time]);

  useEffect(() => {
    if (from === null) return;
    if (!active || document.hidden) {
      play(null);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const position = from + Math.max(0, now - start) / 1000;
      seek(Math.min(position, duration));
      if (position >= duration) play(null);
      else frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    const hide = () => {
      if (document.hidden) play(null);
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, duration, from]);

  const toggle = t(playing ? "filePreview.modelTools.pause" : "filePreview.modelTools.play");
  const next = t("filePreview.modelTools.next");
  const label = t("filePreview.modelTools.seek");
  return (
    <div className="model-timeline">
      <button
        type="button"
        aria-label={toggle}
        title={toggle}
        onClick={() => play(playing ? null : time >= duration ? 0 : time)}
      >
        <Frame size={16}>
          {playing ? (
            <path d="M8 5v14M16 5v14" strokeWidth="4" />
          ) : (
            <path d="M6 4v16l13-8z" fill="currentColor" />
          )}
        </Frame>
      </button>
      {playback.clips.length > 1 && (
        <button
          type="button"
          aria-label={next}
          title={`${next} · ${index + 1}/${playback.clips.length} ${clip.name}`}
          onClick={() => {
            play(null);
            select((index + 1) % playback.clips.length);
            seek(0);
          }}
        >
          <Frame size={16}>
            <path d="M5 5v14l10-7z" fill="currentColor" />
            <path d="M19 5v14" />
          </Frame>
        </button>
      )}
      <input
        type="range"
        title={clip.name || label}
        aria-label={label}
        aria-valuetext={`${timestamp(time)} / ${timestamp(duration)}`}
        min={0}
        max={duration}
        step="any"
        value={time}
        style={{ "--level": `${(time / duration) * 100}%` } as CSSProperties}
        onChange={(event) => {
          play(null);
          // Range inputs round fractional durations when serializing the last frame.
          const value = event.target.valueAsNumber;
          seek(duration - value < 1e-7 ? duration : value);
        }}
      />
      <span aria-hidden="true">
        {timestamp(time)}
        <span> / {timestamp(duration)}</span>
      </span>
    </div>
  );
}
