"use client"

import { useEffect, useState } from "react"
import { Settings } from "lucide-react"
import { getAllImportedProfiles, subscribeImportedProfiles } from "@/lib/imported-profiles"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useAprimo } from "@/context/aprimo-context"
import { Button } from "@/components/ui/button"
import { LanguagePicker } from "@/components/language-picker"
import { useSearchParams } from "next/navigation"

const ALL_FROM_ENV = !!(
  process.env.NEXT_PUBLIC_APRIMO_ENVIRONMENT &&
  process.env.NEXT_PUBLIC_APRIMO_CLIENT_ID &&
  process.env.NEXT_PUBLIC_APRIMO_CLIENT_SECRET
)

interface StoredProfile {
  id: string
  name: string
  environment: string
}

function readSaved(): StoredProfile[] {
  try {
    return JSON.parse(localStorage.getItem("aprimo_profiles") ?? "[]")
  } catch {
    return []
  }
}

export function AprimoSettingsBar() {
  const { connection, isConnected } = useAprimo()
  const searchParams = useSearchParams()
  const [saved, setSaved] = useState<StoredProfile[]>([])
  const [fromFile, setFromFile] = useState<StoredProfile[]>([])
  const profiles = [...saved, ...fromFile]

  // Re-read whenever the connection changes (e.g. after OAuth) so imports/edits show up.
  useEffect(() => {
    const refresh = () => {
      setSaved(readSaved())
      setFromFile(getAllImportedProfiles())
    }
    refresh()
    return subscribeImportedProfiles(refresh)
  }, [connection])

  if (searchParams.get("embed") === "1") return null

  const badgeClass = `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-mono font-medium border ${isConnected ? "bg-green-50 text-green-700 border-green-200 dark:bg-green-950 dark:text-green-400 dark:border-green-800" : "bg-muted text-muted-foreground border-border"}`

  const lastId = typeof window !== "undefined" ? localStorage.getItem("aprimo_last_profile_id") : null
  const current =
    profiles.find((p) => p.id === lastId && p.environment === connection?.environment) ??
    profiles.find((p) => p.environment === connection?.environment)

  return (
    <div className="fixed top-3 right-4 z-50 flex items-center gap-2">
      {!ALL_FROM_ENV && profiles.length > 1 ? (
        <Select
          value={current?.id ?? ""}
          onValueChange={(id) => window.dispatchEvent(new CustomEvent("aprimo:connect-profile", { detail: id }))}
          onOpenChange={(open) => {
            if (!open) return
            setSaved(readSaved())
            setFromFile(getAllImportedProfiles())
          }}
        >
          <SelectTrigger size="sm" className={`h-7 gap-1.5 font-mono text-xs ${badgeClass}`}>
            <SelectValue placeholder="Select environment" />
          </SelectTrigger>
          <SelectContent align="end">
            {saved.length > 0 && (
              <SelectGroup>
                {fromFile.length > 0 && <SelectLabel>Saved</SelectLabel>}
                {saved.map((p) => (
                  <SelectItem key={p.id} value={p.id} className="text-xs">
                    {p.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {fromFile.length > 0 && (
              <SelectGroup>
                <SelectLabel>From file (not saved)</SelectLabel>
                {fromFile.map((p) => (
                  <SelectItem key={p.id} value={p.id} className="text-xs">
                    {p.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>
      ) : (
        connection?.environment && <span className={badgeClass}>{connection.environment}</span>
      )}
      <LanguagePicker />
      {!ALL_FROM_ENV && isConnected && (
        <Button
          size="sm"
          variant="ghost"
          className="h-7 w-7 p-0"
          title="Aprimo settings"
          onClick={() => window.dispatchEvent(new Event("aprimo:open-config"))}
        >
          <Settings className="h-4 w-4" />
        </Button>
      )}
    </div>
  )
}
