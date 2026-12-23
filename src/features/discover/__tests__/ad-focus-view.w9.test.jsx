import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { MemoryRouter } from "react-router-dom"
import { LanguageProvider } from "@/context/LanguageContext"
import { AdCardGrid } from "../AdCardGrid"
import { AdFocusView } from "../AdFocusView"
import { groupAds, groupIndexOf } from "../groupAds"
import { useSavedAds } from "../useSavedAds"

const svc = vi.hoisted(() => ({
  getCreativeById: vi.fn(),
  getTeardown: vi.fn(),
  getSavedCreatives: vi.fn(),
  saveCreative: vi.fn(),
  unsaveCreative: vi.fn(),
  forCreative: vi.fn(),
}))

vi.mock("@/services", () => ({
  creativeService: svc,
  archiveService: { forCreative: svc.forCreative },
  monitorService: {},
}))
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { feature_flags: {} } }) }))

const ad = (id, extra = {}) => ({
  id, headline: `Headline ${id}`, body: `Body ${id}`, brand_name: "Gymshark", format: "image",
  media_url: `https://img.test/${id}.jpg`, thumbnail_url: `https://img.test/${id}.jpg`,
  days_active: 5, scores: { composite: 4.1 }, metrics: {}, ...extra,
})

/* The shape of the real gymshark.com search: 15 ads, 6 of them different. */
const gymshark = [
  ["apex", 2], ["softsense", 1], ["cosy", 1], ["erobert", 1], ["windstarke", 9], ["storm", 1],
].flatMap(([concept, n]) => Array.from({ length: Number(n) }, (_, i) => ad(`${concept}-${i}`, { concept_id: String(concept), headline: String(concept) })))

function wrap(node, lang = "en") {
  localStorage.setItem("helix_lang", lang)
  return render(<MemoryRouter><LanguageProvider>{node}</LanguageProvider></MemoryRouter>)
}

function Harness({ items }) {
  const groups = groupAds(items)
  const [id, setId] = useState(null)
  const saved = useSavedAds({ enabled: true })
  const index = groupIndexOf(groups, id)
  const open = groups[index]
  return (
    <>
      <AdCardGrid groups={groups} selectedId={id} onSelect={setId} canSave savedIds={saved.savedIds} onToggleSave={saved.toggleSave} />
      {open ? (
        <AdFocusView
          ad={open.ads.find((a) => a.id === id)}
          group={open}
          position={index + 1}
          total={groups.length}
          onClose={() => setId(null)}
          onPrev={index > 0 ? () => setId(groups[index - 1].lead.id) : null}
          onNext={index < groups.length - 1 ? () => setId(groups[index + 1].lead.id) : null}
          onSelectVersion={setId}
          canSave
          saved={saved.savedIds.has(id)}
          saving={saved.savingId === id}
          saveError={saved.failedId === id ? "failed" : null}
          onToggleSave={saved.toggleSave}
        />
      ) : null}
    </>
  )
}

beforeEach(() => {
  svc.getCreativeById.mockReturnValue(new Promise(() => {}))
  svc.getTeardown.mockRejectedValue(new Error("404"))
  svc.forCreative.mockRejectedValue(new Error("404"))
  svc.getSavedCreatives.mockResolvedValue({ items: [] })
  svc.saveCreative.mockResolvedValue({})
  svc.unsaveCreative.mockResolvedValue({})
})
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks() })

describe("groupAds", () => {
  it("shows the 15 gymshark ads as 6, in order, and drops none", () => {
    const groups = groupAds(gymshark)
    expect(groups.map((g) => g.ads.length)).toEqual([2, 1, 1, 1, 9, 1])
    expect(groups.flatMap((g) => g.ads)).toHaveLength(15)
    expect(groupIndexOf(groups, "windstarke-7")).toBe(4)
    expect(groupIndexOf(groups, "nope")).toBe(-1)
    expect(groupIndexOf(groups, null)).toBe(-1)
  })

  it("groups older results by advertiser and copy, never ads without copy", () => {
    const same = { headline: "Sale", body: "Now" }
    expect(groupAds([ad("1", same), ad("2", same), ad("3", { ...same, brand_name: "Other" })])).toHaveLength(2)
    expect(groupAds([ad("1", { headline: "", body: "" }), ad("2", { headline: "", body: "" })])).toHaveLength(2)
  })
})

describe("focus view", () => {
  const openCard = (name) => fireEvent.click(screen.getByRole("button", { name }))

  it("opens a card at once, moves between different ads and closes back on the card", () => {
    wrap(<Harness items={gymshark} />)
    expect(screen.getAllByRole("listitem")).toHaveLength(6)
    const card = screen.getByRole("button", { name: "Open ad: apex" })
    card.focus()
    fireEvent.click(card)
    const dialog = screen.getByRole("dialog", { name: "apex" })
    expect(within(dialog).getByText("1 of 6")).toBeTruthy()
    expect(within(dialog).getByRole("button", { name: "Previous ad" })).toHaveProperty("disabled", true)
    fireEvent.keyDown(document, { key: "ArrowRight" })
    expect(screen.getByRole("dialog", { name: "softsense" })).toBeTruthy()
    fireEvent.keyDown(document, { key: "ArrowLeft" })
    expect(screen.getByRole("dialog", { name: "apex" })).toBeTruthy()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(document.activeElement).toBe(card)
    expect(document.body.style.overflow).toBe("")
  })

  it("keeps every repeat reachable as a version", () => {
    wrap(<Harness items={gymshark} />)
    openCard("Open ad: windstarke")
    fireEvent.click(screen.getByRole("button", { name: "Version 9" }))
    expect(screen.getByRole("button", { name: "Version 9" }).getAttribute("aria-current")).toBe("true")
    expect(svc.getCreativeById).toHaveBeenLastCalledWith("windstarke-8")
    expect(screen.getByText("5 of 6")).toBeTruthy()
  })

  it("saves only the open ad; the next ad starts unsaved", async () => {
    wrap(<Harness items={gymshark} />)
    openCard("Open ad: apex")
    const dialog = () => within(screen.getByRole("dialog"))
    fireEvent.click(dialog().getByRole("button", { name: "Save ad" }))
    await waitFor(() => expect(dialog().getByRole("button", { name: "Saved" })).toBeTruthy())
    expect(svc.saveCreative).toHaveBeenCalledWith("apex-0")
    fireEvent.click(dialog().getByRole("button", { name: "Next ad" }))
    expect(dialog().getByRole("button", { name: "Save ad" })).toBeTruthy()
    expect(svc.unsaveCreative).not.toHaveBeenCalled()
  })

  it("starts from the ads already saved and says when saving fails", async () => {
    svc.getSavedCreatives.mockResolvedValue({ items: [{ id: "cosy-0" }] })
    svc.saveCreative.mockRejectedValue(new Error("500"))
    wrap(<Harness items={gymshark} />)
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove from saved" })).toBeTruthy())
    openCard("Open ad: apex")
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save ad" }))
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("failed"))
  })

  it("replaces an expired image with a message", () => {
    wrap(<Harness items={[ad("x")]} />)
    openCard("Open ad: Headline x")
    fireEvent.error(within(screen.getByRole("dialog")).getByAltText("Headline x"))
    expect(within(screen.getByRole("dialog")).getByText("Preview not available")).toBeTruthy()
  })

  it("is Arabic and right to left, with the arrow keys mirrored", () => {
    wrap(<Harness items={gymshark} />, "ar")
    openCard("فتح الإعلان: apex")
    expect(within(screen.getByRole("dialog")).getByText("1 من 6")).toBeTruthy()
    fireEvent.keyDown(document, { key: "ArrowLeft" })
    expect(screen.getByRole("dialog", { name: "softsense" })).toBeTruthy()
  })
})

describe("ad videos", () => {
  it("hides our address from Meta's video server while a video is open, then restores the policy", async () => {
    const policy = () => document.head.querySelector('meta[name="referrer"]')?.getAttribute("content")
    const video = ad("v1", { format: "video", media_url: "https://video.test/v1.mp4" })
    const view = wrap(<Harness items={[video]} />)
    fireEvent.click(screen.getAllByRole("button", { name: /Headline v1/ })[0])
    await waitFor(() => expect(document.querySelector("video")?.getAttribute("src")).toBe("https://video.test/v1.mp4"))
    expect(policy()).toBe("no-referrer")
    view.unmount()
    expect(policy()).toBe("strict-origin-when-cross-origin")
  })
})
