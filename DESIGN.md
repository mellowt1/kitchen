---
name: Kitchen
description: A recipe book you open when you are hungry. Choose by picture like a food delivery app, cook one step at a time.
colors:
  ground: "#ffffff"
  soft: "#f4f1ee"
  line: "#ece7e2"
  tile: "#ebe5e0"
  ink: "#1b1512"
  grey: "#6a605a"
  wait: "#766c66"
  red: "#c5301e"
  tint: "#fbe9e5"
  on-tint: "#a32415"
typography:
  sans: "Hanken Grotesk, system-ui, sans-serif"
  serif: "Source Serif 4, Georgia, serif"
rounded:
  card: "16px"
  control: "a full round"
---

# Kitchen: the look

Paul picked this look on 28 Dec 2026: choosing works as in Uber Eats, a recipe and cooking as in Mela. It has to make him sure of what to cook when he is craving something. Keep the look; change only what he names.

## Rules

1. **The food is the colour.** White ground, big photos, everything else quiet.
2. **One red.** Cook, Next step, the craving that is picked, the tab you are on, step numbers. Never for decoration.
3. **Dish names are in the serif**, always and only they (and the title of the dough). All else is Hanken Grotesk.
4. **Every dish says its time**, waiting included, beside its name.
5. **What you press is round**: circles and pills. What floats has one soft shadow; nothing else has, but the plate.
6. **Short words.** No explainer text, no labels in capitals. British-leaning English, no dashes as punctuation.

## Screens

- **Home**: "What are you craving?", a row of cravings, three chips, then what he cooks most as big cards, six others (new ones every day) and all recipes. A craving or a chip swaps the list below in place; tap it again, Clear or Home to go back.
- **Cravings** come from the title and the ingredients (`CRAVINGS` in `app/logic.js`), so a new recipe finds its own place. One without dishes is not shown. Pickles, sauces and dough come last.
- **Search**: every recipe from A to Z, narrowed by dish or ingredient.
- **A recipe**: the dish on a white-rimmed plate, name, time and servings, ingredients with the amount first, steps. Cook stays at the foot.
- **The bar** (Home, Search, Dough, +) floats on Home and Dough only.
- **Back** is also a swipe to the right, from anywhere on a recipe, the form or the search: the screen follows the finger and the one before lies under it. An edited form that is swiped away has Undo, as with Cancel. While cooking it only starts at the left edge.

## Type

Both fonts are self-hosted (`app/fonts/`, OFL). 1rem is 17 px and follows the iPhone's text size. Numbers are tabular.

## The app icon

"Kit / chen" in two lines, white on the one red, nothing else (Paul's pick, 28 Dec 2026). Hanken Grotesk 800 as outlines in `app/icons/icon.svg`; `npm run icons` draws the sizes. When it changes, raise `?v=` in `index.html` and the manifest.

## Pictures

- `app/photos/<recipe id>.webp` is the round plate, `app/photos/wide/<recipe id>.webp` the card (860 x 456), with the credit in `app/plates.js` (free licences; the credit shows at the foot of the recipe).
- His own photo of a dish, when he took one, stands in front of both (newest first; he can go back to the book photo). Offered in the message after Done, and by the camera on a recipe. His photos sit under "When you made it", with their day. They live on the Worker and the phone, never in this repo.
- Without a photo the plate is drawn: one piece per ingredient, sized by weight, coloured by what it is (`--f-*`). Water, salt, pepper and oil are left out.

## Cooking: messy hands, steam, half your attention

- The step you are on is ink and large (30 px, smaller only when it would not fit); the one before and the next three wait in grey. Tap one to go there.
- The step and its timers are never cut off. When there is little room the step before goes first, then the size.
- Next step is 68 px high. A second tap within half a second is ignored, so a drop or a double tap never skips a step.
- A time in the step is a timer to start. Running ones sit above Next on every step, name their step and lead back to it; two or more sit side by side. When one rings, a tap anywhere on it stops it.
- Ingredients open over the step and close back onto it.
- Every slip has a way back: a stopped timer, a stopped cook and Done all have Undo.
- Status is always in words too ("Time is up", "Written for 1", "Offline"), never only in colour. The screen stays awake.

## Motion

150 to 350 ms, ease-out, no overshoot, nothing loops. Lists, steps, sheets and messages fade in. With Reduce Motion everything is instant.

## Sizes

- Anything you press is at least 44 px high.
- Works from 320 px wide.
- From 900 px: two cards to a row, ingredients beside the steps, the bar in the middle at the foot.

`npm run walk` checks the sizes, clipped words, target heights and what floats over what, in Chromium and WebKit. (WebKit on Windows draws no bold from these fonts; the iPhone does.)
