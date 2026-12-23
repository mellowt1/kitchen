# Kitchen: spec

A recipe book with cooking steps and Paul's pizza dough calculator. Until 23 Dec 2026 it was also a week planner with a shopping list; both were taken out because he had stopped using them.

## It must
1. **Find a dish fast:** by picture in groups (Most cooked, Up to 30 min, Up to an hour, Longer, Start a day ahead, Vegetarian, No time written, A to Z), or by typing: every word has to match a title or an ingredient, accents do not matter, and with no match the closest names show.
2. **Cook one step at a time:** large text, amounts written in the step that uses them, timers, and the step you were at when you come back.
3. **Make NY pizza dough right:** grams with baker's percentages, and when to mix.

## It must not
- Need a Claude account, or cost anything to run (GitHub Pages and the Cloudflare free tier only).
- Use paid AI inside the app. Paul sends a recipe or link to Claude, which adds it through an admin route or the MCP server.
- Give access to his to-do list or Morning Screen. The kitchen has its **own** private link and code.

## Recipes
- A recipe has a title (stored in Title Case), servings, time, ingredients (amount, unit, item, and an optional section such as "For the marinade"), steps and notes. The aisle is still stored with an ingredient, guessed from its name, because the Worker expects one.
- The time shown counts waiting: "20 min" with "freeze 30 minutes" in the steps shows 50 min. Overnight steps make it "a day ahead".
- Servings scale every amount and are remembered per recipe on the phone. When they differ from the recipe it says so, with a way back. Tick an ingredient off, tap a step to mark where you are.
- Delete and a cancelled form have Undo.

## Cooking
- Step 0 is Get ready (the ingredients), then one step per screen: a large Next, the step before on top, timers that keep running when the screen is closed, and a bar above the tabs to go back in.
- Done marks the dish as today's dinner (with Undo), which feeds Most cooked and the Tonight line on the Morning Screen. A different dinner already there is left alone.

## Dough
New York style. Size, number of pizzas, thin, regular or thick, gluten free. Base: 62% water, 0.4% active dry yeast, 2.5% salt, 2% sugar, 3.3% olive oil, with the Dough Guy thickness factors; each percentage can be changed. Pick the pizza night and it says when to mix: 3 days before (2 to 4 is fine), the day before for gluten free. Bake notes for a home oven with stone or steel.

## How it works
- **Page:** a static PWA on GitHub Pages, no build step. `logic.js` is the maths, `plates.js` the plates and photo credits, `app.js` the screens and the sync.
- **Worker:** paul-hub's `kitchen` module, one Durable Object per kitchen code. Writes are merged per record, newest wins.
- **Offline:** the app and the last copy of the data are kept, and the photos in a cache of their own. Changes queue and sync when back online.
- **Left on the Worker, unread:** old week plans, shopping extras and ticks, staples, toppings, and the second person's meals.
