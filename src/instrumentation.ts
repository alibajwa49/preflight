/** Next.js runs this once, when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getStore } = await import("./web/store.ts");
  const { createSignInToken } = await import("./web/session.ts");
  getStore();
  const port = process.env.PORT ?? "4320";
  console.log(`\nOpen this link to sign in. It works once:\nhttp://127.0.0.1:${port}/sign-in?token=${createSignInToken()}\n`);
}
