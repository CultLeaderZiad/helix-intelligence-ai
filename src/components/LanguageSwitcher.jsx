import React from "react"
import { useLanguage } from "@/context/LanguageContext"
import { Languages } from "lucide-react"
import { cn } from "@/lib/utils"

export function LanguageSwitcher({ className = "", compact = false }) {
  const { lang, toggleLanguage } = useLanguage()

  return (
    <button
      type="button"
      onClick={toggleLanguage}
      title={lang === "en" ? "تبديل الواجهة إلى اللغة العربية (RTL)" : "Switch interface to English (LTR)"}
      className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded px-2.5 text-sm font-medium text-text-muted transition-colors duration-150 hover:text-text", className)}
    >
      <Languages className="h-4 w-4" aria-hidden="true" />
      <span lang={lang === "en" ? "ar" : "en"} className={compact ? "max-sm:sr-only" : undefined}>{lang === "en" ? "العربية" : "English"}</span>
    </button>
  )
}

export default LanguageSwitcher
