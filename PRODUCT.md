# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person, the owner, who cooks for himself. He uses it as an installed PWA on iPhone and also opens it on a laptop.

## Product Purpose

A recipe book to cook from. Success: he finds the dish in seconds, and cooks it with the phone on the counter.

## Operating Context

- Main moments: finding a dish (by picture, name or something in the fridge), and cooking from it step by step.
- Pizza dough: grams for the number and size of pizzas, and when to mix.
- About 55 recipes, a handful cooked often.

## Capabilities and Constraints

- Static page on GitHub Pages (`app/`); data in a Cloudflare Worker; offline queue.
- Two tabs: Recipes and Dough.
- **No week plan and no shopping list** (his decision, 23 Dec 2026: he stopped planning dinners in mid-November and barely used the list). Do not add them back or offer them. Their records stay on the Worker, untouched.
- Public repo: no recipes, names, codes or private data in committed files.

## Brand Commitments

- Name: Kitchen. The look: DESIGN.md.
- Rejected: aged paper and cookbook dress-up, page turning, tickets on a rail, a stack of plates, plain white cards, dark dashboards, anything playful or loud.
- Copy voice: plain, short, British-leaning English.

## Evidence on Hand

Photos are free-licence pictures of the same or a similar dish, credited on the recipe. His own photos may replace them one by one. Test with the made-up recipes in `scripts/walk.mjs`.

## Product Principles

1. Usable beats impressive: clear, quick, trustworthy.
2. A recipe on the counter is read from arm's length, mid-task.
3. Everything that can go wrong with a tap has Undo.
4. The app counts the waiting, so a recipe never takes longer than it says.
