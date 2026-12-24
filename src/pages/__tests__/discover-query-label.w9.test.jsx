import React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { LanguageProvider } from "@/context/LanguageContext"
import { SearchProvider } from "@/context/SearchContext"
import { clearActiveSearch, saveActiveSearch } from "@/hooks/activeSearch"
import { discoverService } from "@/services"
import { TelemetryProvider } from "@/app/TelemetryContext"
import { DiscoverPage } from "../DiscoverPage"

const user = { id: "u1", has_completed_onboarding: true, feature_flags: {} }
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user, completeOnboarding: vi.fn() }) }))

const ad = (id, brand) => ({ id, brand_name: brand, headline: `${brand} headline`, body: "Copy", days_active: 40, platform: "meta" })
const RESULTS = { total: 1, items: [ad("a1", "Adidas")], took_ms: 5, page: 1 }
const saved = () => JSON.parse(localStorage.getItem("helix_latest_search_u1") || "null")

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem("helix_lang", "en")
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
  })
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  globalThis.IntersectionObserver = /** @type {any} */ (class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(discoverService, "getJobStatus").mockResolvedValue({ job_id: "j1", status: "succeeded", records_found: 1 })
  vi.spyOn(discoverService, "getJobResults").mockResolvedValue(RESULTS)
  saveActiveSearch("j1", { query: "adidas.com", filters: {}, sort: "best_match", query_language: "en" })
})
afterEach(() => { cleanup(); clearActiveSearch(); vi.restoreAllMocks() })

it("names results after their own search, runs every search again, and opens saved results from drafts", async () => {
  render(<LanguageProvider><MemoryRouter><SearchProvider><TelemetryProvider><DiscoverPage /></TelemetryProvider></SearchProvider></MemoryRouter></LanguageProvider>)
  await waitFor(() => expect(saved()?.query).toBe("adidas.com"))

  const box = /** @type {HTMLInputElement} */ (screen.getByDisplayValue("adidas.com"))
  fireEvent.change(box, { target: { value: "طلبات" } })
  expect(document.body.textContent).toContain('"adidas.com"')
  expect(document.body.textContent).not.toContain('"طلبات"')
  expect(saved().query).toBe("adidas.com")

  // The same words again start a new search; nothing old is offered or shown.
  fireEvent.change(box, { target: { value: "adidas.com" } })
  const search = vi.spyOn(discoverService, "search").mockResolvedValue({ job_id: "j3", status: "succeeded" })
  vi.spyOn(discoverService, "getJobResults").mockImplementation(async (id) => (
    { total: 1, items: [id === "j2" ? ad("t1", "Talabat") : ad("a3", "Fresh")], took_ms: 5, page: 1 }))
  fireEvent.click(screen.getByRole("button", { name: /Run Discover Search/ }))
  await waitFor(() => expect(document.body.textContent).toContain("Fresh headline"))
  expect(search).toHaveBeenCalledOnce()
  expect(document.body.textContent).not.toContain("Adidas headline")

  fireEvent.click(screen.getByRole("button", { name: /Drafts & history/ }))
  fireEvent.click(screen.getByRole("tab", { name: /Save current/ }))
  expect(document.body.textContent).toContain("The 1 ads on screen")
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }))
  await waitFor(() => expect(JSON.parse(localStorage.getItem("helix_saved_drafts_u1"))[0].jobId).toBe("j3"))
  fireEvent.click(screen.getByRole("tab", { name: /Saved drafts/ }))
  fireEvent.click(screen.getByRole("button", { name: /Open results/ }))
  await waitFor(() => expect(discoverService.getJobResults).toHaveBeenLastCalledWith("j3", { page: 1, page_size: 20 }))
  await waitFor(() => expect(document.body.textContent).toContain("Fresh headline"))
  expect(search).toHaveBeenCalledOnce()
})
