import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import {
  ContactList,
  Paragraphs,
  addressText,
} from "@/components/public/parts";

afterEach(() => cleanup());

test("about text is rendered as plain text, never as HTML", () => {
  const { container } = render(
    <Paragraphs
      text={'First paragraph.\n\n<script>alert("x")</script> <b>bold</b>'}
    />,
  );
  expect(container.querySelector("script")).toBeNull();
  expect(container.querySelector("b")).toBeNull();
  expect(container.textContent).toContain("<b>bold</b>");
  expect(container.querySelectorAll("p")).toHaveLength(2);
});

test("a phone link keeps only digits and a plus sign", () => {
  render(<ContactList phone="+91 (98765) 43-210" email={null} />);
  expect(
    screen
      .getByRole("link", { name: "+91 (98765) 43-210" })
      .getAttribute("href"),
  ).toBe("tel:+919876543210");
});

test("an address is joined from the parts that exist", () => {
  expect(
    addressText({
      line: null,
      city: "Hansi",
      state: null,
      postalCode: "125033",
    }),
  ).toBe("Hansi, 125033");
  expect(
    addressText({ line: null, city: null, state: null, postalCode: null }),
  ).toBe("");
});
