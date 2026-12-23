import React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LanguageProvider } from "@/context/LanguageContext"
import { SocialLimitCell, SocialSearchSwitch } from "@/features/admin/SocialSearchControl"
import { adminService } from "@/services"

const show = (node) => render(<LanguageProvider>{node}</LanguageProvider>)
const USER = { id: "u1", email: "a@b.test", social_limit: 5, social_limit_custom: false, social_used_today: 2 }

beforeEach(() => { vi.restoreAllMocks(); localStorage.setItem("helix_lang", "en") })
afterEach(cleanup)

describe("admin social search control", () => {
  it("switches the feature off for everyone and shows the saved state", async () => {
    vi.spyOn(adminService, "getSocialSearch").mockResolvedValue({ available: true, enabled: true, default_per_day: 5 })
    const set = vi.spyOn(adminService, "setSocialSearch").mockResolvedValue({ available: true, enabled: false, default_per_day: 5 })
    show(<SocialSearchSwitch />)
    const button = screen.getByRole("switch")
    await waitFor(() => expect(button.getAttribute("aria-checked")).toBe("true"))
    fireEvent.click(button)
    await waitFor(() => expect(button.getAttribute("aria-checked")).toBe("false"))
    expect(set).toHaveBeenCalledWith(false)
  })

  it("saves a user's number, and an empty box as the default", async () => {
    const set = vi.spyOn(adminService, "setUserSocialLimit").mockResolvedValue({})
    show(<SocialLimitCell user={USER} />)
    const box = screen.getByRole("textbox")
    for (const [typed, sent] of [["20", 20], ["0", 0], ["", null]]) {
      fireEvent.change(box, { target: { value: typed } })
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      await waitFor(() => expect(set).toHaveBeenLastCalledWith("u1", sent))
      await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull())
    }
  })

  it("refuses a number the server would refuse", () => {
    const set = vi.spyOn(adminService, "setUserSocialLimit")
    show(<SocialLimitCell user={USER} />)
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "201" } })
    expect(screen.getByRole("alert").textContent).toContain("0 to 200")
    fireEvent.submit(screen.getByRole("textbox").closest("form"))
    expect(set).not.toHaveBeenCalled()
  })
})
