# Mo Moosa portfolio

A static site with nothing to install. Edit the text files in `content/`, and `build.mjs` turns them into plain HTML.
Needs Node 18 or newer.

```
npm run dev      # preview at http://localhost:4173, rebuilds when you save (refresh the page)
npm run build    # write the finished site to dist/
```

Anything written `[LIKE THIS]` is a placeholder. The preview shows it; the build leaves that button, tile or card out
and prints a list of what is missing. So the site is safe to publish before everything is filled in.

## Common changes

| I want to...                    | Do this |
|---------------------------------|---------|
| Set my email, LinkedIn, drone link | Fill them in in `content/site.md` |
| Add my CV                       | Save it as `static/cv.pdf` |
| Add drone photos or videos      | Drop them in `static/drone/`. `01-knokke-coast.jpg` is captioned "Knokke coast" |
| Change an app's text or colours | Edit `content/apps/<app>.md`. Its card, page and nav link all update |
| Add an App Store link           | Replace `coming soon` after `store:` in `content/apps/<app>.md` with the link |
| Use a real screenshot           | Save it in `static/apps/` and add `screenshot: apps/momentum.png` to the app's file |
| Use a video of the app          | Save `my-app.mp4` and a still `my-app.jpg` in `static/apps/` and add `video: apps/my-app.mp4`. It plays muted, on a loop |
| Add an app                      | See below |
| Reorder cards                   | Rename the files in `content/cards/`: the number is the order |
| Resize a card                   | Change `size:` (columns x rows, on a 12 column grid) |
| Use an app's real icon           | Save it in `static/apps/` and set `icon: apps/momentum.png` in the app's file |
| Change the light or dark colours | Edit the two colour blocks at the top of `static/style.css` |
| Remove a card                   | Delete its file |

## Add an app

1. Copy `content/apps/momentum.md` to `content/apps/my-app.md` and edit it.
2. Add `content/cards/08-my-app.md`:

```
---
type: app
app: my-app
size: 4x3
---
```

The page, card and nav link are made for you.

Fields in an app file:

- `background`: one colour, or several separated by commas for a gradient. Add `text: dark` if it is light, or `glow: teal` for the teal glow.
- `strip` and `icon`: the subtitle and icon in the frosted bar. `icon: momentum` is `templates/icons/momentum.svg`.
- `store`: the App Store link behind the Get button. Until it is a real link, the buttons say "Coming soon" and can't be clicked.
- The picture is `video: apps/x.mp4`, `screenshot: apps/x.png` or `visual:` (a file name from `templates/visuals/`). A video sits in a phone frame; `frame: none` fills the card instead.
- `facts`: the small tiles, `Label | value`.
- Below the `---`: the introduction, then each `##` heading becomes a tile.

## Sell prints

Everything is in `content/prints.md`: photos, sizes, prices, delivery countries and the text tiles. The page, its nav link
and the "Buy prints" button on the drone card appear on the live site only once every placeholder is filled in and every
size has a live checkout link. Until then you can see it in `npm run dev`.

1. Fill in the prices and every `[PLACEHOLDER]` in `content/prints.md`.
2. Run `npm run stripe` and paste your Stripe **test** key. It makes a checkout link for each photo and size. Try one in
   the preview with Stripe's test card.
3. Run `npm run stripe` again with your **live** key, then commit and push `content/prints.md` and `content/print-links.json`.

The key is never saved. Don't put it in any file here: this repository is public. The links are fine to publish.

Changed a price, title, photo or country? Run `npm run stripe` again before pushing. It replaces only the links that
changed and switches the old ones off. If you forget, the shop is left out of the live site rather than showing a wrong price.

When an order comes in, the payment in Stripe names the photo and size. Order that print from the print company with the
full-size original, after removing its location data.

## Card types

| type      | what it is | fields |
|-----------|------------|--------|
| `hero`    | the page header | kicker, title, buttons, avatar (a letter), text |
| `app`     | a tall app card | app, plus any app field you want to override on the card; `cta` changes "Get" |
| `media`   | the drone card | kicker, title, name, strip, icon, buttons (phones show only the first), seconds, media (optional list of `file \| caption`) |
| `text`    | a statement | kicker, grad (`lime` or `orange`), text |
| `contact` | the buttons under the cards | buttons |

Text can use `**bold**`, `*italic*`, `==highlight==` and `[links](https://...)`.
Buttons are `Label | link | primary` or `secondary`. `{{email}}` and other double braces are filled from `site.md`.
Sizes that fill a row add up to 12 columns, such as three `4x3` cards, or `8x3` and `4x3`.

## Publishing

Push to `main` on GitHub (`momoosa/moosa-site`). Cloudflare then runs `npm run build` and puts `dist/` on moosa.io,
set up in `wrangler.jsonc`. To undo a bad change, `git revert` it and push again.

Before adding photos, shrink them to about 2400 pixels wide and remove their location data. The repository keeps
every file that was ever pushed. Full-size originals can stay in `drone-originals/`, which git ignores.

The year count and copyright year update when the site is built, so push something at least once a year.
