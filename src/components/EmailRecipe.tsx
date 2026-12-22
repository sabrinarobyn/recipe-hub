import { useEffect, useState } from "react";
import { recipeMailto } from "../lib/emailRecipe";
import { useApp } from "../lib/store";
import { loadRecipeInbox, supabaseConfigured } from "../lib/supabase";
import { Button } from "./blocks";
import { Icon } from "./ui";

/**
 * On a new recipe: email it instead of typing it in (docs/recipes-by-email.md). Shows only on the
 * Supabase site, once an inbox address is set.
 */
export function EmailRecipe({ notify }: { notify: (message: string) => void }) {
  const { account } = useApp();
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured || !account) return;
    let live = true;
    loadRecipeInbox()
      .then((a) => live && setAddress(a))
      // Typing the recipe in still works, so there's nothing to report.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [account]);

  if (!address || !account) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      notify("Copied the address");
    } catch {
      notify("Couldn’t copy it. Select the address and copy it yourself.");
    }
  };

  return (
    <section className="cb-block cb-sand re-block re-email" aria-labelledby="re-email-title">
      <h2 className="cb-block-title" id="re-email-title">
        Rather email it?
      </h2>
      <p>
        Send the recipe, a link or a photo of it from {account.email} and it’s added for you within a day.
      </p>
      <p className="re-email-address">{address}</p>
      <div className="re-photo-buttons">
        <a className="cb-btn cb-btn-quiet re-white" href={recipeMailto(address)}>
          Email a recipe
        </a>
        <Button kind="quiet" className="re-white" onClick={copy}>
          <Icon name="copy" size={18} /> Copy the address
        </Button>
      </div>
    </section>
  );
}
