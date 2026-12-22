import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { PagePicker } from "../PagePicker"

describe("PagePicker", () => {
  it("hands back the picked page", () => {
    const onPick = vi.fn()
    const page = { page_id: "12345678", name: "Talabat", ads: 3 }
    render(<PagePicker pages={[page]} onPick={onPick} />)
    fireEvent.click(screen.getByRole("button", { name: /Talabat/ }))
    expect(onPick).toHaveBeenCalledWith(page)
  })

  it("shows nothing without pages", () => {
    const { container } = render(<PagePicker pages={[]} onPick={() => {}} />)
    expect(container.innerHTML).toBe("")
  })
})
