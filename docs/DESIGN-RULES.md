# Recipe Hub design rules

Every page follows these, old and new. If a page can't, change the page, not the rule, or ask Sabrina.

## The idea

Open a page and the answer is already there, in big friendly words on a block of colour. Everything else waits until it's asked for.

## The rules

1. **Answer first.** The first thing on a page answers the question that brought you there: "Checkers is R436 cheaper for next week", not "207 products". Filters, sorting and settings come after it.
2. **One block, one subject.** Each colour block holds one thing and has a short title that says what it is. If a block needs two titles, it's two blocks.
3. **One main button.** Each page has one filled navy button for its main job. On a phone it stays at the bottom. Others are outlined, or small inside their block.
4. **Two facts under a name, at most.** For example "440 kcal, R59 a serving". The rest goes one tap deeper.
5. **Food is round, and drawn or really photographed.** Show the recipe's own photo if someone added one, cropped to a circle. Otherwise show its drawing. With neither, show its first letter on a plain circle. **Never show the AI mockup photos** in `src/assets/mockups`.
6. **The same thing looks the same everywhere.** There is one meal picker, one row, one star control and one price pair, used on every page. Don't make a second version.
7. **Flat colour only.** No shadows, gradients, thin grey boxes, monospaced figures or coloured badges. Put a status in words.
8. **Colour never speaks alone.** Always say it in words too. Two blocks that touch never share a colour.
9. **Full pages, not stacked pop-ups.** On a phone, adding or changing something is its own page with a back button. On a laptop it's a page with Cancel and the main button at the top right.
10. **Plain words.** Write the way you'd say it: "What's for Friday?", "All gone", "Take it off the week". Buttons say what will happen. Use sentence case.
11. **Deleting is quiet and last.** It's red text with a bin, at the bottom of the page, and it asks once before it happens.
12. **Never a dead end.** Empty, loading and error states say what's going on and give the next step.

## Measurements

| | Phone | Laptop |
|---|---|---|
| Page title | Gabarito 600, 34 to 36px | 42px |
| Block title | Gabarito 600, 24px | 24 to 28px |
| Reading text | DM Sans, 16 to 17px | 16 to 17px |
| Smallest text | 14px (12px only in the tab bar) | 14px |
| Gap between blocks | 8px | 8px |
| Screen edge | 14px | 20px |
| Block corners | 28px | 28px |
| Row corners | 20px | 20px |
| Touch target | 44px or more | 44px or more |

- Colours and fonts are in `tokens.css`. Don't add new ones.
- White text goes only on navy and olive. Everything else is navy text.
- Totals are rounded (R3 234). Single prices keep cents (R35.99).
- Use tables on a laptop only, for comparing many things. On a phone they become rows.

## Check before opening a pull request

- [ ] The first line of the page answers a question.
- [ ] There is one filled navy button for the page's main job.
- [ ] No block has two subjects, and no touching blocks share a colour.
- [ ] No AI mockup photo shows anywhere.
- [ ] No shadow, gradient, monospaced figure or coloured badge.
- [ ] No text is cut off or covered at 360, 390 and 1280px wide, including with long recipe names.
- [ ] Contrast is 4.5:1 or better, it works by keyboard, and focus is visible.
- [ ] The empty, loading and error states are done.
- [ ] Screenshots at 390 and 1280px are in the pull request, next to the matching file in `screens/`.
