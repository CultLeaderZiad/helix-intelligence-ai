import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { LanguageProvider } from "@/context/LanguageContext"
import { __setTrialDaysForTests } from "@/hooks/useTrialDays"
import { en, ar } from "@/i18n/landing"
import { AdAnatomy } from "../AdAnatomy"
import { AccessSection } from "../AccessSection"
import { ProductSection } from "../ProductSection"
import { RulesSection } from "../RulesSection"
import { RunTimeline } from "../RunTimeline"

const show = (element, lang = "en") => {
  localStorage.setItem("helix_lang", lang)
  return render(<MemoryRouter><LanguageProvider>{element}</LanguageProvider></MemoryRouter>)
}

const PLAN = { id: "p1", name: "Growth", price_monthly: 35, feature_flags: [], pricing: { tagline: { en: "Watch your competitors.", ar: "" }, features: { en: ["5 monitors"], ar: [] } } }

beforeEach(() => { localStorage.clear(); __setTrialDaysForTests(7) })
afterEach(cleanup)

describe("landing copy", () => {
  it("has the same keys and list lengths in English and Arabic", () => {
    expect(Object.keys(ar)).toEqual(Object.keys(en))
    for (const key of Object.keys(en)) if (Array.isArray(en[key])) expect(ar[key]).toHaveLength(en[key].length)
  })

  it("names no real brand, platform or invented result", () => {
    const { container } = show(<><AdAnatomy /><RunTimeline /><ProductSection /><RulesSection /></>)
    expect(container.textContent).not.toMatch(/Nike|Gymshark|Shopify|TikTok|ROAS|\d+(\.\d+)?M\b|trusted by/i)
    expect(container.textContent).toContain("never shows 0")
    expect(container.textContent).toContain("does not predict performance")
    for (const tool of ["search_ads", "get_board", "list_monitor_changes", "get_ad"]) expect(container.textContent).toContain(tool)
  })
})

describe("ad anatomy", () => {
  it("says the ad is an example and marks the chosen part", () => {
    show(<AdAnatomy />)
    expect(screen.getByText(/^Example ad\./)).toBeTruthy()
    const [opening, , versions] = screen.getAllByRole("button")
    expect(opening.getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(versions)
    expect(versions.getAttribute("aria-pressed")).toBe("true")
    expect(opening.getAttribute("aria-pressed")).toBe("false")
  })
})

describe("run-length billboard", () => {
  it("says its data is an example and filters by run length", () => {
    const { container } = show(<RunTimeline />)
    expect(screen.getByText("Example data")).toBeTruthy()
    expect(container.querySelectorAll("li[aria-hidden]")).toHaveLength(0)
    const button = screen.getByRole("button", { name: "60+ days" })
    fireEvent.click(button)
    expect(button.getAttribute("aria-pressed")).toBe("true")
    expect(container.querySelectorAll("li[aria-hidden]")).toHaveLength(4)
  })

  it("is in Arabic too", () => {
    show(<RunTimeline />, "ar")
    expect(screen.getByText("بيانات توضيحية")).toBeTruthy()
    expect(screen.getByText("4 أيام")).toBeTruthy()
  })
})

describe("plans on the landing page", () => {
  it("shows the server's plans and nothing of its own", () => {
    __setTrialDaysForTests(7, [PLAN])
    show(<AccessSection />)
    expect(screen.getByText("$35")).toBeTruthy()
    expect(screen.getByText("5 monitors")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Compare plans" }).getAttribute("href")).toBe("/pricing")
  })

  it("shows no price while plans are unknown", () => {
    const { container } = show(<AccessSection />)
    expect(container.textContent).not.toContain("$")
  })
})
