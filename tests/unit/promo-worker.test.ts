import { describe, expect, it } from "vitest";
import {
  assText,
  buildAss,
  renderArgs,
  safeColor,
  textOn,
  type Scene,
} from "../../worker/ffmpeg";

const scenes: Scene[] = [
  { kind: "photo", heading: "कक्षा 9", caption: "₹1,200", durationMs: 7500 },
  { kind: "closing", heading: "Alpha", caption: "Call us", durationMs: 7500 },
];
const brand = {
  name: "Alpha School",
  primaryColor: "#0f766e",
  accentColor: "#f59e0b",
};

describe("promo worker text", () => {
  it("names the Hindi font for Hindi and the rupee sign, and drops command characters", () => {
    expect(assText("कक्षा 9 {\\b1}x", 100)).toBe(
      "{\\fnNoto Sans Devanagari\\fs130}कक्षा{\\fnNoto Sans\\fs100} 9 b1x",
    );
    expect(assText("₹5", 100)).toContain("Devanagari\\fs130}₹{");
  });
  it("shows the name when there is no logo, except on the closing card", () => {
    const names = (showName: boolean) =>
      buildAss(scenes, [true, false], brand, showName)
        .split("\n")
        .filter((l) => l.startsWith("Dialogue: 1"));
    expect(names(true)).toHaveLength(1);
    expect(names(false)).toHaveLength(0);
    expect(buildAss(scenes, [true, false], brand, true)).toContain(
      "0:00:07.50,0:00:15.00",
    );
  });
  it("only a plain colour reaches ffmpeg, and text on it can be read", () => {
    expect(safeColor("#0F766E", "#000000")).toBe("#0F766E");
    expect(safeColor("red:x=1", "#1e3a8a")).toBe("#1e3a8a");
    expect(textOn("#ffee00")).toBe("#000000");
    expect(textOn("#0f766e")).toBe("#ffffff");
  });
  it("draws one still per scene, joins Hindi letters, and stops at the storyboard's length", () => {
    const args = renderArgs({
      stills: ["a.png", "b.png"],
      scenes,
      hasPhoto: [true, false],
      brand,
      logo: null,
      assPath: "/tmp/w.ass",
      fontsDir: "/fonts",
      music: "m.m4a",
      output: "o.mp4",
    });
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("shaping=complex");
    expect(graph).toContain("d=225:s=1080x1920:fps=30");
    expect(args[args.indexOf("-t") + 1]).toBe("15.000");
  });
});
