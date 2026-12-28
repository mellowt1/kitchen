# Kitchen

A recipe book: choose by what you are craving, cook one step at a time, and a New York pizza dough calculator. Edit a recipe on the phone and it shows on the laptop within about ten seconds.

**No recipes live in this repo.** The page ships empty and loads everything from the `paul-hub` Worker with the code in the link, so the repo can be public.

## The link

```
https://mellowt1.github.io/kitchen/?c=<kitchen code>
```

The kitchen has its **own** code (`KITCHEN_CODE` in the Worker), not the to-do's. It never opens the to-do list or the Morning Screen, and their code never opens the kitchen. The code is remembered after the first visit. Without it the page only says to ask Paul for the link.

## On the iPhone

Open the link in Safari, tap Share, then **Add to Home Screen**. It opens full screen with its icon ("Kit / chen", white on red) and works offline: the last copy and any changes are kept on the phone.

Keep your own copy of the link and QR in a `my-link.local.txt` / `.png` next to this README; `*.local.*` files are never committed.

## What is in it

* **Home**: tap a craving (Korean, Ecuadorian, chicken, beef, rice bowl, soup, pasta, breakfast), a time or Vegetarian; under it what is cooked most and six others, new ones every day.
* **Search**: every recipe from A to Z, or type a dish or ingredients (small typos are fine).
* **A recipe**: the servings stepper scales the amounts, and Cook goes through it one step at a time with timers. + adds a recipe by hand, the pencil changes one.
* **Dough**: size, pizzas, thin, regular or thick, gluten free; grams with baker's percentages (tap a percentage to change it). Pick the pizza night and it says when to mix.

The week plan and the shopping list went out on 23 December 2026. What was saved in them stays on the Worker, unread.

## Photos

`app/photos/<recipe id>.webp` (the plate) and `app/photos/wide/<recipe id>.webp` (the card), with the maker, licence and page in `app/plates.js`. A recipe without a photo gets a plate drawn from its ingredients. A photo Paul takes of a dish goes to the Worker (private, behind the kitchen code) and takes the place of the one here. The phone keeps the photos in their own cache: when you replace one, raise `PLATES` in `app/sw.js`.

## Adding recipes with Claude Code

Send Claude Code a recipe or a link and ask it to add it to the kitchen. It cleans it up (amounts, units, aisles, a vegetarian flag, short steps) and posts it to `POST /api/admin/kitchen/recipes` with the admin token. The recipe format and a curl example are in the todo repo's README, under Kitchen. No AI runs inside the app, so it costs nothing.

**Every new recipe gets a photo too.** `node mcp/photo.mjs find "<dish>" "<dish in English>"` saves up to eight free photos to look at (Wikipedia, Wikimedia Commons, Openverse); Claude picks the most appetising one that shows the dish, or one that looks the same, and puts it on with `node mcp/photo.mjs add <recipe id> <photo id>`. `KITCHEN_SECRETS` has to name the secrets file, as in the Claude Desktop config below. In Claude Desktop, saving a recipe shows the photos by itself.

Titles get capitals on the words that need them (Title Case: "Chickpea and Spinach Curry", "Seco de Pollo", "Pasta alla Norma"). The Worker and the page format them anyway, so a title sent in lower case is stored right, and older recipes are fixed the next time a phone opens the kitchen.

## Backup

```powershell
curl.exe -s -H "Authorization: Bearer $($s.ADMIN_TOKEN)" https://paul-hub.paul-o-a04.workers.dev/api/admin/kitchen/export > kitchen-backup.json
```

## Going live (once)

1. In the todo repo: merge the `kitchen` branch, `cd worker; npx wrangler deploy` (this creates the kitchen's storage), then add `KITCHEN_CODE=<16 characters a-z0-9>` to `secrets.local.txt` and upload it with the temp JSON file and `npx wrangler secret bulk`, as that README shows. Never pipe it into `wrangler secret put` on Windows.
2. Here:

```powershell
git push -u origin main
gh api -X POST repos/mellowt1/kitchen/pages -f build_type=workflow
gh workflow run pages.yml -R mellowt1/kitchen
```

After that, every push to `main` that touches `app/` publishes, and phones pick up the new version on the next launch.

## Local

```powershell
npm install
npm test                          # dough maths, pizza night, amounts, titles, times, plates
npm run walk                      # every screen in Chromium and WebKit with made-up recipes, offline, two phones
npm run serve                     # the page on http://localhost:8080/kitchen/?c=<dev code>
npm run icons                     # redraws app/icons/
```

For the walk the todo repo has to be next to this one (it uses the real Worker's checks). On localhost the page talks to `http://localhost:8787` and skips the service worker (add `&sw=1` to test it). Only ever use made up dev values locally.

## Claude Desktop (recipes by chat, on the PC)

`mcp/server.mjs` gives Claude Desktop the kitchen: list, get, save and delete recipes, and find and add a photo. (Its week and shopping tools still work on the Worker's records, but the app no longer shows them.) It uses the kitchen code, like the app, so it can only touch the kitchen.

Set up once: `cd mcp; npm install`, then add this to Claude Desktop's config (Settings, Developer, Edit Config) and restart Claude Desktop:

```json
"kitchen": {
  "command": "node",
  "args": ["C:/Users/Admin/Desktop/PAUL AGENTS/kitchen/mcp/server.mjs"],
  "env": { "KITCHEN_SECRETS": "C:/Users/Admin/Desktop/PAUL AGENTS/todo/secrets.local.txt" }
}
```

The code is read from that gitignored secrets file (its `KITCHEN_CODE` line) and never goes into the config. Then just say "Add this recipe: ..." with a link or notes.
