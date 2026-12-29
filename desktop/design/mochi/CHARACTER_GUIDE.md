# Mochi character direction

## Purpose

Mochi is ReActor’s small, observant companion in the chat—not a status badge,
product logo, or miniature assistant dashboard. Mochi should feel capable and
calm, with warmth coming from attention rather than constant motion.

These are original directions. The rejected bundled mascot and the supplied
chat screenshot are not character-design references.

## Character rules

- Give each design a silhouette and construction that remain recognizable at
  32 px. Facial marks must stay clear; fine decoration is expendable.
- Keep the expression composed and attentive. Avoid babyish proportions,
  frantic energy, and expression changes that overstate what the runtime knows.
- Use a small, shared mineral palette: aubergine ink `#302A37`, rice `#F3EEE6`,
  iris `#806D97`, persimmon `#D78867`, lichen `#7E9B8B`, and toasted rice
  `#D8C8B2`.
- Prefer a few named SVG layers and thick, clean contours over texture, tiny
  marks, effects, or decorative props. The artwork contains no text.
- Do not add cat ears, a laptop, generic AI circuitry, or sparkle clutter.
  Changing the color or costume of one base silhouette does not make a new
  character.

## Concepts for review

- **Softfold** is a low, tucked cushion made from one broad form and an
  overlapping folded corner. Its face sits within the fold rather than on a
  round “head.”
- **Bellflower** is a tall, fluted hanging form with a loop and a quiet,
  recessed face. Its outline is architectural, not animal-like.
- **Kitefold** is a diagonal paper form made from three visible planes and a
  short folded tail. Its silhouette is angular and directional.

The comparison sheet shows each concept at 240, 112, 64, and 32 px against
light, warm-neutral, and dark backgrounds. No concept is selected yet.

## Motion and runtime principles

After a direction is approved, animate the existing character rather than
swapping costumes for each state. Keep motion tied to a real state: a brief
acknowledgment, a focused lean while working, a readable pause while waiting,
or a small completion gesture. Idle is mostly still; never use continuous
bobbing to imply activity.

Runtime state must come from existing ReActor presence and event data. Mochi
must not imply that a request, tool call, source read, or task is active unless
the application has evidence for it. Never use color alone to communicate an
important state.

Use SVG groups and transform/opacity animation where possible. Respect
`prefers-reduced-motion`, stop transient effects when their owner unmounts, and
avoid timers or animation work for hidden surfaces. Any motion must preserve a
static, legible pose.

## Approval gate

The concepts are proposals, not a finalized mascot. Get human visual approval
before choosing one, refining its production rig, or integrating it into chat.
