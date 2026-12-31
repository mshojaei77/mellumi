import { createUniqueId } from "solid-js";
import type { AvatarState } from "../assistantPresence";

export type MascotSize = "icon" | "small" | "medium" | "large";
export type MascotVariant = "velvet" | "plush" | "minimal";

interface MascotProps {
  state: AvatarState;
  name?: string;
  size?: MascotSize;
  variant?: MascotVariant;
  decorative?: boolean;
}

const stateLabels: Record<AvatarState, string> = {
  idle: "available",
  acknowledged: "acknowledging your message",
  thinking: "thinking",
  working: "working",
  reading: "reading",
  waiting: "waiting for your permission",
  success: "finished successfully",
  error: "needs attention",
  offline: "offline",
};

export default function Mascot(props: MascotProps) {
  const name = () => props.name?.trim() || "Mellumi";
  const paintId = `mochi-${createUniqueId()}`;

  return (
    <svg
      class="reactor-mascot mochi-avatar"
      classList={{
        [`reactor-mascot-${props.size ?? "medium"}`]: true,
        [`mochi-state-${props.state}`]: true,
        "mochi-avatar-static": Boolean(props.decorative),
      }}
      data-character="softfold"
      data-variant={props.variant ?? "velvet"}
      data-state={props.state}
      viewBox="0 0 240 240"
      role={props.decorative ? undefined : "img"}
      aria-hidden={props.decorative ? "true" : undefined}
      aria-label={props.decorative ? undefined : `${name()} is ${stateLabels[props.state]}`}
      tabIndex={-1}
    >
      <defs>
        <linearGradient id={`${paintId}-shell`} x1="20%" y1="6%" x2="78%" y2="100%">
          <stop class="mochi-shell-stop-top" offset="0" />
          <stop class="mochi-shell-stop-middle" offset=".48" />
          <stop class="mochi-shell-stop-bottom" offset="1" />
        </linearGradient>
        <radialGradient id={`${paintId}-shell-light`} cx="28%" cy="20%" r="74%">
          <stop class="mochi-light-stop" offset="0" />
          <stop class="mochi-light-stop" offset=".5" stop-opacity=".16" />
          <stop class="mochi-light-stop" offset="1" stop-opacity="0" />
        </radialGradient>
        <linearGradient id={`${paintId}-shell-shade`} x1="0" y1="0" x2="0" y2="1">
          <stop class="mochi-shade-stop" offset="0" stop-opacity="0" />
          <stop class="mochi-shade-stop" offset="1" stop-opacity=".56" />
        </linearGradient>
        <linearGradient id={`${paintId}-fold`} x1="18%" y1="5%" x2="85%" y2="100%">
          <stop class="mochi-fold-stop-top" offset="0" />
          <stop class="mochi-fold-stop-bottom" offset="1" />
        </linearGradient>
        <linearGradient id={`${paintId}-fold-shadow`} x1="12%" y1="0" x2="94%" y2="100%">
          <stop class="mochi-shadow-stop" offset="0" stop-opacity=".44" />
          <stop class="mochi-shadow-stop" offset="1" stop-opacity="0" />
        </linearGradient>
        <linearGradient id={`${paintId}-limb`} x1="0" y1="0" x2="1" y2="1">
          <stop class="mochi-limb-stop-light" offset="0" />
          <stop class="mochi-limb-stop-dark" offset="1" />
        </linearGradient>
        <radialGradient id={`${paintId}-blush`}>
          <stop class="mochi-blush-stop" offset="0" stop-opacity=".58" />
          <stop class="mochi-blush-stop" offset="1" stop-opacity="0" />
        </radialGradient>
        <linearGradient id={`${paintId}-screen`} x1="0" y1="0" x2="1" y2="1">
          <stop class="mochi-screen-stop-light" offset="0" />
          <stop class="mochi-screen-stop-dark" offset="1" />
        </linearGradient>
        <linearGradient id={`${paintId}-page`} x1="0" y1="0" x2="0" y2="1">
          <stop class="mochi-page-stop-light" offset="0" />
          <stop class="mochi-page-stop-dark" offset="1" />
        </linearGradient>
      </defs>
      <ellipse class="mochi-shadow" cx="119" cy="205" rx="66" ry="7" />
      <g class="mochi-shell-group">
        <g class="mochi-feet" aria-hidden="true">
          <ellipse class="mochi-foot" cx="88" cy="183" rx="8" ry="4.3" />
          <ellipse class="mochi-foot" cx="151" cy="183" rx="8" ry="4.3" />
        </g>
        <path
          class="mochi-shell"
          fill={`url(#${paintId}-shell)`}
          d="M62 53c13-9 29-11 45-5l17 7c14-10 34-10 48 0 15 10 23 27 21 47l-5 47c-3 27-23 45-51 46l-39 1c-29 0-51-17-55-44l-7-43c-4-24 5-45 26-56Z"
        />
        <path
          class="mochi-shell-light"
          fill={`url(#${paintId}-shell-light)`}
          d="M62 53c13-9 29-11 45-5l17 7c14-10 34-10 48 0 15 10 23 27 21 47l-5 47c-3 27-23 45-51 46l-39 1c-29 0-51-17-55-44l-7-43c-4-24 5-45 26-56Z"
        />
        <path
          class="mochi-shell-gloss"
          d="M99 58c18-8 39-5 53 5 9 6 14 14 14 23-10-10-20-14-32-15-14-2-28 0-41 5-11 4-20 10-26 17 2-15 13-29 32-35Z"
        />
        <path
          class="mochi-shell-shade"
          fill={`url(#${paintId}-shell-shade)`}
          d="M51 132c5 21 13 34 31 43 15 8 36 10 56 6 20-4 35-16 42-35-1 22-12 36-30 43-17 7-41 8-60 2-24-7-37-23-39-43Z"
        />
        <path
          class="mochi-shell-rim"
          d="M64 83c4-17 16-28 33-32m67 9c10 6 16 15 18 26M52 124l5 25c3 15 12 25 25 31"
        />
        <path
          class="mochi-fold-occlusion"
          fill={`url(#${paintId}-fold-shadow)`}
          d="M77 91c9-16 25-27 47-36-17 13-27 30-32 51-6-3-11-8-15-15Z"
        />
        <path
          class="mochi-fold"
          fill={`url(#${paintId}-fold)`}
          d="M50 88c3-20 18-34 40-40l34 7c-18 12-29 29-34 51-16-3-29-9-40-18Z"
        />
        <path class="mochi-fold-highlight" d="M59 83c5-14 16-24 30-29m10-2 17 4" />
        <path class="mochi-crease" d="M90 106c19 7 42 8 66 2" />
        <path class="mochi-lower-seam" d="M75 162c18 11 41 15 65 11" />
        <g class="mochi-arms" aria-hidden="true">
          <g class="mochi-arm mochi-arm-left">
            <path d="M76 149c-4 6-2 13 4 17l13 6" />
          </g>
          <g class="mochi-arm mochi-arm-right">
            <path d="M164 149c4 6 2 13-4 17l-13 6" />
          </g>
        </g>
        <g class="mochi-face">
          <path class="mochi-brow mochi-brow-left" d="M92 111c5-4 11-4 16-1" />
          <path class="mochi-brow mochi-brow-right" d="M136 109c5-3 11-2 16 2" />
          <ellipse class="mochi-cheek" fill={`url(#${paintId}-blush)`} cx="84" cy="137" rx="14" ry="7" />
          <ellipse class="mochi-cheek" fill={`url(#${paintId}-blush)`} cx="160" cy="135" rx="14" ry="7" />
          <g class="mochi-eyes">
            <g class="mochi-eye-group">
              <ellipse class="mochi-eye-white" cx="101" cy="126" rx="8.5" ry="10" />
              <g class="mochi-eye-gaze">
                <ellipse class="mochi-iris" cx="102" cy="127" rx="5.2" ry="6.8" />
                <ellipse class="mochi-pupil" cx="103" cy="128" rx="3" ry="4.5" />
                <circle class="mochi-eye-glint" cx="100" cy="124" r="1.8" />
                <circle class="mochi-eye-glint-small" cx="105" cy="130" r=".8" />
              </g>
            </g>
            <g class="mochi-eye-group">
              <ellipse class="mochi-eye-white" cx="143" cy="124" rx="8.5" ry="10" />
              <g class="mochi-eye-gaze">
                <ellipse class="mochi-iris" cx="142" cy="125" rx="5.2" ry="6.8" />
                <ellipse class="mochi-pupil" cx="141" cy="126" rx="3" ry="4.5" />
                <circle class="mochi-eye-glint" cx="140" cy="122" r="1.8" />
                <circle class="mochi-eye-glint-small" cx="144" cy="128" r=".8" />
              </g>
            </g>
          </g>
          <path class="mochi-mouth" d="M113 143c4 5 10 5 14 0" />
          <path class="mochi-mouth-thinking" d="M116 145c3 2 6 2 9 0" />
          <path class="mochi-mouth-waiting" d="M116 146h9" />
          <path class="mochi-mouth-open" d="M111 141c5 10 15 10 20 0-5-3-15-3-20 0Z" />
          <path class="mochi-mouth-highlight" d="M116 147c4 3 9 2 11-2" />
          <path class="mochi-mouth-concern" d="M112 149c5-7 14-7 19 0" />
        </g>
        <g class="mochi-laptop" aria-hidden="true">
          <path class="mochi-laptop-frame" d="M94 149c15-5 37-5 52 0l2 21c-16 5-40 5-56 0l2-21Z" />
          <path class="mochi-laptop-screen" fill={`url(#${paintId}-screen)`} d="M99 152c12-3 29-3 42 0l1 14c-13 3-30 3-44 0l1-14Z" />
          <path class="mochi-laptop-glint" d="M103 155c5-1 10-1 15-.8" />
          <path class="mochi-laptop-line" d="M103 160h13m-12 4h9" />
          <path class="mochi-laptop-base" d="m92 171 56-1 8 5c-12 5-47 6-70 1l6-5Z" />
          <path class="mochi-laptop-keys" d="m101 173 38-.7m-30 2 23-.4" />
        </g>
        <g class="mochi-book" aria-hidden="true">
          <path class="mochi-book-cover" d="M96 158c8-3 16-2 24 2 8-4 16-5 24-2v18c-9-3-17-2-24 3-8-5-16-6-24-3v-18Z" />
          <path class="mochi-book-page" fill={`url(#${paintId}-page)`} d="M99 160c7-2 13-1 20 2v14c-6-4-13-5-20-3v-13Zm23 2c6-3 12-4 19-2v13c-7-2-13-1-19 3v-14Z" />
          <path class="mochi-book-spine" d="M120 160v18" />
          <path class="mochi-book-lines" d="M103 163c5-1 9 0 13 2m-13 3c4-1 8 0 11 2m17-5c3-2 6-2 9-2m-9 5c3-1 6-1 9-1" />
          <path class="mochi-book-page-turn" d="M121 162c4-3 8-4 12-4v12c-4 0-8 1-12 4v-12Z" />
        </g>
        <g class="mochi-hands" aria-hidden="true">
          <ellipse class="mochi-hand mochi-hand-left" cx="93" cy="172" rx="5.8" ry="4.5" />
          <ellipse class="mochi-hand mochi-hand-right" cx="147" cy="172" rx="5.8" ry="4.5" />
        </g>
      </g>
    </svg>
  );
}
