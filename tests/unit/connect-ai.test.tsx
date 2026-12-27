import { readFileSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ConnectAi } from "@/components/assistant/connect-ai";
import { messages } from "@/lib/messages";

afterEach(() => cleanup());

describe("no assistant without AI (Phase 99)", () => {
  it("tells the owner what is missing, and where to ask for it", () => {
    render(<ConnectAi why="no_ai" />);
    expect(screen.getByText("Connect AI")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/admin/support",
    );
    cleanup();
    render(<ConnectAi why="no_budget" />);
    expect(screen.getByText(messages.assistant.connect.no_budget)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("both layouts that can show an assistant ask whether AI can answer", () => {
    for (const file of [
      "src/app/(admin)/admin/layout.tsx",
      "src/app/(student)/student/layout.tsx",
    ])
      expect(readFileSync(file, "utf8")).toMatch(
        /await assistantReadiness\(getDb\(\), access\.tenantId\)/,
      );
  });
});
