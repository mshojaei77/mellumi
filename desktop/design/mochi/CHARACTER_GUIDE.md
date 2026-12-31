# Mochi character direction

## Approval boundary

Softfold's broad, tucked-cushion silhouette and overlapping corner were selected
as the character direction on 2026-12-30. The user approved the Velvet finish
for production on 2026-12-30. Plush and Minimal remain comparison studies, not
production variants.

The original Softfold concept is
[`concepts/softfold.svg`](concepts/softfold.svg). The earlier
[`comparison-sheet.png`](comparison-sheet.png) records the concept gate, not
the production-art finish. The user also supplied a glossy lavender character
image in the refinement request (chat attachment; no repository path). It is a
material and lighting reference only; do not copy its silhouette or face.

## Character

Mochi is a capable, soft-spoken personal companion. Keep the wide folded-cushion
body, tucked overlapping corner, recognizable face placement, and grounded
baseline. Refine the same character rather than making a new mascot.

- Use dimensional lavender and cream materials, soft vector shading, gentle
  specular highlights, and ambient occlusion where the corner overlaps.
- Keep contours refined and outlines light. Avoid a thick, uniform cartoon
  stroke, flat rice-colored body, generic purple blob, circuitry, or sparkle
  clutter.
- Keep the eye pair, small independently controlled mouth, subtle blush, tiny
  flexible arms, and small feet. Simplify detail that does not survive 32 px.
- No added costume or ornament is needed. A miniature laptop is a required
  working prop, not a permanent accessory; a small open book is the reading
  prop.

## Material studies

All three variants use the same production SVG geometry and proportions:

- **Softfold Velvet** — dimensional lavender with a soft luminous highlight.
- **Softfold Plush** — cream cushion, lavender folded corner, and richer warm
  contact shading.
- **Softfold Minimal** — restrained lavender shading, simplified highlight,
  and clear facial recognition at small sizes.

Velvet is the approved production variant. The studio may still switch variants
to compare Plush and Minimal, but those alternatives are not used in the app.

## Runtime and motion

Use the existing public `Mascot` component and `AvatarState` values. Do not
create a second state controller or infer activity. Laptop visibility and
typing are bound to actual `working`; book visibility and page movement are
bound to actual `reading`.

- **Idle:** gentle breathing and occasional blink.
- **Acknowledged:** one brief attentive nod.
- **Thinking:** slight tilt and restrained gaze movement.
- **Working:** focused lean, lowered gaze, extended arms, alternating key taps,
  and occasional blink.
- **Reading:** focused gaze, arms around the open book, and a subtle page
  interaction.
- **Waiting:** patient, attentive posture.
- **Success:** one restrained celebratory gesture.
- **Error:** a gentle concerned expression.
- **Offline:** calm, static resting pose.

Keep scale, lighting, identity, and baseline consistent. Props appear only in
their evidenced states. No progress cues, frantic motion, or decorative status
symbols. Respect both the system reduced-motion preference and static/decorative
instances; hidden props must not run animation.

## Review studio and evidence

[`../../mochi-studio.html`](../../mochi-studio.html) is a local Vite-only review
surface using the production `Mascot` component. It makes no provider calls.
The refinement view compares each material at 240, 112, 64, and 32 px against
light, neutral, and dark surfaces. Comparison and expression sheets use static
decorative instances so the poses remain stable; live preview and the motion
view retain runtime animation. The expression view presents all runtime states;
the motion view supports replay, slow motion, and the idle → thinking → working
→ success → idle sequence.

Generated visual evidence belongs beside this guide:

- `refinement-comparison.png` — material, surface, and scale sheet.
- `expression-sheet.png` — production poses and state-specific props.
- `studio-preview.png` — live workbench.
- `motion/` — sequential captures of idle, acknowledgment, working, reading,
  success, and the complete state transition.

These are renderer previews, not native WebView2 validation. Final artwork
approval was recorded above; the local renderer previews are not native WebView2
validation.
