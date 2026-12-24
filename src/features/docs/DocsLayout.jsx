import React, { useState, useEffect, useMemo, useRef } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { 
  BookOpen, 
  Code2, 
  Search, 
  ChevronRight, 
  Menu, 
  X, 
  ExternalLink, 
  ArrowLeft, 
  ArrowRight,
  Terminal,
  Clock,
  Calendar,
  GitCommit
} from 'lucide-react'
import { DOCS_REGISTRY, getAdjacentDocs } from './docsData'
import { getMarkdownHeadings } from './markdownHeadings'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useIsBelowLg } from '@/hooks/useMediaQuery'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { DocSearchModal } from './DocSearchModal'
import { ScrollToTopButton } from '@/components/ui/ScrollToTopButton'
import { SkipToContent } from '@/components/ui/SkipToContent'
import { useLanguage } from '@/context/LanguageContext'

export function DocsLayout({ activeDoc, children }) {
  const location = useLocation()
  const { t, lang, isRtl } = useLanguage()
  const [searchModalOpen, setSearchModalOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const drawerRef = useRef(null)
  const isBelowLg = useIsBelowLg()
  const drawerOpen = mobileMenuOpen && isBelowLg
  useDialogFocus(drawerRef, drawerOpen, () => setMobileMenuOpen(false))
  const [activeHeading, setActiveHeading] = useState('')
  const [scrollProgress, setScrollProgress] = useState(0)

  // Track reading scroll progress on Docs pages
  useEffect(() => {
    const handleScrollProgress = () => {
      const scrollY = window.scrollY
      const docHeight = document.documentElement.scrollHeight - window.innerHeight
      if (docHeight > 0) {
        const progress = Math.min(100, Math.max(0, (scrollY / docHeight) * 100))
        setScrollProgress(progress)
      } else {
        setScrollProgress(0)
      }
    }
    window.addEventListener('scroll', handleScrollProgress, { passive: true })
    handleScrollProgress()
    return () => window.removeEventListener('scroll', handleScrollProgress)
  }, [location.pathname, activeDoc])

  // Global keyboard shortcut for Docs Search (⌘K / Ctrl+K or /)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchModalOpen((v) => !v)
      } else if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        e.preventDefault()
        setSearchModalOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Auto-close mobile drawer on route change
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    if (!isBelowLg) setMobileMenuOpen(false)
  }, [isBelowLg])

  // Determine current active section: 'user-guide' or 'api-reference'
  const activeSectionKey = useMemo(() => {
    if (location.pathname.includes('/docs/api-reference')) return 'api-reference'
    if (location.pathname.includes('/docs/user-guide')) return 'user-guide'
    return activeDoc?.section || 'user-guide'
  }, [location.pathname, activeDoc])

  const currentSectionConfig = DOCS_REGISTRY.find((s) => s.section === activeSectionKey) || DOCS_REGISTRY[0]

  // Extract table of contents from activeDoc content
  const tableOfContents = useMemo(() => {
    if (!activeDoc?.content) return []
    return getMarkdownHeadings(activeDoc.content).filter(heading => heading.level === 2 || heading.level === 3)
  }, [activeDoc?.content])

  // Track active heading on scroll
  useEffect(() => {
    const handleScroll = () => {
      const headingElements = tableOfContents
        .map((h) => document.getElementById(h.id))
        .filter(Boolean)

      const scrollPosition = window.scrollY + 120

      for (let i = headingElements.length - 1; i >= 0; i--) {
        const el = headingElements[i]
        if (el.offsetTop <= scrollPosition) {
          setActiveHeading(el.id)
          return
        }
      }
      if (headingElements.length > 0 && window.scrollY < 100) {
        setActiveHeading(headingElements[0].id)
      }
    }

    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [tableOfContents])

  // Adjacent docs for bottom pagination
  const adjacent = useMemo(() => {
    if (!activeDoc) return { prev: null, next: null }
    return getAdjacentDocs(activeDoc.section, activeDoc.slug)
  }, [activeDoc])

  return (
    <div dir={isRtl ? 'rtl' : 'ltr'} className="site min-h-screen bg-bg text-text flex flex-col font-sans selection:bg-accent selection:text-black">
      {/* Skip to Content for keyboard accessibility */}
      <SkipToContent targetId="main-content" />

      {/* 1. TOP HEADER (GitLab Docs Shell Inspired) */}
      <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur-md px-4 lg:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4 relative">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-1.5 rounded-md hover:bg-surface-2 text-text-muted hover:text-text"
            aria-label={t('docsToggleNavigation', 'Toggle navigation')}
            aria-expanded={drawerOpen}
            aria-controls="docs-navigation"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <Link to="/" className="flex min-w-0 items-center gap-2 group">
            <img src="/brand/helix-mark.svg" alt="Helix" className="h-5 w-5 rounded-[3px] object-contain" />
            <span className="truncate font-mono text-sm font-bold tracking-tight text-text group-hover:text-accent transition-colors">
              Helix <span className="text-text-muted font-normal">{t('docsBrand', 'Documentation')}</span>
            </span>
          </Link>

          <span className="hidden sm:inline-block text-border font-mono text-xs">/</span>

          {/* Section Audience Switcher Tabs in Top Nav */}
          <div className="hidden sm:flex items-center rounded-md border border-border bg-surface-2 p-0.5">
            <Link
              to="/docs/user-guide/quickstart-account-and-access"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-all ${
                activeSectionKey === 'user-guide'
                  ? 'bg-surface text-text shadow-xs font-semibold'
                  : 'text-text-muted hover:text-text'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5 text-accent" />
              <span>{t('docsUserGuide', 'User guide')}</span>
            </Link>
            <Link
              to="/docs/api-reference/authentication"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-all ${
                activeSectionKey === 'api-reference'
                  ? 'bg-surface text-text shadow-xs font-semibold'
                  : 'text-text-muted hover:text-text'
              }`}
            >
              <Code2 className="h-3.5 w-3.5 text-accent" />
              <span>{t('docsApiReference', 'API reference')}</span>
            </Link>
          </div>
        </div>

        {/* Global Live Search Bar Modal Trigger */}
        <div className="flex-1 max-w-md relative hidden md:block">
          <button
            type="button"
            onClick={() => setSearchModalOpen(true)}
            className="w-full h-8 pl-3 pr-2 text-xs bg-surface-2 hover:bg-surface-3 border border-border hover:border-accent/40 rounded-md text-text-muted flex items-center justify-between transition-colors group cursor-pointer shadow-xs"
            aria-label={t('docsOpenSearch', 'Search documentation')}
          >
            <div className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-text-faint group-hover:text-accent transition-colors" />
              <span className="text-text-faint group-hover:text-text-muted transition-colors">{t('docsSearchPlaceholder', 'Search topics, guides, and API reference…')}</span>
            </div>
            <kbd className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono text-text-faint bg-surface border border-border rounded shadow-2xs">
              <span className="text-xs">⌘</span>K
            </kbd>
          </button>
        </div>

        {/* Action links */}
        <div className="flex shrink-0 items-center gap-2">
          {/* Mobile search icon button */}
          <button
            type="button"
            onClick={() => setSearchModalOpen(true)}
            className="md:hidden p-1.5 rounded-md hover:bg-surface-2 text-text-muted hover:text-accent transition-colors"
            aria-label={t('docsOpenSearch', 'Search documentation')}
            title={t('docsSearchShortcut', 'Search (⌘K)')}
          >
            <Search className="h-4 w-4" />
          </button>

          <LanguageSwitcher />
          <Link
            to="/discover"
            aria-label={t('docsOpenConsole', 'Open workspace')}
            className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-mono font-medium border border-border bg-surface-2 hover:bg-surface-3 text-text transition-colors"
          >
            <span className="sr-only sm:not-sr-only">{t('docsOpenConsole', 'Open workspace')}</span>
            <ExternalLink className="h-3 w-3 text-text-faint" />
          </Link>
        </div>

        {/* Reading scroll progress indicator (Docs pages only) */}
        <div
          className="absolute bottom-0 left-0 h-[2px] bg-accent transition-all duration-75 ease-out pointer-events-none"
          style={{ width: `${scrollProgress}%` }}
          role="progressbar"
          aria-valuenow={Math.round(scrollProgress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t('docsReadingProgress', 'Reading progress')}
        />
      </header>

      {/* 2. BODY LAYOUT (Left-Nav + Main Content + Right TOC) */}
      <div className="flex-1 flex w-full max-w-[1520px] mx-auto">
        {/* LEFT NAVIGATION SIDEBAR */}
        <aside
          ref={drawerRef}
          id="docs-navigation"
          role={drawerOpen ? "dialog" : undefined}
          aria-modal={drawerOpen ? true : undefined}
          aria-label={t('docsToggleNavigation', 'Documentation navigation')}
          className={`fixed inset-y-14 ${isRtl ? 'right-0 border-l' : 'left-0 border-r'} z-30 w-72 border-border bg-surface flex-col lg:static lg:w-64 lg:shrink-0 ${
            drawerOpen ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Section audience switcher on mobile */}
          <div className="p-3 border-b border-border sm:hidden flex flex-col gap-1.5">
            <span className="font-mono text-[10px] text-text-faint uppercase tracking-wider">{t('docsMode', 'Documentation mode')}</span>
            <div className="grid grid-cols-2 gap-1 rounded bg-surface-2 p-0.5 border border-border">
              <Link
                to="/docs/user-guide/quickstart-account-and-access"
                className={`py-1 text-center text-xs font-medium rounded ${
                  activeSectionKey === 'user-guide' ? 'bg-surface text-text font-semibold' : 'text-text-muted'
                }`}
              >
                {t('docsUserGuide', 'User guide')}
              </Link>
              <Link
                to="/docs/api-reference/authentication"
                className={`py-1 text-center text-xs font-medium rounded ${
                  activeSectionKey === 'api-reference' ? 'bg-surface text-text font-semibold' : 'text-text-muted'
                }`}
              >
                {t('docsApiReference', 'API reference')}
              </Link>
            </div>
          </div>

          {/* Section Title & Description */}
          <div className="px-4 py-3 border-b border-border/70">
            <div className="flex items-center gap-2">
              {activeSectionKey === 'user-guide' ? (
                <BookOpen className="h-4 w-4 text-accent" />
              ) : (
                <Terminal className="h-4 w-4 text-accent" />
              )}
              <h2 className="text-xs font-mono font-bold uppercase tracking-wider text-text">
                {activeSectionKey === 'user-guide' ? t('docsUserGuide', 'User guide') : t('docsApiReference', 'API reference')}
              </h2>
            </div>
            <p className="text-[11px] text-text-faint leading-relaxed mt-1">
              {activeSectionKey === 'user-guide' ? t('docsGuideDescription', 'Product guides for analysts and workspace members.') : t('docsApiDescription', 'Technical reference for API access and integrations.')}
            </p>
          </div>

          {/* Quick search button in sidebar */}
          <div className="p-3 pb-0">
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="w-full flex items-center justify-between px-3 py-2 rounded-md border border-border bg-surface-2 hover:bg-surface-3 text-xs text-text-muted hover:text-text transition-colors group cursor-pointer"
              aria-label={t('docsOpenSearch', 'Search documentation')}
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-accent" />
                <span className="font-medium text-text-muted group-hover:text-text">{t('docsSearch', 'Search')}</span>
              </span>
              <kbd className="text-[10px] font-mono text-text-faint bg-surface px-1.5 py-0.5 rounded border border-border">⌘K</kbd>
            </button>
          </div>

          {/* Navigation Links Tree */}
            <nav aria-label={t('docsNavigation', 'Documentation navigation')} className="flex-1 overflow-y-auto p-3 space-y-5 scrollbar-thin">
            {currentSectionConfig.groups.map((group) => (
              <div key={group.groupTitle} className="space-y-1">
                <p className="px-2 font-mono text-[10px] font-bold uppercase tracking-wider text-text-faint">
                  {group.groupTitle}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const to = `/docs/${activeSectionKey}/${item.slug}`
                    const isActive = activeDoc?.slug === item.slug && activeDoc?.section === activeSectionKey
                    return (
                      <li key={item.slug}>
                        <NavLink
                          to={to}
                          className={`group flex items-center justify-between px-2 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            isActive
                              ? 'bg-surface-2 text-accent font-semibold border-l-2 border-accent pl-2.5 shadow-2xs'
                              : 'text-text-muted hover:bg-surface-2/60 hover:text-text'
                          }`}
                        >
                          <span className="truncate">{item.title}</span>
                          {isActive && <ChevronRight className="h-3 w-3 text-accent shrink-0" />}
                        </NavLink>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </nav>

          {/* Bottom helper card */}
          <div className="p-3 border-t border-border bg-surface-2/40">
            <div className="p-2.5 rounded border border-border/80 bg-surface text-[11px] text-text-muted">
              <span className="font-mono text-[10px] text-accent font-semibold uppercase block mb-1">
                {t('docsStaticSource', 'Repository-maintained documentation')}
              </span>
              {t('docsStaticSourceDescription', 'Source files are versioned with the application. Confirm current behavior against the API contract.')}
            </div>
          </div>
        </aside>

        {/* Mobile backdrop overlay */}
        {drawerOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-20 bg-black/60 backdrop-blur-xs lg:hidden"
          />
        )}

        {/* CENTER CONTENT VIEW */}
        <main id="main-content" tabIndex={-1} className="flex-1 min-w-0 px-4 py-8 lg:px-10 max-w-4xl focus:outline-none">
          {/* Breadcrumb row */}
          {activeDoc && (
            <div className="flex items-center gap-1.5 text-xs font-mono text-text-faint mb-6">
              <Link to="/docs" className="hover:text-text transition-colors">{t('docsBrand', 'Documentation')}</Link>
              <ChevronRight className="h-3 w-3" />
              <Link to={`/docs/${activeDoc.section}/${activeDoc.slug}`} className="text-text-muted hover:text-text">
                {activeDoc.sectionLabel}
              </Link>
              <ChevronRight className="h-3 w-3" />
              <span className="text-accent truncate">{activeDoc.title}</span>

              <div className="ms-auto flex items-center gap-3 text-[11px] text-text-faint">
                {activeDoc.lastUpdated && (
                  <span className="hidden sm:flex items-center gap-1.5" title={`Git commit: ${activeDoc.commitHash || 'recent'}`}>
                    <Calendar className="h-3 w-3 text-accent" />
                    <span>{t('docsUpdated', 'Updated')} {activeDoc.lastUpdated}</span>
                  </span>
                )}
                <span className="hidden sm:inline-block text-border/80">•</span>
                <div className="flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  <span>{activeDoc.readTime} {t('docsReadTime', 'min read')}</span>
                </div>
              </div>
            </div>
          )}

          {/* Render article children */}
          {lang === 'ar' && activeDoc ? (
            <p role="note" dir="rtl" className="mb-6 rounded-sm border border-border bg-surface-2 px-3 py-2 text-xs leading-relaxed text-text-muted">
              {t('docsEnglishNotice', 'Technical documentation is currently shown in English; an Arabic translation is not available yet.')}
            </p>
          ) : null}
          <article className="min-w-0">{children}</article>

          {/* Article Footer Git Provenance Metadata */}
          {activeDoc && (
            <div className="mt-10 pt-4 border-t border-border/70 flex flex-wrap items-center justify-between gap-4 text-xs text-text-muted">
              <div className="flex items-center gap-2">
                <Calendar className="h-3.5 w-3.5 text-accent shrink-0" />
                <span>
                  {t('docsLastUpdatedFromGit', 'Last updated from git on')} <strong className="font-mono text-[11.5px] text-text font-semibold">{activeDoc.lastUpdated || 'recent'}</strong>
                </span>
                {activeDoc.commitHash && (
                  <span className="font-mono text-[10px] text-text-faint bg-surface-2 px-1.5 py-0.5 rounded border border-border flex items-center gap-1">
                    <GitCommit className="h-2.5 w-2.5" />
                    {activeDoc.commitHash}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-text-faint font-mono">
                {t('docsStaticSource', 'Repository-maintained documentation')}
              </span>
            </div>
          )}

          {/* Bottom Previous / Next Article Pagination */}
          {activeDoc && (
            <div className="mt-6 pt-6 border-t border-border flex items-center justify-between gap-4">
              {adjacent.prev ? (
                <Link
                  to={`/docs/${adjacent.prev.section}/${adjacent.prev.slug}`}
                  className="group flex flex-col items-start p-3 rounded-md border border-border bg-surface hover:bg-surface-2 transition-colors max-w-[45%]"
                >
                  <span className="flex items-center gap-1 text-[11px] font-mono text-text-faint group-hover:text-accent">
                    {isRtl ? <ArrowRight className="h-3 w-3" /> : <ArrowLeft className="h-3 w-3" />}
                    {t('docsPrevious', 'Previous')}
                  </span>
                  <span className="text-xs font-medium text-text mt-1 truncate w-full text-left">
                    {adjacent.prev.title}
                  </span>
                </Link>
              ) : <div />}

              {adjacent.next && (
                <Link
                  to={`/docs/${adjacent.next.section}/${adjacent.next.slug}`}
                  className="group flex flex-col items-end p-3 rounded-md border border-border bg-surface hover:bg-surface-2 transition-colors max-w-[45%] text-right"
                >
                  <span className="flex items-center gap-1 text-[11px] font-mono text-text-faint group-hover:text-accent">
                    Next
                    {isRtl ? <ArrowLeft className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
                  </span>
                  <span className="text-xs font-medium text-text mt-1 truncate w-full text-right">
                    {adjacent.next.title}
                  </span>
                </Link>
              )}
            </div>
          )}
        </main>

        {/* RIGHT RAIL: ON THIS PAGE (TOC) */}
        {tableOfContents.length > 0 && (
          <aside className="hidden xl:block w-56 shrink-0 py-8 px-4 border-l border-border/70 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto">
            <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-text-faint mb-3">
              {t('docsOnThisPage', 'On this page')}
            </p>
            <ul className="space-y-1 text-xs">
              {tableOfContents.map((heading) => {
                const isActive = activeHeading === heading.id
                return (
                  <li
                    key={heading.id}
                    className={heading.level === 3 ? 'pl-2.5' : ''}
                  >
                    <a
                      href={`#${heading.id}`}
                      className={`block py-1 leading-snug transition-colors truncate ${
                        isActive
                          ? 'text-accent font-medium'
                          : 'text-text-muted hover:text-text'
                      }`}
                    >
                      {heading.text}
                    </a>
                  </li>
                )
              })}
            </ul>

            <div className="mt-8 pt-4 border-t border-border/60">
              <a
                href="#top"
                onClick={(e) => {
                  e.preventDefault()
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                className="text-[11px] font-mono text-text-faint hover:text-accent transition-colors"
              >
                ↑ {t('docsBackToTop', 'Back to top')}
              </a>
            </div>
          </aside>
        )}
      </div>

      {/* Floating Scroll to Top Button for long doc pages */}
      <ScrollToTopButton />

      {/* Interactive Docs Search Modal */}
      <DocSearchModal
        open={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        initialSection={activeSectionKey}
      />
    </div>
  )
}
