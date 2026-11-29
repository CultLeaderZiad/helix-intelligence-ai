import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it } from "vitest"
import { LanguageProvider } from "@/context/LanguageContext"
import { MarketingFooter } from "../MarketingFooter"
import { CYREAX_URL } from "../PoweredByCyreax"

describe("Powered by Cyreax", () => {
  it("the footer shows the logo as one link to cyreax.com", () => {
    render(<MemoryRouter><LanguageProvider><MarketingFooter /></LanguageProvider></MemoryRouter>)
    const link = screen.getByRole("link", { name: /Cyreax/ })
    expect(link.getAttribute("href")).toBe("https://www.cyreax.com")
    expect(CYREAX_URL).toBe("https://www.cyreax.com")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(link.getAttribute("rel")).toContain("noopener")
    expect(link.querySelector("img").getAttribute("src")).toBe("/brand/cyreax-logo.webp")
    expect(screen.getByText("Powered by")).toBeTruthy()
  })

  it("the support address in the footer is the admin mailbox", () => {
    render(<MemoryRouter><LanguageProvider><MarketingFooter /></LanguageProvider></MemoryRouter>)
    expect(screen.getAllByRole("link", { name: "cultleaderzoz.dev@gmail.com" }).length).toBeGreaterThan(0)
  })
})
