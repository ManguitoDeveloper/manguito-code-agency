import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHtml } from "../../payload/core/lib/report/check.mjs";
import { filledTemplate, page, PNG_URI, roundsPage } from "./helpers.mjs";

const templatePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "payload",
  "core",
  "templates",
  "report.html",
);

const rules = (html) => checkHtml(html).map((problem) => problem.rule);

const diagram = (n) =>
  `<svg viewBox="0 0 10 10"><defs><marker id="d${n}-arrow"><path d="M0 0"/></marker></defs><path d="M0 0L5 5" marker-end="url(#d${n}-arrow)" style="fill:url(#d${n}-arrow)"/><use href="#d${n}-arrow"/></svg>`;

test("the filled template passes", () => {
  assert.deepEqual(
    checkHtml(filledTemplate(readFileSync(templatePath, "utf8"))),
    [],
  );
});

test("the template ships no script and loads nothing", () => {
  const template = readFileSync(templatePath, "utf8");
  assert.doesNotMatch(template, /<script|<link|@import|https?:/i);
});

const passes = [
  ["two embedded diagrams", page({ body: `${diagram("01")}${diagram("02")}` })],
  [
    "a rounds page with embedded pairs and a split page link",
    roundsPage({ uris: [PNG_URI, PNG_URI] }),
  ],
  ["an https link", page({ body: '<a href="https://example.com/x">x</a>' })],
  ["a same-folder page link", page({ body: '<a href="brief.html#x">x</a>' })],
  [
    "a subfolder page link",
    page({ body: '<a href="parts/01-flow.html">x</a>' }),
  ],
  ["a dot-slash page link", page({ body: '<a href="./brief.html">x</a>' })],
  ["a fragment link", page({ body: '<a href="#s1" id="s1">x</a>' })],
  [
    "a data image",
    page({ body: '<img alt="" src="data:image/png;base64,iVBORw0KGgo=">' }),
  ],
  ["escaped text", page({ body: "<p>&lt;script&gt; a &amp; b, 1 < 2</p>" })],
  [
    "a style block with fragment urls and data images",
    page({
      head: "<style>.a{fill:url(#g)}.b{background:url(data:image/png;base64,AA)}</style>",
    }),
  ],
  [
    "a table",
    page({ body: "<table><tr><th>a</th><td>b</td></tr></table><hr><br>" }),
  ],
];

test("clean pages pass", async (t) => {
  for (const [name, html] of passes) {
    await t.test(name, () => assert.deepEqual(checkHtml(html), []));
  }
});

const scripts = [
  ["inline script", "<script>alert(1)</script>"],
  ["script with src", '<script src="x.js"></script>'],
  ["upper case script", "<SCRIPT>alert(1)</SCRIPT>"],
  ["mixed case script", "<ScRiPt>alert(1)</ScRiPt>"],
  ["newline inside the tag", "<script\n>alert(1)</script>"],
  ["tab inside the tag", "<script\t>alert(1)</script>"],
  ["slash after the name", "<script/x>alert(1)</script>"],
  ["script inside svg", "<svg><script>alert(1)</script></svg>"],
  [
    "script inside foreignObject",
    "<svg><foreignObject><script>alert(1)</script></foreignObject></svg>",
  ],
];

test("every way to write a script is refused", async (t) => {
  for (const [name, body] of scripts) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("script"));
    });
  }
});

const handlers = [
  ["onclick", '<p onclick="x()">a</p>'],
  ["upper case ONERROR", '<img src="data:image/png;base64,AA" ONERROR=x>'],
  ["spaces around the equals sign", '<p onmouseover = "x()">a</p>'],
  ["slash before the name", "<p/onclick=x>a</p>"],
  ["svg onload", "<svg onload=x></svg>"],
  ["svg slash onload", "<svg/onload=x></svg>"],
  ["unquoted value", "<p onfocus=x>a</p>"],
];

test("event handler attributes are refused", async (t) => {
  for (const [name, body] of handlers) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("event-handler"));
    });
  }
});

const scriptUrls = [
  ["plain", '<a href="javascript:alert(1)">x</a>'],
  ["mixed case", '<a href="JaVaScRiPt:alert(1)">x</a>'],
  ["leading space", '<a href=" javascript:alert(1)">x</a>'],
  ["numeric reference", '<a href="&#106;avascript:alert(1)">x</a>'],
  ["hex reference", '<a href="&#x6A;avascript:alert(1)">x</a>'],
  ["reference without a semicolon", '<a href="&#106avascript:alert(1)">x</a>'],
  ["literal tab", '<a href="java\tscript:alert(1)">x</a>'],
  ["literal newline", '<a href="java\nscript:alert(1)">x</a>'],
  ["named tab", '<a href="java&Tab;script:alert(1)">x</a>'],
  ["named newline", '<a href="java&NewLine;script:alert(1)">x</a>'],
  ["named colon", '<a href="javascript&colon;alert(1)">x</a>'],
  ["unquoted value", "<a href=javascript:alert(1)>x</a>"],
  ["spaces as references", '<a href="&#x20;&#x6a;avascript:alert(1)">x</a>'],
  ["vbscript", '<a href="vbscript:x">x</a>'],
  ["on a non link attribute", '<p data-x="javascript:alert(1)">x</p>'],
  [
    "on xlink:href",
    '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
  ],
];

test("script URLs are refused however they are written", async (t) => {
  for (const [name, body] of scriptUrls) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("script-url"));
    });
  }
});

const resources = [
  ["img with https", '<img src="https://example.com/a.png">'],
  ["img protocol relative", '<img src="//example.com/a.png">'],
  ["img relative", '<img src="a.png">'],
  [
    "a rounds pair pointing at a capture file",
    '<div class="pairs"><figure><img alt="Home before" src="rounds/1/home-before.webp"></figure></div>',
  ],
  [
    "a rounds pair with an svg data image",
    '<div class="pairs"><figure><img alt="Home before" src="data:image/svg+xml;base64,AA"></figure></div>',
  ],
  ["img with a data html url", '<img src="data:text/html;base64,AA">'],
  [
    "srcset list",
    '<img src="data:image/png;base64,AA" srcset="a.png 1x, b.png 2x">',
  ],
  [
    "use with an external href",
    '<svg><use href="https://example.com/s.svg#a"/></svg>',
  ],
  ["use with a relative xlink:href", '<svg><use xlink:href="s.svg#a"/></svg>'],
  [
    "use with a data href",
    '<svg><use href="data:image/svg+xml;base64,AA#a"/></svg>',
  ],
  [
    "image with an external href",
    '<svg><image href="https://example.com/a.png"/></svg>',
  ],
  [
    "image with an external xlink:href",
    '<svg><image xlink:href="//example.com/a.png"/></svg>',
  ],
  ["body background", '<p background="x.png">a</p>'],
  ["link ping", '<a href="#x" ping="https://example.com/p">a</a>'],
  ["image with a data html url", '<svg><image href="data:text/html,x"/></svg>'],
  ["entity encoded external url", '<img src="&#104;ttps://example.com/a.png">'],
  ["an unresolved embed placeholder", '<img alt="a" src="embed:shots/a.png">'],
];

test("anything that loads from outside the file is refused", async (t) => {
  for (const [name, body] of resources) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("external-resource"));
    });
  }
});

const linkSchemes = [
  ["data html link", '<a href="data:text/html,x">x</a>'],
  ["file link", '<a href="file:///etc/passwd">x</a>'],
  ["ftp link", '<a href="ftp://example.com">x</a>'],
  ["blob link", '<a href="blob:https://example.com/x">x</a>'],
];

test("links keep to web addresses and relative paths", async (t) => {
  for (const [name, body] of linkSchemes) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("link-scheme"));
    });
  }
});

const linkPaths = [
  ["an svg file", '<a href="evil.svg">x</a>'],
  ["a markdown file", '<a href="notes.md">x</a>'],
  ["a parent segment", '<a href="../../../../repo/notes.html">x</a>'],
  ["a parent segment mid path", '<a href="parts/../brief.html">x</a>'],
  ["a dots-only segment", '<a href=".../brief.html">x</a>'],
  ["a rooted path", '<a href="/etc/brief.html">x</a>'],
  ["a query string", '<a href="brief.html?x=1">x</a>'],
  ["an empty link", '<a href="">x</a>'],
  ["a space in the path", '<a href="my brief.html">x</a>'],
  ["a percent escape", '<a href="%2e%2e/brief.html">x</a>'],
  ["an upper case extension", '<a href="brief.HTML">x</a>'],
  ["a page link on xlink:href", '<svg><a xlink:href="evil.svg">x</a></svg>'],
];

test("scheme-less links keep to fragments and plain page paths", async (t) => {
  for (const [name, body] of linkPaths) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("link-path"));
    });
  }
});

const disguisedLinks = [
  ["a space in the scheme", '<a href="ht tp://x/../../tmp/evil.svg">x</a>'],
  ["a space entity", '<a href="ht&#32;tp://x/../../tmp/evil.svg">x</a>'],
  ["a soft hyphen", '<a href="ht&#xad;tp://x/../../tmp/evil.svg">x</a>'],
  ["a zero width space", '<a href="ht&#x200b;tp://x/../../tmp/evil.svg">x</a>'],
  ["a control character", '<a href="ht&#1;tp://x/../../tmp/evil.svg">x</a>'],
  ["a raw next line", '<a href="ht\u0085tp://x/../../tmp/evil.svg">x</a>'],
  ["a leading byte order mark", '<a href="&#xfeff;http://x/a">x</a>'],
  ["a space in a web address", '<a href="https://example.com/a b">x</a>'],
];

test("links that only look like web addresses are refused", async (t) => {
  for (const [name, body] of disguisedLinks) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("link-path"));
    });
  }
});

const acceptedLinks = [
  ["an upper case web address", "HTTPS://EXAMPLE.COM/x"],
  ["a tab inside the scheme", "ht&#9;tps://example.com/x"],
  ["a leading control character", "&#1;brief.html"],
  ["a trailing space", "brief.html&#32;"],
];

test("links the browser reads as safe pass", async (t) => {
  for (const [name, href] of acceptedLinks) {
    await t.test(name, () => {
      assert.deepEqual(
        checkHtml(page({ body: `<a href="${href}">x</a>` })),
        [],
      );
    });
  }
});

const relativeLinks = [
  "brief.html",
  "./brief.html#a",
  "parts/01-flow.html",
  "a..b/c.html",
  "&#9;brief.html",
  "parts/&#10;one.html",
];

test("every passing relative link resolves inside the folder", async (t) => {
  for (const href of relativeLinks) {
    await t.test(href, () => {
      const html = page({ body: `<a href="${href}">x</a>` });
      assert.deepEqual(checkHtml(html), []);
      const decoded = href.replace(/&#(\d+);/g, (_, code) =>
        String.fromCharCode(Number(code)),
      );
      const url = new URL(decoded, "file:///r/t/index.html");
      assert.ok(url.pathname.startsWith("/r/t/"));
    });
  }
});

const networkPaths = [
  ["unc backslashes", '<a href="\\\\host\\share">x</a>'],
  ["two slashes", '<a href="//host/x">x</a>'],
  ["slash then backslash", '<a href="/\\host">x</a>'],
  ["backslash then slash", '<a href="\\/host">x</a>'],
  ["a lone backslash", '<a href="dir\\file.md">x</a>'],
  ["a leading backslash", '<a href="\\file.md">x</a>'],
  ["backslash entities", '<a href="&bsol;&bsol;host&bsol;share">x</a>'],
  ["numeric backslashes", '<a href="&#x5c;&#92;host">x</a>'],
  ["slash entities", '<a href="&sol;&sol;host/x">x</a>'],
  ["mixed entities", '<a href="&#47;&bsol;host">x</a>'],
  ["a tab between the slashes", '<a href="/&Tab;/host">x</a>'],
  ["a leading space", '<a href=" //host/x">x</a>'],
];

test("links never start a network path", async (t) => {
  for (const [name, body] of networkPaths) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("link-network-path"));
    });
  }
});

const rasterOnly = [
  [
    "css svg data url",
    "<style>.a{background:url(data:image/svg+xml;base64,AA)}</style>",
  ],
  ["css html data url", "<style>.a{background:url(data:text/html,x)}</style>"],
  [
    "style attribute svg",
    '<p style="background:url(data:image/svg+xml,x)">x</p>',
  ],
  ["img svg", '<img alt="" src="data:image/svg+xml;base64,AA">'],
  [
    "svg image element",
    '<svg><image href="data:image/svg+xml;base64,AA"/></svg>',
  ],
  [
    "img with an image type that is not raster",
    '<img alt="" src="data:image/x-icon;base64,AA">',
  ],
];

test("data urls are raster images only", async (t) => {
  for (const [name, body] of rasterOnly) {
    await t.test(name, () => {
      const found = rules(page({ body }));
      assert.ok(
        found.includes("css-url") || found.includes("external-resource"),
        `${name}: ${found.join(",")}`,
      );
    });
  }
});

test("png jpeg gif and webp data urls pass in css and elements", async (t) => {
  for (const type of ["png", "jpeg", "gif", "webp"]) {
    await t.test(type, () => {
      const url = `data:image/${type};base64,AA`;
      const html = page({
        head: `<style>.a{background:url(${url})}</style>`,
        body: `<img alt="" src="${url}"><svg><image href="${url}"/></svg>`,
      });
      assert.deepEqual(checkHtml(html), []);
    });
  }
});

const elements = [
  ["link", '<link rel="stylesheet" href="https://fonts.googleapis.com/css">'],
  ["iframe", '<iframe src="https://example.com"></iframe>'],
  ["object", '<object data="x.swf"></object>'],
  ["embed", '<embed src="x.swf">'],
  ["base", '<base href="https://example.com/">'],
  ["form", '<form action="https://example.com"><input name="a"></form>'],
  ["button", "<button>x</button>"],
  ["textarea", "<textarea>x</textarea>"],
  ["foreignObject", "<svg><foreignObject><p>x</p></foreignObject></svg>"],
  [
    "animate",
    '<svg><a href="#x"><animate attributeName="href" values="javascript:x"/></a></svg>',
  ],
  [
    "set",
    '<svg><a href="#x"><set attributeName="href" to="javascript:x"/></a></svg>',
  ],
  ["math", "<math><mi>x</mi></math>"],
  ["template", "<template><p>x</p></template>"],
  ["noscript", "<noscript>x</noscript>"],
  ["video", '<video poster="https://example.com/p.png"></video>'],
  ["audio", '<audio src="x.mp3"></audio>'],
  [
    "feImage",
    '<svg><filter id="f"><feImage href="https://example.com/a.png"/></filter></svg>',
  ],
  ["applet", "<applet code=x></applet>"],
  ["frameset", "<frameset></frameset>"],
  ["unknown element", "<blink>x</blink>"],
];

test("elements outside the allowlist are refused", async (t) => {
  for (const [name, body] of elements) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes("element-not-allowed"));
    });
  }
});

const heads = [
  [
    "http-equiv refresh",
    '<meta http-equiv="refresh" content="0;url=https://example.com">',
  ],
  ["upper case http-equiv", '<meta HTTP-EQUIV="Refresh" content="0">'],
  ["http-equiv set-cookie", '<meta http-equiv="set-cookie" content="a=b">'],
];

test("meta http-equiv is refused", async (t) => {
  for (const [name, head] of heads) {
    await t.test(name, () => {
      assert.ok(rules(page({ head })).includes("http-equiv"));
    });
  }
});

const css = [
  [
    "@import url in a style block",
    "<style>@import url(https://example.com/a.css);</style>",
  ],
  ["@import string", '<style>@import "a.css";</style>'],
  ["upper case @IMPORT", '<style>@IMPORT "a.css";</style>'],
  ["escaped @import", '<style>@\\69mport "a.css";</style>'],
  [
    "remote url",
    "<style>.a{background:url(https://example.com/a.png)}</style>",
  ],
  [
    "quoted remote url",
    '<style>.a{background:url("https://example.com/a.png")}</style>',
  ],
  [
    "spaced single quoted url",
    "<style>.a{background:url( 'https://example.com/a.png' )}</style>",
  ],
  [
    "escaped url function",
    "<style>.a{background:u\\72l(https://example.com/a.png)}</style>",
  ],
  ["upper case URL", "<style>.a{background:URL(//example.com/a.png)}</style>"],
  ["relative url", "<style>.a{background:url(a.png)}</style>"],
  [
    "url after a comment",
    "<style>.a{background:url(/**/https://example.com/a.png)}</style>",
  ],
  [
    "font face url",
    "<style>@font-face{font-family:x;src:url(//example.com/f.woff)}</style>",
  ],
  [
    "image-set string",
    '<style>.a{background:image-set("https://example.com/a.png" 1x)}</style>',
  ],
  [
    "webkit image-set",
    '<style>.a{background:-webkit-image-set("a.png" 1x)}</style>',
  ],
  ["src function", '<style>.a{background:src("a.png")}</style>'],
  ["style attribute", '<p style="background:url(//example.com/a.png)">x</p>'],
  [
    "style attribute with an entity",
    '<p style="background:&#117;rl(//example.com/a.png)">x</p>',
  ],
  [
    "style attribute url without data image",
    '<p style="background:url(data:text/html,x)">x</p>',
  ],
  [
    "fill attribute",
    '<svg><rect fill="url(https://example.com/a.svg#f)"/></svg>',
  ],
  ["filter attribute", '<svg><rect filter="url(f.svg#f)"/></svg>'],
  [
    "style inside svg",
    "<svg><style>.a{fill:url(//example.com/a.svg#f)}</style></svg>",
  ],
  [
    "entity encoded url in svg style",
    "<svg><style>.a{fill:&#117;rl(//example.com/a.svg#f)}</style></svg>",
  ],
  [
    "escaped url in a style attribute",
    '<p style="background:\\75rl(//example.com/a.png)">x</p>',
  ],
  [
    "quote entities in a style attribute",
    '<p style="background:url(&quot;//example.com/a.png&quot;)">x</p>',
  ],
  ["expression", "<style>.a{width:expression(alert(1))}</style>"],
];

test("css that loads or runs something is refused", async (t) => {
  for (const [name, body] of css) {
    await t.test(name, () => {
      const found = rules(page({ body }));
      assert.ok(
        found.some((rule) => rule.startsWith("css-")),
        `${name}: ${found.join(",")}`,
      );
    });
  }
});

const structure = [
  ["a comment", "<!-- <script>x</script> -->", "markup-declaration"],
  [
    "a conditional comment",
    "<!--[if IE]><p>x</p><![endif]-->",
    "markup-declaration",
  ],
  ["a cdata section", "<svg><![CDATA[x]]></svg>", "markup-declaration"],
  ["a processing instruction", '<?xml version="1.0"?>', "markup-declaration"],
  ["a bogus end tag", "</ script>", "markup-declaration"],
  ["a second doctype", "<!doctype html>", "markup-declaration"],
  ["an unterminated tag", '<a href="x', "unterminated-tag"],
  ["an unterminated style", "<style>a{}", "unterminated-element"],
  ["a quoted attribute name", '<p "onclick"=x>a</p>', "attribute-name"],
  ["markup inside style", "<style>a{}<b></style>", "markup-in-text-element"],
  ["markup inside title", "<title><b>x</b></title>", "markup-in-text-element"],
  [
    "a style that hides a script",
    "<style>/* </style><script>x</script> */</style>",
    "script",
  ],
  ["a duplicate id", '<p id="a">1</p><p id="a">2</p>', "duplicate-id"],
  ["a control character", "<p>a\u0001b</p>", "control-character"],
  ["a null byte", "<p>a\u0000b</p>", "control-character"],
];

test("structure tricks are refused", async (t) => {
  for (const [name, body, rule] of structure) {
    await t.test(name, () => {
      assert.ok(rules(page({ body })).includes(rule));
    });
  }
});

const shells = [
  [
    "a missing doctype",
    '<html lang="en"><head><meta charset="utf-8"><title>T</title></head><body></body></html>',
    "doctype",
  ],
  [
    "text before the doctype",
    'x<!doctype html><html lang="en"><head><meta charset="utf-8"><title>T</title></head></html>',
    "doctype",
  ],
  ["a missing lang", page({ lang: "" }), "html-lang"],
  ["an empty lang", page({ lang: ' lang=" "' }), "html-lang"],
  [
    "a missing charset",
    page().replace('<meta charset="utf-8">', ""),
    "meta-charset",
  ],
  ["a wrong charset", page().replace("utf-8", "utf-7"), "meta-charset"],
  ["a missing title", page().replace("<title>Report</title>", ""), "title"],
  ["an empty title", page().replace("Report", " "), "title"],
];

test("the page shell is required", async (t) => {
  for (const [name, html, rule] of shells) {
    await t.test(name, () => {
      assert.ok(rules(html).includes(rule));
    });
  }
});

const charsetFirst = '<meta charset="utf-8">';

const charsetCases = [
  ["a second charset meta", page({ head: '<meta charset="utf-8">' })],
  [
    "a second charset meta with another value",
    page({ head: '<meta charset="utf-7">' }),
  ],
  [
    "the title before the charset",
    page().replace(
      `${charsetFirst}\n<title>Report</title>`,
      `<title>Report</title>\n${charsetFirst}`,
    ),
  ],
  [
    "a charset past the first 1024 bytes",
    page({ lang: ` lang="en" data-pad="${"a".repeat(1100)}"` }),
  ],
];

test("exactly one utf-8 charset meta opens the head within 1024 bytes", async (t) => {
  for (const [name, html] of charsetCases) {
    await t.test(name, () => {
      assert.ok(rules(html).includes("meta-charset"));
    });
  }
});

test("problems carry the line of the offending tag", () => {
  const found = checkHtml(
    page({ body: "<p>one</p>\n<p>two</p>\n<script>x</script>" }),
  );
  const script = found.find((problem) => problem.rule === "script");
  assert.equal(script.line, 11);
});

test("invalid utf-8 is refused", () => {
  const found = checkHtml(Buffer.from([0x3c, 0xff, 0xfe]));
  assert.deepEqual(
    found.map((problem) => problem.rule),
    ["encoding"],
  );
});
