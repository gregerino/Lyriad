"use client";

import { useMemo, useState } from "react";
import { PlusIcon } from "@/components/ui/icons";
import type { Collection } from "@/types/domain";

type CollectionPickerProps = {
  collections: Collection[];
  /** "some" is for a set of files of which only part is in the collection. */
  stateOf: (collectionId: string) => "all" | "some" | "none";
  onToggle: (collectionId: string, add: boolean) => void;
  /**
   * Creates the collection and puts whatever is being filed into it. Resolves
   * to an error message to show, or null on success.
   */
  onCreate: (name: string) => Promise<string | null>;
  autoFocus?: boolean;
};

/**
 * Ticks collections on and off, and makes a new one out of whatever was typed.
 * The search field doubles as the name field: looking for a collection that
 * turns out not to exist is exactly when one is about to be created.
 */
export function CollectionPicker({
  collections,
  stateOf,
  onToggle,
  onCreate,
  autoFocus = true,
}: CollectionPickerProps) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = query.trim();
  const lowered = name.toLowerCase();

  const visible = useMemo(
    () =>
      collections
        .filter(
          (c) =>
            c.name.toLowerCase().includes(lowered) ||
            (c.category?.toLowerCase().includes(lowered) ?? false)
        )
        .sort((a, b) => a.name.localeCompare(b.name, "sv")),
    [collections, lowered]
  );
  const canCreate = name !== "" && !collections.some((c) => c.name.toLowerCase() === lowered);

  async function create() {
    if (!canCreate || creating) return;
    setCreating(true);
    setError(null);
    const message = await onCreate(name);
    setCreating(false);
    if (message) setError(message);
    else setQuery("");
  }

  function onEnter() {
    // One hit left is the one that was meant; none means a new collection.
    if (visible.length === 1) {
      onToggle(visible[0].id, stateOf(visible[0].id) !== "all");
      setQuery("");
    } else if (visible.length === 0) {
      void create();
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <input
        type="text"
        autoFocus={autoFocus}
        value={query}
        maxLength={100}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onEnter();
        }}
        placeholder="Sök eller skapa samling…"
        aria-label="Sök eller skapa samling"
        className="focus-ring rounded-md border border-border-strong bg-background px-2 py-1.5 text-xs text-parchment-100 placeholder:text-muted-foreground focus:border-ember-400"
      />

      <div className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
        {visible.map((collection) => {
          const state = stateOf(collection.id);
          return (
            <label
              key={collection.id}
              className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-xs text-parchment-200 transition hover:bg-ink-700"
            >
              <input
                type="checkbox"
                checked={state === "all"}
                ref={(el) => {
                  if (el) el.indeterminate = state === "some";
                }}
                onChange={() => onToggle(collection.id, state !== "all")}
                className="focus-ring lyriad-checkbox h-3.5 w-3.5 flex-none"
              />
              <span className="min-w-0 flex-1 truncate">{collection.name}</span>
              {state === "some" && (
                <span className="flex-none text-[11px] text-muted-foreground">delvis</span>
              )}
              {collection.category && (
                <span className="max-w-[40%] flex-none truncate font-mono text-[11px] text-muted-foreground">
                  {collection.category}
                </span>
              )}
            </label>
          );
        })}
        {collections.length === 0 && name === "" && (
          <p className="px-1.5 py-1 text-xs text-muted-foreground">
            Inga samlingar ännu — skriv ett namn för att skapa den första.
          </p>
        )}
      </div>

      {canCreate && (
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating}
          className="focus-ring flex items-center gap-2 rounded-md border border-border-strong px-2 py-1.5 text-left text-xs text-ember-300 transition hover:border-ember-400/60 disabled:opacity-40"
        >
          <PlusIcon className="h-3.5 w-3.5 flex-none" />
          <span className="min-w-0 truncate">
            {creating ? "Skapar…" : `Skapa samlingen “${name}”`}
          </span>
        </button>
      )}
      {error && <p className="text-xs text-danger-foreground">{error}</p>}
    </div>
  );
}
