import { useCallback, useEffect, useRef, useState } from "react"
import { supportService } from "@/services"

const REFRESH_MS = 15000

/** `ticketId` opens that ticket first (a notification links to it); new replies appear without a reload. */
export function useSupport(ticketId = null) {
  const [tickets, setTickets] = useState([])
  const [selectedTicket, setSelectedTicket] = useState(ticketId)
  const [ticketDetails, setTicketDetails] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingDetails, setIsLoadingDetails] = useState(false)
  const [isSendingReply, setIsSendingReply] = useState(false)
  const [errorCode, setErrorCode] = useState(null)
  const selectedTicketRef = useRef(selectedTicket)
  selectedTicketRef.current = selectedTicket

  const refreshTickets = useCallback(async () => {
    setIsLoading(true)
    setErrorCode(null)
    try {
      const response = await supportService.listTickets()
      const nextTickets = Array.isArray(response) ? response : []
      setTickets(nextTickets)
      if (!nextTickets.some((ticket) => ticket.id === selectedTicketRef.current)) {
        setSelectedTicket(nextTickets[0]?.id ?? null)
      }
      return nextTickets
    } catch {
      setErrorCode("loadTicketsFailed")
      return []
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshTickets()
  }, [refreshTickets])

  useEffect(() => {
    let active = true
    if (selectedTicket === null || selectedTicket === undefined) {
      setTicketDetails(null)
      setIsLoadingDetails(false)
      return () => { active = false }
    }

    setTicketDetails(null)
    setIsLoadingDetails(true)
    setErrorCode(null)
    supportService.getTicket(selectedTicket)
      .then((details) => { if (active) setTicketDetails(details) })
      .catch(() => { if (active) setErrorCode("loadTicketsFailed") })
      .finally(() => { if (active) setIsLoadingDetails(false) })

    return () => { active = false }
  }, [selectedTicket])

  useEffect(() => {
    if (ticketId) setSelectedTicket(ticketId)
  }, [ticketId])

  useEffect(() => {
    // Quiet refresh: a failed one changes nothing on screen.
    const timer = setInterval(async () => {
      if (document.hidden) return
      const open = selectedTicketRef.current
      const [list, details] = await Promise.allSettled([
        supportService.listTickets(),
        open ? supportService.getTicket(open) : Promise.resolve(null),
      ])
      if (list.status === "fulfilled" && Array.isArray(list.value)) setTickets(list.value)
      if (details.status === "fulfilled" && details.value && selectedTicketRef.current === open) {
        const fresh = details.value
        // A reply sent while this was loading is kept.
        setTicketDetails((shown) => (shown && (shown.replies?.length ?? 0) > (fresh.replies?.length ?? 0) ? shown : fresh))
      }
    }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [])

  const selectTicket = useCallback((ticketId) => {
    setErrorCode(null)
    setSelectedTicket(ticketId)
  }, [])

  const sendReply = useCallback(async (ticketId, message) => {
    const trimmedMessage = typeof message === "string" ? message.trim() : ""
    if (ticketId === null || ticketId === undefined || !trimmedMessage) {
      setErrorCode("replyEmpty")
      return null
    }

    setIsSendingReply(true)
    setErrorCode(null)
    try {
      const reply = await supportService.replyTicket(ticketId, trimmedMessage)
      setTicketDetails((previous) => {
        if (!previous || String(previous.id) !== String(ticketId) || !reply) return previous
        return {
          ...previous,
          // The server reopens a resolved ticket when its owner replies.
          status: previous.status === "resolved" ? "open" : previous.status,
          replies: [...(Array.isArray(previous.replies) ? previous.replies : []), reply],
        }
      })
      setTickets((list) => list.map((ticket) => (
        String(ticket.id) === String(ticketId) && ticket.status === "resolved" ? { ...ticket, status: "open" } : ticket
      )))
      return reply
    } catch {
      setErrorCode("replyFailed")
      return null
    } finally {
      setIsSendingReply(false)
    }
  }, [])

  return {
    tickets,
    selectedTicket,
    ticketDetails,
    isLoading,
    isLoadingDetails,
    isSendingReply,
    errorCode,
    refreshTickets,
    selectTicket,
    sendReply,
  }
}
