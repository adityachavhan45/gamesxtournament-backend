/**
 * Allow-list cleaner for the rich-text descriptions written in the admin editor (Quill).
 * Only the tags/attributes the editor itself produces survive; everything else, scripts,
 * styles, event handlers, iframes, javascript: links, is dropped. Text outside tags is kept
 * as-is (Quill already escapes < and > in text as &lt; &gt;).
 */

const ALLOWED_TAGS = new Set(["p", "br", "strong", "b", "em", "i", "u", "s", "h1", "h2", "h3", "ol", "ul", "li", "blockquote", "a", "img", "span"]);
/** Elements whose content must go too, not just the tag. */
const DROP_WITH_CONTENT = /<(script|style|iframe|object|embed|noscript|template|svg|math)\b[\s\S]*?<\/\1\s*>/gi;

const CLASS_RE = /^(ql-align-(center|right|justify)|ql-indent-[1-8])$/;
const SAFE_HREF_RE = /^(https?:\/\/|mailto:)/i;
const SAFE_SRC_RE = /^(https?:\/\/|data:image\/(png|jpeg|jpg|webp);base64,)/i;

function escapeAttr(v) {
  return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function decodeEntities(v) {
  return v
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return attrs;
}

function cleanTag(tag, rawAttrs) {
  const a = parseAttrs(rawAttrs);
  const keep = [];
  if (a.class) {
    const classes = a.class.split(/\s+/).filter((c) => CLASS_RE.test(c));
    if (classes.length) keep.push(`class="${classes.join(" ")}"`);
  }
  if (tag === "li" && (a["data-list"] === "bullet" || a["data-list"] === "ordered")) keep.push(`data-list="${a["data-list"]}"`);
  if (tag === "a") {
    const href = a.href?.replace(/[\u0000- ]/g, "") ?? "";
    if (!SAFE_HREF_RE.test(href)) return ""; // unsafe link: keep the text, drop the href
    keep.push(`href="${escapeAttr(href)}"`, 'target="_blank"', 'rel="noopener noreferrer nofollow"');
  }
  if (tag === "img") {
    const src = a.src?.trim() ?? "";
    if (!SAFE_SRC_RE.test(src)) return "";
    keep.push(`src="${escapeAttr(src)}"`);
    if (a.alt) keep.push(`alt="${escapeAttr(a.alt.slice(0, 200))}"`);
  }
  return keep.length ? ` ${keep.join(" ")}` : "";
}

function sanitizeHtml(html) {
  if (typeof html !== "string" || !html) return "";
  let s = html.replace(/<!--[\s\S]*?-->/g, "").replace(DROP_WITH_CONTENT, "");
  // Every remaining "<...>" token is rebuilt from the allow-list or removed.
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|<[^>]*>?/g, (token, name, rest) => {
    if (!name) return "";
    const tag = name.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return "";
    if (token.startsWith("</")) return tag === "br" || tag === "img" ? "" : `</${tag}>`;
    const attrs = cleanTag(tag, rest || "");
    if (tag === "img" && attrs === "") return "";
    return `<${tag}${attrs}>`;
  });
  return normalizeSpaces(s).trim();
}

/**
 * Text pasted into Quill (from Word, Docs, ChatGPT…) often arrives with every space as &nbsp;.
 * That turns a whole paragraph into one unbreakable "word" which wraps mid-word on the site,
 * so non-breaking spaces in text (never inside tags) become normal spaces.
 */
function normalizeSpaces(html) {
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith("<") ? part : part.replace(/&nbsp;|&#160;|&#xa0;| /gi, " ")))
    .join("");
}

/** True when the description has no text and no images (Quill's empty value is "<p><br></p>"). */
function isEmptyHtml(html) {
  if (!html) return true;
  if (/<img\s/i.test(html)) return false;
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").trim() === "";
}

module.exports = { sanitizeHtml, isEmptyHtml, normalizeSpaces };
