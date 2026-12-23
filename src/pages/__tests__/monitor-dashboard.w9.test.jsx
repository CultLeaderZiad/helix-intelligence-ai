import { afterEach, describe, expect, it, vi, beforeEach } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"

let lang = "en"
vi.mock("@/context/LanguageContext", () => ({ useLanguage: () => ({ lang }) }))
let flags = { monitors: true, ask_helix: true }
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { feature_flags: flags } }) }))
const getDashboard = vi.fn()
const writeStrategy = vi.fn()
vi.mock("@/services/api/monitorService.api", () => ({ default: { getDashboard: (...a) => getDashboard(...a), writeStrategy: (...a) => writeStrategy(...a) } }))

import { MonitorDashboardPage } from "../MonitorDashboardPage"

const PARTS = [
  { key: "volume", label: "Ads running now", value: 6, unit: "ads", points: 15, max: 20, known: true, rule: "0 ads = 0, 1-2 = 5" },
  { key: "freshness", label: "New ads, last 30 days", value: 2, unit: "ads", points: 14, max: 20, known: true, rule: "0 = 0, 1 = 8" },
  { key: "longevity", label: "How long running ads have been seen", value: null, unit: "days (median)", points: 0, max: 20, known: false, rule: "no ads = 0" },
  { key: "variety", label: "Different headlines in use", value: 6, unit: "headlines", points: 15, max: 20, known: true, rule: "4-6 = 15" },
  { key: "focus", label: "Ads sent to the same landing site", value: 100, unit: "% to the top site", points: 20, max: 20, known: true, rule: "80% or more = 20" },
]
const DATA = {
  monitor: { id: "m1", name: "Acme", query: "acme", cadence: "daily", status: "active" },
  state: "live", can_generate_strategy: true,
  snapshot: { active_ads: 6, landing_domains: [{ domain: "acme.com", ads: 6 }] },
  score: { total: 64, max: 100, band: "active", parts: PARTS },
  read_out: ["6 ads running; 2 new in the last 30 days and 1 stopped."],
  week: { launches: { this_week: 2, last_week: 1, change: 1 }, stopped: { this_week: 0, last_week: 1, change: -1 }, events: [] },
  weekly: Array.from({ length: 12 }, (_, i) => ({ week_start: `2026-09-${String(i + 1).padStart(2, "0")}`, launches: i % 3, running: 4 })),
  top_ads: [{ headline: "25% off ends Sunday", body: "Shoes", format: "image", cta: "Shop now", landing_domain: "acme.com", days_seen: 40 }],
  strategy: null,
}

function renderPage() {
  return render(<MemoryRouter initialEntries={["/monitors/m1"]}><Routes><Route path="/monitors/:id" element={<MonitorDashboardPage />} /></Routes></MemoryRouter>)
}

afterEach(cleanup)
beforeEach(() => { lang = "en"; getDashboard.mockReset(); writeStrategy.mockReset(); flags = { monitors: true, ask_helix: true } })

describe("monitor competitor dashboard", () => {
  it("shows the explicit score, each part with its points and its rule, and what was not measured", async () => {
    getDashboard.mockResolvedValue(DATA)
    renderPage()
    expect(await screen.findByTestId("score-total")).toHaveProperty("textContent", "64")
    expect(screen.getByText("Active")).toBeTruthy()
    expect(screen.getByText(/0 ads = 0, 1-2 = 5/)).toBeTruthy()
    expect(screen.getByText(/not measured/)).toBeTruthy()
    expect(screen.getAllByText(/\/20 pts/)).toHaveLength(5)
    expect(screen.getByText(/It is not a forecast/)).toBeTruthy()
  })

  it("compares this week with last week and lists the longest-running ads", async () => {
    getDashboard.mockResolvedValue(DATA)
    renderPage()
    await screen.findByTestId("score-total")
    expect(screen.getByText(/1 vs last week \(\+1\)/)).toBeTruthy()
    expect(screen.getByText("25% off ends Sunday")).toBeTruthy()
  })

  it("shows what to do this week with the ads behind it, in the page's language", async () => {
    const recommendations = [{ key: "kept", title: { en: "Test your own version", ar: "جرّب نسختك" }, why: { en: "They keep paying.", ar: "ما زالوا يدفعون." },
      ads: [{ creative_id: "c1", text: "Free delivery today", days_seen: 41 }] }]
    const local_signals = [{ key: "free_delivery", kind: "offer", label: { en: "free delivery", ar: "توصيل مجاني" }, ads: 2, of: 6 }]
    getDashboard.mockResolvedValue({ ...DATA, recommendations, local_signals })
    renderPage()
    expect(await screen.findByText("Test your own version")).toBeTruthy()
    expect(screen.getByText("Free delivery today")).toBeTruthy()
    expect(screen.getByText("41 days")).toBeTruthy()
    expect(screen.getByText(/free delivery \(2\/6\)/)).toBeTruthy()
    cleanup()
    lang = "ar"
    renderPage()
    expect(await screen.findByText("جرّب نسختك")).toBeTruthy()
    expect(screen.getByText(/توصيل مجاني \(2\/6\)/)).toBeTruthy()
  })

  it("writes the strategy note on request and shows what it was based on", async () => {
    getDashboard.mockResolvedValue(DATA)
    writeStrategy.mockResolvedValue({ position: "Acme is testing six messages.", moves: [{ title: "Test a price hook", why: "They run 6 headlines.", how: "Two variants for a week." }], watch: ["new launches"],
      based_on: { query: "acme", recent_searches: ["gym shoes"], kb: [{ id: "c1", title: "Hooks That Stop the Scroll" }] }, created_at: "2026-11-29T10:00:00Z" })
    renderPage()
    fireEvent.click(await screen.findByRole("button", { name: "Write the strategy note" }))
    expect(await screen.findByText("Acme is testing six messages.")).toBeTruthy()
    expect(writeStrategy).toHaveBeenCalledWith("m1", "en")
    expect(screen.getByText(/@gym shoes/)).toBeTruthy()
    expect(screen.getByText(/Hooks That Stop the Scroll/)).toBeTruthy()
  })

  it("a plan without Ask Helix sees the dashboard but not the strategy button", async () => {
    flags = { monitors: true, ask_helix: false }
    getDashboard.mockResolvedValue({ ...DATA, can_generate_strategy: false })
    renderPage()
    await screen.findByTestId("score-total")
    expect(screen.queryByRole("button", { name: "Write the strategy note" })).toBeNull()
    expect(screen.getByText(/part of the Growth and Pro plans/)).toBeTruthy()
  })

  it("an empty monitor says what to do instead of showing made-up numbers", async () => {
    getDashboard.mockResolvedValue({ ...DATA, state: "no_data", can_generate_strategy: true })
    renderPage()
    expect(await screen.findByText(/Run this monitor once/)).toBeTruthy()
    await waitFor(() => expect(screen.getByRole("button", { name: "Write the strategy note" }).hasAttribute("disabled")).toBe(true))
  })
})
