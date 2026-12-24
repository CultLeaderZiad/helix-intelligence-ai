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
  vi.spyOn(discoverService, "getStoredResults").mockResolvedValue({ job_id: "j2", total: 1, items: [ad("t1", "Talabat")], searched_at: "2026-12-23T00:00:00Z" })
  saveActiveSearch("j1", { query: "adidas.com", filters: {}, sort: "best_match", query_language: "en" })
})
afterEach(() => { cleanup(); clearActiveSearch(); vi.restoreAllMocks() })

it("names the results after their own search, and opens a saved search in their place", async () => {
  render(<LanguageProvider><MemoryRouter><SearchProvider><TelemetryProvider><DiscoverPage /></TelemetryProvider></SearchProvider></MemoryRouter></LanguageProvider>)
  await waitFor(() => expect(saved()?.query).toBe("adidas.com"))

  const box = /** @type {HTMLInputElement} */ (screen.getByDisplayValue("adidas.com"))
  fireEvent.change(box, { target: { value: "طلبات" } })
  expect(document.body.textContent).toContain('"adidas.com"')
  expect(document.body.textContent).not.toContain('"طلبات"')
  expect(saved().query).toBe("adidas.com")

  fireEvent.click(screen.getByRole("button", { name: /Run Discover Search/ }))
  fireEvent.click(await screen.findByRole("button", { name: /View stored results/ }))
  await waitFor(() => expect(document.body.textContent).toContain('"طلبات"'))
  expect(document.body.textContent).not.toContain('"adidas.com"')
  expect(document.body.textContent).toContain("Talabat")
  expect(document.body.textContent).not.toContain("Adidas headline")
})
