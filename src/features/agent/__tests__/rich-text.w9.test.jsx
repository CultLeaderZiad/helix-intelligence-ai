import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { RichText, parseBlocks } from "../RichText"

describe("assistant answer rendering", () => {
  it("turns the markdown shapes into real structure, with no literal asterisks", () => {
    render(<RichText text={"For a youth clothing line:\n1. **Trend lookbooks** - short carousel ads.\n2. **Limited drops** - add a countdown.\n\nRun both for a week."} />)
    expect(screen.getByText("Trend lookbooks").tagName).toBe("STRONG")
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(document.body.textContent).not.toContain("**")
  })

  it("groups lines into paragraphs, bullets and numbered lists", () => {
    const blocks = parseBlocks("Intro line\ncontinues here\n\n- one\n- two\n\n1) first\n2) second")
    expect(blocks.map((b) => b.type)).toEqual(["p", "ul", "ol"])
    expect(blocks[0].text).toBe("Intro line continues here")
    expect(blocks[1].items).toEqual(["one", "two"])
  })

  it("never turns text into markup or a script link", () => {
    const { container } = render(<RichText text={'<img src=x onerror=alert(1)> [click](javascript:alert(1)) https://example.com/ok'} />)
    expect(container.querySelector("img")).toBeNull()
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))
    expect(hrefs).toEqual(["https://example.com/ok"])
  })
})
