// Runs inside the imported page and measures it. The sandbox lets nobody look in from outside, so the
// page itself sends the result to the plugin window. The result has the format of `format/capture.blood`.
(() => {
'use strict';
const LIMIT_MS = 10000;
const warnings = [], images = [], imageIds = new Map();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const send = (body) => parent.postMessage({ w2f: body }, '*');
const win = window, doc = document;

const px = (value) => parseFloat(value) || 0;
const seen = (rect) => rect.width > 0.01 && rect.height > 0.01;
const box = (r) => ({ x: r.x + win.scrollX, y: r.y + win.scrollY, w: r.width, h: r.height });
const sides = (cs, before, after = '') => ['Top', 'Right', 'Bottom', 'Left'].map((s) => cs[before + s + after]);

// ---- Images ------------------------------------------------------------------------------

async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

const MAX_SIDE = 4096; // Figma refuses larger pictures.

// Gives a PNG or JPEG that Figma can use. A good file stays as it is.
async function usablePicture(blob, w, h) {
  const picture = new Image();
  picture.src = URL.createObjectURL(blob);
  await picture.decode();
  const width = picture.naturalWidth || Math.ceil(w * 2), height = picture.naturalHeight || Math.ceil(h * 2);
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const good = blob.type === 'image/png' || blob.type === 'image/jpeg';
  if (good && scale === 1) return blob;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(width * scale));
  canvas.height = Math.max(1, Math.floor(height * scale));
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.92));
}

async function readPicture(url) {
  const local = /^data:([^;,]*)[^,]*?(;base64)?,(.*)$/s.exec(url);
  if (local) {
    const bytes = local[2] ? atob(local[3]) : unescape(local[3]);
    return new Blob([Uint8Array.from(bytes, (c) => c.charCodeAt(0))], { type: local[1] });
  }
  const answer = await fetch(url, { signal: AbortSignal.timeout(3000) });
  if (!answer.ok) throw new Error(answer.status);
  return answer.blob();
}

async function addImage(url, rect) {
  if (!url || url === 'data:,') return ''; // A missing local file already has its own warning.
  if (imageIds.has(url)) return imageIds.get(url);
  let id = '';
  send('busy'); // Many large pictures need time.
  try {
    const blob = await usablePicture(await readPicture(url), rect.width, rect.height);
    id = 'image-' + (images.length + 1);
    images.push({ id, mime: blob.type, base64: await toBase64(blob) });
  } catch {
    warnings.push('image could not be read: ' + url.slice(0, 120));
  }
  imageIds.set(url, id);
  return id;
}

// ---- Styles ------------------------------------------------------------------------------

// The converter knows only rgb(). The browser itself turns every other colour into it.
const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
function toRgb(color) {
  dot.clearRect(0, 0, 1, 1);
  dot.fillStyle = color;
  dot.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = dot.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a / 2.55) / 100})`;
}
const plain = (css) => css
  .replace(/\b(?:oklch|oklab|lch|lab|hsla?|hwb|color)\([^()]*\)/g, toRgb)
  .replace(/\(in [a-z0-9-]+(?: [a-z]+ hue)?, /g, '(')
  .replace(/ in [a-z0-9-]+(?: [a-z]+ hue)?(?=,)/g, '');

// The colours that the page gives a name, such as `--brand`. Names of Tailwind's own machinery say nothing.
function namedColors() {
  const colors = [], all = doc.documentElement.computedStyleMap ? doc.documentElement.computedStyleMap() : [];
  for (const [name, values] of all) {
    const value = String(values[0]).trim();
    if (!name.startsWith('--') || name.startsWith('--tw-') || !CSS.supports('color', value)) continue;
    if (/^(inherit|initial|unset|revert|revert-layer|currentcolor|transparent)$/i.test(value)) continue;
    colors.push({ name, value: toRgb(value) });
  }
  return colors;
}

// `background-clip: text` paints the background only inside the letters.
const clipsToText = (cs) => (cs.backgroundClip || cs.webkitBackgroundClip) === 'text';

function boxCss(cs) {
  const unsupported = [], clipped = clipsToText(cs);
  const note = (name, plain) => { if (cs[name] && cs[name] !== plain) unsupported.push(name + ': ' + cs[name].slice(0, 80)); };
  note('filter', 'none'); note('backdropFilter', 'none'); // A move without a turn or a scale is already in the measured position.
  if (!/^matrix\(1, 0, 0, 1,/.test(cs.transform)) note('transform', 'none');
  note('mixBlendMode', 'normal'); note('clipPath', 'none'); note('maskImage', 'none');
  return {
    display: cs.display, position: cs.position, flex_direction: cs.flexDirection, flex_wrap: cs.flexWrap,
    flex_grow: cs.flexGrow, justify_content: cs.justifyContent, align_items: cs.alignItems,
    row_gap: cs.rowGap, column_gap: cs.columnGap, padding: sides(cs, 'padding'),
    background_color: clipped ? 'transparent' : plain(cs.backgroundColor),
    background_image: clipped ? 'none' : plain(cs.backgroundImage), z_index: cs.zIndex,
    border_width: sides(cs, 'border', 'Width'), border_color: sides(cs, 'border', 'Color').map(plain),
    border_style: sides(cs, 'border', 'Style'),
    radius: [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius],
    box_shadow: plain(cs.boxShadow), opacity: cs.opacity, overflow: cs.overflow, object_fit: cs.objectFit,
    text_align: cs.textAlign, unsupported,
  };
}

// The gradient that fills this text. It can come from an element around the text.
function letterGradient(element) {
  for (let e = element; e && e !== doc.documentElement; e = e.parentElement) {
    const cs = win.getComputedStyle(e);
    if (clipsToText(cs)) return plain(cs.backgroundImage).replace(/^none$/, '');
  }
  return '';
}

function textCss(cs, decoration, gradient = '') {
  return {
    family: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight, style: cs.fontStyle,
    line_height: cs.lineHeight, letter_spacing: cs.letterSpacing, color: plain(cs.webkitTextFillColor || cs.color), decoration, gradient,
  };
}

// The browser does not say where a size comes from. Without the CSS size, does it change?
function sizeIsSet(element, side) {
  if (!element.style) return false;
  const before = element.getBoundingClientRect()[side];
  const old = element.style.getPropertyValue(side), rank = element.style.getPropertyPriority(side);
  element.style.setProperty(side, 'auto', 'important');
  const after = element.getBoundingClientRect()[side];
  element.style.removeProperty(side);
  if (old) element.style.setProperty(side, old, rank);
  return Math.abs(before - after) > 0.5;
}

// The address of a link that leaves the page. A link to a place on the same page starts with "#".
function linkOf(element) {
  const address = element.tagName === 'A' && !element.hasAttribute('download') ? (element.getAttribute('href') || '').trim() : '';
  return address.startsWith('#') ? '' : address;
}

// ---- Text --------------------------------------------------------------------------------

function changeCase(text, how) {
  if (how === 'uppercase') return text.toUpperCase();
  if (how === 'lowercase') return text.toLowerCase();
  if (how === 'capitalize') return text.replace(/(^|\s)(\S)/g, (all, gap, letter) => gap + letter.toUpperCase());
  return text;
}

function decorationOf(element, stop) {
  for (let e = element; e; e = e.parentElement) {
    const line = win.getComputedStyle(e).textDecorationLine;
    if (line && line !== 'none') return line;
    if (e === stop) break;
  }
  return 'none';
}

function textElement(parentCss, runs, rect, lines) {
  return {
    tag: '#text', name: '', rect, css: { text_align: parentCss.textAlign }, text: runs, line_count: lines,
  };
}

const bare = (cs) => cs.display === 'inline' && cs.position === 'static'
  && (clipsToText(cs) || (cs.backgroundImage === 'none' && /[,/] 0\)$|transparent/.test(cs.backgroundColor))) && sides(cs, 'padding').every((p) => !px(p))
  && sides(cs, 'border', 'Width').every((w) => !px(w));

// Text, or an inline element that only changes the style of text.
// With `loose`, a small box in the line counts too: its text matters more than its background.
function isPlainText(node, loose = false) {
  if (node.nodeType === 3) return true;
  if (node.nodeType !== 1 || !node.style) return false;
  if (node.tagName === 'BR') return true;
  if (/^(IMG|SVG|INPUT|SELECT|TEXTAREA|BUTTON|VIDEO|CANVAS|IFRAME)$/i.test(node.tagName)) return false;
  const cs = win.getComputedStyle(node);
  const fits = bare(cs) || (loose && /^inline(-block)?$/.test(cs.display) && cs.position === 'static');
  return fits && [...node.childNodes].every((n) => n.nodeType === 8 || isPlainText(n, loose));
}

// Text that wraps around small boxes, such as <code>, must stay one text. In pieces, the part after
// a box would start at the left edge and cover the first line.
function wrapsAroundBoxes(element) {
  const nodes = [...element.childNodes].filter((n) => n.nodeType !== 8);
  const boxes = nodes.filter((n) => !isPlainText(n) && isPlainText(n, true));
  if (!boxes.length || !nodes.some((n) => n.nodeType === 3 && n.data.trim())) return false;
  const range = doc.createRange();
  range.selectNodeContents(element);
  const middles = [...range.getClientRects()].filter((r) => r.width).map((r) => (r.top + r.bottom) / 2);
  if (Math.max(...middles) - Math.min(...middles) < px(win.getComputedStyle(element).fontSize) * 0.8) return false;
  for (const b of boxes) warnings.push(`the box around "${b.textContent.trim().slice(0, 30)}" is left out, because its text wraps`);
  return true;
}

function textGroup(nodes, parent) {
  const parentCss = win.getComputedStyle(parent), runs = [], rects = [];
  const visit = (node) => {
    if (node.nodeType === 1) {
      if (node.tagName === 'BR') { if (runs.length) runs[runs.length - 1].text += '\n'; return; }
      node.childNodes.forEach(visit);
      return;
    }
    if (node.nodeType !== 3) return;
    const owner = node.parentElement, cs = win.getComputedStyle(owner);
    if (cs.visibility === 'hidden') return;
    let text = node.data;
    if (/^pre/.test(cs.whiteSpace)) text = text.replace(/\r\n?/g, '\n');
    else text = text.replace(/[ \t\r\n\f]+/g, ' ');
    const last = runs.length ? runs[runs.length - 1].text : '\n';
    if (/[ \n]$/.test(last) && !/^pre/.test(cs.whiteSpace)) text = text.replace(/^ /, '');
    if (!text) return;
    const around = owner.closest('a[href]'), link = around && around !== parent && parent.contains(around) ? linkOf(around) : '';
    const run = { link, text: changeCase(text, cs.textTransform), css: textCss(cs, decorationOf(owner, parent), letterGradient(owner)) };
    const previous = runs[runs.length - 1];
    if (previous && previous.link === link && JSON.stringify(previous.css) === JSON.stringify(run.css)) previous.text += run.text;
    else runs.push(run);
    const range = doc.createRange();
    // Spaces at the ends are not letters. Their width must not count.
    const first = node.data.search(/\S/), stop = node.data.search(/\s*$/);
    if (first < 0) return;
    range.setStart(node, first);
    range.setEnd(node, stop);
    // A line of text is as high as its line height, not only as high as its letters.
    const height = px(cs.lineHeight);
    for (const r of range.getClientRects()) {
      if (!r.width) continue;
      const extra = height ? (height - r.height) / 2 : 0;
      rects.push({ left: r.left, right: r.right, top: r.top - extra, bottom: r.bottom + extra });
    }
  };
  nodes.forEach(visit);
  if (runs.length) runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/[ \n]+$/, '');
  const used = runs.filter((run) => run.text);
  if (!used.length || !rects.length) return null;
  const lines = [];
  for (const r of rects) {
    const middle = (r.top + r.bottom) / 2;
    const line = lines.find((l) => middle > l.top && middle < l.bottom);
    if (line) { line.top = Math.min(line.top, r.top); line.bottom = Math.max(line.bottom, r.bottom); }
    else lines.push({ top: r.top, bottom: r.bottom });
  }
  let left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
  const top = Math.min(...rects.map((r) => r.top)), bottom = Math.max(...rects.map((r) => r.bottom));
  if (lines.length > 1) {
    // Text wraps at the width of its block, not at the end of its longest line.
    const outer = parent.getBoundingClientRect();
    left = Math.min(left, outer.left + px(parentCss.borderLeftWidth) + px(parentCss.paddingLeft));
    right = Math.max(right, outer.right - px(parentCss.borderRightWidth) - px(parentCss.paddingRight));
  }
  return textElement(parentCss, used, box({ x: left, y: top, width: right - left, height: bottom - top }), lines.length);
}

const pen = document.createElement('canvas').getContext('2d');
function lineWidth(text, cs) {
  pen.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return pen.measureText(text).width + px(cs.letterSpacing) * text.length;
}

// The text of a form field is not a node of the page, so its place is calculated.
function fieldText(element, cs) {
  let text = '', style = cs;
  if (element.tagName === 'SELECT') text = element.selectedOptions[0] ? element.selectedOptions[0].text : '';
  else if (element.value) text = element.type === 'password' ? '•'.repeat(element.value.length) : element.value;
  else { text = element.placeholder || ''; style = win.getComputedStyle(element, '::placeholder'); }
  if (!text) return null;
  const outer = element.getBoundingClientRect();
  const left = outer.left + px(cs.borderLeftWidth) + px(cs.paddingLeft) + (element.tagName === 'SELECT' ? 4 : 0);
  const right = outer.right - px(cs.borderRightWidth) - px(cs.paddingRight);
  const height = px(cs.lineHeight) || Math.round(px(cs.fontSize) * 1.2);
  const width = Math.min(lineWidth(text, cs), right - left);
  const x = /^(button|submit|reset)$/.test(element.type) ? (left + right - width) / 2 : left;
  const y = element.tagName === 'TEXTAREA' ? outer.top + px(cs.borderTopWidth) + px(cs.paddingTop) : (outer.top + outer.bottom - height) / 2;
  const css = { ...textCss(cs, 'none'), color: plain(style.color) };
  return textElement(cs, [{ text, css }], box({ x, y, width, height }), 1);
}

function listMarker(item, cs) {
  if (cs.display !== 'list-item' || cs.listStyleType === 'none' || cs.listStylePosition === 'inside') return null;
  const signs = { disc: '•', circle: '◦', square: '▪' };
  let text = signs[cs.listStyleType];
  if (!text) {
    const items = [...item.parentElement.children].filter((e) => e.tagName === 'LI');
    text = (item.parentElement.start || 1) + items.indexOf(item) + '.';
    if (cs.listStyleType !== 'decimal') warnings.push('list style shown as numbers: ' + cs.listStyleType);
  }
  const outer = item.getBoundingClientRect(), width = lineWidth(text, cs);
  const height = px(cs.lineHeight) || Math.round(px(cs.fontSize) * 1.2);
  const marker = textElement(cs, [{ text, css: textCss(cs, 'none') }], box({ x: outer.left - width - px(cs.fontSize) / 2, y: outer.top, width, height }), 1);
  marker.css.position = 'absolute'; // It is outside the item and does not push the text.
  return marker;
}

// ---- Page --------------------------------------------------------------------------------

const stands = []; // The elements that take the place of ::before and ::after: { copy, element, which }.

// Gives the copy the text and the style that the browser has now for ::before or ::after.
function dress({ copy, element, which }) {
  const cs = win.getComputedStyle(element, '::' + which);
  const match = /^"((?:[^"\\]|\\.)*)"$/.exec(cs.content);
  if (!match || cs.display === 'none') return false;
  const auto = cs.display === 'inline';
  for (const name of cs) {
    if (auto && /^(width|height|inline-size|block-size|perspective-origin|transform-origin)$/.test(name)) continue;
    copy.style.setProperty(name, cs.getPropertyValue(name));
  }
  copy.textContent = match[1].replace(/\\(.)/g, '$1');
  return true;
}

// Shows the copies in a button as they are under the mouse. Returns what brings the old ones back.
function dressForHover(button) {
  const inside = stands.filter(({ element }) => button.contains(element));
  const before = inside.map(({ copy }) => [copy, copy.getAttribute('style'), copy.textContent]);
  // The real ones have a size only while they are there, and the copies are not.
  for (const { copy, element, which } of inside) {
    copy.setAttribute('style', 'display:none');
    element.removeAttribute('data-w2f-' + which);
  }
  const shown = inside.map((stand) => {
    const fresh = { ...stand, copy: doc.createElement('span') };
    return dress(fresh) ? fresh.copy : null;
  });
  inside.forEach(({ copy, element, which }, i) => {
    element.setAttribute('data-w2f-' + which, '');
    if (!shown[i]) return;
    copy.setAttribute('style', shown[i].getAttribute('style'));
    copy.textContent = shown[i].textContent;
  });
  return () => { for (const [copy, style, text] of before) { copy.setAttribute('style', style); copy.textContent = text; } };
}

// Text from ::before and ::after cannot be measured, so a real element takes its place.
function replacePseudo() {
  const rule = doc.createElement('style');
  rule.textContent = 'html{scrollbar-width:none!important}'
    + '[data-w2f-before]::before,[data-w2f-after]::after{content:none!important;display:none!important}';
  doc.documentElement.append(rule);
  for (const element of [...doc.body.querySelectorAll('*')]) {
    if (!element.style || /^(svg|input|select|textarea|br|img)$/i.test(element.tagName) || element.closest('svg')) continue;
    for (const which of ['before', 'after']) {
      const copy = doc.createElement('span'), stand = { copy, element, which };
      if (!dress(stand)) continue;
      stands.push(stand);
      copy.dataset.name = which;
      element.setAttribute('data-w2f-' + which, '');
      if (which === 'before') element.prepend(copy); else element.append(copy);
    }
  }
}

function svgText(element, rect) {
  const copy = element.cloneNode(true);
  const from = [element, ...element.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((source, i) => {
    const cs = win.getComputedStyle(source);
    for (const name of ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-opacity', 'stroke-opacity', 'opacity']) {
      to[i].setAttribute(name, plain(cs.getPropertyValue(name)));
    }
    to[i].removeAttribute('class'); to[i].removeAttribute('style');
  });
  copy.querySelectorAll('script, foreignObject').forEach((e) => e.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', rect.width); copy.setAttribute('height', rect.height);
  return copy.outerHTML;
}

// ---- Hover -------------------------------------------------------------------------------

let withHover = window.__w2fHover === true;

// No script can move the real mouse. So every `:hover` rule gets a marker instead, which has the same
// weight in CSS. In a name such as `.hover\:bg-red:hover`, only the last one is the real `:hover`.
function markHoverRules() {
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.selectorText && rule.selectorText.includes(':hover')) {
        rule.selectorText = rule.selectorText.replace(/(?<!\\):hover(?![\w-])/g, '[data-w2f-hover]');
      }
      if (rule.cssRules) visit(rule.cssRules);
    }
  };
  for (const sheet of [...doc.styleSheets, ...doc.adoptedStyleSheets]) {
    try { visit(sheet.cssRules); } catch { /* A style from another website, which nobody may read. */ }
  }
  // A marked button must have its last look at once.
  const rule = doc.createElement('style');
  rule.textContent = '*,*::before,*::after{transition:none!important}';
  doc.documentElement.append(rule);
}

function isButton(element, captured) {
  if (captured.tag === 'button') return true;
  if (captured.tag === 'input') return /^(button|submit|reset)$/.test(element.type);
  if (captured.tag !== 'a' || !element.hasAttribute('href')) return false;
  const { background_color: color, background_image: picture, box_shadow: shadow, border_width: widths, border_style: styles } = captured.css;
  const hasBox = !/[,/] 0\)$|transparent/.test(color) || picture !== 'none' || shadow !== 'none'
    || widths.some((w, i) => px(w) && styles[i] !== 'none');
  // A link with more than one line is a card.
  const texts = (e) => (e.tag === '#text' ? [e] : e.children.flatMap(texts)), all = texts(captured);
  return hasBox && all.length <= 1 && all.every((t) => t.line_count <= 1);
}

const MOVES = ['transform', 'translate', 'scale', 'rotate'];

// The look of a button under the mouse, or `null` if it stays the same.
async function hoverOf(element, captured) {
  const before = element.getAttribute('style'), cs = win.getComputedStyle(element);
  const normal = MOVES.map((name) => cs[name]);
  element.setAttribute('data-w2f-hover', '');
  const left = MOVES.flatMap((name, i) => (cs[name] === normal[i] ? [] : [`${name}: ${cs[name].slice(0, 80)}`]));
  // A larger or moved button would give wrong sizes.
  MOVES.forEach((name, i) => element.style.setProperty(name, normal[i], 'important'));
  withHover = false;
  const undress = dressForHover(element);
  try {
    const look = await readElement(element);
    if (look) look.css.unsupported.push(...left);
    return look && JSON.stringify(look) !== JSON.stringify(captured) ? look : null;
  } finally {
    withHover = true;
    undress();
    element.removeAttribute('data-w2f-hover');
    if (before === null) element.removeAttribute('style'); else element.setAttribute('style', before);
  }
}

const nameOf = (e) => e.getAttribute('data-name') || e.getAttribute('aria-label') || e.id || e.classList[0] || '';

async function readElement(element) {
  const cs = win.getComputedStyle(element), rect = element.getBoundingClientRect(), tag = element.tagName.toLowerCase();
  if (cs.display === 'none' || /^(script|style|link|meta|template|noscript|head|title)$/.test(tag)) return null;
  const result = {
    tag, link: linkOf(element), name: nameOf(element), rect: box(rect), css: boxCss(cs), children: [],
    width_set: sizeIsSet(element, 'width'), height_set: sizeIsSet(element, 'height'),
  };
  if (tag === 'svg') result.svg = svgText(element, rect);
  else if (tag === 'img') result.image = await addImage(element.currentSrc || element.src, rect);
  else if (/^(video|canvas|iframe|object|embed)$/.test(tag)) warnings.push(`<${tag}> is shown as an empty box`);
  else if (/^(input|select|textarea)$/.test(tag)) {
    if (element.type === 'hidden') return null;
    if (element.type === 'checkbox' || element.type === 'radio') {
      result.control = element.type; result.checked = element.checked;
    } else {
      if (tag === 'select') result.control = 'select';
      const text = fieldText(element, cs);
      if (text) result.children.push(text);
    }
  } else {
    const marker = listMarker(element, cs);
    if (marker) result.children.push(marker);
    const loose = wrapsAroundBoxes(element);
    let group = [];
    const flush = () => {
      const text = group.length ? textGroup(group, element) : null;
      if (text) result.children.push(text);
      group = [];
    };
    for (const node of [...element.childNodes]) {
      if (node.nodeType === 8) continue;
      if (isPlainText(node, loose)) { group.push(node); continue; }
      flush();
      const child = node.nodeType === 1 ? await readElement(node) : null;
      if (child) result.children.push(child);
    }
    flush();
  }
  const background = /url\("([^"]+)"\)/.exec(cs.backgroundImage);
  if (background && !result.image) result.image = await addImage(background[1], rect);
  const shown = seen(rect) && cs.visibility !== 'hidden';
  if (!shown && !result.children.length) return null;
  if (withHover && shown && isButton(element, result)) {
    const look = await hoverOf(element, result);
    if (look) Object.assign(result, { hover: [look], source: [tag, ...element.classList].join(' ') });
  }
  return result;
}

// Waits until the browser has drawn the page again. Observers in the page run only then.
const drawn = (view) => Promise.race([
  new Promise((done) => view.requestAnimationFrame(() => view.requestAnimationFrame(() => setTimeout(done, 10)))), wait(300),
]);

// Shows what a person sees after reading the page: many pages fade parts in while you scroll.
async function playAnimations(page) {
  const view = window, end = Math.min(page.documentElement.scrollHeight, 30000);
  for (let y = 0; y < end; y += 600) {
    view.scrollTo({ top: y, behavior: 'instant' });
    await drawn(view);
  }
  view.scrollTo({ top: 0, behavior: 'instant' });
  await drawn(view);
  // A transition can start another one, so this looks twice.
  for (let round = 0; round < 2; round += 1) {
    for (const animation of page.getAnimations()) {
      const timing = animation.effect && animation.effect.getComputedTiming();
      try {
        if (timing && Number.isFinite(timing.endTime)) animation.finish();
        else { animation.pause(); animation.currentTime = 0; }
      } catch { /* An animation without a duration cannot finish. */ }
    }
    await drawn(view);
  }
}

async function settle() {
  const page = document;
  page.querySelectorAll('img[loading=lazy]').forEach((i) => { i.loading = 'eager'; });
  while (document.readyState !== 'complete') await wait(20);
  await page.fonts.ready;
  await Promise.all([...page.images].map((i) => i.decode().catch(() => {})));
  // Redirects by script often run just after the page loads.
  await wait(100);
  await playAnimations(page);
}

(async () => {
  // The copy for the 3D view only has to look the same.
  if (window.name === 'copy') return void await settle();
  const timedOut = await Promise.race([settle().then(() => false), wait(LIMIT_MS).then(() => true)]);
  win.scrollTo(0, 0);
  if (withHover) markHoverRules();
  replacePseudo();
  const root = await readElement(doc.documentElement);
  if (!root) return send('error: the page is empty');
  const height = Math.max(doc.documentElement.scrollHeight, 1), width = doc.documentElement.clientWidth;
  root.rect = { x: 0, y: 0, w: width, h: height };
  root.name = doc.title;
  // CSS paints the background of <body> on the whole page.
  const body = root.children.find((c) => c.tag === 'body');
  if (body && /, 0\)$|transparent/.test(root.css.background_color) && root.css.background_image === 'none') {
    root.css.background_color = body.css.background_color; root.css.background_image = body.css.background_image;
    body.css.background_color = 'transparent'; body.css.background_image = 'none';
  }
  for (const error of [...(window.__pageErrors || [])].slice(0, 5)) warnings.push('a script of the page stopped: ' + error.slice(0, 160));
  if (timedOut) warnings.push('the page did not finish loading in 10 seconds');
  await send(JSON.stringify({
    version: 1, title: doc.title, viewport_width: width, page_height: height, timed_out: timedOut, root, images, warnings, colors: namedColors(),
  }));
})().catch((error) => send('error: ' + error));
})();
