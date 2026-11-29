import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"

vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ lang: "en" }) }))
const companyCheck = vi.fn()
vi.mock("@/services/api/discoverService.api", () => ({ default: { companyCheck: (...a) => companyCheck(...a) } }))

import { CompanyCheckPanel } from "../CompanyCheckPanel"

const SITE = {
  status: "ok", domain: "acme.com", url: "https://acme.com/", title: "Acme Shoes", description: "Running shoes", social: { Instagram: "https://instagram.com/acme" },
  seo: [{ key: "title", status: "ok", detail: "Title: 30 characters.", fix: "" }],
  geo: [{ key: "llms", status: "missing", detail: "No llms.txt file.", fix: "Publish /llms.txt" }],
  links: [{ key: "google", label: "Google Ads Transparency", url: "https://adstransparency.google.com/?domain=acme.com" }],
}

describe("company check panel", () => {
  it("loads only when asked, then shows the site, the checklists and the other libraries", async () => {
    companyCheck.mockResolvedValue(SITE)
    render(<CompanyCheckPanel query="acme.com" adCount={0} />)
    expect(companyCheck).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Check the company" }))
    await waitFor(() => expect(screen.getByText("Acme Shoes")).toBeTruthy())
    expect(companyCheck).toHaveBeenCalledWith("acme.com")
    expect(screen.getByText(/No llms.txt file/)).toBeTruthy()
    expect(screen.getByText(/Publish \/llms.txt/)).toBeTruthy()
    expect(screen.getByText(/No Meta ads were found/)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Google Ads Transparency" }).getAttribute("href")).toContain("adstransparency.google.com")
  })

  it("an account link asks for the website instead of showing made-up details", async () => {
    companyCheck.mockResolvedValue({ status: "needs_website", message: "This is an account link, and account pages cannot be read from here.", links: [] })
    render(<CompanyCheckPanel query="https://x.com/treg_ai" adCount={15} />)
    fireEvent.click(screen.getByRole("button", { name: "Check the company" }))
    await waitFor(() => expect(screen.getByText(/account pages cannot be read/)).toBeTruthy())
    expect(screen.getByText(/Meta ads found for this search: 15/)).toBeTruthy()
  })

  it("shows the server's message when the check fails", async () => {
    companyCheck.mockRejectedValue({ detail: { message: "You can look up 20 competitor sites per day." } })
    render(<CompanyCheckPanel query="acme.com" adCount={3} />)
    fireEvent.click(screen.getByRole("button", { name: "Check the company" }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("20 competitor sites"))
  })
})
