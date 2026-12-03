import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import Home from "@/app/(public)/page";

afterEach(() => cleanup());

test("home page renders the project heading", () => {
  render(<Home />);
  expect(
    screen.getByRole("heading", { level: 1, name: "Institute OS" }),
  ).toBeTruthy();
});
