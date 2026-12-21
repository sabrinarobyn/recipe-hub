import { useRef, useState, type ReactNode } from "react";
import { drawingFor } from "../lib/drawings";
import { resizePhoto } from "../lib/photos";
import { useApp } from "../lib/store";
import type { Recipe } from "../types";
import { Icon } from "./ui";

/** Message for a failed photo save, in the person's terms. */
export function photoError(e: unknown): string {
  const code = (e as { code?: string })?.code;
  if ((e as Error)?.message === "not-image") return "That file isn't a photo. Pick a JPEG, PNG or HEIC image.";
  if (code === "quota_exceeded") return "Photo storage is full. Remove a few photos, then try again.";
  return "Couldn't save that photo. Try again, or pick a different one.";
}

/** Hidden file input plus a function that opens it. Handles resizing and saving. */
export function usePhotoPicker(onPicked: (dataUrl: string) => Promise<void> | void, notify: (m: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const handle = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      await onPicked(await resizePhoto(file));
    } catch (e) {
      notify(photoError(e));
    } finally {
      setBusy(false);
    }
  };
  const input = (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      hidden
      onChange={(e) => {
        handle(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );
  return { open: () => ref.current?.click(), input, busy, handle };
}

/** First letter of a recipe's name on a plain circle: for a recipe with no photo and no drawing. */
export function Placeholder({ recipe, children }: { recipe: Recipe; children?: ReactNode }) {
  return (
    <div className="photo-placeholder">
      <span className="dish-letter" aria-hidden="true">
        {firstLetter(recipe.name)}
      </span>
      {children}
    </div>
  );
}

function firstLetter(name: string): string {
  return (name.trim().match(/\p{L}|\p{N}/u)?.[0] ?? "?").toUpperCase();
}

/**
 * The one round food picture: the recipe's own photo cropped to a circle, else its
 * drawing shown whole, else its first letter on a circle. Never an AI mockup.
 */
export function Dish({ recipe }: { recipe: Recipe }) {
  const { photos } = useApp();
  const photo = photos[recipe.id];
  const drawing = drawingFor(recipe.id);
  if (photo)
    return (
      <span className="dish is-photo">
        <img src={photo} alt="" loading="lazy" />
      </span>
    );
  if (drawing)
    return (
      <span className="dish is-drawing">
        <img src={drawing} alt="" loading="lazy" />
      </span>
    );
  return (
    <span className="dish is-letter">
      <span className="dish-letter" aria-hidden="true">
        {firstLetter(recipe.name)}
      </span>
    </span>
  );
}

/** Photo on a recipe card: the picture, or its drawing or first letter, with an "Add photo" button. */
export function CardPhoto({ recipe, onOpen, notify }: { recipe: Recipe; onOpen: () => void; notify: (m: string) => void }) {
  const { photos, actions, canSetMainPhoto } = useApp();
  const url = photos[recipe.id];
  const picker = usePhotoPicker((u) => actions.setPhoto(recipe.id, u), notify);
  if (url) {
    return (
      <button className="card-photo" onClick={onOpen} tabIndex={-1} aria-hidden="true">
        <img src={url} alt="" loading="lazy" />
      </button>
    );
  }
  const add = canSetMainPhoto(recipe.id) && (
    <button className="photo-add" onClick={picker.open} disabled={picker.busy} aria-label={`Add a photo of ${recipe.name}`}>
      <Icon name="camera" size={16} /> {picker.busy ? "Adding…" : "Add photo"}
    </button>
  );
  return (
    <div className="card-photo">
      <button className="card-dish" onClick={onOpen} tabIndex={-1} aria-hidden="true">
        <Dish recipe={recipe} />
      </button>
      {add}
      {picker.input}
    </div>
  );
}

/**
 * Large photo with change / remove controls, used in the recipe detail and editor.
 * Accepts a dropped or pasted image as well as the file picker.
 */
export function PhotoField({
  recipe,
  url,
  onChange,
  notify,
  readOnly,
}: {
  recipe: Recipe;
  readOnly?: boolean;
  url: string | undefined;
  onChange: (dataUrl: string | null) => Promise<void> | void;
  notify: (m: string) => void;
}) {
  const picker = usePhotoPicker((u) => onChange(u), notify);
  const drawing = drawingFor(recipe.id);
  const [over, setOver] = useState(false);
  const fromTransfer = (dt: DataTransfer | null) => [...(dt?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (readOnly) {
    if (!url) return null;
    return (
      <div className="photo-field">
        <img className="photo-hero" src={url} alt={`Photo of ${recipe.name}`} />
      </div>
    );
  }
  return (
    <div
      className={`photo-field${over ? " is-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        picker.handle(fromTransfer(e.dataTransfer));
      }}
      onPaste={(e) => {
        const f = fromTransfer(e.clipboardData);
        if (f) picker.handle(f);
      }}
    >
      {url ? (
        <img className="photo-hero" src={url} alt={`Photo of ${recipe.name}`} />
      ) : (
        <div className="photo-empty">
          <span className="photo-empty-dish">
            <Dish recipe={recipe} />
          </span>
          <span className="photo-empty-text">
            {drawing ? "Showing its drawing until someone adds a photo." : "No photo yet."} Add one, or drop an image here.
          </span>
        </div>
      )}
      <div className="photo-actions">
        <button className="btn btn-small btn-on-photo" onClick={picker.open} disabled={picker.busy}>
          <Icon name="camera" size={16} /> {picker.busy ? "Adding…" : url ? "Change photo" : "Add photo"}
        </button>
        {url && (
          <button className="btn btn-small btn-on-photo" onClick={() => onChange(null)}>
            <Icon name="trash" size={16} /> Remove
          </button>
        )}
      </div>
      {picker.input}
    </div>
  );
}

/** Small round food picture. Kept as a wrapper so existing layouts size it. */
export function Thumb({ recipe }: { recipe: Recipe }) {
  return (
    <span className="thumb">
      <Dish recipe={recipe} />
    </span>
  );
}
