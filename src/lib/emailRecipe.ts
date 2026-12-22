/** The link that starts an email to the recipe inbox, with a short outline to fill in or replace. */
export function recipeMailto(address: string): string {
  const body = ["Paste the recipe here, or fill this in:", "", "Name:", "Serves:", "Ingredients:", "", "Method:", ""].join("\r\n");
  // The + in an address like name+recipes@example.com has to be escaped, or some mail apps read it as a space.
  const to = address.split("@").map(encodeURIComponent).join("@");
  return `mailto:${to}?subject=${encodeURIComponent("Recipe for Recipe Hub")}&body=${encodeURIComponent(body)}`;
}
