import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { accountService, notificationService, supportService, updatesService } from "@/services"
import { formatMemberDate, getMemberMessage, getMemberRoleLabel, memberMessages, memberTimestamp } from "@/i18n/memberMessages"
import { w5Support } from "@/i18n/w5Support"
import { useNotifications } from "@/hooks/useNotifications"
import {
  clearNotificationReadCache,
  getNotificationReadScope,
  readNotificationSources,
} from "@/hooks/notificationReadCache"
import { useProfileSettings } from "@/hooks/useProfileSettings"
import { useSupport } from "@/hooks/useSupport"
import { setAccessToken } from "@/services/sessionStore"

vi.mock("@/services", () => ({
  accountService: {
    getProfile: vi.fn(),
    uploadAvatar: vi.fn(),
    updateProfile: vi.fn(),
  },
  authService: { restartOnboarding: vi.fn() },
  notificationService: {
    getNotifications: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  },
  supportService: {
    listTickets: vi.fn(),
    getTicket: vi.fn(),
    replyTicket: vi.fn(),
  },
  updatesService: { getPublishedUpdates: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  clearNotificationReadCache()
  vi.mocked(accountService.getProfile).mockResolvedValue({ full_name: "Ada", email: "ada@example.test", role: "member" })
  vi.mocked(accountService.uploadAvatar).mockResolvedValue({ avatar_url: "https://example.test/avatar.png" })
  vi.mocked(accountService.updateProfile).mockResolvedValue({
    status: "ok",
    user: {
      full_name: "Ada Lovelace",
      email: "ada.lovelace@example.test",
      avatar_url: "https://example.test/avatar.png",
      role: "organization_admin",
    },
  })
  vi.mocked(supportService.listTickets).mockResolvedValue([])
  vi.mocked(supportService.getTicket).mockResolvedValue({ id: "ticket-1", replies: [] })
  vi.mocked(supportService.replyTicket).mockResolvedValue({ id: "reply-1", message: "Thanks" })
  vi.mocked(notificationService.getNotifications).mockResolvedValue({ items: [] })
  vi.mocked(notificationService.markAsRead).mockResolvedValue({ ok: true })
  vi.mocked(notificationService.markAllAsRead).mockResolvedValue({ ok: true })
  vi.mocked(updatesService.getPublishedUpdates).mockResolvedValue([])
})

describe("member message and date helpers", () => {
  it("provides complete English and Arabic profile copy", () => {
    expect(Object.keys(memberMessages.ar).sort()).toEqual(Object.keys(memberMessages.en).sort())
    for (const key of Object.keys(memberMessages.en)) {
      expect(getMemberMessage("ar", key)).toBe(memberMessages.ar[key])
      expect(memberMessages.ar[key]).not.toBe(memberMessages.en[key])
    }
    expect(getMemberRoleLabel("ar", "organization_admin")).toBe(memberMessages.ar.profileRoleAdmin)
  })

  it("keeps support and notification message keys localized in both languages", () => {
    expect(Object.keys(w5Support.ar).sort()).toEqual(Object.keys(w5Support.en).sort())
    expect(w5Support.ar.supportTitle).not.toBe(w5Support.en.supportTitle)
    expect(w5Support.ar.notificationsTitle).not.toBe(w5Support.en.notificationsTitle)
  })

  it("formats valid dates by locale and gives a safe fallback for missing or invalid values", () => {
    expect(formatMemberDate(null, "ar", "حديثًا")).toBe("حديثًا")
    expect(formatMemberDate("not-a-date", "ar", "حديثًا")).toBe("حديثًا")
    expect(formatMemberDate("2026-10-21T12:00:00Z", "ar", "حديثًا")).not.toBe("حديثًا")
    expect(memberTimestamp("not-a-date")).toBe(0)
    expect(memberTimestamp(null)).toBe(0)
  })
})

describe("useProfileSettings", () => {
  it("loads, uploads, and saves profile data using the account PATCH payload", async () => {
    const { result } = renderHook(() => useProfileSettings())
    await waitFor(() => expect(result.current.profile.full_name).toBe("Ada"))
    expect(result.current.isLoadingProfile).toBe(false)

    const avatar = new File(["image"], "avatar.png", { type: "image/png" })
    await act(async () => { await result.current.uploadAvatar(avatar) })
    expect(accountService.uploadAvatar).toHaveBeenCalledWith(avatar)
    expect(result.current.profile.avatar_url).toBe("https://example.test/avatar.png")

    await act(async () => {
      await result.current.saveProfile({
        fullName: "Ada Lovelace",
        avatarUrl: "https://example.test/avatar.png",
        currentPassword: "current-password",
        newPassword: "new-password-123",
      })
    })
    expect(accountService.updateProfile).toHaveBeenCalledWith({
      full_name: "Ada Lovelace",
      avatar_url: "https://example.test/avatar.png",
      current_password: "current-password",
      new_password: "new-password-123",
    })
    expect(result.current.profile.full_name).toBe("Ada Lovelace")
    expect(result.current.profile.email).toBe("ada.lovelace@example.test")
    expect(result.current.profile.role).toBe("organization_admin")
    expect(result.current.isSaving).toBe(false)
  })

  it("exposes profile-load failures and clears loading state", async () => {
    vi.mocked(accountService.getProfile).mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => useProfileSettings())
    await waitFor(() => expect(result.current.loadError).toBe(true))
    expect(result.current.isLoadingProfile).toBe(false)
  })

  it("clears upload and save busy states after write failures", async () => {
    const { result } = renderHook(() => useProfileSettings())
    await waitFor(() => expect(result.current.isLoadingProfile).toBe(false))
    vi.mocked(accountService.uploadAvatar).mockRejectedValueOnce(new Error("upload failed"))
    const avatar = new File(["image"], "avatar.png", { type: "image/png" })
    await act(async () => {
      await expect(result.current.uploadAvatar(avatar)).rejects.toThrow("upload failed")
    })
    expect(result.current.isUploadingAvatar).toBe(false)

    vi.mocked(accountService.updateProfile).mockRejectedValueOnce(new Error("save failed"))
    await act(async () => {
      await expect(result.current.saveProfile({ fullName: "Ada", avatarUrl: "" })).rejects.toThrow("save failed")
    })
    expect(result.current.isSaving).toBe(false)
  })
})

describe("useSupport", () => {
  it("loads the selected ticket, trims replies, and exposes reply failures", async () => {
    vi.mocked(supportService.listTickets).mockResolvedValueOnce([{ id: "ticket-1" }])
    vi.mocked(supportService.getTicket).mockResolvedValueOnce({ id: "ticket-1", replies: [] })
    vi.mocked(supportService.replyTicket).mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => useSupport())

    await waitFor(() => expect(result.current.ticketDetails?.id).toBe("ticket-1"))
    await act(async () => { await result.current.sendReply("ticket-1", "  help please  ") })
    expect(supportService.replyTicket).toHaveBeenCalledWith("ticket-1", "help please")
    expect(result.current.errorCode).toBe("replyFailed")
    expect(result.current.isSendingReply).toBe(false)

    await act(async () => { await result.current.sendReply("ticket-1", "resolved") })
    expect(result.current.ticketDetails.replies).toHaveLength(1)
    expect(result.current.errorCode).toBe(null)
  })

  it("opens the linked ticket, shows it reopened after a reply, and picks up new replies by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      vi.mocked(supportService.listTickets).mockResolvedValue([{ id: "t1", status: "open" }, { id: "t2", status: "resolved" }])
      vi.mocked(supportService.getTicket).mockResolvedValue({ id: "t2", status: "resolved", replies: [] })
      const { result } = renderHook(() => useSupport("t2"))
      await waitFor(() => expect(result.current.ticketDetails?.id).toBe("t2"))
      expect(supportService.getTicket).toHaveBeenCalledWith("t2")

      await act(async () => { await result.current.sendReply("t2", "still broken") })
      expect(result.current.ticketDetails.status).toBe("open")
      expect(result.current.tickets[1].status).toBe("open")

      vi.mocked(supportService.getTicket).mockResolvedValue({ id: "t2", status: "in_progress", replies: [{ id: "a" }, { id: "b", is_admin: true }] })
      await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
      expect(result.current.ticketDetails.replies).toHaveLength(2)
      expect(result.current.ticketDetails.status).toBe("in_progress")
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("useNotifications", () => {
  it("rejects a prior session response while the user identity is unresolved", async () => {
    let resolveOldRead
    vi.mocked(notificationService.getNotifications)
      .mockReturnValueOnce(new Promise((resolve) => { resolveOldRead = resolve }))
      .mockResolvedValueOnce({ items: [{ id: "new-session-notice" }] })
    setAccessToken("unresolved-session-a")
    const previousScope = getNotificationReadScope(undefined)
    const hook = renderHook(() => useNotifications("Update published", {
      scope: getNotificationReadScope(undefined),
    }))
    await waitFor(() => expect(notificationService.getNotifications).toHaveBeenCalledTimes(1))

    setAccessToken("unresolved-session-b")
    expect(getNotificationReadScope(undefined)).not.toBe(previousScope)
    hook.rerender()
    await waitFor(() => expect(hook.result.current.loading).toBe(false))
    expect(hook.result.current.notifications.map((item) => item.id)).toEqual(["new-session-notice"])
    await act(async () => { resolveOldRead({ items: [{ id: "old-session-notice" }] }) })
    expect(hook.result.current.notifications.map((item) => item.id)).toEqual(["new-session-notice"])
  })

  it("caches completed reads only for the same session and workspace", async () => {
    setAccessToken("session-a")
    const user = { id: "member-1", organization_id: "workspace-1" }
    const firstScope = getNotificationReadScope(user)

    await readNotificationSources(firstScope)
    await readNotificationSources(firstScope)
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(1)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(1)

    await readNotificationSources(getNotificationReadScope({ ...user, organization_id: "workspace-2" }))
    setAccessToken("session-b")
    const secondSessionScope = getNotificationReadScope(user)
    await readNotificationSources(secondSessionScope)
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(3)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(3)

    window.dispatchEvent(new Event("helix:session-clearing"))
    await readNotificationSources(secondSessionScope)
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(4)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(4)
  })

  it("leaves pending reads independent and reuses only their completed results", async () => {
    const pendingPersonal = []
    const pendingUpdates = []
    const personalResults = [
      new Promise((resolve) => pendingPersonal.push(resolve)),
      new Promise((resolve) => pendingPersonal.push(resolve)),
    ]
    const updateResults = [
      new Promise((resolve) => pendingUpdates.push(resolve)),
      new Promise((resolve) => pendingUpdates.push(resolve)),
    ]
    vi.mocked(notificationService.getNotifications)
      .mockReturnValueOnce(personalResults[0])
      .mockReturnValueOnce(personalResults[1])
    vi.mocked(updatesService.getPublishedUpdates)
      .mockReturnValueOnce(updateResults[0])
      .mockReturnValueOnce(updateResults[1])

    const first = readNotificationSources("session:member:workspace")
    const second = readNotificationSources("session:member:workspace")
    await Promise.resolve()
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(2)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(2)

    pendingPersonal.forEach((resolve) => resolve({ items: [] }))
    pendingUpdates.forEach((resolve) => resolve([]))
    await Promise.all([first, second])
    await readNotificationSources("session:member:workspace")
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(2)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(2)
  })

  it("shares completed reads between hook instances and forces explicit refreshes", async () => {
    const scope = "session:member:workspace"
    const first = renderHook(() => useNotifications("Update published", { scope }))
    await waitFor(() => expect(first.result.current.loading).toBe(false))
    const second = renderHook(() => useNotifications("Update published", { scope }))
    await waitFor(() => expect(second.result.current.loading).toBe(false))

    expect(notificationService.getNotifications).toHaveBeenCalledTimes(1)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(1)

    await act(async () => { await first.result.current.refresh() })
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(2)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(2)
    first.unmount()
    second.unmount()
  })

  it("invalidates completed reads after a successful personal mark-read action", async () => {
    const scope = "session:member:workspace"
    vi.mocked(notificationService.getNotifications).mockResolvedValue({
      items: [{ id: "notice-1", is_read: false, created_at: "2026-10-21T10:00:00Z" }],
    })
    const first = renderHook(() => useNotifications("Update published", { scope }))
    await waitFor(() => expect(first.result.current.loading).toBe(false))

    await act(async () => {
      await first.result.current.markAsRead(first.result.current.notifications[0])
    })
    expect(notificationService.markAsRead).toHaveBeenCalledWith("notice-1")

    const second = renderHook(() => useNotifications("Update published", { scope }))
    await waitFor(() => expect(second.result.current.loading).toBe(false))
    expect(notificationService.getNotifications).toHaveBeenCalledTimes(2)
    expect(updatesService.getPublishedUpdates).toHaveBeenCalledTimes(2)
    first.unmount()
    second.unmount()
  })

  it("merges notifications safely and reports failed mark-all actions", async () => {
    vi.mocked(notificationService.getNotifications).mockResolvedValueOnce({
      items: [{ id: "notice-1", type: "system", is_read: false, created_at: "2026-10-21T10:00:00Z" }],
    })
    vi.mocked(updatesService.getPublishedUpdates).mockResolvedValueOnce([
      { id: "update-1", title: "Release", created_at: "invalid-date" },
    ])
    vi.mocked(notificationService.markAllAsRead).mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => useNotifications("Update published"))

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe(false)
    expect(result.current.notifications).toHaveLength(2)
    expect(result.current.notifications[0].id).toBe("notice-1")

    await act(async () => { await result.current.markAllRead() })
    expect(result.current.actionError).toBe("markAllReadFailed")
    expect(result.current.notifications.find((item) => item.id === "notice-1").is_read).toBe(false)
    expect(result.current.notifications.find((item) => item.isUpdate).is_read).toBe(true)
  })
})
