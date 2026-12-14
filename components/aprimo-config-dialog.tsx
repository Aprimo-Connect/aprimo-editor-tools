"use client"

import { useState, useEffect, useRef } from "react"
import { useAprimo } from "@/context/aprimo-context"
import { generatePKCE, buildAuthorizationUrl } from "@/lib/pkce"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Pencil, Trash2, Plus, ArrowLeft, Upload, X } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { parseSpreadsheet } from "@/app/templates/lib/spreadsheet"
import {
  getAllImportedProfiles,
  setImportedProfiles,
  setSelectedImportedProfile,
} from "@/lib/imported-profiles"

const ENV_ENVIRONMENT = process.env.NEXT_PUBLIC_APRIMO_ENVIRONMENT ?? ""
const ENV_CLIENT_ID = process.env.NEXT_PUBLIC_APRIMO_CLIENT_ID ?? ""
const ENV_CLIENT_SECRET = process.env.NEXT_PUBLIC_APRIMO_CLIENT_SECRET ?? ""
const ALL_FROM_ENV = !!(ENV_ENVIRONMENT && ENV_CLIENT_ID && ENV_CLIENT_SECRET)

interface ConnectionProfile {
  id: string
  name: string
  environment: string
  clientId: string
  clientSecret: string
}

const PROFILES_KEY = "aprimo_profiles"
const LAST_PROFILE_KEY = "aprimo_last_profile_id"

function loadProfiles(): ConnectionProfile[] {
  try {
    const oldEnv = localStorage.getItem("aprimo_environment")
    const oldCid = localStorage.getItem("aprimo_client_id")
    if (oldEnv && oldCid && !localStorage.getItem(PROFILES_KEY)) {
      const migrated: ConnectionProfile[] = [{
        id: crypto.randomUUID(),
        name: oldEnv,
        environment: oldEnv,
        clientId: oldCid,
        clientSecret: localStorage.getItem("aprimo_client_secret") ?? "",
      }]
      localStorage.setItem(PROFILES_KEY, JSON.stringify(migrated))
      localStorage.removeItem("aprimo_environment")
      localStorage.removeItem("aprimo_client_id")
      localStorage.removeItem("aprimo_client_secret")
      return migrated
    }
    const raw = localStorage.getItem(PROFILES_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

// Remember only the connected profile (sessionStorage) if it came from a file, so it
// survives the OAuth redirect; the full list stays in memory (see lib/imported-profiles).
function markSelected(profile: ConnectionProfile) {
  const fromFile = getAllImportedProfiles().some((p) => p.id === profile.id)
  setSelectedImportedProfile(fromFile ? profile : null)
}

function persistProfiles(profiles: ConnectionProfile[]) {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles))
}

function startOAuth(environment: string, clientId: string, clientSecret: string) {
  generatePKCE().then(({ codeVerifier, codeChallenge }) => {
    const redirectUri = `${window.location.origin}/oauth/callback`
    sessionStorage.setItem("pkce_environment", environment)
    sessionStorage.setItem("pkce_client_id", clientId)
    sessionStorage.setItem("pkce_client_secret", clientSecret)
    sessionStorage.setItem("pkce_code_verifier", codeVerifier)
    sessionStorage.setItem("pkce_return_url", window.location.href)
    window.location.href = buildAuthorizationUrl(environment, clientId, codeChallenge, redirectUri)
  })
}

const COLUMN_ALIASES: Record<"environment" | "tool" | "id" | "secret", string[]> = {
  environment: ["environment", "env"],
  tool: ["tool", "name"],
  id: ["id", "clientid", "client id", "client_id"],
  secret: ["secret", "clientsecret", "client secret", "client_secret"],
}

interface ImportResult {
  added: number
  updated: number
  skipped: string[]
}

/**
 * Merge profiles from a spreadsheet with columns: environment, tool, id, secret.
 * A row matching an existing profile (same environment + client ID) updates it;
 * otherwise a new profile is added.
 */
async function importProfilesFromFile(
  file: File,
  existing: ConnectionProfile[],
): Promise<{ profiles: ConnectionProfile[]; result: ImportResult }> {
  const { rows, columns } = await parseSpreadsheet(file)

  const colFor = {} as Record<keyof typeof COLUMN_ALIASES, string>
  for (const key of Object.keys(COLUMN_ALIASES) as (keyof typeof COLUMN_ALIASES)[]) {
    const found = columns.find((c) => COLUMN_ALIASES[key].includes(c.trim().toLowerCase()))
    if (!found && key !== "tool") {
      throw new Error(`Missing required column "${key}". Expected columns: environment, tool, id, secret.`)
    }
    colFor[key] = found ?? ""
  }

  const profiles = [...existing]
  const result: ImportResult = { added: 0, updated: 0, skipped: [] }

  rows.forEach((row, i) => {
    const get = (k: keyof typeof COLUMN_ALIASES) => (colFor[k] ? String(row[colFor[k]] ?? "").trim() : "")
    const environment = get("environment")
    const tool = get("tool")
    const clientId = get("id")
    const clientSecret = get("secret")
    const rowLabel = `Row ${i + 2}`

    if (!environment || !clientId) {
      result.skipped.push(`${rowLabel}: missing environment or id`)
      return
    }
    if (!/^trial\d{3}$/.test(environment)) {
      result.skipped.push(`${rowLabel}: environment "${environment}" must be trial + three digits`)
      return
    }

    const name = tool ? `${environment} – ${tool}` : environment
    const idx = profiles.findIndex((p) => p.environment === environment && p.clientId === clientId)
    if (idx >= 0) {
      profiles[idx] = { ...profiles[idx], name, clientSecret }
      result.updated++
    } else {
      profiles.push({ id: crypto.randomUUID(), name, environment, clientId, clientSecret })
      result.added++
    }
  })

  return { profiles, result }
}

type View = "list" | "edit"

export function AprimoConfigDialog() {
  const { isConnected } = useAprimo()
  const [open, setOpen] = useState(false)
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([])
  const [imported, setImported] = useState<ConnectionProfile[]>([])
  const [importedChoice, setImportedChoice] = useState("")
  const selectedImported = imported.find((p) => p.id === importedChoice) ?? imported[0] ?? null
  const [view, setView] = useState<View>("list")
  const [editing, setEditing] = useState<ConnectionProfile | null>(null)
  const [formName, setFormName] = useState("")
  const [formEnvironment, setFormEnvironment] = useState("")
  const [formClientId, setFormClientId] = useState("")
  const [formClientSecret, setFormClientSecret] = useState("")
  const hasAttempted = useRef(false)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [importMessage, setImportMessage] = useState<{ ok: boolean; text: string; details?: string[] } | null>(null)

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      // The file replaces any previously loaded list; it is the source of truth.
      const { profiles: loaded, result } = await importProfilesFromFile(file, [])
      if (loaded.length > 0) {
        setImportedProfiles(loaded)
        setImported(loaded)
        setImportedChoice(loaded[0].id)
      }
      const parts = [`${result.added} loaded`]
      if (result.skipped.length) parts.push(`${result.skipped.length} skipped`)
      setImportMessage({
        ok: loaded.length > 0,
        text: `${parts.join(", ")}. Nothing was saved.`,
        details: result.skipped,
      })
    } catch (err) {
      setImportMessage({ ok: false, text: err instanceof Error ? err.message : "Failed to import file." })
    }
  }

  function openDialog() {
    const loaded = loadProfiles()
    setProfiles(loaded)
    setImported(getAllImportedProfiles())
    setView("list")
    setEditing(null)
    setImportMessage(null)
    setOpen(true)
  }

  useEffect(() => {
    window.addEventListener("aprimo:open-config", openDialog)
    return () => window.removeEventListener("aprimo:open-config", openDialog)
  }, [])

  useEffect(() => {
    function onConnectProfile(e: Event) {
      const id = (e as CustomEvent<string>).detail
      const profile = [...loadProfiles(), ...getAllImportedProfiles()].find((p) => p.id === id)
      if (!profile) return
      markSelected(profile)
      localStorage.setItem(LAST_PROFILE_KEY, profile.id)
      startOAuth(profile.environment, profile.clientId, profile.clientSecret)
    }
    window.addEventListener("aprimo:connect-profile", onConnectProfile)
    return () => window.removeEventListener("aprimo:connect-profile", onConnectProfile)
  }, [])

  useEffect(() => {
    if (isConnected) return
    if (window.location.pathname.startsWith("/oauth")) return
    if (hasAttempted.current) return

    if (ALL_FROM_ENV) {
      hasAttempted.current = true
      startOAuth(ENV_ENVIRONMENT, ENV_CLIENT_ID, ENV_CLIENT_SECRET)
      return
    }

    if (window.location.pathname === "/") return
    hasAttempted.current = true

    const saved = loadProfiles()
    const importedList = getAllImportedProfiles()
    const loaded = [...saved, ...importedList]
    setProfiles(saved)
    setImported(importedList)
    if (loaded.length === 0) {
      setView("edit")
      setOpen(true)
    } else {
      const lastId = localStorage.getItem(LAST_PROFILE_KEY)
      const profile = (lastId ? loaded.find((p) => p.id === lastId) : null) ?? loaded[0]
      markSelected(profile)
      localStorage.setItem(LAST_PROFILE_KEY, profile.id)
      startOAuth(profile.environment, profile.clientId, profile.clientSecret)
    }
  }, [isConnected])

  function connectProfile(profile: ConnectionProfile) {
    markSelected(profile)
    localStorage.setItem(LAST_PROFILE_KEY, profile.id)
    setOpen(false)
    startOAuth(profile.environment, profile.clientId, profile.clientSecret)
  }

  function openNew() {
    setEditing(null)
    setFormName("")
    setFormEnvironment("")
    setFormClientId("")
    setFormClientSecret("")
    setView("edit")
  }

  function openEdit(profile: ConnectionProfile) {
    setEditing(profile)
    setFormName(profile.name)
    setFormEnvironment(profile.environment)
    setFormClientId(profile.clientId)
    setFormClientSecret(profile.clientSecret)
    setView("edit")
  }

  function buildUpdatedProfile(): ConnectionProfile {
    return {
      id: editing?.id ?? crypto.randomUUID(),
      name: formName.trim() || formEnvironment.trim(),
      environment: formEnvironment.trim(),
      clientId: formClientId.trim(),
      clientSecret: formClientSecret.trim(),
    }
  }

  function commitProfile(): { profile: ConnectionProfile; updated: ConnectionProfile[] } {
    const profile = buildUpdatedProfile()
    const updated = editing
      ? profiles.map((p) => (p.id === editing.id ? profile : p))
      : [...profiles, profile]
    persistProfiles(updated)
    setProfiles(updated)
    return { profile, updated }
  }

  function saveProfile() {
    commitProfile()
    setView("list")
  }

  function saveAndConnect() {
    const { profile } = commitProfile()
    markSelected(profile)
    localStorage.setItem(LAST_PROFILE_KEY, profile.id)
    setOpen(false)
    startOAuth(profile.environment, profile.clientId, profile.clientSecret)
  }

  function clearImported() {
    setImportedProfiles([])
    setImported([])
    setImportedChoice("")
    setImportMessage(null)
  }

  function deleteProfile(id: string) {
    const updated = profiles.filter((p) => p.id !== id)
    persistProfiles(updated)
    setProfiles(updated)
  }

  const envTrimmed = formEnvironment.trim()
  const envAllowed = /^trial\d{3}$/.test(envTrimmed)
  const formValid = !!(envTrimmed && formClientId.trim() && envAllowed)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        {view === "list" ? (
          <>
            <DialogHeader>
              <DialogTitle>Aprimo Configuration</DialogTitle>
              <DialogDescription>
                {profiles.length + imported.length === 0
                  ? "Add a profile, or load a list of environments from Excel."
                  : "Pick an environment to connect to, or manage your saved profiles."}
              </DialogDescription>
            </DialogHeader>

            {imported.length > 0 && (
              <div className="space-y-2 rounded-md border border-dashed border-border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">
                    Environments from file
                    <span className="ml-1.5 font-normal text-muted-foreground">
                      · {imported.length} loaded, not saved
                    </span>
                  </Label>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs text-muted-foreground"
                    title="Discard the loaded list"
                    onClick={clearImported}
                  >
                    <X className="h-3 w-3" />
                    Clear
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Select value={selectedImported?.id ?? ""} onValueChange={setImportedChoice}>
                    <SelectTrigger className="flex-1 min-w-0">
                      <SelectValue placeholder="Select an environment" />
                    </SelectTrigger>
                    <SelectContent>
                      {imported.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button disabled={!selectedImported} onClick={() => selectedImported && connectProfile(selectedImported)}>
                    Connect
                  </Button>
                </div>
              </div>
            )}

            {(profiles.length > 0 || imported.length === 0) && (
              <div className="space-y-2 py-1 max-h-[40vh] overflow-y-auto">
                {imported.length > 0 && (
                  <p className="text-xs font-medium text-muted-foreground">Saved profiles</p>
                )}
                {profiles.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">No profiles saved yet.</p>
                )}
                {profiles.map((p) => (
                  <div key={p.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{p.name}</div>
                      <div className="text-xs text-muted-foreground font-mono truncate">{p.environment}.dam.aprimo.com</div>
                    </div>
                    <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Edit" onClick={() => openEdit(p)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 text-destructive hover:text-destructive" title="Delete" onClick={() => deleteProfile(p.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" className="h-7 shrink-0" onClick={() => connectProfile(p)}>
                      Connect
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {importMessage && (
              <div className={`text-xs rounded-md border px-3 py-2 ${importMessage.ok ? "border-border text-muted-foreground" : "border-destructive/50 text-destructive"}`}>
                <p>{importMessage.text}</p>
                {importMessage.details && importMessage.details.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 max-h-24 overflow-y-auto">
                    {importMessage.details.map((d) => <li key={d}>{d}</li>)}
                  </ul>
                )}
              </div>
            )}

            <input ref={importInputRef} type="file" accept=".xlsx,.csv" className="hidden" onChange={handleImportFile} />
            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button variant="outline" onClick={() => importInputRef.current?.click()} title="Columns: environment, tool, id, secret. Kept in memory only, never saved.">
                <Upload className="h-4 w-4" />
                Load from Excel
              </Button>
              <Button variant="outline" onClick={openNew}>
                <Plus className="h-4 w-4" />
                Add profile
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{editing ? "Edit profile" : "Add profile"}</DialogTitle>
              <DialogDescription>Enter your Aprimo environment and PKCE registration credentials.</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-name">Profile name</Label>
                <Input
                  id="profile-name"
                  placeholder={formEnvironment || "My Aprimo"}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-environment">Environment</Label>
                <Input
                  id="profile-environment"
                  placeholder="yourtrial"
                  value={formEnvironment}
                  onChange={(e) => setFormEnvironment(e.target.value)}
                />
                {envTrimmed && !envAllowed ? (
                  <div className="space-y-0.5">
                    <p className="text-xs text-destructive">
                      Environment must match <span className="font-mono">trial</span> followed by three digits (e.g. <span className="font-mono">trial123</span>).
                    </p>
                    <p className="text-xs text-muted-foreground">
                      For other environments, please visit the{" "}
                      <a
                        href="https://github.com/Aprimo-Connect/aprimo-editor-tools"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 hover:text-foreground transition-colors"
                      >
                        GitHub repository
                      </a>
                      {" "}linked in the footer — the README provides instructions for self-hosting.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Subdomain of your Aprimo trial instance — <span className="font-mono">trial123</span> for trial123.dam.aprimo.com
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-client-id">Client ID</Label>
                <Input
                  id="profile-client-id"
                  placeholder="your-client-id"
                  value={formClientId}
                  onChange={(e) => setFormClientId(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-client-secret">Client Secret</Label>
                <Input
                  id="profile-client-secret"
                  type="password"
                  placeholder="your-client-secret"
                  value={formClientSecret}
                  onChange={(e) => setFormClientSecret(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter className="flex-col sm:flex-row gap-2">
              <Button variant="outline" className="sm:mr-auto" onClick={() => setView("list")}>
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
              <Button variant="outline" disabled={!formValid} onClick={saveProfile}>
                Save
              </Button>
              <Button disabled={!formValid} onClick={saveAndConnect}>
                Save &amp; Connect
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
