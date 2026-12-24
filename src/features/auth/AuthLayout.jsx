import { PublicHeader } from "@/app/PublicHeader"
import { useLanguage } from "@/context/LanguageContext"

/**
 * Shared frame for the pre-auth pages. Public surface (PublicHeader), not
 * the app shell.
 *
 * Deliberately NOT the "white card floating on a gradient blob" template:
 * a single max-width column sits on the site colour, and
 * the form lives in the same bordered `surface` box the app uses for its
 * terminal states — in the public site's colours. No gradient, no glass, no shadow.
 */
export function AuthLayout({ eyebrow, title, description = null, children, footer }) {
  const { isRtl } = useLanguage()

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="site flex min-h-dvh flex-col bg-bg">
      <PublicHeader />

      <main className="relative flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="flex w-full max-w-[380px] flex-col gap-6">
          <header className="flex flex-col gap-2">
            {eyebrow ? (
              <span className="text-sm text-text-faint">
                {eyebrow}
              </span>
            ) : null}
            <h1 className="text-pretty text-3xl font-black leading-tight text-text rtl:leading-[1.4]">
              {title}
            </h1>
            {description ? (
              <p className="text-pretty text-base leading-7 text-text-muted">
                {description}
              </p>
            ) : null}
          </header>

          <div className="rounded-sm border border-border bg-surface p-5">
            {children}
          </div>

          {footer ? (
            <p className="text-center text-sm leading-relaxed text-text-muted">
              {footer}
            </p>
          ) : null}
        </div>
      </main>
    </div>
  )
}
