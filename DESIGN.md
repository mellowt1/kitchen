---
name: Kitchen
description: A recipe book. Strips across the whole screen, one of them open in yolk; every dish is a photo on a big plate that runs off the edge.
colors:
  ground: "#ffffff"
  band: "#eeeaef"
  press: "#e2dbe3"
  yolk: "#ffc53a"
  ink: "#331329"
  soft: "#6b5566"
  aubergine: "#3b1530"
  aubergine-up: "#5a2a4c"
  on-aubergine: "#ffffff"
  bad: "#a3231c"
typography:
  family: "Familjen Grotesk, system-ui, sans-serif"
rounded:
  control: "12px"
---

# Kitchen: the look

Paul picked this look on 23 Dec 2026 ("C, One open") and asked for a plain, clear, trustworthy app on top of it. Not a showpiece, and not white cards either. Keep the look; change only what he names.

## Rules

1. **One yolk block to a screen.** Yolk (`--hot`) is the open group, the top of a recipe, the step being cooked. Nothing else is yolk.
2. **Aubergine is for pressing.** Buttons, the tab bar, Next. Text you only read is ink on white, band or yolk.
3. **Strips go edge to edge**, with a 3 px white line between them. No cards, no shadows on the page, no borders.
4. **Plates are the pictures.** Always round, white rim, one hard shadow. Big ones run off the right edge; the text keeps to the left half.
5. **One thing is open.** In the list one group, in cooking one step. The others stay in sight as strips.
6. **Short words.** No explainer text, no labels in capitals, no icon where a word fits. British-leaning English, no dashes as punctuation.

## Type

Familjen Grotesk, self-hosted (`app/fonts/`, OFL). 1rem is 17 px and follows the iPhone's text size. Titles 700 and set tight, controls 650, text 400. Numbers are tabular and right-aligned.

## Plates

- A photo in `app/photos/<recipe id>.webp` with its credit in `app/plates.js` (free licences; the credit shows at the foot of the recipe).
- Without a photo the plate is drawn: one piece per ingredient, sized by weight, coloured by what it is (`--f-*`). Water, salt, pepper and oil are left out.
- While cooking the plate fills: a piece appears at the step that uses it, with an aubergine line around what this step adds. The last step shows the whole photo.

## Cooking: messy hands, steam, half your attention

- Readable at arm's length: the step is 23 to 36 px, a running timer 34 px, ink on yolk or white on aubergine.
- The step text comes first and is never cut off; the plate takes the room that is left, and goes when there is too little.
- Next is the whole foot of the screen. A second tap within half a second is ignored, so a drop or a double tap never skips a step.
- Timers sit above Next on every step and never scroll away. Each one names its step and leads back to it; two or more sit side by side. When it rings, a tap anywhere on it stops it.
- Ingredients open over the step and close back onto it.
- Every slip has a way back: a stopped timer, a stopped cook and Done all have Undo.
- Status is always in words too ("Time is up", "Written for 1", "Offline"), never only in colour. The screen stays awake.

## Motion

150 to 350 ms, ease-out, no overshoot, nothing loops. Strips slide when another group opens; pieces fade in; sheets and messages fade. With Reduce Motion everything is instant.

## Sizes

- Anything you press is at least 44 px high.
- Works from 320 px wide. Below 780 px high the strips and tabs get lower.
- From 900 px: tabs on top, six dishes to a row, ingredients beside the steps.

`npm run walk` checks the sizes, clipped words, round plates and target heights in Chromium and WebKit.
