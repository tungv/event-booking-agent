/** Replaces @vercel/blob. Uploads stay in the design server's memory. */

export async function put(
  _path: string,
  body: Blob,
  { contentType }: { contentType: string },
): Promise<{ url: string }> {
  const response = await fetch(`${process.env.DESIGN_SERVER}/images`, {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  });
  return response.json();
}

/** They're gone when design mode stops. */
export async function del() {}
