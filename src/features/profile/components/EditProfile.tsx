"use client";

import { useEffect, useId, useRef, useState } from "react";
import { INSTRUMENTS, type Instrument } from "@/types";
import { BIO_MAX, NAME_MAX, type PublicProfile } from "../schemas";
import { INSTRUMENT_LABELS } from "../instruments";
import { useSaveProfile } from "../hooks/useProfile";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";

/** Own-profile form: display name, bio and an instrument avatar. */
export function EditProfile({ profile, onSaved, onCancel }: {
  profile: PublicProfile;
  onSaved: (p: PublicProfile) => void;
  onCancel: () => void;
}) {
  const ids = { name: useId(), nameHint: useId(), bio: useId(), bioCount: useId(), result: useId() };
  const saveProfile = useSaveProfile();
  const nameRef = useRef<HTMLInputElement>(null);
  // Opening the form moves focus into it (the Edit button that had focus is gone).
  useEffect(() => nameRef.current?.focus(), []);
  const [name, setName] = useState(profile.name ?? "");
  const [bio, setBio] = useState(profile.bio ?? "");
  const [avatar, setAvatar] = useState<Instrument | null>((profile.avatar as Instrument | null) ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const result = await saveProfile({ name, bio, avatar });
    setSaving(false);
    if (result.ok) onSaved(result.profile);
    else setError(result.message);
  }

  return (
    <form onSubmit={submit} aria-describedby={error ? ids.result : undefined} className="max-w-xl space-y-5">
      <div className="space-y-1.5">
        <label htmlFor={ids.name} className="block text-sm font-medium">Display name</label>
        <input
          id={ids.name}
          ref={nameRef}
          aria-describedby={ids.nameHint}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={NAME_MAX}
          autoComplete="nickname"
          className={`w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm ${FOCUS}`}
        />
        <p id={ids.nameHint} className="text-xs text-zinc-400">Leave empty to show your wallet address or initial.</p>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={ids.bio} className="block text-sm font-medium">Bio</label>
        <textarea
          id={ids.bio}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={BIO_MAX}
          rows={3}
          aria-describedby={ids.bioCount}
          className={`w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm ${FOCUS}`}
        />
        <p id={ids.bioCount} className="text-xs text-zinc-400">
          {bio.length} / {BIO_MAX} characters
        </p>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Avatar</legend>
        <div className="flex flex-wrap gap-2">
          <AvatarChoice name="avatar" label="No avatar (show initial)" checked={avatar === null} onSelect={() => setAvatar(null)}>
            <span aria-hidden className="size-12 rounded-full bg-zinc-800 flex items-center justify-center text-lg font-bold">
              {(name.trim() || "?").charAt(0).toUpperCase()}
            </span>
          </AvatarChoice>
          {INSTRUMENTS.map((inst) => (
            <AvatarChoice key={inst} name="avatar" label={INSTRUMENT_LABELS[inst]} checked={avatar === inst} onSelect={() => setAvatar(inst)}>
              {/* eslint-disable-next-line @next/next/no-img-element -- static asset, no optimizer on Workers */}
              <img src={`/instruments/${inst}-md.jpg`} alt="" className="size-12 rounded-full object-cover" />
            </AvatarChoice>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className={`px-4 py-2 bg-white text-black rounded-lg text-sm font-medium hover:bg-zinc-200 transition disabled:opacity-50 ${FOCUS}`}
        >
          {saving ? "Saving…" : "Save profile"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className={`px-4 py-2 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition disabled:opacity-50 ${FOCUS}`}
        >
          Cancel
        </button>
        {error && (
          <p id={ids.result} role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

/** One radio in the avatar picker: the native input stays focusable; the ring shows on its image. */
function AvatarChoice({ name, label, checked, onSelect, children }: {
  name: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <label title={label} className="relative block cursor-pointer">
      {/* Transparent layer over the choice: the native radio is the click target and keeps keyboard use. */}
      <input type="radio" name={name} checked={checked} onChange={onSelect} className="peer absolute inset-0 size-full cursor-pointer opacity-0" />
      <span className="sr-only">{label}</span>
      <span className="block rounded-full ring-offset-2 ring-offset-black peer-checked:ring-2 peer-checked:ring-white peer-focus-visible:outline-2 peer-focus-visible:outline-dashed peer-focus-visible:outline-offset-4 peer-focus-visible:outline-white transition">
        {children}
      </span>
    </label>
  );
}
