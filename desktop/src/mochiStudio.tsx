import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { render } from "solid-js/web";
import type { AvatarState } from "./assistantPresence";
import Mascot, { type MascotVariant } from "./components/Mascot";
import "./mochi.css";
import "./mochiStudio.css";

const states: { value: AvatarState; label: string }[] = [
  { value: "idle", label: "Idle" },
  { value: "acknowledged", label: "Acknowledgment" },
  { value: "thinking", label: "Thinking" },
  { value: "working", label: "Working" },
  { value: "reading", label: "Reading" },
  { value: "waiting", label: "Waiting" },
  { value: "success", label: "Success" },
  { value: "error", label: "Error" },
  { value: "offline", label: "Offline" },
];

const variants: { value: MascotVariant; label: string; description: string }[] = [
  { value: "velvet", label: "Velvet", description: "Lavender, softly luminous" },
  { value: "plush", label: "Plush", description: "Cream cushion, lavender fold" },
  { value: "minimal", label: "Minimal", description: "Quiet shading, crisp at 32 px" },
];

const surfaces = [
  { value: "light", label: "Light", color: "#fbfaf9" },
  { value: "neutral", label: "Neutral", color: "#e9e4df" },
  { value: "dark", label: "Dark", color: "#24212b" },
] as const;

const sizes = [240, 112, 64, 32] as const;
const comparisonSizes = [112, 64, 32] as const;
const views = [
  { value: "live", label: "Live preview" },
  { value: "refinements", label: "Refinements" },
  { value: "expressions", label: "Expressions" },
  { value: "motion", label: "Motion" },
] as const;

type StudioView = (typeof views)[number]["value"];

function MochiStudio() {
  const [state, setState] = createSignal<AvatarState>("idle");
  const [variant, setVariant] = createSignal<MascotVariant>("velvet");
  const [size, setSize] = createSignal(240);
  const [surface, setSurface] = createSignal<(typeof surfaces)[number]["value"]>("neutral");
  const [view, setView] = createSignal<StudioView>("live");
  const [reducedMotion, setReducedMotion] = createSignal(false);
  const [slowMotion, setSlowMotion] = createSignal(false);
  const [sequencePlaying, setSequencePlaying] = createSignal(false);
  let sequenceTimer: number | undefined;

  const currentStateLabel = () =>
    states.find((item) => item.value === state())?.label ?? "Idle";
  const currentVariant = () =>
    variants.find((item) => item.value === variant()) ?? variants[0];

  function applyPlaybackRate(rate: number): void {
    document.querySelectorAll<SVGSVGElement>(".mochi-studio .mochi-avatar").forEach((avatar) => {
      avatar.getAnimations({ subtree: true }).forEach((animation) => {
        animation.playbackRate = rate;
      });
    });
  }

  createEffect(() => {
    state();
    variant();
    view();
    reducedMotion();
    const rate = slowMotion() ? 0.42 : 1;
    const frame = requestAnimationFrame(() => applyPlaybackRate(rate));
    onCleanup(() => cancelAnimationFrame(frame));
  });

  function replayMotion(): void {
    document.querySelectorAll<SVGSVGElement>(".mochi-studio .mochi-avatar").forEach((avatar) => {
      avatar.getAnimations({ subtree: true }).forEach((animation) => {
        animation.cancel();
        animation.play();
        animation.playbackRate = slowMotion() ? 0.42 : 1;
      });
    });
  }

  function stopSequence(): void {
    if (sequenceTimer !== undefined) {
      window.clearInterval(sequenceTimer);
      sequenceTimer = undefined;
    }
    setSequencePlaying(false);
  }

  function playSequence(): void {
    stopSequence();
    setView("motion");
    const sequence: AvatarState[] = ["idle", "thinking", "working", "success", "idle"];
    let index = 0;
    setState(sequence[index]);
    setSequencePlaying(true);
    sequenceTimer = window.setInterval(() => {
      index += 1;
      if (index >= sequence.length) {
        stopSequence();
        return;
      }
      setState(sequence[index]);
    }, slowMotion() ? 1650 : 780);
  }

  onCleanup(() => {
    if (sequenceTimer !== undefined) window.clearInterval(sequenceTimer);
  });

  return (
    <main
      class="mochi-studio"
      data-reduced-motion={reducedMotion()}
      data-slow-motion={slowMotion()}
    >
      <header class="mochi-studio-header">
        <div>
          <p class="mochi-studio-kicker">Softfold character study</p>
          <h1>Softfold, in motion</h1>
          <p class="mochi-studio-intro">
            One folded-cushion companion, refined three ways. See the production rig at full size
            and in the places it needs to read small.
          </p>
        </div>
        <p class="mochi-studio-note">
          Local component preview. No messages, credentials, or provider calls.
        </p>
      </header>

      <nav class="mochi-studio-nav" aria-label="Character studio views">
        <For each={views}>
          {(item) => (
            <button
              type="button"
              aria-pressed={view() === item.value}
              onClick={() => setView(item.value)}
            >
              {item.label}
            </button>
          )}
        </For>
      </nav>

      <Show when={view() === "live"}>
        <section class="mochi-live-view" aria-label="Live character preview">
          <div class="mochi-live-controls">
            <fieldset>
              <legend>Expression</legend>
              <div class="mochi-studio-options">
                <For each={states}>
                  {(item) => (
                    <button
                      type="button"
                      aria-pressed={state() === item.value}
                      onClick={() => setState(item.value)}
                    >
                      {item.label}
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
            <fieldset>
              <legend>Material</legend>
              <div class="mochi-studio-options">
                <For each={variants}>
                  {(item) => (
                    <button
                      type="button"
                      aria-pressed={variant() === item.value}
                      onClick={() => setVariant(item.value)}
                    >
                      {item.label}
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
            <fieldset>
              <legend>Surface</legend>
              <div class="mochi-studio-options">
                <For each={surfaces}>
                  {(item) => (
                    <button
                      type="button"
                      aria-pressed={surface() === item.value}
                      onClick={() => setSurface(item.value)}
                    >
                      {item.label}
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
            <fieldset>
              <legend>Rendered size</legend>
              <div class="mochi-studio-options">
                <For each={sizes}>
                  {(item) => (
                    <button
                      type="button"
                      aria-pressed={size() === item}
                      onClick={() => setSize(item)}
                    >
                      {item} px
                    </button>
                  )}
                </For>
              </div>
            </fieldset>
            <label class="mochi-studio-motion">
              <input
                type="checkbox"
                checked={reducedMotion()}
                onChange={(event) => setReducedMotion(event.currentTarget.checked)}
              />
              <span>Reduce motion</span>
            </label>
          </div>

          <article class="mochi-live-card" data-background={surface()}>
            <div class="mochi-live-copy">
              <div>
                <h2>{currentVariant().label}</h2>
                <p>{currentVariant().description}</p>
              </div>
              <span class="mochi-live-state">{currentStateLabel()}</span>
            </div>
            <div
              class="mochi-live-stage"
              data-background={surface()}
              data-size={size()}
              style={{ "--mochi-preview-size": `${size()}px` }}
            >
              <Mascot state={state()} variant={variant()} size="medium" />
            </div>
            <div class="mochi-live-footer">
              <span>{size()} px</span>
              <span>{surface()} surface</span>
              <button type="button" onClick={replayMotion}>Replay motion</button>
            </div>
          </article>

          <details class="mochi-inspector">
            <summary>Inspect the artwork up close</summary>
            <div class="mochi-inspector-stage" data-background={surface()}>
              <Mascot state={state()} variant={variant()} size="large" />
            </div>
          </details>
        </section>
      </Show>

      <Show when={view() === "refinements"}>
        <section class="mochi-refinement-sheet" aria-labelledby="refinement-title">
          <header class="mochi-section-heading">
            <div>
              <h2 id="refinement-title">Three material studies</h2>
              <p>Same fold, face, proportions, and light. Compare the finish at four useful sizes.</p>
            </div>
          </header>
          <div class="mochi-refinement-matrix">
            <For each={surfaces}>
              {(item) => (
                <article class="mochi-surface-column" data-background={item.value}>
                  <header class="mochi-surface-heading">
                    <h3>{item.label}</h3>
                    <span>{item.color}</span>
                  </header>
                  <div class="mochi-variant-studies">
                    <For each={variants}>
                      {(material) => (
                        <section class="mochi-variant-study">
                          <header>
                            <h4>Softfold {material.label}</h4>
                            <p>{material.description}</p>
                          </header>
                          <div class="mochi-refinement-hero" data-size="240">
                            <Mascot state="idle" variant={material.value} size="medium" decorative />
                          </div>
                          <div class="mochi-size-row" aria-label={`${material.label} size comparison`}>
                            <For each={comparisonSizes}>
                              {(sampleSize) => (
                                <figure class="mochi-size-sample">
                                  <div
                                    class="mochi-size-stage"
                                    data-size={sampleSize}
                                    style={{ "--sample-size": `${sampleSize}px` }}
                                  >
                                    <Mascot state="idle" variant={material.value} size="medium" decorative />
                                  </div>
                                  <figcaption>{sampleSize} px</figcaption>
                                </figure>
                              )}
                            </For>
                          </div>
                        </section>
                      )}
                    </For>
                  </div>
                </article>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={view() === "expressions"}>
        <section class="mochi-expression-view" aria-labelledby="expression-title">
          <header class="mochi-section-heading">
            <div>
              <h2 id="expression-title">Expression and prop sheet</h2>
              <p>Each pose is selected by the real runtime state; laptop and book appear only while working or reading.</p>
            </div>
            <label class="mochi-variant-select">
              <span>Material</span>
              <select value={variant()} onChange={(event) => setVariant(event.currentTarget.value as MascotVariant)}>
                <For each={variants}>
                  {(item) => <option value={item.value}>{item.label}</option>}
                </For>
              </select>
            </label>
          </header>
          <div class="mochi-expression-grid">
            <For each={states}>
              {(item) => (
                <article class="mochi-expression-card">
                  <div class="mochi-expression-stage">
                    <Mascot state={item.value} variant={variant()} size="large" decorative />
                  </div>
                  <h3>{item.label}</h3>
                  <p>
                    {item.value === "working"
                      ? "Leans in and types on the miniature laptop."
                      : item.value === "reading"
                        ? "Holds a small open book and follows the page."
                        : item.value === "offline"
                          ? "Resting pose; no ambient motion."
                          : item.value === "error"
                            ? "Softly concerned, with a lowered smile."
                            : "A distinct pose, without implying extra activity."}
                  </p>
                </article>
              )}
            </For>
          </div>
        </section>
      </Show>

      <Show when={view() === "motion"}>
        <section class="mochi-motion-view" aria-labelledby="motion-title">
          <header class="mochi-section-heading">
            <div>
              <h2 id="motion-title">Motion inspection</h2>
              <p>Replay a single gesture or watch a state sequence. The production SVG rig is used below.</p>
            </div>
          </header>
          <div class="mochi-motion-layout">
            <div class="mochi-motion-stage-wrap" data-background={surface()}>
              <div class="mochi-motion-stage">
                <Mascot state={state()} variant={variant()} size="large" />
              </div>
              <p aria-live="polite">
                {sequencePlaying() ? "Previewing state transition" : `${currentStateLabel()} pose`}
              </p>
            </div>
            <div class="mochi-motion-controls">
              <fieldset>
                <legend>Pose</legend>
                <div class="mochi-studio-options">
                  <For each={states}>
                    {(item) => (
                      <button
                        type="button"
                        aria-pressed={state() === item.value}
                        onClick={() => {
                          stopSequence();
                          setState(item.value);
                        }}
                      >
                        {item.label}
                      </button>
                    )}
                  </For>
                </div>
              </fieldset>
              <label class="mochi-studio-motion">
                <input
                  type="checkbox"
                  checked={slowMotion()}
                  onChange={(event) => setSlowMotion(event.currentTarget.checked)}
                />
                <span>Slow motion (0.42×)</span>
              </label>
              <div class="mochi-motion-actions">
                <button type="button" onClick={replayMotion}>Replay current pose</button>
                <button type="button" onClick={playSequence} disabled={sequencePlaying()}>
                  {sequencePlaying() ? "Sequence playing…" : "Play idle → thinking → working → success"}
                </button>
                <Show when={sequencePlaying()}>
                  <button type="button" class="mochi-stop-sequence" onClick={stopSequence}>
                    Stop sequence
                  </button>
                </Show>
              </div>
              <p class="mochi-motion-note">
                Working includes a forward lean, alternating hands, and an occasional blink.
                Reading uses the same arms to hold a small book. Offline stays still.
              </p>
            </div>
          </div>
        </section>
      </Show>
    </main>
  );
}

const root = document.getElementById("mochi-studio-root");
if (!root) throw new Error("The Mochi studio mount is missing.");
render(() => <MochiStudio />, root);
