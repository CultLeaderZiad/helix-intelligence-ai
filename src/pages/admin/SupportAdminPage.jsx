import React, { useState, useEffect, useRef } from "react"
import { useSearchParams } from "react-router-dom"
import { MessageSquare, Shield, Bug, Sparkles, Send, RefreshCw } from "lucide-react"
import { adminService, supportService } from "../../services"
import { useLanguage } from "@/context/LanguageContext"
import { adminMessage, adminStatusLabel, formatAdminDateTime } from "@/i18n/adminMessages"

export function SupportAdminPage() {
  const { lang, isRtl } = useLanguage()
  const [tickets, setTickets] = useState([])
  const [selectedTicketId, setSelectedTicketId] = useState(null)
  const [ticketDetails, setTicketDetails] = useState(null)
  const [statusFilter, setStatusFilter] = useState("all")
  const [typeFilter, setTypeFilter] = useState("all")
  const [replyText, setReplyText] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  const [params] = useSearchParams()
  const linkedTicketId = params.get("ticket_id")
  const openIdRef = useRef(null)

  const loadTickets = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const data = await adminService.listSupportTickets(statusFilter, typeFilter)
      setTickets(Array.isArray(data) ? data : [])
      if (data && data.length > 0 && !openIdRef.current) {
        loadDetails(data[0].id)
      }
    } catch (err) {
      console.error("Failed to load admin support tickets:", err)
      setError(adminMessage(lang, "Failed to load support tickets."))
    } finally {
      setIsLoading(false)
    }
  }

  const loadDetails = async (id) => {
    openIdRef.current = id
    setSelectedTicketId(id)
    try {
      const details = await supportService.getTicket(id)
      if (openIdRef.current === id) setTicketDetails(details)
    } catch (err) {
      console.error("Failed to load ticket details:", err)
      setError(adminMessage(lang, "Failed to load ticket details."))
    }
  }

  // Runs before the list loads, so the ticket a notification links to is the one that opens.
  useEffect(() => {
    if (linkedTicketId) loadDetails(linkedTicketId)
  }, [linkedTicketId])

  useEffect(() => {
    let live = true
    loadTickets()
    // New tickets and replies appear without a reload; a failed refresh changes nothing on screen.
    const timer = setInterval(async () => {
      if (document.hidden) return
      const open = openIdRef.current
      const [list, details] = await Promise.allSettled([
        adminService.listSupportTickets(statusFilter, typeFilter),
        open ? supportService.getTicket(open) : Promise.resolve(null),
      ])
      if (!live) return
      if (list.status === "fulfilled" && Array.isArray(list.value)) setTickets(list.value)
      if (details.status === "fulfilled" && details.value && openIdRef.current === open) {
        const fresh = details.value
        setTicketDetails((shown) => (shown && (shown.replies?.length ?? 0) > (fresh.replies?.length ?? 0) ? shown : fresh))
      }
    }, 15000)
    return () => { live = false; clearInterval(timer) }
  }, [statusFilter, typeFilter])

  const handleReply = async (e) => {
    e.preventDefault()
    if (!replyText.trim() || !selectedTicketId) return

    setIsSending(true)
    setError(null)
    setNotice(null)
    try {
      const newReply = await adminService.replySupportTicket(selectedTicketId, replyText.trim())
      setTicketDetails((prev) => ({
        ...prev,
        status: prev.status === "open" ? "in_progress" : prev.status,
        replies: [...(prev.replies || []), newReply]
      }))
      setReplyText("")
      setNotice(adminMessage(lang, "Reply sent."))
      loadTickets()
    } catch (err) {
      console.error("Failed to reply to support ticket", err)
      setError(adminMessage(lang, "Failed to reply."))
    } finally {
      setIsSending(false)
    }
  }

  const handleStatusChange = async (newStatus) => {
    if (!selectedTicketId) return
    setError(null)
    setNotice(null)
    try {
      await adminService.updateSupportTicketStatus(selectedTicketId, newStatus)
      setTicketDetails((prev) => ({ ...prev, status: newStatus }))
      setNotice(adminMessage(lang, "Ticket status updated."))
      loadTickets()
    } catch (err) {
      console.error("Failed to update ticket status", err)
      setError(adminMessage(lang, "Failed to update ticket status."))
    }
  }

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="w-full max-w-7xl mx-auto p-6 md:p-8 space-y-6 font-sans">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              {adminMessage(lang, "Admin Ops")}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight mt-1">{adminMessage(lang, "Support & Feedback Tickets")}</h1>
          <p className="text-sm text-slate-400">
            {adminMessage(lang, "Review user-submitted bug reports, feature requests, and respond to conversation threads.")}
          </p>
        </div>

        {/* Filters */}
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-slate-300 text-xs focus:outline-none focus:border-teal-500/50"
          >
            <option value="all">{adminMessage(lang, "All Statuses")}</option>
            <option value="open">{adminStatusLabel(lang, "open")}</option>
            <option value="in_progress">{adminStatusLabel(lang, "in_progress")}</option>
            <option value="resolved">{adminStatusLabel(lang, "resolved")}</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-slate-300 text-xs focus:outline-none focus:border-teal-500/50"
          >
            <option value="all">{adminMessage(lang, "All Types")}</option>
            <option value="bug">{adminMessage(lang, "Bug Reports")}</option>
            <option value="feedback">{adminMessage(lang, "Feedback / Ideas")}</option>
            <option value="other">{adminMessage(lang, "Support")}</option>
          </select>

          <button
            onClick={loadTickets}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}

      {/* Grid: Tickets List + Response Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Col: Tickets */}
        <div className="lg:col-span-5 bg-slate-900/60 border border-slate-800/80 rounded-2xl p-4 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 px-2 py-1">
            {adminMessage(lang, "Total Tickets ({count})", { count: tickets.length })}
          </div>

          {isLoading ? (
            <div className="p-8 text-center text-slate-500 text-sm">{adminMessage(lang, "Loading tickets...")}</div>
          ) : tickets.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-sm">{adminMessage(lang, "No tickets matching filters")}</div>
          ) : (
            <div className="space-y-2">
              {tickets.map((t) => {
                const isSelected = selectedTicketId === t.id
                return (
                  <button
                    key={t.id}
                    onClick={() => loadDetails(t.id)}
                    className={`w-full p-3.5 rounded-xl border text-start transition-all ${
                      isSelected
                        ? "bg-slate-800/90 border-indigo-500/50 shadow-md ring-1 ring-indigo-500/20"
                        : "bg-slate-900/40 border-slate-800/60 hover:bg-slate-800/50 hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        t.type === "bug"
                          ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                          : "bg-teal-500/10 text-teal-400 border border-teal-500/20"
                      }`}>
                        {t.type === "bug" ? <Bug className="w-2.5 h-2.5" /> : <Sparkles className="w-2.5 h-2.5" />}
                        {adminMessage(lang, t.type === "bug" ? "Bug Reports" : t.type === "feedback" ? "Feedback / Ideas" : "Support")}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                        t.status === "resolved"
                          ? "bg-emerald-500/10 text-emerald-400"
                          : t.status === "in_progress"
                          ? "bg-indigo-500/10 text-indigo-400"
                          : "bg-amber-500/10 text-amber-400"
                      }`}>
                        {adminStatusLabel(lang, t.status)}
                      </span>
                    </div>

                    <div className="font-semibold text-sm text-slate-200 truncate">{t.subject}</div>
                    <div className="text-xs text-slate-400 truncate mt-0.5">{adminMessage(lang, "From: {email}", { email: t.user_email })}</div>
                    <div className="text-[10px] text-slate-500 mt-2">
                      {formatAdminDateTime(t.created_at, lang)}
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Right Col: Admin Thread & Action Center */}
        <div className="lg:col-span-7 bg-slate-900/60 border border-slate-800/80 rounded-2xl overflow-hidden flex flex-col min-h-[550px]">
          {ticketDetails ? (
            <>
              {/* Header with status changer */}
              <div className="p-6 border-b border-slate-800 bg-slate-900/80 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-400">
                    {adminMessage(lang, "From: {email}", { email: ticketDetails.user_email })}
                  </div>
                  <h2 className="text-lg font-bold text-white mt-1">{ticketDetails.subject}</h2>
                </div>

                {/* Status Toggle buttons */}
                <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
                  {["open", "in_progress", "resolved"].map((st) => (
                    <button
                      key={st}
                      onClick={() => handleStatusChange(st)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                        ticketDetails.status === st
                          ? st === "resolved"
                            ? "bg-emerald-500 text-slate-950 shadow"
                            : st === "in_progress"
                            ? "bg-indigo-500 text-white shadow"
                            : "bg-amber-500 text-slate-950 shadow"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {adminStatusLabel(lang, st)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Messages Thread */}
              <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[420px]">
                {/* User Original Message */}
                <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-semibold text-teal-400">{ticketDetails.user_email} ({adminMessage(lang, "Ticket owner")})</span>
                    <span>{formatAdminDateTime(ticketDetails.created_at, lang)}</span>
                  </div>
                  <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {ticketDetails.message}
                  </p>
                  {ticketDetails.context_data && Object.keys(ticketDetails.context_data).length > 0 && (
                    <div className="pt-2 mt-2 border-t border-slate-800/60 text-[10px] text-slate-500">
                      {adminMessage(lang, "Context")}: {JSON.stringify(ticketDetails.context_data)}
                    </div>
                  )}
                </div>

                {/* Replies */}
                {ticketDetails.replies && ticketDetails.replies.map((r) => (
                  <div
                    key={r.id}
                    className={`p-4 rounded-xl border space-y-2 ${
                      r.is_admin
                        ? "bg-indigo-950/20 border-indigo-500/30 ms-4"
                        : "bg-slate-800/40 border-slate-800 me-4"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className={`font-semibold ${r.is_admin ? "text-indigo-400 flex items-center gap-1" : "text-teal-400"}`}>
                        {r.is_admin ? <><Shield className="w-3 h-3" /> {adminMessage(lang, "Admin Staff ({email})", { email: r.user_email })}</> : r.user_email}
                      </span>
                      <span className="text-slate-500">{formatAdminDateTime(r.created_at, lang)}</span>
                    </div>
                    <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {r.message}
                    </p>
                  </div>
                ))}
              </div>

              {/* Admin Reply Composer */}
              <form onSubmit={handleReply} className="p-4 border-t border-slate-800 bg-slate-900/90 flex gap-2">
                <input
                  type="text"
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={adminMessage(lang, "Reply as Helix Admin to {email}...", { email: ticketDetails.user_email })}
                  className="flex-1 px-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-white placeholder:text-slate-600 text-sm focus:outline-none focus:border-indigo-500/60 transition"
                />
                <button
                  type="submit"
                  disabled={isSending || !replyText.trim()}
                  className="px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-semibold text-sm flex items-center gap-2 transition"
                >
                  {isSending ? "..." : <><Send className="w-4 h-4" /> {adminMessage(lang, "Send Reply")}</>}
                </button>
              </form>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500 space-y-2">
              <MessageSquare className="w-10 h-10 text-slate-700" />
              <p className="text-sm">{adminMessage(lang, "Select a ticket from the left to manage")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default SupportAdminPage
