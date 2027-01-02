# Transfusion

![Transfusion: HTML pages in, editable layers out](plugin/thumbnail/cover.png)

A Figma plugin that turns HTML pages into editable layers: real text, images and auto layout.

- No import limit, and no paid Figma plan.
- No account and no server.
- Nothing else has to run. The plugin measures the page itself, and a converter written in [Blood](https://blood-lang.org) calculates the layers.

## First use

1. Build the plugin once: see [Build](#build).
2. Open the Figma desktop app and a design file.
3. Choose Plugins > Development > Import plugin from manifest, and select `plugin/manifest.json`.

## Import a page

1. Run Plugins > Development > Transfusion.
2. Drop the folder of the page on the window, with its styles and pictures, or choose it with the button. For a page without other files, choose the HTML file.
3. Choose the pages and the widths, and click Import.

Every page gets a row on the canvas, and every width a column. Up to 40 frames fit in one import. The last screen says how well the layers match your page, and what is missing or left out.

## Links between pages

A link to another page of the folder becomes a prototype link to the frame of that page. It uses the frame with the same width, or with the nearest one. Import the pages together, or update a page after you import the page that it leads to.

Figma links whole layers. A link in the middle of a sentence is left out, with a note. Links to websites and to a place on the same page are left out too.

## Colours and text styles

Turn on "Colour and text styles" to get Figma variables for the solid colours, and text styles for the fonts and sizes. A colour gets its name from the CSS custom properties on `<html>`, such as `--brand`, or else its hex value. The plugin uses an equal variable or text style of the file before it makes a new one.

If the CSS gives a name another colour, the next import changes the variable. Every frame that uses this variable changes too, also frames that you do not import. The plugin asks first if you changed the variable or the text style in Figma. "Import copies" and "Import as new" leave the old ones as they are. Variables and styles that you made yourself are never changed.

Gradients, shadows and drawings get no variables. Variables and text styles that are no longer used stay in the file.

## Update a page

Choose the folder again after a change, and import the same pages. The plugin updates the frames that it made on this Figma page. They keep their place, their name, and the prototype links that lead to them. Links that you add to a layer inside a frame are lost.

The plugin asks before it replaces a frame that you changed, a component, or a frame of a page with another title. A frame that you change during the import is never replaced: you get a copy. "Import as new" leaves all old frames as they are.

The plugin knows a page by its folder name, file name and width. If two projects have a folder with the same name, look at the text above the button: it says how many frames will be updated.

> [!WARNING]
> The scripts of a page run as soon as you choose it, for the preview. They run again during the import, and in a copy for the 3D view of the layers. They can use the internet. They cannot reach your Figma file. Import only pages that you trust.

## Hover states

Turn on "Hover states" to turn buttons with a CSS `:hover` look into components with a Default and a Hover variant. In the prototype, they change under the mouse. Equal buttons share one component, and each keeps its own words. The components are in a frame "Components" beside the pages.

If the CSS of a button changes, the next import changes its component, also in frames that you do not import. The plugin asks first if you changed the component in Figma. If the classes of the button change too, it makes a new component. At the end of an import, the plugin removes its own components that have no instances, but never one that you changed.

## Limits

- Projects made with Vue, Nuxt or Next.js must be built to HTML first. Scripts that import other local files do not run, and an app that chooses its page from the address can show its "not found" page.
- A page can have at most 60 elements inside each other.
- Pictures and data that a script loads from the folder while the page runs are missing. Pictures in the HTML and in the styles work, but not parts of a drawing from another file (`<use href="icons.svg#name">`).
- CSS grid sections and wrapped flex rows keep exact positions instead of auto layout.
- Filters, blend modes and animations are left out, with a warning.
- Hover states: only buttons, and links that look like one, with CSS `:hover`. Effects by a script, from a card around the button, or with a `::before` or `::after` that is there only under the mouse are left out, and so are animation times.
- For a small screen, import the page again with another width.
- Pictures from other websites arrive only if that website lets other pages read them.

## Build

Needs Node.js 22.18 or newer. A change of the converter also needs Blood 0.0.27 and Clang.

```sh
cd plugin
npm install
npm run build:converter   # only after a change in format/ or convert/
npm run build
```

## Tests

```sh
blood test --all-reaching
cd plugin
npm test
npm run test:window       # imports the test pages in a hidden Edge window
npm run test:flow         # uses the real plugin window: choose, import, update, stop
```

The pages in `testdata/` are not in this repository, so tests that read them fail in a fresh clone.

## License

Transfusion is under the [MIT license](LICENSE).

`plugin/converter.wasm` contains parts of the Blood standard library, under the MIT license. The fonts in `plugin/fonts` are Gabarito and Instrument Sans, both under the SIL Open Font License.
