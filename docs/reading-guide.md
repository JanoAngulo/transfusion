# Learn Blood with this converter

Read the files in this order. Each one adds a few new ideas. Try the exercise before you go on: change the code, run the test, and see what the compiler says.

Useful commands: `blood check` finds mistakes, `blood test NAME` runs tests, and `blood guide language` explains the syntax.

## 1. `format/layers.blood`: data

**Look for:** `struct`, default values, `Vec`, and `@derive(std.Json, Eq, Show)`. One line gives a type JSON, comparison and printing. A `Node` holds a `Vec<Node>`, so it is a tree.

**Exercise:** add a field `locked: bool = false` to `Node`. Why do the tests still pass?

**Check:** `blood test format`

## 2. `convert/style.blood`: functions and options

**Look for:** `Option<T>` for a value that can be missing, `?? return .None` to stop early, `if x is .Some(y)`, and `match`. Look at `catch` in `px`: a function that can fail says so with `fails`, and you must handle it.

**Exercise:** let `parse_color` accept `#rrggbb`. Write the test first in `convert/style_tests.blood`.

**Check:** `blood test convert`

## 3. `convert/text.blood`: text and bytes

**Look for:** `"${...}"` in strings, slices such as `line[0..end]`, and `floor_char_boundary`. A `str` counts bytes, and an emoji has four. That is why a cut needs care.

**Exercise:** shorten layer names to 20 bytes, and test it with `"Café 日本 👋"`.

**Check:** `blood test convert`

## 4. `convert/layout.blood`: an algorithm

This is the heart of the converter. It makes a guess, calculates what Figma would do with it, and compares that with the browser.

**Look for:** tuples, closures such as `{ m => ... }`, and small functions that remove the difference between rows and columns. No function here has `needs`, so the compiler guarantees that they touch no files and no network.

**Exercise:** set `TOLERANCE` to `0.1`. Which tests fail, and why do real pages need 1 pixel?

**Check:** `blood test convert`

## 5. `wasm.blood`: a door to JavaScript

The plugin runs Blood as WebAssembly. JavaScript and WebAssembly share only numbers and bytes.

**Look for:** `@export`, and `[u8]` for a view of bytes that belong to somebody else. `mut out` may be changed, `input` may not. Every error becomes a number here, because an error of Blood cannot cross the border. The other side is `plugin/src/convert.ts`.

**Exercise:** return `-4` if the page has more than 5,000 layers, and add its text to `ERRORS` in `convert.ts`.

**Check:** `cd plugin && npm run build:converter && npm test`

## 6. `tools/update_expected.blood`: effects

**Look for:** `provide { std.sys.Host }`. This is the only file here that touches the disk, and it must say so. The converter has no `needs`, so it cannot.

**Exercise:** call `std.sys.Fs.read_text` in `convert/style.blood`, and read the error.

**Check:** `blood check`

## Then

`blood show NAME` prints any definition, for example `blood show w2f.convert.place`. Threads, services and ownership of running programs are not needed in this converter: see `blood guide concurrency`.
