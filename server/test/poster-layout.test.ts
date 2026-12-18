import assert from "node:assert/strict";
import { test } from "node:test";
import { PosterCompositionError } from "../src/integrations/poster-composition";
import {
  escapeSvgText,
  fitSingleLine,
  fitTextToBox,
  resolvePosterLayout,
  resolvePosterPalette,
} from "../src/services/poster-layout";

function measureByGrapheme(text: string, fontSize: number): number {
  return Array.from(new Intl.Segmenter("ne", { granularity: "grapheme" }).segment(text)).length *
    fontSize *
    0.55;
}

test("poster layouts resolve deterministically for square and portrait formats", () => {
  const square = resolvePosterLayout("square", "editorial");
  const portrait = resolvePosterLayout("portrait", "bold");
  assert.deepEqual(square.dimensions, { width: 1080, height: 1080 });
  assert.deepEqual(portrait.dimensions, { width: 1080, height: 1350 });
  assert.equal(square.id, "square-editorial-v1");
  assert.equal(resolvePosterLayout("square", "auto", "vibrant and dynamic").id, "square-bold-v1");
  assert.equal(portrait.id, "portrait-bold-v1");
});

test("English and Nepali copy wraps within fixed line and width limits", () => {
  const layout = resolvePosterLayout("square");
  const english = fitTextToBox(
    "Practical ideas for growing your neighborhood business",
    layout.title,
    measureByGrapheme,
  );
  const nepali = fitTextToBox(
    "काठमाडौँका व्यवसायका लागि उपयोगी विचारहरू",
    layout.title,
    measureByGrapheme,
  );

  assert.ok(english);
  assert.ok(nepali);
  assert.ok(english.lines.length > 1 && english.lines.length <= layout.title.maxLines);
  assert.ok(nepali.lines.length > 1 && nepali.lines.length <= layout.title.maxLines);
  assert.ok(english.lines.every((line) => measureByGrapheme(line, english.fontSize) <= layout.title.width));
  assert.ok(nepali.lines.every((line) => measureByGrapheme(line, nepali.fontSize) <= layout.title.width));
});

test("long Devanagari words split only at Unicode grapheme boundaries", () => {
  const word = "काठमाडौँ".repeat(3);
  const fitted = fitTextToBox(
    word,
    { ...resolvePosterLayout("square").title, width: 280, maxLines: 3 },
    measureByGrapheme,
  );
  assert.ok(fitted);
  assert.equal(fitted.lines.join(""), word);
  assert.ok(fitted.lines.every((line) => measureByGrapheme(line, fitted.fontSize) <= 280));
});

test("unfit copy is rejected instead of clipped", () => {
  const layout = resolvePosterLayout("square");
  assert.throws(
    () => fitTextToBox("अ".repeat(300), layout.title, measureByGrapheme),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "copy_overflow",
  );
  assert.throws(
    () => fitSingleLine("A CTA that cannot fit", 20, 24, 20, 600, measureByGrapheme),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "copy_overflow",
  );
});

test("palette fallbacks are deterministic and malformed colors are rejected", () => {
  assert.deepEqual(resolvePosterPalette([]), {
    primary: "#1b2a41",
    accent: "#4f46e5",
    accentForeground: "#ffffff",
  });
  assert.throws(
    () => resolvePosterPalette(["url(javascript:alert(1))"]),
    (error: unknown) =>
      error instanceof PosterCompositionError && error.kind === "invalid_request",
  );
});

test("SVG text is escaped as XML text", () => {
  assert.equal(
    escapeSvgText(`<image href="file:///private">& 'text'`),
    "&lt;image href=&quot;file:///private&quot;&gt;&amp; &apos;text&apos;",
  );
});
