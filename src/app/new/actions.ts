"use server";

import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { joinStore } from "@/data/accounts";
import { createStore } from "@/data/stores";
import { DomainError } from "@/db/errors";
import { type ActionState, parseForm, runAction } from "@/lib/action-state";
import { tags } from "@/lib/cache-tags";
import { currentProfile } from "@/lib/session";
import { storeForm } from "@/lib/validation";

export async function createStoreAction(state: ActionState, form: FormData) {
  return runAction(state, form, async () => {
    const values = parseForm(storeForm, form);
    const user = await currentProfile();
    if (!user) throw new DomainError("SIGN_IN", "Sign in to open a store.");
    const storeId = await createStore(user.userId, values);
    // Fills in the name and email on the owner account the trigger just made.
    await joinStore({ storeId, userId: user.userId }, user.profile);
    updateTag(tags.stores);
    redirect(`/s/${values.slug}/admin`);
  });
}
