import { request, uploadFile } from "../http"

/**
 * Real FastAPI-backed admin service for full platform control,
 * plans management, organization billing, credit grants, usage breakdown,
 * feature flags, user management, announcements, and support tickets.
 */
const adminService = {
  getOverviewStats() {
    return request("/admin/overview/stats")
  },

  async listRecentJobs() {
    const items = await request("/admin/jobs", { params: { page: 1, page_size: 20 } })
    return {
      items: Array.isArray(items) ? items : [],
      total: Array.isArray(items) ? items.length : 0,
      page: 1,
      page_size: 20,
      has_more: false,
    }
  },

  listKnowledgeBase() {
    return request("/admin/knowledge-base")
  },

  /** @param {{ title: string, text: string, filename?: string }} doc */
  uploadKnowledgeDocument({ title, text, filename }) {
    return request("/admin/knowledge-base", { method: "POST", body: { title, text, filename } })
  },

  /** .md, .txt, .csv, .pdf and .zip files, read on the server. A typed title applies to a single text file only. */
  uploadKnowledgeFiles(files, title) {
    const form = new FormData()
    for (const file of files) form.append("files", file)
    if (title) form.append("title", title)
    return uploadFile("/admin/knowledge-base/upload", form)
  },

  previewKnowledgeDocument(id) {
    return request(`/admin/knowledge-base/${encodeURIComponent(id)}`)
  },

  setKnowledgeDocumentEnabled(id, enabled) {
    return request(`/admin/knowledge-base/${encodeURIComponent(id)}`, { method: "PATCH", body: { enabled } })
  },

  deleteKnowledgeDocument(id) {
    return request(`/admin/knowledge-base/${encodeURIComponent(id)}`, { method: "DELETE" })
  },

  knowledgeBaseAudit() {
    return request("/admin/knowledge-base/audit")
  },

  getSystemHealth() {
    return request("/admin/system/health")
  },

  // --- Plans Management ---
  listPlans() {
    return request("/admin/plans")
  },

  createPlan(planData) {
    return request("/admin/plans", {
      method: "POST",
      body: planData,
    })
  },

  updatePlan(planId, planData) {
    return request(`/admin/plans/${planId}`, {
      method: "PUT",
      body: planData,
    })
  },

  deletePlan(planId) {
    return request(`/admin/plans/${planId}`, {
      method: "DELETE",
    })
  },

  // --- Organizations & Credits ---
  listOrganizations() {
    return request("/admin/organizations")
  },

  grantCredits(orgId, amount, reason = "Admin manual grant") {
    return request(`/admin/organizations/${orgId}/grant-credits`, {
      method: "POST",
      body: { amount, reason },
    })
  },

  switchPlan(orgId, planId, resetCredits = false) {
    return request(`/admin/organizations/${orgId}/switch-plan`, {
      method: "POST",
      body: { plan_id: planId, reset_credits: resetCredits },
    })
  },

  updateFeatureFlags(orgId, featureFlags) {
    return request(`/admin/organizations/${orgId}/feature-flags`, {
      method: "POST",
      body: { feature_flags: featureFlags },
    })
  },

  // --- Usage & Provider Breakdown ---
  getUsageSummary() {
    return request("/admin/usage")
  },

  getUsageLogsFiltered(params = {}) {
    return request("/admin/usage/logs", { params })
  },

  // --- Users & Impersonation & Roles ---
  listUsers() {
    return request("/admin/users")
  },

  updateUserStatus(userId, status) {
    return request(`/admin/users/${userId}/status`, {
      method: "POST",
      body: { status },
    })
  },

  banUser(userId, isBanned) {
    return request(`/admin/users/${userId}/ban`, {
      method: "POST",
      body: { is_banned: isBanned },
    })
  },

  updateUserRole(userId, role, adminPermissions = {}) {
    return request(`/admin/users/${userId}/role`, {
      method: "POST",
      body: { role, admin_permissions: adminPermissions },
    })
  },

  switchUserPlan(userId, planId) {
    return request(`/admin/users/${userId}/plan`, {
      method: "POST",
      body: { plan_id: planId },
    })
  },

  /** null = back to the default. */
  setUserSocialLimit(userId, limit) {
    return request(`/admin/users/${userId}/social-limit`, { method: "POST", body: { limit } })
  },

  getSocialSearch() {
    return request("/admin/social-search")
  },

  setSocialSearch(enabled) {
    return request("/admin/social-search", { method: "POST", body: { enabled } })
  },

  impersonateUser(userId) {
    return request(`/admin/users/${userId}/impersonate`, {
      method: "POST",
    })
  },

  // --- Admin Broadcast Announcements ---
  broadcastAnnouncement(title, message, type = "system", link = null) {
    return request("/admin/broadcast", {
      method: "POST",
      body: { title, message, type, link },
    })
  },

  // --- Admin Support & Feedback Hub ---
  listSupportTickets(status = null, type = null) {
    const params = {}
    if (status && status !== "all") params.status = status
    if (type && type !== "all") params.type = type
    return request("/admin/support/tickets", { params })
  },

  replySupportTicket(ticketId, message) {
    return request(`/admin/support/tickets/${ticketId}/reply`, {
      method: "POST",
      body: { message },
    })
  },

  listAccessRequests(status) {
    return request("/admin/access-requests", { params: status ? { status } : undefined })
  },

  approveAccessRequest(requestId, body) {
    return request(`/admin/access-requests/${requestId}/approve`, {
      method: "POST",
      body,
    })
  },

  rejectAccessRequest(requestId, note) {
    return request(`/admin/access-requests/${requestId}/reject`, {
      method: "POST",
      body: { note },
    })
  },

  grantOrganizationAccess(orgId, body) {
    return request(`/admin/organizations/${orgId}/access-grant`, {
      method: "POST",
      body,
    })
  },

  revokeOrganizationAccess(orgId, note) {
    return request(`/admin/organizations/${orgId}/access-revoke`, {
      method: "POST",
      body: { note },
    })
  },

  updateSupportTicketStatus(ticketId, status) {
    return request(`/admin/support/tickets/${ticketId}/status`, {
      method: "PATCH",
      body: { status },
    })
  },
}

export default adminService
