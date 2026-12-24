// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import PillNav from "../PillNav"

globalThis.IS_REACT_ACT_ENVIRONMENT = true
/** @type {any} */
const Nav = PillNav
let root
let container

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const items = [{ label: "Pricing", href: "/pricing" }, { label: "Docs", href: "/docs" }]
const render = (props) => act(() => root.render(<Nav logo="/logo.svg" items={items} openLabel="Open" closeLabel="Close" {...props} />))

describe("PillNav", () => {
  it("marks only the current page", () => {
    render({ activeHref: "/docs", collapse: "never" })
    const current = container.querySelectorAll("[aria-current=page]")
    expect(current).toHaveLength(1)
    expect(current[0].getAttribute("href")).toBe("/docs")
  })

  it("folds into a menu with the extra rows, and Escape returns focus", () => {
    const onSelect = vi.fn()
    render({ activeHref: "/docs", collapse: "always", menuItems: [{ label: "العربية", onSelect }] })
    const toggle = container.querySelector("button[aria-expanded]")
    expect(toggle.getAttribute("aria-label")).toBe("Open")
    act(() => toggle.click())
    expect(toggle.getAttribute("aria-label")).toBe("Close")
    const panel = document.getElementById(toggle.getAttribute("aria-controls"))
    expect(panel.querySelectorAll("li")).toHaveLength(3)
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })))
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(toggle)
    act(() => toggle.click())
    act(() => [...container.querySelectorAll("li button")].at(-1).click())
    expect(onSelect).toHaveBeenCalledOnce()
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
  })
})
