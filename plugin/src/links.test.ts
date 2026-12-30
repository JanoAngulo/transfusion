import assert from "node:assert/strict";
import { test } from "node:test";
import { node, span } from "./fake.ts";
import { linkPages, pageOf } from "./links.ts";

const paths = ["index.html", "Menu.html", "shop/index.html", "shop/bread.html", "img/a.png"];

test("a link finds its page in the folder", () => {
  const from = (address: string, page = "index.html", folder = "") => pageOf(address, page, folder, paths);
  assert.equal(from("menu.html#prices"), "Menu.html");
  assert.equal(from("/menu"), "Menu.html");
  assert.equal(from("shop/"), "shop/index.html");
  assert.equal(from("bread.html", "shop/index.html", "shop"), "shop/bread.html");
  assert.equal(from("/", "shop/index.html", "shop"), "index.html");
  assert.equal(from("../", "shop/index.html", "shop"), "index.html");
  assert.equal(from("about.html"), "about.html"); // It is not there, and a note says so.
  for (const none of ["index.html", "./", "/#top", "?page=2", "#menu", "https://a.com/menu.html", "mailto:a@b.c", "tel:1", "javascript:void(0)", "img/a.png", "price.pdf"]) assert.equal(from(none), null, none);
});

test("layers get their page, and a link in a sentence gives a note", () => {
  const button = node({ link: "menu.html" }), site = node({ link: "https://a.com" });
  const whole = node({ kind: "text", link: "shop/", text: [span("Shop", { link: "shop/" })] });
  const part = node({ kind: "text", text: [span("See "), span("the menu ", { link: "menu.html" }), span("or us", { link: "https://a.com" })] });
  const root = node({ children: [node({ children: [button, site] }), whole, part] });
  assert.deepEqual(linkPages(root, "index.html", "", paths), ["link in a sentence: “the menu” to Menu.html"]);
  assert.deepEqual([button, site, whole, part].map((n) => n.link), ["Menu.html", "", "shop/index.html", ""]);
  // With <base href="https://...">, every link leads to that website.
  const away = node({ children: [node({ link: "menu.html" })] });
  assert.deepEqual(linkPages(away, "index.html", null, paths), []);
  assert.equal(away.children[0].link, "");
});
