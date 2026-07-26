import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  ChatSurface,
  MapSurface,
  RoomSurface,
  shouldSubmitComposer,
} from "./S2LightWorld";
import { projectionFor } from "./model";

const PRIVATE_OR_CURRENT_HINTS =
  /客厅|厨房|阳台|街道|公园|咖啡馆|读书|短篇集|马克杯|绿植|午后/u;

function renderSurfaces(state: "stale" | "unknown") {
  const projection = projectionFor(state);
  const noop = vi.fn();
  return [
    renderToStaticMarkup(
      <MapSurface projection={projection} onOpenRoom={noop} />,
    ),
    renderToStaticMarkup(<RoomSurface projection={projection} onChat={noop} />),
    renderToStaticMarkup(
      <ChatSurface
        projection={projection}
        question={null}
        draft=""
        onDraft={noop}
        onKeyDown={noop}
        onSend={noop}
      />,
    ),
  ].join("\n");
}

describe("S2 rendered stale/unknown safety", () => {
  test.each(["stale", "unknown"] as const)(
    "%s renders no topology, current location, room payload, or private hint",
    (state) => {
      const html = renderSurfaces(state);

      expect(html).toContain("没有可证明拓扑的空地图");
      expect(html).toContain("unknown");
      expect(html).not.toContain("<path");
      expect(html).not.toContain("synthetic-fact-token-07");
      expect(html).not.toMatch(PRIVATE_OR_CURRENT_HINTS);
    },
  );
});

describe("S2 executable keyboard and IME behavior", () => {
  test.each([
    ["composition Enter", true, false, 13, false],
    ["legacy IME Enter", false, false, 229, false],
    ["Shift+Enter", false, true, 13, false],
    ["plain Enter", false, false, 13, true],
    ["ordinary key", false, false, 65, false],
  ])("handles %s", (_label, isComposing, shiftKey, keyCode, expected) => {
    expect(
      shouldSubmitComposer({
        key: keyCode === 65 ? "a" : "Enter",
        shiftKey,
        isComposing,
        keyCode,
      }),
    ).toBe(expected);
  });

  test("renders accessible names and native controls in the static harness", () => {
    const projection = projectionFor("fresh");
    const noop = vi.fn();
    const html = renderToStaticMarkup(
      <ChatSurface
        projection={projection}
        question={null}
        draft=""
        onDraft={noop}
        onKeyDown={noop}
        onSend={noop}
      />,
    );

    expect(html).toContain('<label for="s2-message">');
    expect(html).toContain('<textarea id="s2-message"');
    expect(html).toMatch(/<button[^>]+type="button" disabled=""/u);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="栞的低动作像素姿态');
  });
});
